import type { Infer } from "convex/values";

import { v } from "convex/values";

import type { Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { PiiKeySet } from "../../lib/piiCrypto";

import { createAppError } from "../../lib/errors";
import { encryptPii, lookupPii } from "../../lib/piiCrypto";
import { sha256Hex } from "../../lib/session";
import { charLength } from "../../lib/text";
import {
  identityProviderValidator,
  identityVerificationStatusValidator,
  studentVerificationStatusValidator,
} from "../schema";

export type IdentityVerificationView = Infer<
  typeof identityVerificationViewValidator
>;

export const MAX_REAL_NAME_CHARS = 40;
export const MAX_REJECT_REASON_LENGTH = 300;
export const MIN_REAL_NAME_CHARS = 2;

export const studentVerificationItemValidator = v.object({
  _creationTime: v.number(),
  _id: v.id("studentVerifications"),
  chsiCodeMasked: v.string(),
  enrollmentYear: v.number(),
  major: v.string(),
  realNameMasked: v.string(),
  reviewedAt: v.union(v.number(), v.null()),
  reviewedBy: v.string(),
  reviewNote: v.string(),
  school: v.string(),
  status: studentVerificationStatusValidator,
  studentNoMasked: v.string(),
  submittedAt: v.number(),
  updatedAt: v.number(),
  userId: v.id("users"),
  userName: v.string(),
  validUntil: v.union(v.number(), v.null()),
});

export const studentPiiValidator = v.object({
  chsiCode: v.string(),
  id: v.id("studentVerifications"),
  realName: v.string(),
  studentNo: v.string(),
});

export const identityVerificationItemValidator = v.object({
  _creationTime: v.number(),
  _id: v.id("identityVerifications"),
  consentVersion: v.string(),
  idNumberMask: v.string(),
  provider: identityProviderValidator,
  realNameMasked: v.string(),
  reviewedAt: v.union(v.number(), v.null()),
  reviewedBy: v.string(),
  reviewNote: v.string(),
  status: identityVerificationStatusValidator,
  submittedAt: v.number(),
  updatedAt: v.number(),
  userId: v.id("users"),
  userName: v.string(),
  verifiedAt: v.union(v.number(), v.null()),
});

export const identityVerificationViewValidator = v.object({
  bizToken: v.string(),
  faceVerifyUrl: v.string(),
  id: v.string(),
  idNumberMasked: v.string(),
  provider: v.string(),
  realName: v.string(),
  reviewedAt: v.optional(v.string()),
  reviewNote: v.string(),
  status: v.string(),
  submittedAt: v.string(),
  userId: v.id("users"),
  userName: v.string(),
  verifiedAt: v.optional(v.string()),
});

export const ownedFaceIdSessionValidator = v.object({
  bizToken: v.string(),
  status: v.string(),
  verification: identityVerificationViewValidator,
});

export const identityPiiValidator = v.object({
  id: v.id("identityVerifications"),
  idNumber: v.string(),
  realName: v.string(),
});

export const expireOverdueResultValidator = v.object({
  expiredUsers: v.number(),
  expiredVerifications: v.number(),
  hasMore: v.boolean(),
});

export const encryptIfConfigured = async (
  scope: string,
  value: string,
  keySet: null | PiiKeySet,
): Promise<string> => {
  if (keySet === null || value.length === 0) {
    return value;
  }

  return await encryptPii(scope, value, keySet);
};

export const computePiiLookupHash = async (
  scope: string,
  normalized: string,
  keySet: null | PiiKeySet,
): Promise<string> => {
  if (keySet !== null) {
    return await lookupPii(scope, normalized, keySet);
  }

  return await sha256Hex(`${scope}\0${normalized}`);
};

export const resolveUserName = async (
  ctx: MutationCtx | QueryCtx,
  userId: Id<"users">,
  knownUserName?: string,
): Promise<string> => {
  if (knownUserName !== undefined) {
    return knownUserName;
  }

  const user = await ctx.db.get("users", userId);

  return user?.name ?? "";
};

export const validateRejectReason = (reason: string): string => {
  const trimmed = reason.trim();

  if (trimmed.length === 0 || charLength(trimmed) > MAX_REJECT_REASON_LENGTH) {
    throw createAppError("VALIDATION_ERROR", "请填写 300 字以内的驳回原因");
  }

  return trimmed;
};
