import { defineTable } from "convex/server";
import { v } from "convex/values";

import {
  identityProviderValidator,
  identityVerificationStatusValidator,
  studentVerificationStatusValidator,
} from "../lib/validators";

export const studentVerificationsTable = defineTable({
  chsiCode: v.string(),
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
  .index("by_user_id", ["userId"]);

export const identityVerificationsTable = defineTable({
  bizToken: v.string(),
  consentVersion: v.string(),
  faceVerifyUrl: v.string(),
  idNumber: v.string(),
  idNumberMask: v.string(),
  provider: identityProviderValidator,
  realName: v.string(),
  reviewedAt: v.union(v.number(), v.null()),
  reviewedBy: v.string(),
  reviewNote: v.string(),
  status: identityVerificationStatusValidator,
  submittedAt: v.number(),
  updatedAt: v.number(),
  userId: v.id("users"),
  verifiedAt: v.union(v.number(), v.null()),
})
  .index("by_submitted_at", ["submittedAt"])
  .index("by_status_and_submitted_at", ["status", "submittedAt"])
  .index("by_user_id", ["userId"]);
