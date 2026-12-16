import type { Infer } from "convex/values";

import { v } from "convex/values";

import type { Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { PiiKeySet } from "../../lib/piiCrypto";

import { sha256Hex } from "../../lib/crypto";
import { createAppError } from "../../lib/errors";
import { encryptPii, lookupPii } from "../../lib/piiCrypto";
import { charLength } from "../../lib/text";
import schema from "../../schema";

export type HydrateVerificationOptions = {
  knownUserName?: string;
  piiKeySet?: null | PiiKeySet;
};

export type IdentityPii = Infer<typeof identityPiiValidator>;

export type IdentityVerificationItem = Infer<
  typeof identityVerificationItemValidator
>;

export type IdentityVerificationView = Infer<
  typeof identityVerificationViewValidator
>;

export type StudentPii = Infer<typeof studentPiiValidator>;

export type StudentVerificationItem = Infer<
  typeof studentVerificationItemValidator
>;

export const MAX_REAL_NAME_CHARS = 40;
export const MAX_REJECT_REASON_LENGTH = 300;
export const MIN_REAL_NAME_CHARS = 2;

export const studentVerificationItemValidator = schema
  .doc("studentVerifications")
  .pick(
    "_creationTime",
    "_id",
    "enrollmentYear",
    "major",
    "reviewedAt",
    "reviewedBy",
    "reviewNote",
    "school",
    "status",
    "submittedAt",
    "updatedAt",
    "userId",
    "validUntil",
  )
  .extend({
    chsiCodeMasked: v.string(),
    realNameMasked: v.string(),
    studentNoMasked: v.string(),
    userName: v.string(),
  });

export const studentPiiValidator = v.object({
  chsiCode: v.string(),
  id: v.id("studentVerifications"),
  realName: v.string(),
  studentNo: v.string(),
});

export const identityVerificationItemValidator = schema
  .doc("identityVerifications")
  .pick(
    "_creationTime",
    "_id",
    "consentVersion",
    "idNumberMask",
    "provider",
    "reviewedAt",
    "reviewedBy",
    "reviewNote",
    "status",
    "submittedAt",
    "updatedAt",
    "userId",
    "verifiedAt",
  )
  .extend({
    realNameMasked: v.string(),
    userName: v.string(),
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
