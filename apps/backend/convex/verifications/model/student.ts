import type { QueryStream } from "convex-helpers/server/stream";

import { stream } from "convex-helpers/server/stream";

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { StudentView } from "../../users/model";

import { createAppError } from "../../lib/errors";
import { maskChsiCode, maskName, maskStudentNo } from "../../lib/pii";
import { decryptPii, getConfiguredPiiKeySet } from "../../lib/piiCrypto";
import { charLength, normalizeTrimmed } from "../../lib/text";
import { getShanghaiDateParts } from "../../lib/time";
import schema from "../../schema";
import {
  buildStudentView,
  getUserOrThrow,
  isStudentVerificationActive,
} from "../../users/model";
import {
  computePiiLookupHash,
  encryptIfConfigured,
  MAX_REAL_NAME_CHARS,
  MIN_REAL_NAME_CHARS,
  resolveUserName,
} from "./validators";

type StudentVerificationFilters = {
  status?: StudentVerificationStatus;
};

type StudentVerificationStatus = Doc<"studentVerifications">["status"];

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const DEFAULT_EXPIRY_BATCH_SIZE = 50;
const FIVE_YEARS_MS = 5 * 365 * 24 * 60 * 60 * 1000;
const MAX_CHSI_CODE_CHARS = 32;
const MAX_EXPIRY_BATCH_SIZE = 200;
const MAX_MAJOR_CHARS = 80;
const MAX_SCHOOL_CHARS = 80;
const MAX_STUDENT_NO_CHARS = 40;
const MIN_CHSI_CODE_CHARS = 6;
const MIN_ENROLLMENT_YEAR = 1980;
const MIN_STUDENT_NO_CHARS = 4;
const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;
const PII_SCOPE_CHSI_CODE = "student_verifications.chsi_code";
const PII_SCOPE_STUDENT_MAJOR = "student_verifications.major";
const PII_SCOPE_STUDENT_NAME = "student_verifications.real_name";
const PII_SCOPE_STUDENT_NO = "student_verifications.student_no";
const VERIFICATION_CODE_NO_HYPHEN_PATTERN = /^[0-9A-Za-z]+$/;
const VERIFICATION_CODE_WITH_HYPHEN_PATTERN = /^[0-9A-Za-z-]+$/;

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

export const getStudentVerificationPiiOrThrow = async (
  ctx: MutationCtx | QueryCtx,
  id: Id<"studentVerifications">,
): Promise<{
  chsiCode: string;
  id: Id<"studentVerifications">;
  realName: string;
  studentNo: string;
}> => {
  const existing = await getStudentVerificationOrThrow(ctx, id);
  const keySet = await getConfiguredPiiKeySet();
  const [realName, studentNo, chsiCode] = await Promise.all([
    decryptPii(PII_SCOPE_STUDENT_NAME, existing.realName, keySet),
    decryptPii(PII_SCOPE_STUDENT_NO, existing.studentNo, keySet),
    decryptPii(PII_SCOPE_CHSI_CODE, existing.chsiCode, keySet),
  ]);

  return {
    chsiCode,
    id: existing._id,
    realName,
    studentNo,
  };
};

export const hydrateStudentVerification = async (
  ctx: MutationCtx | QueryCtx,
  doc: Doc<"studentVerifications">,
  knownUserName?: string,
) => {
  const keySet = await getConfiguredPiiKeySet();
  const [userName, realName, studentNo, major, chsiCode] = await Promise.all([
    resolveUserName(ctx, doc.userId, knownUserName),
    decryptPii(PII_SCOPE_STUDENT_NAME, doc.realName, keySet),
    decryptPii(PII_SCOPE_STUDENT_NO, doc.studentNo, keySet),
    decryptPii(PII_SCOPE_STUDENT_MAJOR, doc.major, keySet),
    decryptPii(PII_SCOPE_CHSI_CODE, doc.chsiCode, keySet),
  ]);

  return {
    _creationTime: doc._creationTime,
    _id: doc._id,
    chsiCodeMasked: maskChsiCode(chsiCode),
    enrollmentYear: doc.enrollmentYear,
    major,
    realNameMasked: maskName(realName),
    reviewedAt: doc.reviewedAt,
    reviewedBy: doc.reviewedBy,
    reviewNote: doc.reviewNote,
    school: doc.school,
    status: doc.status,
    studentNoMasked: maskStudentNo(studentNo),
    submittedAt: doc.submittedAt,
    updatedAt: doc.updatedAt,
    userId: doc.userId,
    userName,
    validUntil: doc.validUntil,
  };
};

export const submitStudentVerificationTx = async (
  ctx: MutationCtx,
  params: {
    chsiCode: string;
    enrollmentYear: number;
    major: string;
    now: number;
    realName: string;
    school: string;
    studentNo: string;
    userId: Id<"users">;
  },
): Promise<StudentView> => {
  const realName = params.realName.trim();
  const school = params.school.trim();
  const studentNo = params.studentNo.trim();
  const major = params.major.trim();
  const chsiCode = params.chsiCode
    .trim()
    .replaceAll(" ", "")
    .replaceAll("-", "")
    .toUpperCase();

  const nameLen = charLength(realName);

  if (nameLen < MIN_REAL_NAME_CHARS || nameLen > MAX_REAL_NAME_CHARS) {
    throw createAppError("VALIDATION_ERROR", "请填写真实姓名");
  }

  if (school.length === 0 || charLength(school) > MAX_SCHOOL_CHARS) {
    throw createAppError("VALIDATION_ERROR", "请填写有效学校名称");
  }

  const studentNoLen = charLength(studentNo);

  if (
    studentNoLen < MIN_STUDENT_NO_CHARS ||
    studentNoLen > MAX_STUDENT_NO_CHARS ||
    !VERIFICATION_CODE_WITH_HYPHEN_PATTERN.test(studentNo)
  ) {
    throw createAppError("VALIDATION_ERROR", "请填写有效学号");
  }

  if (charLength(major) > MAX_MAJOR_CHARS) {
    throw createAppError("VALIDATION_ERROR", "专业名称不能超过 80 字");
  }

  const currentYear = getShanghaiDateParts(params.now).year;

  if (
    !Number.isInteger(params.enrollmentYear) ||
    params.enrollmentYear < MIN_ENROLLMENT_YEAR ||
    params.enrollmentYear > currentYear
  ) {
    throw createAppError("VALIDATION_ERROR", "请选择有效的入学年份");
  }

  const chsiLen = charLength(chsiCode);

  if (
    chsiLen < MIN_CHSI_CODE_CHARS ||
    chsiLen > MAX_CHSI_CODE_CHARS ||
    !VERIFICATION_CODE_NO_HYPHEN_PATTERN.test(chsiCode)
  ) {
    throw createAppError("VALIDATION_ERROR", "请填写学信网在线验证码");
  }

  const user = await getUserOrThrow(ctx, params.userId);

  if (user.studentStatus === "PENDING") {
    throw createAppError("CONFLICT", "学籍资料正在审核，请勿重复提交");
  }

  if (isStudentVerificationActive(user, params.now)) {
    throw createAppError("CONFLICT", "学籍认证仍在有效期内，无需重复提交");
  }

  for await (const existing of ctx.db
    .query("studentVerifications")
    .withIndex("by_user_id", (q) => q.eq("userId", params.userId))) {
    if (existing.status === "PENDING") {
      throw createAppError("CONFLICT", "学籍资料正在审核，请勿重复提交");
    }
  }

  const keySet = await getConfiguredPiiKeySet();
  const chsiCodeHash = await computePiiLookupHash(
    PII_SCOPE_CHSI_CODE,
    chsiCode,
    keySet,
  );

  for await (const existing of ctx.db
    .query("studentVerifications")
    .withIndex("by_chsi_code_hash", (q) =>
      q.eq("chsiCodeHash", chsiCodeHash),
    )) {
    if (
      existing.userId !== params.userId &&
      (existing.status === "PENDING" || existing.status === "VERIFIED")
    ) {
      throw createAppError("CONFLICT", "该学信网验证码已被其他账号使用");
    }
  }

  const [encRealName, encStudentNo, encMajor, encChsiCode] = await Promise.all([
    encryptIfConfigured(PII_SCOPE_STUDENT_NAME, realName, keySet),
    encryptIfConfigured(PII_SCOPE_STUDENT_NO, studentNo, keySet),
    encryptIfConfigured(PII_SCOPE_STUDENT_MAJOR, major, keySet),
    encryptIfConfigured(PII_SCOPE_CHSI_CODE, chsiCode, keySet),
  ]);

  await ctx.db.insert("studentVerifications", {
    chsiCode: encChsiCode,
    chsiCodeHash,
    enrollmentYear: params.enrollmentYear,
    major: encMajor,
    realName: encRealName,
    reviewedAt: null,
    reviewedBy: "",
    reviewNote: "",
    school,
    status: "PENDING",
    studentNo: encStudentNo,
    submittedAt: params.now,
    updatedAt: params.now,
    userId: params.userId,
    validUntil: null,
  });

  const userPatch = {
    school,
    studentStatus: "PENDING" as const,
    studentVerified: false,
    updatedAt: params.now,
    verificationExpiresAt: null,
  };

  await ctx.db.patch("users", user._id, userPatch);

  return await buildStudentView(ctx, { ...user, ...userPatch }, params.now);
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
