import { defineTable } from "convex/server";
import { v } from "convex/values";

export const studentVerificationStatusValidator = v.union(
  v.literal("EXPIRED"),
  v.literal("PENDING"),
  v.literal("REJECTED"),
  v.literal("VERIFIED"),
);

export const identityVerificationStatusValidator = v.union(
  v.literal("PENDING"),
  v.literal("REJECTED"),
  v.literal("VERIFIED"),
);

export const identityProviderValidator = v.union(
  v.literal("MANUAL_REVIEW"),
  v.literal("TENCENT_FACEID"),
);

export const studentVerificationsTable = defineTable({
  chsiCode: v.string(),
  chsiCodeHash: v.optional(v.string()),
  enrollmentYear: v.number(),
  major: v.string(),
  realName: v.string(),
  reviewedAt: v.union(v.number(), v.null()),
  reviewedBy: v.string(),
  reviewNote: v.string(),
  school: v.string(),
  status: studentVerificationStatusValidator,
  studentNo: v.string(),
  submittedAt: v.number(),
  updatedAt: v.number(),
  userId: v.id("users"),
  validUntil: v.union(v.number(), v.null()),
})
  .index("by_submitted_at", ["submittedAt"])
  .index("by_status_and_submitted_at", ["status", "submittedAt"])
  .index("by_status_and_valid_until", ["status", "validUntil"])
  .index("by_user_id", ["userId"])
  .index("by_chsi_code_hash", ["chsiCodeHash"]);

export const identityVerificationsTable = defineTable({
  bizToken: v.optional(v.string()),
  clientIp: v.optional(v.string()),
  consentHash: v.optional(v.string()),
  consentVersion: v.string(),
  faceVerifyUrl: v.string(),
  idNumber: v.string(),
  idNumberHash: v.optional(v.string()),
  idNumberMask: v.string(),
  provider: identityProviderValidator,
  providerResultJson: v.optional(v.string()),
  realName: v.string(),
  reviewedAt: v.union(v.number(), v.null()),
  reviewedBy: v.string(),
  reviewNote: v.string(),
  status: identityVerificationStatusValidator,
  submittedAt: v.number(),
  updatedAt: v.number(),
  userAgent: v.optional(v.string()),
  userId: v.id("users"),
  verifiedAt: v.union(v.number(), v.null()),
})
  .index("by_submitted_at", ["submittedAt"])
  .index("by_status_and_submitted_at", ["status", "submittedAt"])
  .index("by_user_id", ["userId"])
  .index("by_id_number_hash", ["idNumberHash"])
  .index("by_biz_token", ["bizToken"]);
