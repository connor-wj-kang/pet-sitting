import type { QueryStream } from "convex-helpers/server/stream";
import type { Infer } from "convex/values";

import { mergedStream, stream } from "convex-helpers/server/stream";
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

import { createAppError } from "../lib/errors";
import { charLength } from "../lib/text";
import {
  communityModerationStatusValidator,
  communityRiskLevelValidator,
  communityVisibilityValidator,
} from "../lib/validators";
import schema from "../schema";

type CommunityModerationStatus = Doc<"communityPosts">["moderationStatus"];

type CommunityPostListFilters = {
  status?: CommunityModerationStatus;
};

type CommunityRiskLevel = Doc<"communityPosts">["moderationRisk"];

const MAX_POST_REJECT_REASON_CHARS = 200;

export const RISK_PRIORITY: Record<CommunityRiskLevel, number> = {
  HIGH: 0,
  LOW: 2,
  MEDIUM: 1,
};

export const getRiskPriority = (risk: CommunityRiskLevel): number => {
  return RISK_PRIORITY[risk];
};

export const adminCommunityPostItemValidator = v.object({
  _creationTime: v.number(),
  _id: v.id("communityPosts"),
  authorAvatarUrl: v.union(v.string(), v.null()),
  authorId: v.id("users"),
  authorName: v.string(),
  content: v.string(),
  hugCount: v.number(),
  milestoneText: v.string(),
  moderationReason: v.string(),
  moderationRisk: communityRiskLevelValidator,
  moderationStatus: communityModerationStatusValidator,
  mood: v.string(),
  petBreed: v.string(),
  petName: v.string(),
  resolvedImageUrls: v.array(v.string()),
  reviewedAt: v.union(v.number(), v.null()),
  reviewedBy: v.string(),
  reviewNote: v.string(),
  riskPriority: v.number(),
  visibility: communityVisibilityValidator,
});

export type AdminCommunityPostItem = Infer<
  typeof adminCommunityPostItemValidator
>;

export const validatePostRejectReason = (reason: string): string => {
  const trimmed = reason.trim();

  if (
    trimmed.length === 0 ||
    charLength(trimmed) > MAX_POST_REJECT_REASON_CHARS
  ) {
    throw createAppError("VALIDATION_ERROR", "请填写驳回原因（200字以内）");
  }

  return trimmed;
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

const resolvePostImageUrls = async (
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

export const buildCommunityPostsStream = (
  ctx: QueryCtx,
  filters: CommunityPostListFilters,
): QueryStream<Doc<"communityPosts">> => {
  const db = stream(ctx.db, schema);
  const { status } = filters;

  if (status === "PENDING") {
    return db
      .query("communityPosts")
      .withIndex("by_moderation_status_and_risk_priority", (q) =>
        q.eq("moderationStatus", "PENDING"),
      )
      .order("asc");
  }

  if (status !== undefined) {
    return mergedStream(
      [0, 1, 2].map((priority) =>
        db
          .query("communityPosts")
          .withIndex("by_moderation_status_and_risk_priority", (q) =>
            q.eq("moderationStatus", status).eq("riskPriority", priority),
          )
          .order("desc"),
      ),
      ["_creationTime"],
    );
  }

  return db.query("communityPosts").order("desc");
};

export const hydrateCommunityPost = async (
  ctx: MutationCtx | QueryCtx,
  post: Doc<"communityPosts">,
): Promise<AdminCommunityPostItem> => {
  const [author, resolvedImageUrls] = await Promise.all([
    ctx.db.get("users", post.authorId),
    resolvePostImageUrls(ctx, post),
  ]);
  const authorAvatarUrl = await resolveAuthorAvatarUrl(ctx, author);

  return {
    _creationTime: post._creationTime,
    _id: post._id,
    authorAvatarUrl,
    authorId: post.authorId,
    authorName: author?.name ?? "",
    content: post.content,
    hugCount: post.hugCount,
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
