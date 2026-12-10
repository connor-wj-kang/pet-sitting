import { defineTable } from "convex/server";
import { v } from "convex/values";

import {
  communityModerationStatusValidator,
  communityRiskLevelValidator,
  communityVisibilityValidator,
} from "../lib/validators";

export const communityPostsTable = defineTable({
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
  petName: v.string(),
  reviewedAt: v.union(v.number(), v.null()),
  reviewedBy: v.string(),
  reviewNote: v.string(),
  riskPriority: v.number(),
  visibility: communityVisibilityValidator,
})
  .index("by_moderation_status_and_risk_priority", [
    "moderationStatus",
    "riskPriority",
  ])
  .index("by_author_id", ["authorId"]);
