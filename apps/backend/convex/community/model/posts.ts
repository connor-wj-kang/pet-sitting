import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type {
  AdminCommunityPostItem,
  CommunityModerationStatus,
  CommunityMood,
  CommunityPostView,
  CommunityRiskLevel,
  CommunitySummary,
  MachineVerdict,
  SubmissionImageInfo,
} from "./validators";

import { recordAuditLog } from "../../lib/audit";
import { communityHugCounterKey, shardedCounter } from "../../lib/counter";
import { createAppError } from "../../lib/errors";
import { STORAGE_REF_PREFIX } from "../../lib/media";
import { rateLimiter } from "../../lib/rateLimit";
import { charLength, truncateChars } from "../../lib/text";
import { getShanghaiDateString, toIsoString } from "../../lib/time";
import { publicCommunityPostsAggregate } from "../../lib/triggers";
import { resolveOwnedStorageIds } from "../../uploads/model";
import {
  getModerationPolicyFromEnv,
  isAiReviewedPost,
  isWeChatMachineReviewEnabled,
  isZhipuAiConfigured,
  pickMachineReason,
  resolveNextAiReviewStatus,
  reviewContent,
  reviewLocalContent,
} from "./moderation";
import {
  COMMUNITY_NEW_USER_WINDOW_MS,
  getRiskPriority,
  higherRisk,
  MAX_COMMUNITY_CONTENT_CHARS,
  MAX_COMMUNITY_IMAGES,
  MAX_COMMUNITY_MILESTONE_CHARS,
  normalizeMood,
  normalizeVisibility,
  validatePostRejectReason,
} from "./validators";

const DEFAULT_SUMMARY_LIMIT = 3;
const MAX_SUMMARY_LIMIT = 20;

export const resolveCommunityPostHugCount = async (
  ctx: Pick<QueryCtx, "runQuery">,
  post: Pick<Doc<"communityPosts">, "_id" | "hugCount">,
): Promise<number> => {
  const delta = await shardedCounter.count(
    ctx,
    communityHugCounterKey(post._id),
  );

  return Math.max(0, post.hugCount + delta);
};

export const getPostHugCountQuery = async (
  ctx: QueryCtx,
  postId: Id<"communityPosts">,
): Promise<number> => {
  const post = await ctx.db.get("communityPosts", postId);

  if (!post) {
    return 0;
  }

  return await resolveCommunityPostHugCount(ctx, post);
};

export const getCommunityPostOrThrow = async (
  ctx: MutationCtx | QueryCtx,
  id: Id<"communityPosts">,
): Promise<Doc<"communityPosts">> => {
  const existing = await ctx.db.get("communityPosts", id);

  if (!existing) {
    throw createAppError("NOT_FOUND", "动态不存在");
  }

  return existing;
};

export const getVisibleCommunityPostOrThrow = async (
  ctx: MutationCtx | QueryCtx,
  rawId: string,
  viewerId: Id<"users">,
): Promise<Doc<"communityPosts">> => {
  const trimmed = rawId.trim();

  if (trimmed.length === 0) {
    throw createAppError("VALIDATION_ERROR", "时光卡 ID 无效");
  }

  const normalizedId = ctx.db.normalizeId("communityPosts", trimmed);

  if (normalizedId === null) {
    throw createAppError("NOT_FOUND", "这张时光卡不存在");
  }

  const existing = await ctx.db.get("communityPosts", normalizedId);

  if (!existing) {
    throw createAppError("NOT_FOUND", "这张时光卡不存在");
  }

  const isMine = existing.authorId === viewerId;
  const visibility = normalizeVisibility(existing.visibility);

  if (
    !isMine &&
    (existing.moderationStatus !== "APPROVED" || visibility !== "PUBLIC")
  ) {
    throw createAppError("NOT_FOUND", "这张时光卡未公开");
  }

  return existing;
};

const resolveAuthorAvatarUrl = async (
  ctx: MutationCtx | QueryCtx,
  author: Doc<"users"> | null,
): Promise<null | string> => {
  if (!author) {
    return null;
  }

  if (author.avatarStorageId !== null) {
    const storageUrl = await ctx.storage.getUrl(author.avatarStorageId);

    if (storageUrl !== null) {
      return storageUrl;
    }
  }

  const trimmedUrl = author.avatarUrl.trim();

  return trimmedUrl.length > 0 ? trimmedUrl : null;
};

export const resolvePostImageUrls = async (
  ctx: MutationCtx | QueryCtx,
  post: Doc<"communityPosts">,
): Promise<string[]> => {
  const storageUrls = await Promise.all(
    post.imageStorageIds.map(
      async (storageId) => await ctx.storage.getUrl(storageId),
    ),
  );
  const seen = new Set<string>();
  const resolved: string[] = [];

  for (const url of storageUrls) {
    if (url !== null && url.length > 0 && !seen.has(url)) {
      seen.add(url);
      resolved.push(url);
    }
  }

  for (const rawUrl of post.imageUrls) {
    const trimmed = rawUrl.trim();

    if (trimmed.length > 0 && !seen.has(trimmed)) {
      seen.add(trimmed);
      resolved.push(trimmed);
    }
  }

  return resolved;
};

export const resolvePostSubmissionImages = async (
  ctx: MutationCtx | QueryCtx,
  post: Doc<"communityPosts">,
): Promise<SubmissionImageInfo[]> => {
  const storageEntries = await Promise.all(
    post.imageStorageIds.map(async (storageId) => {
      const url = (await ctx.storage.getUrl(storageId)) ?? "";

      return {
        imagePath: `${STORAGE_REF_PREFIX}${storageId}`,
        storageId,
        url,
      };
    }),
  );
  const urlEntries: SubmissionImageInfo[] = [];

  for (const rawUrl of post.imageUrls) {
    const trimmed = rawUrl.trim();

    if (trimmed.length > 0) {
      urlEntries.push({
        imagePath: trimmed,
        storageId: null,
        url: trimmed,
      });
    }
  }

  return [...storageEntries, ...urlEntries];
};

export const hydrateCommunityPost = async (
  ctx: MutationCtx | QueryCtx,
  post: Doc<"communityPosts">,
): Promise<AdminCommunityPostItem> => {
  const [author, resolvedImageUrls, hugCount] = await Promise.all([
    ctx.db.get("users", post.authorId),
    resolvePostImageUrls(ctx, post),
    resolveCommunityPostHugCount(ctx, post),
  ]);
  const authorAvatarUrl = await resolveAuthorAvatarUrl(ctx, author);

  return {
    _creationTime: post._creationTime,
    _id: post._id,
    authorAvatarUrl,
    authorId: post.authorId,
    authorName: author?.name ?? "",
    content: post.content,
    hugCount,
    milestoneText: post.milestoneText,
    moderationReason: post.moderationReason,
    moderationRisk: post.moderationRisk,
    moderationStatus: post.moderationStatus,
    mood: post.mood,
    petBreed: post.petBreed,
    petName: post.petName,
    resolvedImageUrls,
    reviewedAt: post.reviewedAt,
    reviewedBy: post.reviewedBy,
    reviewNote: post.reviewNote,
    riskPriority: post.riskPriority,
    visibility: post.visibility,
  };
};

export const hydrateCommunityPostView = async (
  ctx: MutationCtx | QueryCtx,
  post: Doc<"communityPosts">,
  viewerId: Id<"users">,
): Promise<CommunityPostView> => {
  const [author, images, hug, hugCount] = await Promise.all([
    ctx.db.get("users", post.authorId),
    resolvePostImageUrls(ctx, post),
    ctx.db
      .query("communityPostHugs")
      .withIndex("by_post_id_and_user_id", (q) =>
        q.eq("postId", post._id).eq("userId", viewerId),
      )
      .unique(),
    resolveCommunityPostHugCount(ctx, post),
  ]);
  const avatar = (await resolveAuthorAvatarUrl(ctx, author)) ?? "";
  const mine = post.authorId === viewerId;
  const exposeModeration = mine && post.moderationStatus !== "APPROVED";

  const view: CommunityPostView = {
    author: {
      avatar,
      id: post.authorId,
      name: author?.name ?? "",
      ownerVerified: author?.ownerVerified ?? false,
      studentVerified: author?.studentVerified ?? false,
    },
    content: post.content,
    createdAt: toIsoString(post._creationTime),
    hugCount,
    huggedByMe: hug !== null,
    id: post._id,
    images,
    mine,
    moderationStatus: post.moderationStatus,
    mood: normalizeMood(post.mood),
    visibility: normalizeVisibility(post.visibility),
  };

  if (post.petId !== undefined && post.petId !== null) {
    view.petId = post.petId;
  }

  if (post.petName.length > 0) {
    view.petName = post.petName;
  }

  if (post.petBreed.length > 0) {
    view.petBreed = post.petBreed;
  }

  if (post.milestoneText.length > 0) {
    view.milestoneText = post.milestoneText;
  }

  if (exposeModeration) {
    if (post.moderationReason.length > 0) {
      view.moderationReason = post.moderationReason;
    }

    view.riskLevel = post.moderationRisk;

    if (post.reviewNote.length > 0) {
      view.reviewNote = post.reviewNote;
    }

    if (post.reviewedAt !== null) {
      view.reviewedAt = toIsoString(post.reviewedAt);
    }
  }

  return view;
};

export const getCommunitySummaryData = async (
  ctx: QueryCtx,
  viewerId: Id<"users">,
  rawLimit?: number,
): Promise<CommunitySummary> => {
  const limit =
    rawLimit !== undefined && rawLimit > 0 && rawLimit <= MAX_SUMMARY_LIMIT
      ? Math.floor(rawLimit)
      : DEFAULT_SUMMARY_LIMIT;

  const [total, latestDocs] = await Promise.all([
    publicCommunityPostsAggregate.count(ctx, {
      namespace: "PUBLIC:APPROVED",
    }),
    ctx.db
      .query("communityPosts")
      .withIndex("by_visibility_and_moderation_status", (q) =>
        q.eq("visibility", "PUBLIC").eq("moderationStatus", "APPROVED"),
      )
      .order("desc")
      .take(limit),
  ]);

  const latest = await Promise.all(
    latestDocs.map(
      async (post) => await hydrateCommunityPostView(ctx, post, viewerId),
    ),
  );

  return { latest, total };
};

export const getPostForMachineReviewQuery = async (
  ctx: QueryCtx,
  postId: Id<"communityPosts">,
): Promise<null | {
  authorId: Id<"users">;
  content: string;
  moderationStatus: CommunityModerationStatus;
  postId: Id<"communityPosts">;
}> => {
  const post = await ctx.db.get("communityPosts", postId);

  if (!post || post.visibility !== "PUBLIC") {
    return null;
  }

  return {
    authorId: post.authorId,
    content: post.content,
    moderationStatus: post.moderationStatus,
    postId: post._id,
  };
};

export const getPostForAiModerationQuery = async (
  ctx: QueryCtx,
  postId: Id<"communityPosts">,
): Promise<null | {
  content: string;
  imageUrls: string[];
  milestoneText: string;
  mood: CommunityMood;
  petName: string;
  postId: Id<"communityPosts">;
}> => {
  const post = await ctx.db.get("communityPosts", postId);

  if (
    !post ||
    post.visibility !== "PUBLIC" ||
    post.moderationStatus !== "PENDING" ||
    isAiReviewedPost(post)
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
};

export const toggleHugTx = async (
  ctx: MutationCtx,
  args: {
    id: string;
    userId: Id<"users">;
  },
): Promise<{ huggedByMe: boolean; postId: Id<"communityPosts"> }> => {
  const post = await getVisibleCommunityPostOrThrow(ctx, args.id, args.userId);
  const existingHug = await ctx.db
    .query("communityPostHugs")
    .withIndex("by_post_id_and_user_id", (q) =>
      q.eq("postId", post._id).eq("userId", args.userId),
    )
    .unique();
  const counterKey = communityHugCounterKey(post._id);

  if (existingHug !== null) {
    await ctx.db.delete("communityPostHugs", existingHug._id);
    await shardedCounter.dec(ctx, counterKey);

    return {
      huggedByMe: false,
      postId: post._id,
    };
  }

  await ctx.db.insert("communityPostHugs", {
    postId: post._id,
    userId: args.userId,
  });
  await shardedCounter.inc(ctx, counterKey);

  return {
    huggedByMe: true,
    postId: post._id,
  };
};

export const createPostTx = async (
  ctx: MutationCtx,
  args: {
    authorId: Id<"users">;
    content: string;
    images: string[];
    milestoneText?: string;
    mood?: string;
    now: number;
    petBreed?: string;
    petId?: string;
    petName?: string;
    visibility?: string;
  },
): Promise<{
  needsAiModeration: boolean;
  needsMachineReview: boolean;
  post: CommunityPostView;
}> => {
  const { now } = args;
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

  const mood = normalizeMood(args.mood);
  const visibility = normalizeVisibility(args.visibility);
  const policy = getModerationPolicyFromEnv();
  const machineReviewEnabled =
    visibility === "PUBLIC" && isWeChatMachineReviewEnabled();
  const review =
    visibility === "PRIVATE" || machineReviewEnabled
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

  let moderationStatus: CommunityModerationStatus = "PENDING";
  let moderationReason = review.reasons.join("；");
  let moderationRisk = review.level;

  if (visibility === "PRIVATE") {
    moderationStatus = "APPROVED";
    moderationReason = "";
    moderationRisk = "LOW";
  } else if (!machineReviewEnabled && review.action === "APPROVE") {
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
    aiReviewStatus: moderationStatus === "APPROVED" ? "SKIPPED" : "PENDING",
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

  const needsAiModeration =
    !machineReviewEnabled &&
    moderationStatus === "PENDING" &&
    isZhipuAiConfigured();

  const inserted = await getCommunityPostOrThrow(ctx, postId);
  const post = await hydrateCommunityPostView(ctx, inserted, args.authorId);

  return {
    needsAiModeration,
    needsMachineReview: machineReviewEnabled,
    post,
  };
};

export const applyMachineTextReviewTx = async (
  ctx: MutationCtx,
  args: {
    now: number;
    postId: Id<"communityPosts">;
    reasons?: string[];
    verdict: MachineVerdict;
  },
): Promise<{
  needsImages: boolean;
  post: CommunityPostView;
  submissionImages: SubmissionImageInfo[];
}> => {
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

  let nextStatus: CommunityModerationStatus = "PENDING";
  let nextRisk: CommunityRiskLevel = post.moderationRisk;
  let nextReason = "";
  let needsImages = false;

  switch (args.verdict) {
    case "PASS": {
      if (local.action === "REJECT") {
        nextStatus = "REJECTED";
        nextRisk = "HIGH";
        nextReason = local.reasons.join("；");
      } else if (submissionImages.length > 0) {
        nextStatus = "PENDING";
        nextRisk =
          local.action === "REVIEW"
            ? higherRisk(nextRisk, local.level)
            : higherRisk(nextRisk, "MEDIUM");
        nextReason =
          local.action === "REVIEW"
            ? `${local.reasons.join("；")}；图片机器审核提交中`
            : "图片机器审核提交中";
        needsImages = true;
      } else if (local.action === "REVIEW") {
        nextStatus = "PENDING";
        nextRisk = higherRisk(nextRisk, local.level);
        nextReason = local.reasons.join("；");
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
    aiReviewStatus: resolveNextAiReviewStatus(post, nextStatus),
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
};

export const markMachineReviewingTx = async (
  ctx: MutationCtx,
  args: {
    expiresAt: number;
    now: number;
    postId: Id<"communityPosts">;
    submissions: {
      imagePath: string;
      storageId: Id<"_storage"> | null;
      traceId: string;
    }[];
  },
): Promise<CommunityPostView> => {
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
    ...post.imageUrls.map((url) => url.trim()).filter((url) => url.length > 0),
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
    aiReviewStatus: resolveNextAiReviewStatus(post, "MACHINE_REVIEWING"),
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
};

export const approveCommunityPostAdminTx = async (
  ctx: MutationCtx,
  args: {
    actor: string;
    id: Id<"communityPosts">;
    now: number;
  },
): Promise<AdminCommunityPostItem> => {
  const existing = await getCommunityPostOrThrow(ctx, args.id);

  if (existing.moderationStatus === "MACHINE_REVIEWING") {
    throw createAppError("CONFLICT", "动态正在机审中，请等待机审完成");
  }

  const patch = {
    aiReviewStatus: resolveNextAiReviewStatus(existing, "APPROVED"),
    moderationStatus: "APPROVED" as const,
    reviewedAt: args.now,
    reviewedBy: args.actor,
    reviewNote: "",
  };

  await ctx.db.patch("communityPosts", existing._id, patch);

  await recordAuditLog(ctx, {
    action: "COMMUNITY_POST_APPROVED",
    actor: args.actor,
    detail: "人工审核通过动态",
    resourceId: existing._id,
    resourceType: "community_post",
  });

  return await hydrateCommunityPost(ctx, {
    ...existing,
    ...patch,
  });
};

export const rejectCommunityPostAdminTx = async (
  ctx: MutationCtx,
  args: {
    actor: string;
    id: Id<"communityPosts">;
    now: number;
    reason: string;
  },
): Promise<AdminCommunityPostItem> => {
  const existing = await getCommunityPostOrThrow(ctx, args.id);

  if (existing.moderationStatus === "MACHINE_REVIEWING") {
    throw createAppError("CONFLICT", "动态正在机审中，请等待机审完成");
  }

  const reason = validatePostRejectReason(args.reason);
  const patch = {
    aiReviewStatus: resolveNextAiReviewStatus(existing, "REJECTED"),
    moderationStatus: "REJECTED" as const,
    reviewedAt: args.now,
    reviewedBy: args.actor,
    reviewNote: reason,
  };

  await ctx.db.patch("communityPosts", existing._id, patch);

  await recordAuditLog(ctx, {
    action: "COMMUNITY_POST_REJECTED",
    actor: args.actor,
    detail: reason,
    resourceId: existing._id,
    resourceType: "community_post",
  });

  return await hydrateCommunityPost(ctx, {
    ...existing,
    ...patch,
  });
};
