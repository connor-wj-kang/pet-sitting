import type { QueryStream } from "convex-helpers/server/stream";
import type { Infer } from "convex/values";

import { stream } from "convex-helpers/server/stream";
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { PiiKeySet } from "../lib/piiCrypto";
import type { StudentView } from "../users/model";

import {
  getIdentityConsentHash,
  IDENTITY_CONSENT_VERSION,
} from "../lib/agreement";
import { createAppError } from "../lib/errors";
import {
  isValidChinaIdNumber,
  maskIdNumber,
  maskName,
  maskStudentNo,
} from "../lib/pii";
import {
  decryptPii,
  encryptPii,
  getConfiguredPiiKeySet,
  lookupPii,
} from "../lib/piiCrypto";
import { sha256Hex } from "../lib/session";
import { charLength, normalizeTrimmed, truncateChars } from "../lib/text";
import {
  getShanghaiDateParts,
  SHANGHAI_OFFSET_MS,
  toIsoString,
} from "../lib/time";
import {
  identityProviderValidator,
  identityVerificationStatusValidator,
} from "../lib/validators";
import schema from "../schema";
import {
  buildStudentView,
  getUserOrThrow,
  isStudentVerificationActive,
} from "../users/model";

export type IdentityVerificationView = Infer<
  typeof identityVerificationViewValidator
>;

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
const MAX_CHSI_CODE_CHARS = 32;
const MAX_CLIENT_IP_CHARS = 64;
const MAX_EXPIRY_BATCH_SIZE = 200;
const MAX_MAJOR_CHARS = 80;
const MAX_PROVIDER_RESULT_CHARS = 4000;
const MAX_REAL_NAME_CHARS = 40;
const MAX_REJECT_REASON_LENGTH = 300;
const MAX_SCHOOL_CHARS = 80;
const MAX_STUDENT_NO_CHARS = 40;
const MAX_USER_AGENT_CHARS = 300;
const MIN_CHSI_CODE_CHARS = 6;
const MIN_ENROLLMENT_YEAR = 1980;
const MIN_REAL_NAME_CHARS = 2;
const MIN_STUDENT_NO_CHARS = 4;
const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;
const PII_SCOPE_CHSI_CODE = "student_verifications.chsi_code";
const PII_SCOPE_IDENTITY_ID = "identity_verifications.id_number";
const PII_SCOPE_IDENTITY_NAME = "identity_verifications.real_name";
const PII_SCOPE_STUDENT_MAJOR = "student_verifications.major";
const PII_SCOPE_STUDENT_NAME = "student_verifications.real_name";
const PII_SCOPE_STUDENT_NO = "student_verifications.student_no";
const VERIFICATION_CODE_NO_HYPHEN_PATTERN = /^[0-9A-Za-z]+$/;
const VERIFICATION_CODE_WITH_HYPHEN_PATTERN = /^[0-9A-Za-z-]+$/;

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

const encryptIfConfigured = async (
  scope: string,
  value: string,
  keySet: null | PiiKeySet,
): Promise<string> => {
  if (keySet === null || value.length === 0) {
    return value;
  }

  return await encryptPii(scope, value, keySet);
};

const computePiiLookupHash = async (
  scope: string,
  normalized: string,
  keySet: null | PiiKeySet,
): Promise<string> => {
  if (keySet !== null) {
    return await lookupPii(scope, normalized, keySet);
  }

  return await sha256Hex(`${scope}\0${normalized}`);
};

export const normalizeAndValidateChinaId = (raw: string): string => {
  const normalized = raw.trim().replaceAll(" ", "").toUpperCase();

  if (!isValidChinaIdNumber(normalized)) {
    throw createAppError("VALIDATION_ERROR", "请填写有效的 18 位身份证件号码");
  }

  return normalized;
};

export const isAdultChinaIdNumber = (
  idNumber: string,
  nowMs: number,
): boolean => {
  if (idNumber.length !== 18) {
    return false;
  }

  const year = Number(idNumber.slice(6, 10));
  const month = Number(idNumber.slice(10, 12));
  const day = Number(idNumber.slice(12, 14));

  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return false;
  }

  const birthCheck = new Date(Date.UTC(year, month - 1, day));

  if (
    birthCheck.getUTCFullYear() !== year ||
    birthCheck.getUTCMonth() + 1 !== month ||
    birthCheck.getUTCDate() !== day
  ) {
    return false;
  }

  const adultDateMs = Date.UTC(year + 18, month - 1, day) - SHANGHAI_OFFSET_MS;

  return nowMs >= adultDateMs;
};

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

  const keySet = await getConfiguredPiiKeySet();
  const [realName, idNumber] = await Promise.all([
    decryptPii(PII_SCOPE_IDENTITY_NAME, existing.realName, keySet),
    decryptPii(PII_SCOPE_IDENTITY_ID, existing.idNumber, keySet),
  ]);

  return {
    ...existing,
    idNumber,
    realName,
  };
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
  const keySet = await getConfiguredPiiKeySet();
  const [userName, realName, studentNo, major, chsiCode] = await Promise.all([
    resolveUserName(ctx, doc.userId, knownUserName),
    decryptPii(PII_SCOPE_STUDENT_NAME, doc.realName, keySet),
    decryptPii(PII_SCOPE_STUDENT_NO, doc.studentNo, keySet),
    decryptPii(PII_SCOPE_STUDENT_MAJOR, doc.major, keySet),
    decryptPii(PII_SCOPE_CHSI_CODE, doc.chsiCode, keySet),
  ]);

  return {
    ...doc,
    chsiCode,
    major,
    realName,
    studentNo,
    studentNoMasked: maskStudentNo(studentNo),
    userName,
  };
};

export const hydrateIdentityVerification = async (
  ctx: MutationCtx | QueryCtx,
  doc: Doc<"identityVerifications">,
  knownUserName?: string,
) => {
  const keySet = await getConfiguredPiiKeySet();
  const [userName, realName, idNumber] = await Promise.all([
    resolveUserName(ctx, doc.userId, knownUserName),
    decryptPii(PII_SCOPE_IDENTITY_NAME, doc.realName, keySet),
    decryptPii(PII_SCOPE_IDENTITY_ID, doc.idNumber, keySet),
  ]);
  const trimmedMask = doc.idNumberMask.trim();

  return {
    _creationTime: doc._creationTime,
    _id: doc._id,
    consentVersion: doc.consentVersion,
    idNumberMask: trimmedMask.length > 0 ? trimmedMask : maskIdNumber(idNumber),
    provider: doc.provider,
    realNameMasked: maskName(realName),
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

export const buildIdentityVerificationView = async (
  ctx: MutationCtx | QueryCtx,
  doc: Doc<"identityVerifications">,
): Promise<IdentityVerificationView> => {
  const keySet = await getConfiguredPiiKeySet();
  const [userName, realName] = await Promise.all([
    resolveUserName(ctx, doc.userId),
    decryptPii(PII_SCOPE_IDENTITY_NAME, doc.realName, keySet),
  ]);

  return {
    bizToken: doc.bizToken,
    faceVerifyUrl: doc.faceVerifyUrl,
    id: doc._id,
    idNumberMasked: doc.idNumberMask,
    provider: doc.provider,
    realName,
    ...(doc.reviewedAt !== null
      ? { reviewedAt: toIsoString(doc.reviewedAt) }
      : {}),
    reviewNote: doc.reviewNote,
    status: doc.status,
    submittedAt: toIsoString(doc.submittedAt),
    userId: doc.userId,
    userName,
    ...(doc.verifiedAt !== null
      ? { verifiedAt: toIsoString(doc.verifiedAt) }
      : {}),
  };
};

export const getLatestIdentityVerificationForUser = async (
  ctx: MutationCtx | QueryCtx,
  userId: Id<"users">,
): Promise<IdentityVerificationView> => {
  const latest = await ctx.db
    .query("identityVerifications")
    .withIndex("by_user_id", (q) => q.eq("userId", userId))
    .order("desc")
    .first();

  if (latest === null) {
    return {
      bizToken: "",
      faceVerifyUrl: "",
      id: "",
      idNumberMasked: "",
      provider: "",
      realName: "",
      reviewNote: "",
      status: "UNVERIFIED",
      submittedAt: "",
      userId,
      userName: "",
    };
  }

  return await buildIdentityVerificationView(ctx, latest);
};

export const validateIdentityRequestTx = async (
  ctx: MutationCtx | QueryCtx,
  params: {
    allowReplacePendingFaceId: boolean;
    consent: boolean;
    consentVersion: string;
    idNumber: string;
    now: number;
    realName: string;
    userId: Id<"users">;
  },
): Promise<{
  idNumber: string;
  idNumberHash: string;
  realName: string;
}> => {
  await getUserOrThrow(ctx, params.userId);

  const realName = params.realName.trim();
  const nameLen = charLength(realName);

  if (nameLen < MIN_REAL_NAME_CHARS || nameLen > MAX_REAL_NAME_CHARS) {
    throw createAppError("VALIDATION_ERROR", "请填写真实姓名");
  }

  const idNumber = normalizeAndValidateChinaId(params.idNumber);

  if (!isAdultChinaIdNumber(idNumber, params.now)) {
    throw createAppError("VALIDATION_ERROR", "需年满 18 周岁方可完成实名认证");
  }

  if (
    !params.consent ||
    params.consentVersion.trim() !== IDENTITY_CONSENT_VERSION
  ) {
    throw createAppError(
      "VALIDATION_ERROR",
      "请阅读并同意当前版本的实名核验授权说明",
    );
  }

  const latest = await ctx.db
    .query("identityVerifications")
    .withIndex("by_user_id", (q) => q.eq("userId", params.userId))
    .order("desc")
    .first();

  if (latest !== null) {
    if (latest.status === "VERIFIED") {
      throw createAppError("CONFLICT", "该账号已完成实名认证");
    }

    if (latest.status === "PENDING") {
      if (!params.allowReplacePendingFaceId) {
        throw createAppError("CONFLICT", "实名资料正在审核，请勿重复提交");
      }

      if (latest.provider === "MANUAL_REVIEW") {
        throw createAppError("CONFLICT", "实名资料正在人工审核，请勿重复提交");
      }
    }
  }

  const keySet = await getConfiguredPiiKeySet();
  const idNumberHash = await computePiiLookupHash(
    PII_SCOPE_IDENTITY_ID,
    idNumber,
    keySet,
  );

  for await (const doc of ctx.db
    .query("identityVerifications")
    .withIndex("by_id_number_hash", (q) =>
      q.eq("idNumberHash", idNumberHash),
    )) {
    if (
      doc.userId !== params.userId &&
      (doc.status === "PENDING" || doc.status === "VERIFIED")
    ) {
      throw createAppError("CONFLICT", "该身份证件号码已被其他账号使用");
    }
  }

  return {
    idNumber,
    idNumberHash,
    realName,
  };
};

export const submitIdentityVerificationTx = async (
  ctx: MutationCtx,
  params: {
    clientIp: string;
    consent: boolean;
    consentVersion: string;
    idNumber: string;
    now: number;
    realName: string;
    userAgent: string;
    userId: Id<"users">;
  },
): Promise<IdentityVerificationView> => {
  const validated = await validateIdentityRequestTx(ctx, {
    allowReplacePendingFaceId: false,
    consent: params.consent,
    consentVersion: params.consentVersion,
    idNumber: params.idNumber,
    now: params.now,
    realName: params.realName,
    userId: params.userId,
  });

  const keySet = await getConfiguredPiiKeySet();
  const [encryptedName, encryptedId, consentHash] = await Promise.all([
    encryptIfConfigured(PII_SCOPE_IDENTITY_NAME, validated.realName, keySet),
    encryptIfConfigured(PII_SCOPE_IDENTITY_ID, validated.idNumber, keySet),
    getIdentityConsentHash(),
  ]);

  const record = {
    bizToken: "",
    clientIp: truncateChars(params.clientIp.trim(), MAX_CLIENT_IP_CHARS),
    consentHash,
    consentVersion: IDENTITY_CONSENT_VERSION,
    faceVerifyUrl: "",
    idNumber: encryptedId,
    idNumberHash: validated.idNumberHash,
    idNumberMask: maskIdNumber(validated.idNumber),
    provider: "MANUAL_REVIEW" as const,
    realName: encryptedName,
    reviewedAt: null,
    reviewedBy: "",
    reviewNote: "",
    status: "PENDING" as const,
    submittedAt: params.now,
    updatedAt: params.now,
    userAgent: truncateChars(params.userAgent.trim(), MAX_USER_AGENT_CHARS),
    userId: params.userId,
    verifiedAt: null,
  };
  const id = await ctx.db.insert("identityVerifications", record);

  return await buildIdentityVerificationView(ctx, {
    ...record,
    _creationTime: params.now,
    _id: id,
  });
};

export const startFaceIdVerificationTx = async (
  ctx: MutationCtx,
  params: {
    bizToken: string;
    clientIp: string;
    consent: boolean;
    consentVersion: string;
    idNumber: string;
    now: number;
    realName: string;
    userAgent: string;
    userId: Id<"users">;
    verifyUrl: string;
  },
): Promise<IdentityVerificationView> => {
  const validated = await validateIdentityRequestTx(ctx, {
    allowReplacePendingFaceId: true,
    consent: params.consent,
    consentVersion: params.consentVersion,
    idNumber: params.idNumber,
    now: params.now,
    realName: params.realName,
    userId: params.userId,
  });

  const bizToken = params.bizToken.trim();

  if (bizToken.length === 0) {
    throw createAppError("VALIDATION_ERROR", "缺少人脸核身会话标识");
  }

  for await (const existing of ctx.db
    .query("identityVerifications")
    .withIndex("by_user_id", (q) => q.eq("userId", params.userId))) {
    if (
      existing.status === "PENDING" &&
      existing.provider === "TENCENT_FACEID"
    ) {
      await ctx.db.patch("identityVerifications", existing._id, {
        reviewedAt: params.now,
        reviewedBy: "TENCENT_FACEID",
        reviewNote: "已重新发起人脸核身",
        status: "REJECTED",
        updatedAt: params.now,
      });
    }
  }

  const keySet = await getConfiguredPiiKeySet();
  const [encryptedName, encryptedId, consentHash] = await Promise.all([
    encryptIfConfigured(PII_SCOPE_IDENTITY_NAME, validated.realName, keySet),
    encryptIfConfigured(PII_SCOPE_IDENTITY_ID, validated.idNumber, keySet),
    getIdentityConsentHash(),
  ]);

  const record = {
    bizToken,
    clientIp: truncateChars(params.clientIp.trim(), MAX_CLIENT_IP_CHARS),
    consentHash,
    consentVersion: IDENTITY_CONSENT_VERSION,
    faceVerifyUrl: params.verifyUrl.trim(),
    idNumber: encryptedId,
    idNumberHash: validated.idNumberHash,
    idNumberMask: maskIdNumber(validated.idNumber),
    provider: "TENCENT_FACEID" as const,
    realName: encryptedName,
    reviewedAt: null,
    reviewedBy: "",
    reviewNote: "",
    status: "PENDING" as const,
    submittedAt: params.now,
    updatedAt: params.now,
    userAgent: truncateChars(params.userAgent.trim(), MAX_USER_AGENT_CHARS),
    userId: params.userId,
    verifiedAt: null,
  };
  const id = await ctx.db.insert("identityVerifications", record);

  return await buildIdentityVerificationView(ctx, {
    ...record,
    _creationTime: params.now,
    _id: id,
  });
};

export const assertOwnedFaceIdSession = async (
  ctx: MutationCtx | QueryCtx,
  params: {
    bizToken: string;
    userId: Id<"users">;
  },
): Promise<Doc<"identityVerifications">> => {
  const trimmedToken = params.bizToken.trim();

  for await (const doc of ctx.db
    .query("identityVerifications")
    .withIndex("by_biz_token", (q) => q.eq("bizToken", trimmedToken))
    .order("desc")) {
    if (doc.userId === params.userId) {
      return doc;
    }
  }

  throw createAppError("NOT_FOUND", "人脸核身记录不存在");
};

export const completeFaceIdVerificationTx = async (
  ctx: MutationCtx,
  params: {
    bizToken: string;
    now: number;
    passed: boolean;
    rawResult: string;
    reason: string;
    userId: Id<"users">;
  },
): Promise<IdentityVerificationView> => {
  const matched = await assertOwnedFaceIdSession(ctx, {
    bizToken: params.bizToken,
    userId: params.userId,
  });

  if (matched.status === "VERIFIED") {
    return await buildIdentityVerificationView(ctx, matched);
  }

  if (matched.status !== "PENDING") {
    throw createAppError("CONFLICT", "该实名核验会话已结束");
  }

  const truncatedRaw = truncateChars(
    params.rawResult,
    MAX_PROVIDER_RESULT_CHARS,
  );

  if (params.passed) {
    const patch = {
      providerResultJson: truncatedRaw,
      reviewedAt: params.now,
      reviewedBy: matched.provider,
      reviewNote: "",
      status: "VERIFIED" as const,
      updatedAt: params.now,
      verifiedAt: params.now,
    };

    await ctx.db.patch("identityVerifications", matched._id, patch);
    await ctx.db.patch("users", params.userId, {
      ownerVerified: true,
      updatedAt: params.now,
    });

    return await buildIdentityVerificationView(ctx, { ...matched, ...patch });
  }

  const trimmedReason = truncateChars(
    params.reason.trim(),
    MAX_REJECT_REASON_LENGTH,
  );
  const note =
    trimmedReason.length > 0 ? trimmedReason : "人脸核身未通过，请重试";
  const patch = {
    providerResultJson: truncatedRaw,
    reviewedAt: params.now,
    reviewedBy: matched.provider,
    reviewNote: note,
    status: "REJECTED" as const,
    updatedAt: params.now,
  };

  await ctx.db.patch("identityVerifications", matched._id, patch);

  return await buildIdentityVerificationView(ctx, { ...matched, ...patch });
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
