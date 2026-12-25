import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type {
  AdminCommunityPostItem,
  BeginMachineImageReviewResult,
  CommunityModerationStatus,
  CommunityPostView,
  CommunityRiskLevel,
  CommunitySummary,
  MachineVerdict,
  PostForAiModeration,
  PostForMachineReview,
  RecordMachineMediaSubmissionResult,
  SubmissionImageInfo,
} from "./validators";

import { recordAuditLog } from "../../lib/audit";
import { CONTENT_VIOLATION_MESSAGE } from "../../lib/contentSecurity";
import { communityHugCounterKey, shardedCounter } from "../../lib/counter";
import { batchGetById } from "../../lib/db";
import { createAppError } from "../../lib/errors";
import { STORAGE_REF_PREFIX } from "../../lib/media";
import { rateLimiter } from "../../lib/rateLimit";
import { charLength, truncateChars } from "../../lib/text";
import { toIsoString } from "../../lib/time";
import { publicCommunityPostsAggregate } from "../../lib/triggers";
import {
  resolveMediaUrl,
  resolveMediaUrls,
  resolveOwnedStorageIds,
} from "../../uploads/model";
import {
  buildCommunityModerationText,
  getModerationPolicyFromEnv,
  hasWeChatCallbackConfigFromEnv,
  isAiReviewedPost,
  isWeChatMachineReviewEnabled,
  isZhipuAiConfigured,
  pickMachineReason,
  reconcileMachinePost,
  resolveNextAiReviewStatus,
  reviewContent,
  reviewLocalContent,
} from "./moderation";
import {
  COMMUNITY_NEW_USER_WINDOW_MS,
  getRiskPriority,
  higherRisk,
  MACHINE_MEDIA_REVIEW_TTL_MS,
  MAX_COMMUNITY_CONTENT_CHARS,
  MAX_COMMUNITY_IMAGES,
  MAX_COMMUNITY_MILESTONE_CHARS,
  MAX_COMMUNITY_PET_LABEL_CHARS,
  normalizeMood,
  normalizeVisibility,
  validatePostRejectReason,
} from "./validators";

const DEFAULT_SUMMARY_LIMIT = 3;
const HTTP_URL_PATTERN = /^https?:\/\/\S+$/i;
const MAX_SUMMARY_LIMIT = 20;

const resolveAuthorAvatarMap = async (
  ctx: MutationCtx | QueryCtx,
  authorsById: ReadonlyMap<Id<"users">, Doc<"users">>,
): Promise<Map<Id<"users">, string>> => {
  const entries = await Promise.all(
    [...authorsById.entries()].map(async ([authorId, author]) => {
      const avatarUrl = await resolveMediaUrl(
        ctx,
        author.avatarStorageId,
        author.avatarUrl,
      );

      return [authorId, avatarUrl] as const;
    }),
  );

  return new Map(entries);
};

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
  prefetchedAuthor?: Doc<"users"> | null,
  options?: {
    authorAvatarUrl?: string;
    hugCount?: number;
  },
): Promise<AdminCommunityPostItem> => {
  const [author, resolvedImageUrls, hugCount] = await Promise.all([
    prefetchedAuthor !== undefined
      ? Promise.resolve(prefetchedAuthor)
      : ctx.db.get("users", post.authorId),
    resolveMediaUrls(ctx, post.imageStorageIds, post.imageUrls),
    options?.hugCount !== undefined
      ? Promise.resolve(options.hugCount)
      : resolveCommunityPostHugCount(ctx, post),
  ]);
  const avatarUrl =
    options?.authorAvatarUrl !== undefined
      ? options.authorAvatarUrl
      : await resolveMediaUrl(ctx, author?.avatarStorageId, author?.avatarUrl);

  return {
    _creationTime: post._creationTime,
    _id: post._id,
    authorAvatarUrl: avatarUrl.length > 0 ? avatarUrl : null,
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

export const hydrateCommunityPosts = async (
  ctx: MutationCtx | QueryCtx,
  posts: readonly Doc<"communityPosts">[],
): Promise<AdminCommunityPostItem[]> => {
  const authorsById = await batchGetById(
    ctx.db,
    "users",
    posts.map((post) => post.authorId),
  );
  const avatarByAuthorId = await resolveAuthorAvatarMap(ctx, authorsById);

  return await Promise.all(
    posts.map(
      async (post) =>
        await hydrateCommunityPost(
          ctx,
          post,
          authorsById.get(post.authorId) ?? null,
          {
            authorAvatarUrl: avatarByAuthorId.get(post.authorId) ?? "",
          },
        ),
    ),
  );
};

export const hydrateCommunityPostView = async (
  ctx: MutationCtx | QueryCtx,
  post: Doc<"communityPosts">,
  viewerId: Id<"users">,
  prefetchedAuthor?: Doc<"users"> | null,
  options?: {
    authorAvatarUrl?: string;
    hugCount?: number;
    huggedByMe?: boolean;
  },
): Promise<CommunityPostView> => {
  const [author, images, huggedByMe, hugCount] = await Promise.all([
    prefetchedAuthor !== undefined
      ? Promise.resolve(prefetchedAuthor)
      : ctx.db.get("users", post.authorId),
    resolveMediaUrls(ctx, post.imageStorageIds, post.imageUrls),
    options?.huggedByMe !== undefined
      ? Promise.resolve(options.huggedByMe)
      : ctx.db
          .query("communityPostHugs")
          .withIndex("by_post_id_and_user_id", (q) =>
            q.eq("postId", post._id).eq("userId", viewerId),
          )
          .unique()
          .then((hug) => hug !== null),
    options?.hugCount !== undefined
      ? Promise.resolve(options.hugCount)
      : resolveCommunityPostHugCount(ctx, post),
  ]);
  const avatar =
    options?.authorAvatarUrl !== undefined
      ? options.authorAvatarUrl
      : await resolveMediaUrl(ctx, author?.avatarStorageId, author?.avatarUrl);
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
    huggedByMe,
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

export const hydrateCommunityPostViews = async (
  ctx: MutationCtx | QueryCtx,
  posts: readonly Doc<"communityPosts">[],
  viewerId: Id<"users">,
): Promise<CommunityPostView[]> => {
  const authorsById = await batchGetById(
    ctx.db,
    "users",
    posts.map((post) => post.authorId),
  );
  const avatarByAuthorId = await resolveAuthorAvatarMap(ctx, authorsById);

  return await Promise.all(
    posts.map(
      async (post) =>
        await hydrateCommunityPostView(
          ctx,
          post,
          viewerId,
          authorsById.get(post.authorId) ?? null,
          {
            authorAvatarUrl: avatarByAuthorId.get(post.authorId) ?? "",
          },
        ),
    ),
  );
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

  const latest = await hydrateCommunityPostViews(ctx, latestDocs, viewerId);

  return { latest, total };
};

export const getPostForMachineReviewQuery = async (
  ctx: QueryCtx,
  postId: Id<"communityPosts">,
): Promise<null | PostForMachineReview> => {
  const post = await ctx.db.get("communityPosts", postId);

  if (!post || post.visibility !== "PUBLIC") {
    return null;
  }

  return {
    authorId: post.authorId,
    content: buildCommunityModerationText(post),
    moderationStatus: post.moderationStatus,
    postId: post._id,
  };
};

export const getPostForAiModerationQuery = async (
  ctx: QueryCtx,
  postId: Id<"communityPosts">,
): Promise<null | PostForAiModeration> => {
  const post = await ctx.db.get("communityPosts", postId);

  if (
    !post ||
    post.visibility !== "PUBLIC" ||
    post.moderationStatus !== "PENDING" ||
    isAiReviewedPost(post)
  ) {
    return null;
  }

  const imageUrls = await resolveMediaUrls(
    ctx,
    post.imageStorageIds,
    post.imageUrls,
  );

  return {
    content: post.content,
    imageUrls,
    milestoneText: post.milestoneText,
    mood: normalizeMood(post.mood),
    petBreed: post.petBreed,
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
  authorOpenId: string;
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

  petName = truncateChars(petName.trim(), MAX_COMMUNITY_PET_LABEL_CHARS);
  petBreed = truncateChars(petBreed.trim(), MAX_COMMUNITY_PET_LABEL_CHARS);

  const mood = normalizeMood(args.mood);
  const visibility = normalizeVisibility(args.visibility);
  const policy = getModerationPolicyFromEnv();
  const machineReviewEnabled =
    visibility === "PUBLIC" && isWeChatMachineReviewEnabled();
  const moderationText = buildCommunityModerationText({
    content,
    milestoneText,
    petBreed,
    petName,
  });
  const review =
    visibility === "PRIVATE" || machineReviewEnabled
      ? reviewLocalContent(policy, moderationText, totalImageCount)
      : reviewContent(policy, moderationText, totalImageCount);

  if (review.action === "REJECT") {
    throw createAppError("VALIDATION_ERROR", CONTENT_VIOLATION_MESSAGE);
  }

  const isNewUser = now - author._creationTime < COMMUNITY_NEW_USER_WINDOW_MS;
  const rateBucket = isNewUser
    ? "communityPostNewUser"
    : "communityPostRegular";
  const rateResult = await rateLimiter.limit(ctx, rateBucket, {
    key: args.authorId,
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

  const needsAiModeration =
    !machineReviewEnabled &&
    moderationStatus === "PENDING" &&
    isZhipuAiConfigured();

  const initialAiReviewStatus =
    moderationStatus === "APPROVED" || machineReviewEnabled
      ? "SKIPPED"
      : needsAiModeration
        ? "QUEUED"
        : "PENDING";

  const postId = await ctx.db.insert("communityPosts", {
    aiReviewStatus: initialAiReviewStatus,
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

  const inserted = await getCommunityPostOrThrow(ctx, postId);
  const post = await hydrateCommunityPostView(
    ctx,
    inserted,
    args.authorId,
    author,
    {
      hugCount: 0,
      huggedByMe: false,
    },
  );

  return {
    authorOpenId: author.openId,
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
    const view = await hydrateCommunityPostView(
      ctx,
      post,
      post.authorId,
      undefined,
      {
        hugCount: post.hugCount,
        huggedByMe: false,
      },
    );

    return {
      needsImages: false,
      post: view,
      submissionImages: [],
    };
  }

  const submissionImages = await resolvePostSubmissionImages(ctx, post);
  const policy = getModerationPolicyFromEnv();
  const local = reviewLocalContent(
    policy,
    buildCommunityModerationText(post),
    0,
  );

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

  const isMachineDecision =
    nextStatus === "APPROVED" || nextStatus === "REJECTED";
  const nextAiReviewStatus = needsImages
    ? "SKIPPED"
    : resolveNextAiReviewStatus(post, nextStatus);
  const patch = {
    aiReviewStatus: nextAiReviewStatus,
    moderationReason: nextReason,
    moderationRisk: nextRisk,
    moderationStatus: nextStatus,
    reviewedAt: isMachineDecision ? args.now : post.reviewedAt,
    reviewedBy: isMachineDecision ? "machine" : post.reviewedBy,
    riskPriority: getRiskPriority(nextRisk),
  };

  await ctx.db.patch("communityPosts", post._id, patch);

  const view = await hydrateCommunityPostView(
    ctx,
    { ...post, ...patch },
    post.authorId,
    undefined,
    {
      hugCount: post.hugCount,
      huggedByMe: false,
    },
  );

  return {
    needsImages,
    post: view,
    submissionImages: needsImages ? submissionImages : [],
  };
};

export const beginMachineImageReviewTx = async (
  ctx: MutationCtx,
  args: {
    now: number;
    postId: Id<"communityPosts">;
  },
): Promise<BeginMachineImageReviewResult> => {
  const post = await getCommunityPostOrThrow(ctx, args.postId);

  if (post.moderationStatus !== "PENDING") {
    return {
      expiresAt: args.now,
      ready: false,
      status: post.moderationStatus,
      submissionImages: [],
    };
  }

  const submissionImages = await resolvePostSubmissionImages(ctx, post);

  if (submissionImages.length === 0) {
    return {
      expiresAt: args.now,
      ready: false,
      status: post.moderationStatus,
      submissionImages: [],
    };
  }

  const fallback = async (
    reason: string,
  ): Promise<BeginMachineImageReviewResult> => {
    const nextRisk = higherRisk(post.moderationRisk, "MEDIUM");

    await ctx.db.patch("communityPosts", post._id, {
      aiReviewStatus: resolveNextAiReviewStatus(post, "PENDING"),
      moderationReason: reason,
      moderationRisk: nextRisk,
      moderationStatus: "PENDING",
      riskPriority: getRiskPriority(nextRisk),
    });

    return {
      expiresAt: args.now,
      ready: false,
      status: "PENDING",
      submissionImages: [],
    };
  };

  if (!hasWeChatCallbackConfigFromEnv()) {
    return await fallback("图片机器审核未配置回调验签，转人工复核");
  }

  if (
    submissionImages.some((item) => !HTTP_URL_PATTERN.test(item.url.trim()))
  ) {
    return await fallback("图片机器审核未配置公网访问地址，转人工复核");
  }

  await ctx.db.patch("communityPosts", post._id, {
    aiReviewStatus: resolveNextAiReviewStatus(post, "MACHINE_REVIEWING"),
    moderationReason: "图片机器审核中",
    moderationRisk: "MEDIUM",
    moderationStatus: "MACHINE_REVIEWING",
    riskPriority: getRiskPriority("MEDIUM"),
  });

  return {
    expiresAt: args.now + MACHINE_MEDIA_REVIEW_TTL_MS,
    ready: true,
    status: "MACHINE_REVIEWING",
    submissionImages,
  };
};

export const recordMachineMediaSubmissionTx = async (
  ctx: MutationCtx,
  args: {
    expiresAt: number;
    imagePath: string;
    now: number;
    postId: Id<"communityPosts">;
    storageId: Id<"_storage"> | null;
    traceId: string;
  },
): Promise<RecordMachineMediaSubmissionResult> => {
  const post = await ctx.db.get("communityPosts", args.postId);

  if (post === null) {
    return { postStatus: null, recorded: false };
  }

  const traceId = args.traceId.trim();
  const imagePath = args.imagePath.trim();
  const allowedPaths = new Set<string>([
    ...post.imageStorageIds.map(
      (storageId) => `${STORAGE_REF_PREFIX}${storageId}`,
    ),
    ...post.imageUrls.map((url) => url.trim()).filter((url) => url.length > 0),
  ]);

  if (traceId.length === 0 || !allowedPaths.has(imagePath)) {
    throw createAppError("VALIDATION_ERROR", "图片机器审核记录无效");
  }

  const existingReview = await ctx.db
    .query("communityMediaReviews")
    .withIndex("by_trace_id", (q) => q.eq("traceId", traceId))
    .first();

  if (existingReview !== null) {
    return { postStatus: post.moderationStatus, recorded: false };
  }

  await ctx.db.insert("communityMediaReviews", {
    errcode: 0,
    errmsg: "",
    expiresAt: args.expiresAt,
    imagePath,
    label: 0,
    postId: post._id,
    status: "PENDING",
    storageId: args.storageId,
    suggest: "",
    traceId,
    updatedAt: args.now,
  });

  if (post.moderationStatus === "PENDING") {
    await ctx.db.patch("communityPosts", post._id, {
      aiReviewStatus: resolveNextAiReviewStatus(post, "MACHINE_REVIEWING"),
      moderationReason: "图片机器审核中",
      moderationRisk: "MEDIUM",
      moderationStatus: "MACHINE_REVIEWING",
      riskPriority: getRiskPriority("MEDIUM"),
    });
  }

  const postStatus = await reconcileMachinePost(ctx, post._id, args.now);

  return { postStatus, recorded: true };
};

export const failMachineImageReviewTx = async (
  ctx: MutationCtx,
  args: {
    postId: Id<"communityPosts">;
    reason: string;
  },
): Promise<CommunityModerationStatus | null> => {
  const post = await ctx.db.get("communityPosts", args.postId);

  if (post === null) {
    return null;
  }

  if (
    post.moderationStatus !== "PENDING" &&
    post.moderationStatus !== "MACHINE_REVIEWING"
  ) {
    return post.moderationStatus;
  }

  const nextRisk = higherRisk(post.moderationRisk, "MEDIUM");

  await ctx.db.patch("communityPosts", post._id, {
    aiReviewStatus: resolveNextAiReviewStatus(post, "PENDING"),
    moderationReason: args.reason,
    moderationRisk: nextRisk,
    moderationStatus: "PENDING",
    riskPriority: getRiskPriority(nextRisk),
  });

  return "PENDING";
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
    return await hydrateCommunityPostView(ctx, post, post.authorId, undefined, {
      hugCount: post.hugCount,
      huggedByMe: false,
    });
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
    undefined,
    {
      hugCount: post.hugCount,
      huggedByMe: false,
    },
  );
};

export const reviewCommunityPostAdminTx = async (
  ctx: MutationCtx,
  args:
    | {
        action: "APPROVE";
        actor: string;
        id: Id<"communityPosts">;
        now: number;
      }
    | {
        action: "REJECT";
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

  const isApprove = args.action === "APPROVE";
  const nextStatus = isApprove ? "APPROVED" : "REJECTED";
  const reviewNote = isApprove ? "" : validatePostRejectReason(args.reason);

  if (
    existing.moderationStatus === nextStatus &&
    existing.reviewNote === reviewNote
  ) {
    return await hydrateCommunityPost(ctx, existing, undefined, {
      hugCount: existing.hugCount,
    });
  }

  const patch = {
    aiReviewStatus: resolveNextAiReviewStatus(existing, nextStatus),
    moderationStatus: nextStatus,
    reviewedAt: args.now,
    reviewedBy: args.actor,
    reviewNote,
  } as const;

  await ctx.db.patch("communityPosts", existing._id, patch);

  await recordAuditLog(ctx, {
    action: isApprove ? "COMMUNITY_POST_APPROVED" : "COMMUNITY_POST_REJECTED",
    actor: args.actor,
    detail: isApprove ? "人工审核通过动态" : reviewNote,
    resourceId: existing._id,
    resourceType: "community_post",
  });

  return await hydrateCommunityPost(
    ctx,
    {
      ...existing,
      ...patch,
    },
    undefined,
    {
      hugCount: existing.hugCount,
    },
  );
};
