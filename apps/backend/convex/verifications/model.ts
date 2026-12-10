import type { QueryStream } from "convex-helpers/server/stream";

import { stream } from "convex-helpers/server/stream";
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

import { createAppError } from "../lib/errors";
import { maskIdNumber, maskName, maskStudentNo } from "../lib/pii";
import { charLength, normalizeTrimmed } from "../lib/text";
import {
  identityProviderValidator,
  identityVerificationStatusValidator,
} from "../lib/validators";
import schema from "../schema";

type IdentityVerificationFilters = {
  status?: IdentityVerificationStatus;
};

type IdentityVerificationStatus = Doc<"identityVerifications">["status"];

type StudentVerificationFilters = {
  status?: StudentVerificationStatus;
};

type StudentVerificationStatus = Doc<"studentVerifications">["status"];

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const DEFAULT_EXPIRY_BATCH_SIZE = 50;
const FIVE_YEARS_MS = 5 * 365 * 24 * 60 * 60 * 1000;
const MAX_EXPIRY_BATCH_SIZE = 200;
const MAX_REJECT_REASON_LENGTH = 300;
const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;

export const studentVerificationDocValidator = schema.doc(
  "studentVerifications",
);

export const studentVerificationItemValidator =
  studentVerificationDocValidator.extend({
    studentNoMasked: v.string(),
    userName: v.string(),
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

export const parseValidUntilMs = (
  validUntilDate: string | undefined,
  now: number,
): number => {
  const trimmed = normalizeTrimmed(validUntilDate);

  if (trimmed.length === 0) {
    return now + ONE_YEAR_MS;
  }

  const match = DATE_PATTERN.exec(trimmed);

  if (!match) {
    throw createAppError("VALIDATION_ERROR", "认证有效期格式应为 YYYY-MM-DD");
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const calendarCheck = new Date(Date.UTC(year, month - 1, day));

  if (
    calendarCheck.getUTCDate() !== day ||
    calendarCheck.getUTCMonth() !== month - 1 ||
    calendarCheck.getUTCFullYear() !== year
  ) {
    throw createAppError("VALIDATION_ERROR", "认证有效期日期无效");
  }

  const validUntil = Date.UTC(year, month - 1, day, 15, 59, 59, 999);

  if (validUntil <= now || validUntil > now + FIVE_YEARS_MS) {
    throw createAppError("VALIDATION_ERROR", "认证有效期必须在未来 5 年内");
  }

  return validUntil;
};

export const validateRejectReason = (reason: string): string => {
  const trimmed = reason.trim();

  if (trimmed.length === 0 || charLength(trimmed) > MAX_REJECT_REASON_LENGTH) {
    throw createAppError("VALIDATION_ERROR", "请填写 300 字以内的驳回原因");
  }

  return trimmed;
};

export const getStudentVerificationOrThrow = async (
  ctx: MutationCtx | QueryCtx,
  id: Id<"studentVerifications">,
): Promise<Doc<"studentVerifications">> => {
  const existing = await ctx.db.get("studentVerifications", id);

  if (!existing) {
    throw createAppError("NOT_FOUND", "学籍认证申请不存在");
  }

  return existing;
};

export const getIdentityVerificationOrThrow = async (
  ctx: MutationCtx | QueryCtx,
  id: Id<"identityVerifications">,
): Promise<Doc<"identityVerifications">> => {
  const existing = await ctx.db.get("identityVerifications", id);

  if (!existing) {
    throw createAppError("NOT_FOUND", "实名认证申请不存在");
  }

  return existing;
};

const resolveUserName = async (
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

export const hydrateStudentVerification = async (
  ctx: MutationCtx | QueryCtx,
  doc: Doc<"studentVerifications">,
  knownUserName?: string,
) => {
  const userName = await resolveUserName(ctx, doc.userId, knownUserName);

  return {
    ...doc,
    studentNoMasked: maskStudentNo(doc.studentNo),
    userName,
  };
};

export const hydrateIdentityVerification = async (
  ctx: MutationCtx | QueryCtx,
  doc: Doc<"identityVerifications">,
  knownUserName?: string,
) => {
  const userName = await resolveUserName(ctx, doc.userId, knownUserName);
  const trimmedMask = doc.idNumberMask.trim();

  return {
    _creationTime: doc._creationTime,
    _id: doc._id,
    consentVersion: doc.consentVersion,
    idNumberMask:
      trimmedMask.length > 0 ? trimmedMask : maskIdNumber(doc.idNumber),
    provider: doc.provider,
    realNameMasked: maskName(doc.realName),
    reviewedAt: doc.reviewedAt,
    reviewedBy: doc.reviewedBy,
    reviewNote: doc.reviewNote,
    status: doc.status,
    submittedAt: doc.submittedAt,
    updatedAt: doc.updatedAt,
    userId: doc.userId,
    userName,
    verifiedAt: doc.verifiedAt,
  };
};

export const buildStudentVerificationsStream = (
  ctx: QueryCtx,
  filters: StudentVerificationFilters,
): QueryStream<Doc<"studentVerifications">> => {
  const db = stream(ctx.db, schema);
  const { status } = filters;

  if (status !== undefined) {
    return db
      .query("studentVerifications")
      .withIndex("by_status_and_submitted_at", (q) => q.eq("status", status))
      .order("asc");
  }

  return db
    .query("studentVerifications")
    .withIndex("by_submitted_at")
    .order("asc");
};

export const buildIdentityVerificationsStream = (
  ctx: QueryCtx,
  filters: IdentityVerificationFilters,
): QueryStream<Doc<"identityVerifications">> => {
  const db = stream(ctx.db, schema);
  const { status } = filters;

  if (status !== undefined) {
    return db
      .query("identityVerifications")
      .withIndex("by_status_and_submitted_at", (q) => q.eq("status", status))
      .order("asc");
  }

  return db
    .query("identityVerifications")
    .withIndex("by_submitted_at")
    .order("asc");
};

export const expireOverdueStudentVerifications = async (
  ctx: MutationCtx,
  now: number,
  batchSize = DEFAULT_EXPIRY_BATCH_SIZE,
): Promise<{
  expiredUsers: number;
  expiredVerifications: number;
  hasMore: boolean;
}> => {
  const safeBatchSize = Math.max(
    1,
    Math.min(Math.trunc(batchSize), MAX_EXPIRY_BATCH_SIZE),
  );

  const overdueVerifications = await ctx.db
    .query("studentVerifications")
    .withIndex("by_status_and_valid_until", (q) =>
      q.eq("status", "VERIFIED").gt("validUntil", null).lte("validUntil", now),
    )
    .take(safeBatchSize + 1);

  const hasMoreVerifications = overdueVerifications.length > safeBatchSize;
  const verificationsToExpire = overdueVerifications.slice(0, safeBatchSize);

  for (const doc of verificationsToExpire) {
    await ctx.db.patch("studentVerifications", doc._id, {
      status: "EXPIRED",
      updatedAt: now,
    });
  }

  const overdueUsers = await ctx.db
    .query("users")
    .withIndex("by_student_verified_and_expiry", (q) =>
      q
        .eq("studentVerified", true)
        .gt("verificationExpiresAt", null)
        .lte("verificationExpiresAt", now),
    )
    .take(safeBatchSize + 1);

  const hasMoreUsers = overdueUsers.length > safeBatchSize;
  const usersToExpire = overdueUsers.slice(0, safeBatchSize);

  for (const user of usersToExpire) {
    await ctx.db.patch("users", user._id, {
      studentStatus: "EXPIRED",
      studentVerified: false,
      updatedAt: now,
    });
  }

  return {
    expiredUsers: usersToExpire.length,
    expiredVerifications: verificationsToExpire.length,
    hasMore: hasMoreVerifications || hasMoreUsers,
  };
};
