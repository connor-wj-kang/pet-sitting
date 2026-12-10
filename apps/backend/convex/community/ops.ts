import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { CommunityPostView } from "./model";

import { internal } from "../_generated/api";
import { internalQuery } from "../_generated/server";
import { deterministicDailyWeather } from "../lib/dailyTips";
import { createAppError } from "../lib/errors";
import { internalMutation } from "../lib/functions";
import { STORAGE_REF_PREFIX } from "../lib/media";
import { rateLimiter } from "../lib/rateLimit";
import { charLength, truncateChars } from "../lib/text";
import { getShanghaiDateString } from "../lib/time";
import {
  communityModerationStatusValidator,
  communityRiskLevelValidator,
  mediaReviewStatusValidator,
} from "../lib/validators";
import { aiWorkpool } from "../lib/workpool";
import { resolveOwnedStorageIds } from "../uploads/model";
import {
  aiModerationDecisionValidator,
  buildPendingMomentsForAiStream,
  buildViewerCommunityFeedStream,
  COMMUNITY_NEW_USER_WINDOW_MS,
  communityMoodValidator,
  communityPostViewValidator,
  communitySummaryValidator,
  getCommunityPostOrThrow,
  getCommunitySummaryData,
  getModerationPolicyFromEnv,
  getRiskPriority,
  getVisibleCommunityPostOrThrow,
  higherRisk,
  hydrateCommunityPostView,
  isWeChatMachineReviewEnabled,
  isZhipuAiConfigured,
  machineImageSubmissionValidator,
  machineVerdictValidator,
  MAX_COMMUNITY_CONTENT_CHARS,
  MAX_COMMUNITY_IMAGES,
  MAX_COMMUNITY_MILESTONE_CHARS,
  normalizeMood,
  normalizeOptionalMoodFilter,
  normalizeVisibility,
  pickMachineReason,
  reconcileMachinePost,
  resolvePostImageUrls,
  resolvePostSubmissionImages,
  reviewContent,
  reviewLocalContent,
  submissionImageInfoValidator,
  validateStreamCursor,
} from "./model";

const DEFAULT_EXPIRE_BATCH_SIZE = 50;
const MAX_EXPIRE_BATCH_SIZE = 100;
const DEFAULT_DAILY_TIPS_BATCH_SIZE = 50;
const MAX_DAILY_TIPS_BATCH_SIZE = 100;
const DEFAULT_AI_SWEEP_LIMIT = 20;
const MAX_AI_SWEEP_LIMIT = 100;
const WECHAT_TOKEN_SAFETY_MARGIN_MS = 60_000;

const clampBatchSize = (
  raw: number | undefined,
  fallback: number,
  max: number,
): number => {
  if (raw === undefined || !Number.isFinite(raw) || raw < 1) {
    return fallback;
  }

  return Math.min(Math.floor(raw), max);
};

export const listPosts = internalQuery({
  args: {
    mood: v.optional(v.string()),
    paginationOpts: paginationOptsValidator,
    viewerId: v.id("users"),
  },
  handler: async (ctx, args) => {
    validateStreamCursor(args.paginationOpts.cursor);

    const mood = normalizeOptionalMoodFilter(args.mood);
    const result = await buildViewerCommunityFeedStream(ctx, {
      mood,
      viewerId: args.viewerId,
    }).paginate(args.paginationOpts);

    const page = await Promise.all(
      result.page.map(
        async (post) =>
          await hydrateCommunityPostView(ctx, post, args.viewerId),
      ),
    );

    return {
      ...result,
      page,
    };
  },
  returns: paginationResultValidator(communityPostViewValidator),
});

export const getCommunitySummary = internalQuery({
  args: {
    limit: v.optional(v.number()),
    viewerId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await getCommunitySummaryData(ctx, args.viewerId, args.limit);
  },
  returns: communitySummaryValidator,
});

export const getPostDetail = internalQuery({
  args: {
    id: v.string(),
    viewerId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const post = await getVisibleCommunityPostOrThrow(
      ctx,
      args.id,
      args.viewerId,
    );

    return await hydrateCommunityPostView(ctx, post, args.viewerId);
  },
  returns: communityPostViewValidator,
});

export const toggleHug = internalMutation({
  args: {
    id: v.string(),
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const post = await getVisibleCommunityPostOrThrow(
      ctx,
      args.id,
      args.userId,
    );
    const existingHug = await ctx.db
      .query("communityPostHugs")
      .withIndex("by_post_id_and_user_id", (q) =>
        q.eq("postId", post._id).eq("userId", args.userId),
      )
      .unique();

    if (existingHug !== null) {
      await ctx.db.delete("communityPostHugs", existingHug._id);
      const nextCount = Math.max(0, post.hugCount - 1);

      await ctx.db.patch("communityPosts", post._id, {
        hugCount: nextCount,
      });

      return {
        hugCount: nextCount,
        huggedByMe: false,
      };
    }

    await ctx.db.insert("communityPostHugs", {
      postId: post._id,
      userId: args.userId,
    });
    const nextCount = post.hugCount + 1;

    await ctx.db.patch("communityPosts", post._id, {
      hugCount: nextCount,
    });

    return {
      hugCount: nextCount,
      huggedByMe: true,
    };
  },
  returns: v.object({
    hugCount: v.number(),
    huggedByMe: v.boolean(),
  }),
});

export const createPost = internalMutation({
  args: {
    authorId: v.id("users"),
    content: v.string(),
    images: v.array(v.string()),
    milestoneText: v.optional(v.string()),
    mood: v.optional(v.string()),
    now: v.optional(v.number()),
    petBreed: v.optional(v.string()),
    petId: v.optional(v.string()),
    petName: v.optional(v.string()),
    visibility: v.optional(v.string()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ needsMachineReview: boolean; post: CommunityPostView }> => {
    const now = args.now ?? Date.now();
    const author = await ctx.db.get("users", args.authorId);

    if (!author) {
      throw createAppError("NOT_FOUND", "用户不存在");
    }

    if (author.accountStatus === "DISABLED") {
      throw createAppError("FORBIDDEN", "账号已被停用，无法发布动态");
    }

    const content = args.content.trim();
    const rawImages = args.images
      .map((item) => item.trim())
      .filter((item) => item.length > 0);

    if (content.length === 0 && rawImages.length === 0) {
      throw createAppError("VALIDATION_ERROR", "动态内容和图片至少填写一项");
    }

    if (charLength(content) > MAX_COMMUNITY_CONTENT_CHARS) {
      throw createAppError("VALIDATION_ERROR", "动态内容不能超过 500 字");
    }

    if (rawImages.length > MAX_COMMUNITY_IMAGES) {
      throw createAppError("VALIDATION_ERROR", "每条动态最多 9 张图片");
    }

    const resolvedMedia = await resolveOwnedStorageIds(
      ctx,
      rawImages,
      args.authorId,
    );
    const totalImageCount =
      resolvedMedia.imageStorageIds.length + resolvedMedia.imageUrls.length;

    const policy = getModerationPolicyFromEnv();
    const machineReviewEnabled = isWeChatMachineReviewEnabled();
    const review = machineReviewEnabled
      ? reviewLocalContent(policy, content, totalImageCount)
      : reviewContent(policy, content, totalImageCount);

    if (review.action === "REJECT") {
      throw createAppError(
        "VALIDATION_ERROR",
        "内容包含平台禁止的信息，请修改后重试",
      );
    }

    const isNewUser = now - author._creationTime < COMMUNITY_NEW_USER_WINDOW_MS;
    const rateKey = `${args.authorId}:${getShanghaiDateString(now)}`;
    const rateBucket = isNewUser
      ? "communityPostNewUser"
      : "communityPostRegular";
    const rateResult = await rateLimiter.limit(ctx, rateBucket, {
      key: rateKey,
    });

    if (!rateResult.ok) {
      throw createAppError(
        "RATE_LIMITED",
        isNewUser
          ? "新用户每天最多发布 3 条动态，请明天再试"
          : "每天最多发布 10 条动态，请明天再试",
      );
    }

    let moderationStatus: Doc<"communityPosts">["moderationStatus"] = "PENDING";
    let moderationReason = review.reasons.join("；");
    let moderationRisk = review.level;

    if (!machineReviewEnabled && review.action === "APPROVE") {
      moderationStatus = "APPROVED";
      moderationReason = "";
    }

    if (machineReviewEnabled) {
      if (moderationRisk === "LOW") {
        moderationRisk = "MEDIUM";
      }

      if (moderationReason.length === 0) {
        moderationReason = "等待机器审核";
      }
    }

    const mood = normalizeMood(args.mood);
    const visibility = normalizeVisibility(args.visibility);
    const milestoneText = truncateChars(
      (args.milestoneText ?? "").trim(),
      MAX_COMMUNITY_MILESTONE_CHARS,
    );
    let petName = (args.petName ?? "").trim();
    let petBreed = (args.petBreed ?? "").trim();
    const rawPetId = (args.petId ?? "").trim();
    let petId: Id<"pets"> | null =
      rawPetId.length > 0 ? ctx.db.normalizeId("pets", rawPetId) : null;

    if (petId !== null) {
      const pet = await ctx.db.get("pets", petId);

      if (!pet || pet.ownerId !== args.authorId) {
        petId = null;
      } else if (petName.length === 0) {
        petName = pet.name;
        petBreed = pet.breed.trim().length > 0 ? pet.breed.trim() : pet.species;
      }
    }

    const postId = await ctx.db.insert("communityPosts", {
      authorId: args.authorId,
      content,
      hugCount: 0,
      imageStorageIds: resolvedMedia.imageStorageIds,
      imageUrls: resolvedMedia.imageUrls,
      milestoneText,
      moderationReason,
      moderationRisk,
      moderationStatus,
      mood,
      petBreed,
      petId,
      petName,
      reviewedAt: null,
      reviewedBy: "",
      reviewNote: "",
      riskPriority: getRiskPriority(moderationRisk),
      visibility,
    });

    if (
      !machineReviewEnabled &&
      moderationStatus === "PENDING" &&
      isZhipuAiConfigured()
    ) {
      await aiWorkpool.enqueueAction(
        ctx,
        internal.community.node.moderateMomentWithAi,
        { postId },
      );
    }

    const inserted = await getCommunityPostOrThrow(ctx, postId);
    const post = await hydrateCommunityPostView(ctx, inserted, args.authorId);

    return {
      needsMachineReview: machineReviewEnabled,
      post,
    };
  },
  returns: v.object({
    needsMachineReview: v.boolean(),
    post: communityPostViewValidator,
  }),
});

export const getPostForMachineReview = internalQuery({
  args: {
    postId: v.id("communityPosts"),
  },
  handler: async (ctx, args) => {
    const post = await ctx.db.get("communityPosts", args.postId);

    if (!post) {
      return null;
    }

    return {
      authorId: post.authorId,
      content: post.content,
      moderationStatus: post.moderationStatus,
      postId: post._id,
    };
  },
  returns: v.union(
    v.object({
      authorId: v.id("users"),
      content: v.string(),
      moderationStatus: communityModerationStatusValidator,
      postId: v.id("communityPosts"),
    }),
    v.null(),
  ),
});

export const applyMachineTextReview = internalMutation({
  args: {
    now: v.number(),
    postId: v.id("communityPosts"),
    reasons: v.optional(v.array(v.string())),
    verdict: machineVerdictValidator,
  },
  handler: async (ctx, args) => {
    const post = await getCommunityPostOrThrow(ctx, args.postId);

    if (post.moderationStatus !== "PENDING") {
      const view = await hydrateCommunityPostView(ctx, post, post.authorId);

      return {
        needsImages: false,
        post: view,
        submissionImages: [],
      };
    }

    const submissionImages = await resolvePostSubmissionImages(ctx, post);
    const policy = getModerationPolicyFromEnv();
    const local = reviewLocalContent(policy, post.content, 0);

    let nextStatus: Doc<"communityPosts">["moderationStatus"] = "PENDING";
    let nextRisk: Doc<"communityPosts">["moderationRisk"] = post.moderationRisk;
    let nextReason = "";
    let needsImages = false;

    switch (args.verdict) {
      case "PASS": {
        if (local.action === "REJECT") {
          nextStatus = "REJECTED";
          nextRisk = "HIGH";
          nextReason = local.reasons.join("；");
        } else if (local.action === "REVIEW") {
          nextStatus = "PENDING";
          nextRisk = higherRisk(nextRisk, local.level);
          nextReason = local.reasons.join("；");
        } else if (submissionImages.length > 0) {
          nextStatus = "PENDING";
          nextRisk = higherRisk(nextRisk, "MEDIUM");
          nextReason = "图片机器审核提交中";
          needsImages = true;
        } else if (policy.autoApproveText) {
          nextStatus = "APPROVED";
          nextRisk = "LOW";
          nextReason = "";
        } else {
          nextStatus = "PENDING";
          nextRisk = higherRisk(nextRisk, "MEDIUM");
          nextReason = "文字机审通过，等待人工复核";
        }
        break;
      }
      case "REVIEW":
      case "UNKNOWN": {
        nextStatus = "PENDING";
        nextRisk = higherRisk(nextRisk, "MEDIUM");
        nextReason = pickMachineReason(
          args.reasons,
          "机器审核结果不确定，转人工复核",
        );
        break;
      }
      case "RISKY": {
        nextStatus = "REJECTED";
        nextRisk = "HIGH";
        nextReason = pickMachineReason(args.reasons, "文字机器审核未通过");
        break;
      }
    }

    const patch = {
      moderationReason: nextReason,
      moderationRisk: nextRisk,
      moderationStatus: nextStatus,
      riskPriority: getRiskPriority(nextRisk),
    };

    await ctx.db.patch("communityPosts", post._id, patch);

    const view = await hydrateCommunityPostView(
      ctx,
      { ...post, ...patch },
      post.authorId,
    );

    return {
      needsImages,
      post: view,
      submissionImages: needsImages ? submissionImages : [],
    };
  },
  returns: v.object({
    needsImages: v.boolean(),
    post: communityPostViewValidator,
    submissionImages: v.array(submissionImageInfoValidator),
  }),
});

export const markMachineReviewing = internalMutation({
  args: {
    expiresAt: v.number(),
    now: v.number(),
    postId: v.id("communityPosts"),
    submissions: v.array(machineImageSubmissionValidator),
  },
  handler: async (ctx, args) => {
    const post = await getCommunityPostOrThrow(ctx, args.postId);

    if (
      args.submissions.length === 0 ||
      (post.moderationStatus !== "PENDING" &&
        post.moderationStatus !== "MACHINE_REVIEWING")
    ) {
      return await hydrateCommunityPostView(ctx, post, post.authorId);
    }

    const allowedPaths = new Set<string>([
      ...post.imageStorageIds.map(
        (storageId) => `${STORAGE_REF_PREFIX}${storageId}`,
      ),
      ...post.imageUrls
        .map((url) => url.trim())
        .filter((url) => url.length > 0),
    ]);

    const seenTraceIds = new Set<string>();
    const validatedSubmissions: {
      imagePath: string;
      storageId: Id<"_storage"> | null;
      traceId: string;
    }[] = [];

    for (const submission of args.submissions) {
      const traceId = submission.traceId.trim();
      const imagePath = submission.imagePath.trim();

      if (traceId.length === 0 || !allowedPaths.has(imagePath)) {
        throw createAppError("VALIDATION_ERROR", "图片机器审核记录无效");
      }

      if (seenTraceIds.has(traceId)) {
        throw createAppError("CONFLICT", "图片机器审核记录已存在");
      }

      const existingReview = await ctx.db
        .query("communityMediaReviews")
        .withIndex("by_trace_id", (q) => q.eq("traceId", traceId))
        .first();

      if (existingReview !== null) {
        throw createAppError("CONFLICT", "图片机器审核记录已存在");
      }

      seenTraceIds.add(traceId);
      validatedSubmissions.push({
        imagePath,
        storageId: submission.storageId,
        traceId,
      });
    }

    for (const submission of validatedSubmissions) {
      await ctx.db.insert("communityMediaReviews", {
        errcode: 0,
        errmsg: "",
        expiresAt: args.expiresAt,
        imagePath: submission.imagePath,
        label: 0,
        postId: post._id,
        status: "PENDING",
        storageId: submission.storageId,
        suggest: "",
        traceId: submission.traceId,
        updatedAt: args.now,
      });
    }

    const patch = {
      moderationReason: "图片机器审核中",
      moderationRisk: "MEDIUM" as const,
      moderationStatus: "MACHINE_REVIEWING" as const,
      riskPriority: getRiskPriority("MEDIUM"),
    };

    await ctx.db.patch("communityPosts", post._id, patch);

    return await hydrateCommunityPostView(
      ctx,
      { ...post, ...patch },
      post.authorId,
    );
  },
  returns: communityPostViewValidator,
});

export const handleMachineMediaResult = internalMutation({
  args: {
    errcode: v.number(),
    errmsg: v.string(),
    label: v.number(),
    now: v.number(),
    traceId: v.string(),
    verdict: machineVerdictValidator,
  },
  handler: async (ctx, args) => {
    const traceId = args.traceId.trim();
    const review = await ctx.db
      .query("communityMediaReviews")
      .withIndex("by_trace_id", (q) => q.eq("traceId", traceId))
      .unique();

    if (!review) {
      throw createAppError("NOT_FOUND", "图片审核记录不存在");
    }

    if (review.status === "PENDING" && args.now >= review.expiresAt) {
      await ctx.db.patch("communityMediaReviews", review._id, {
        status: "EXPIRED",
        updatedAt: args.now,
      });
      const postStatus = await reconcileMachinePost(
        ctx,
        review.postId,
        args.now,
      );

      return {
        postStatus,
        reviewStatus: "EXPIRED" as const,
      };
    }

    if (review.status !== "PENDING") {
      const postStatus = await reconcileMachinePost(
        ctx,
        review.postId,
        args.now,
      );

      return {
        postStatus,
        reviewStatus: review.status,
      };
    }

    let nextReviewStatus: Doc<"communityMediaReviews">["status"];

    switch (args.verdict) {
      case "PASS": {
        nextReviewStatus = "PASS";
        break;
      }
      case "REVIEW": {
        nextReviewStatus = "REVIEW";
        break;
      }
      case "RISKY": {
        nextReviewStatus = "RISKY";
        break;
      }
      case "UNKNOWN": {
        nextReviewStatus = "ERROR";
        break;
      }
    }

    await ctx.db.patch("communityMediaReviews", review._id, {
      errcode: args.errcode,
      errmsg: args.errmsg.trim(),
      label: args.label,
      status: nextReviewStatus,
      suggest: args.verdict,
      updatedAt: args.now,
    });

    const postStatus = await reconcileMachinePost(ctx, review.postId, args.now);

    return {
      postStatus,
      reviewStatus: nextReviewStatus,
    };
  },
  returns: v.object({
    postStatus: v.union(communityModerationStatusValidator, v.null()),
    reviewStatus: mediaReviewStatusValidator,
  }),
});

export const expireMachineReviews = internalMutation({
  args: {
    batchSize: v.optional(v.number()),
    now: v.optional(v.number()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ expiredCount: number; hasMore: boolean }> => {
    const now = args.now ?? Date.now();
    const batchSize = clampBatchSize(
      args.batchSize,
      DEFAULT_EXPIRE_BATCH_SIZE,
      MAX_EXPIRE_BATCH_SIZE,
    );
    const overdue = await ctx.db
      .query("communityMediaReviews")
      .withIndex("by_status_and_expires_at", (q) =>
        q.eq("status", "PENDING").lte("expiresAt", now),
      )
      .take(batchSize + 1);

    const hasMore = overdue.length > batchSize;
    const batch = hasMore ? overdue.slice(0, batchSize) : overdue;
    const affectedPosts = new Set<Id<"communityPosts">>();

    for (const review of batch) {
      await ctx.db.patch("communityMediaReviews", review._id, {
        status: "EXPIRED",
        updatedAt: now,
      });
      affectedPosts.add(review.postId);
    }

    for (const postId of affectedPosts) {
      await reconcileMachinePost(ctx, postId, now);
    }

    if (hasMore) {
      await ctx.scheduler.runAfter(
        0,
        internal.community.ops.expireMachineReviews,
        {
          batchSize,
        },
      );
    }

    return {
      expiredCount: batch.length,
      hasMore,
    };
  },
  returns: v.object({
    expiredCount: v.number(),
    hasMore: v.boolean(),
  }),
});

export const getCachedWeChatToken = internalQuery({
  args: {
    key: v.string(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("wechatTokens")
      .withIndex("by_key", (q) => q.eq("key", args.key))
      .unique();

    if (
      !existing ||
      existing.accessToken.length === 0 ||
      existing.expiresAt <= args.now + WECHAT_TOKEN_SAFETY_MARGIN_MS
    ) {
      return null;
    }

    return {
      accessToken: existing.accessToken,
      expiresAt: existing.expiresAt,
    };
  },
  returns: v.union(
    v.object({
      accessToken: v.string(),
      expiresAt: v.number(),
    }),
    v.null(),
  ),
});

export const upsertWeChatToken = internalMutation({
  args: {
    accessToken: v.string(),
    expiresAt: v.number(),
    key: v.string(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("wechatTokens")
      .withIndex("by_key", (q) => q.eq("key", args.key))
      .unique();

    if (existing !== null) {
      await ctx.db.patch("wechatTokens", existing._id, {
        accessToken: args.accessToken,
        expiresAt: args.expiresAt,
        updatedAt: args.now,
      });
    } else {
      await ctx.db.insert("wechatTokens", {
        accessToken: args.accessToken,
        expiresAt: args.expiresAt,
        key: args.key,
        updatedAt: args.now,
      });
    }

    return null;
  },
  returns: v.null(),
});

export const invalidateWeChatToken = internalMutation({
  args: {
    accessToken: v.string(),
    key: v.string(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("wechatTokens")
      .withIndex("by_key", (q) => q.eq("key", args.key))
      .unique();

    if (existing !== null && existing.accessToken === args.accessToken) {
      await ctx.db.delete("wechatTokens", existing._id);
    }

    return null;
  },
  returns: v.null(),
});

export const getPostForAiModeration = internalQuery({
  args: {
    postId: v.id("communityPosts"),
  },
  handler: async (ctx, args) => {
    const post = await ctx.db.get("communityPosts", args.postId);

    if (
      !post ||
      (post.moderationStatus !== "PENDING" &&
        post.moderationStatus !== "MACHINE_REVIEWING") ||
      post.reviewedBy.startsWith("ai:")
    ) {
      return null;
    }

    const imageUrls = await resolvePostImageUrls(ctx, post);

    return {
      content: post.content,
      imageUrls,
      milestoneText: post.milestoneText,
      mood: normalizeMood(post.mood),
      petName: post.petName,
      postId: post._id,
    };
  },
  returns: v.union(
    v.object({
      content: v.string(),
      imageUrls: v.array(v.string()),
      milestoneText: v.string(),
      mood: communityMoodValidator,
      petName: v.string(),
      postId: v.id("communityPosts"),
    }),
    v.null(),
  ),
});

export const applyAiModerationResult = internalMutation({
  args: {
    decision: aiModerationDecisionValidator,
    model: v.string(),
    now: v.number(),
    postId: v.id("communityPosts"),
    reason: v.string(),
    riskLevel: communityRiskLevelValidator,
    userFacingNote: v.string(),
  },
  handler: async (ctx, args) => {
    const post = await ctx.db.get("communityPosts", args.postId);

    if (
      !post ||
      post.moderationStatus === "APPROVED" ||
      post.moderationStatus === "REJECTED" ||
      post.reviewedBy.startsWith("ai:")
    ) {
      return { applied: false };
    }

    const trimmedModel = args.model.trim();
    const reviewer =
      trimmedModel.length > 0 ? `ai:${trimmedModel}` : "ai:zhipu";
    const trimmedReason = args.reason.trim();
    const riskPriority = getRiskPriority(args.riskLevel);

    switch (args.decision) {
      case "APPROVE": {
        await ctx.db.patch("communityPosts", post._id, {
          moderationReason: trimmedReason,
          moderationRisk: args.riskLevel,
          moderationStatus: "APPROVED",
          reviewedAt: args.now,
          reviewedBy: reviewer,
          reviewNote: "",
          riskPriority,
        });
        break;
      }
      case "MANUAL_REVIEW": {
        await ctx.db.patch("communityPosts", post._id, {
          moderationReason: `AI建议人工复核：${trimmedReason}`,
          moderationRisk: args.riskLevel,
          moderationStatus: "PENDING",
          reviewedAt: args.now,
          reviewedBy: reviewer,
          riskPriority,
        });
        break;
      }
      case "REJECT": {
        const note =
          args.userFacingNote.trim().length > 0
            ? args.userFacingNote.trim()
            : "内容暂不符合社区规范，请修改后重新发布";

        await ctx.db.patch("communityPosts", post._id, {
          moderationReason: trimmedReason,
          moderationRisk: args.riskLevel,
          moderationStatus: "REJECTED",
          reviewedAt: args.now,
          reviewedBy: reviewer,
          reviewNote: note,
          riskPriority,
        });
        break;
      }
    }

    return { applied: true };
  },
  returns: v.object({
    applied: v.boolean(),
  }),
});

export const enqueuePendingMomentsForAi = internalMutation({
  args: {
    limit: v.optional(v.number()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ enqueuedCount: number; skippedUnconfigured: boolean }> => {
    if (!isZhipuAiConfigured()) {
      return {
        enqueuedCount: 0,
        skippedUnconfigured: true,
      };
    }

    const limit = clampBatchSize(
      args.limit,
      DEFAULT_AI_SWEEP_LIMIT,
      MAX_AI_SWEEP_LIMIT,
    );
    let enqueuedCount = 0;

    for await (const post of buildPendingMomentsForAiStream(ctx)) {
      if (post.reviewedBy.startsWith("ai:")) {
        continue;
      }

      await aiWorkpool.enqueueAction(
        ctx,
        internal.community.node.moderateMomentWithAi,
        { postId: post._id },
      );
      enqueuedCount += 1;

      if (enqueuedCount >= limit) {
        break;
      }
    }

    return {
      enqueuedCount,
      skippedUnconfigured: false,
    };
  },
  returns: v.object({
    enqueuedCount: v.number(),
    skippedUnconfigured: v.boolean(),
  }),
});

export const upsertDailyPetTip = internalMutation({
  args: {
    humidityPct: v.number(),
    model: v.string(),
    now: v.number(),
    ownerId: v.id("users"),
    petId: v.id("pets"),
    petName: v.string(),
    species: v.string(),
    tags: v.array(v.string()),
    temperatureC: v.number(),
    tip: v.string(),
    tipDate: v.string(),
    title: v.string(),
    weather: v.string(),
  },
  handler: async (ctx, args) => {
    const tipDate = args.tipDate.trim();

    if (tipDate.length === 0) {
      throw createAppError("VALIDATION_ERROR", "tipDate 不能为空");
    }

    const existing = await ctx.db
      .query("petDailyTips")
      .withIndex("by_pet_id_and_tip_date", (q) =>
        q.eq("petId", args.petId).eq("tipDate", tipDate),
      )
      .unique();

    const fields = {
      humidityPct: args.humidityPct,
      model: args.model.trim(),
      ownerId: args.ownerId,
      petId: args.petId,
      petName: args.petName,
      species: args.species,
      tags: args.tags,
      temperatureC: args.temperatureC,
      tip: args.tip,
      tipDate,
      title: args.title,
      updatedAt: args.now,
      weather: args.weather,
    };

    if (existing !== null) {
      await ctx.db.patch("petDailyTips", existing._id, fields);

      return { tipId: existing._id };
    }

    const tipId = await ctx.db.insert("petDailyTips", fields);

    return { tipId };
  },
  returns: v.object({
    tipId: v.id("petDailyTips"),
  }),
});

export const enqueueDailyPetTips = internalMutation({
  args: {
    batchSize: v.optional(v.number()),
    cursor: v.optional(v.union(v.string(), v.null())),
    force: v.optional(v.boolean()),
    now: v.optional(v.number()),
    tipDate: v.optional(v.string()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    enqueuedCount: number;
    hasMore: boolean;
    skippedUnconfigured: boolean;
  }> => {
    if (!isZhipuAiConfigured()) {
      return {
        enqueuedCount: 0,
        hasMore: false,
        skippedUnconfigured: true,
      };
    }

    const now = args.now ?? Date.now();
    const tipDate =
      args.tipDate !== undefined && args.tipDate.trim().length > 0
        ? args.tipDate.trim()
        : getShanghaiDateString(now);
    const force = args.force ?? false;
    const batchSize = clampBatchSize(
      args.batchSize,
      DEFAULT_DAILY_TIPS_BATCH_SIZE,
      MAX_DAILY_TIPS_BATCH_SIZE,
    );

    const pageResult = await ctx.db.query("pets").paginate({
      cursor: args.cursor ?? null,
      numItems: batchSize,
    });

    const ownerCache = new Map<Id<"users">, Doc<"users"> | null>();
    const addressCache = new Map<Id<"users">, Doc<"ownerAddresses"> | null>();
    let enqueuedCount = 0;

    for (const pet of pageResult.page) {
      let owner = ownerCache.get(pet.ownerId);

      if (owner === undefined) {
        owner = await ctx.db.get("users", pet.ownerId);
        ownerCache.set(pet.ownerId, owner);
      }

      if (!owner || owner.accountStatus !== "ACTIVE") {
        continue;
      }

      if (!force) {
        const cached = await ctx.db
          .query("petDailyTips")
          .withIndex("by_pet_id_and_tip_date", (q) =>
            q.eq("petId", pet._id).eq("tipDate", tipDate),
          )
          .unique();

        if (cached !== null) {
          continue;
        }
      }

      let address = addressCache.get(pet.ownerId);

      if (address === undefined) {
        address = await ctx.db
          .query("ownerAddresses")
          .withIndex("by_owner_id", (q) => q.eq("ownerId", pet.ownerId))
          .unique();
        addressCache.set(pet.ownerId, address);
      }

      const weather = deterministicDailyWeather(address, now);

      await aiWorkpool.enqueueAction(
        ctx,
        internal.community.node.generateDailyPetTipForPet,
        {
          age: pet.age,
          breed: pet.breed,
          flags: pet.flags ?? [],
          humidityPct: weather.humidityPct,
          latitude: address?.latitude,
          longitude: address?.longitude,
          note: pet.note,
          now,
          ownerId: pet.ownerId,
          petId: pet._id,
          petName: pet.name,
          species: pet.species,
          temperatureC: weather.temperatureC,
          tipDate,
          weather: weather.weather,
        },
      );
      enqueuedCount += 1;
    }

    if (!pageResult.isDone) {
      await ctx.scheduler.runAfter(
        0,
        internal.community.ops.enqueueDailyPetTips,
        {
          batchSize,
          cursor: pageResult.continueCursor,
          force,
          tipDate,
        },
      );
    }

    return {
      enqueuedCount,
      hasMore: !pageResult.isDone,
      skippedUnconfigured: false,
    };
  },
  returns: v.object({
    enqueuedCount: v.number(),
    hasMore: v.boolean(),
    skippedUnconfigured: v.boolean(),
  }),
});
