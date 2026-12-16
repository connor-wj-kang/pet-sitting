import { defineTable } from "convex/server";
import { v } from "convex/values";

export const communityModerationStatusValidator = v.union(
  v.literal("APPROVED"),
  v.literal("MACHINE_REVIEWING"),
  v.literal("PENDING"),
  v.literal("REJECTED"),
);

export const communityRiskLevelValidator = v.union(
  v.literal("HIGH"),
  v.literal("LOW"),
  v.literal("MEDIUM"),
);

export const communityVisibilityValidator = v.union(
  v.literal("PRIVATE"),
  v.literal("PUBLIC"),
);

export const mediaReviewStatusValidator = v.union(
  v.literal("ERROR"),
  v.literal("EXPIRED"),
  v.literal("PASS"),
  v.literal("PENDING"),
  v.literal("REVIEW"),
  v.literal("RISKY"),
);

export const communityAiReviewStatusValidator = v.union(
  v.literal("FAILED"),
  v.literal("PENDING"),
  v.literal("QUEUED"),
  v.literal("REVIEWED"),
  v.literal("SKIPPED"),
);

export const communityPostsTable = defineTable({
  aiReviewStatus: v.optional(communityAiReviewStatusValidator),
  authorId: v.id("users"),
  content: v.string(),
  hugCount: v.number(),
  imageStorageIds: v.array(v.id("_storage")),
  imageUrls: v.array(v.string()),
  milestoneText: v.string(),
  moderationReason: v.string(),
  moderationRisk: communityRiskLevelValidator,
  moderationStatus: communityModerationStatusValidator,
  mood: v.string(),
  petBreed: v.string(),
  petId: v.optional(v.union(v.id("pets"), v.null())),
  petName: v.string(),
  reviewedAt: v.union(v.number(), v.null()),
  reviewedBy: v.string(),
  reviewNote: v.string(),
  riskPriority: v.number(),
  visibility: communityVisibilityValidator,
})
  .index("by_moderation_status_and_ai_review_status", [
    "moderationStatus",
    "aiReviewStatus",
  ])
  .index("by_moderation_status_and_visibility_and_risk_priority", [
    "moderationStatus",
    "visibility",
    "riskPriority",
  ])
  .index("by_moderation_status_and_visibility_and_author_id", [
    "moderationStatus",
    "visibility",
    "authorId",
  ])
  .index("by_moderation_status_and_mood_and_visibility_and_author_id", [
    "moderationStatus",
    "mood",
    "visibility",
    "authorId",
  ])
  .index("by_visibility_and_moderation_status", [
    "visibility",
    "moderationStatus",
  ])
  .index("by_visibility_and_author_id", ["visibility", "authorId"])
  .index("by_visibility_and_mood_and_author_id", [
    "visibility",
    "mood",
    "authorId",
  ])
  .index("by_mood_and_visibility_and_moderation_status", [
    "mood",
    "visibility",
    "moderationStatus",
  ])
  .index("by_author_id", ["authorId"])
  .index("by_mood_and_author_id", ["mood", "authorId"]);

export const communityPostHugsTable = defineTable({
  postId: v.id("communityPosts"),
  userId: v.id("users"),
}).index("by_post_id_and_user_id", ["postId", "userId"]);

export const communityMediaReviewsTable = defineTable({
  errcode: v.number(),
  errmsg: v.string(),
  expiresAt: v.number(),
  imagePath: v.string(),
  label: v.number(),
  postId: v.id("communityPosts"),
  status: mediaReviewStatusValidator,
  storageId: v.union(v.id("_storage"), v.null()),
  suggest: v.string(),
  traceId: v.string(),
  updatedAt: v.number(),
})
  .index("by_trace_id", ["traceId"])
  .index("by_post_id_and_status", ["postId", "status"])
  .index("by_status_and_expires_at", ["status", "expiresAt"]);
