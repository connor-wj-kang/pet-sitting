import type { QueryStream } from "convex-helpers/server/stream";
import type { PaginationOptions, PaginationResult } from "convex/server";

import { stream } from "convex-helpers/server/stream";

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { StudentView } from "../../users/model";
import type {
  HydrateVerificationOptions,
  StudentPii,
  StudentVerificationItem,
} from "./validators";

import { recordAuditLog } from "../../lib/audit";
import { batchGetById, clampInt } from "../../lib/db";
import { createAppError } from "../../lib/errors";
import { maskChsiCode, maskName, maskStudentNo } from "../../lib/pii";
import {
  computePiiLookupHash,
  decryptPii,
  encryptPiiValue,
  getConfiguredPiiKeySet,
  requireConfiguredPiiKeySet,
} from "../../lib/piiCrypto";
import { charLength, normalizeTrimmed } from "../../lib/text";
import { getShanghaiDateParts, parseShanghaiDateStartMs } from "../../lib/time";
import schema from "../../schema";
import {
  buildStudentView,
  getActiveUserOrThrow,
  isStudentVerificationActive,
} from "../../users/model";
import {
  MAX_REAL_NAME_CHARS,
  MIN_REAL_NAME_CHARS,
  resolveUserName,
  validateRejectReason,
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
const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const ONE_YEAR_MS = 365 * ONE_DAY_MS;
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

  if (!DATE_PATTERN.test(trimmed)) {
    throw createAppError("VALIDATION_ERROR", "认证有效期格式应为 YYYY-MM-DD");
  }

  const startMs = parseShanghaiDateStartMs(trimmed);

  if (startMs === null) {
    throw createAppError("VALIDATION_ERROR", "认证有效期日期无效");
  }

  const validUntil = startMs + ONE_DAY_MS - 1;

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

const decryptStudentVerificationPii = async (
  existing: Doc<"studentVerifications">,
): Promise<StudentPii> => {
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
  options?: HydrateVerificationOptions,
): Promise<StudentVerificationItem> => {
  const keySet =
    options?.piiKeySet !== undefined
      ? options.piiKeySet
      : await getConfiguredPiiKeySet();
  const [userName, realName, studentNo, major, chsiCode] = await Promise.all([
    resolveUserName(ctx, doc.userId, options?.knownUserName),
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

export const listStudentVerificationsPage = async (
  ctx: QueryCtx,
  args: {
    paginationOpts: PaginationOptions;
    status?: StudentVerificationStatus;
  },
): Promise<PaginationResult<StudentVerificationItem>> => {
  const result = await buildStudentVerificationsStream(ctx, {
    status: args.status,
  }).paginate(args.paginationOpts);
  const [usersById, piiKeySet] = await Promise.all([
    batchGetById(
      ctx.db,
      "users",
      result.page.map((doc) => doc.userId),
    ),
    getConfiguredPiiKeySet(),
  ]);
  const page = await Promise.all(
    result.page.map((doc) =>
      hydrateStudentVerification(ctx, doc, {
        knownUserName: usersById.get(doc.userId)?.name ?? "",
        piiKeySet,
      }),
    ),
  );

  return {
    ...result,
    page,
  };
};

export const revealStudentVerificationPiiTx = async (
  ctx: MutationCtx,
  params: {
    actor: string;
    actorRole: Doc<"adminAccounts">["role"];
    id: Id<"studentVerifications">;
  },
): Promise<StudentPii> => {
  const existing = await getStudentVerificationOrThrow(ctx, params.id);

  if (params.actorRole !== "SUPER_ADMIN" && existing.status !== "PENDING") {
    throw createAppError(
      "FORBIDDEN",
      "仅超级管理员可查看已归档记录的完整隐私信息",
    );
  }

  const pii = await decryptStudentVerificationPii(existing);

  await recordAuditLog(ctx, {
    action: "STUDENT_PII_VIEWED",
    actor: params.actor,
    detail: "管理员查看学籍认证敏感信息",
    resourceId: pii.id,
    resourceType: "student_verification",
  });

  return pii;
};

export const approveStudentVerificationTx = async (
  ctx: MutationCtx,
  params: {
    actor: string;
    id: Id<"studentVerifications">;
    now: number;
    validUntilDate?: string;
  },
): Promise<StudentVerificationItem> => {
  const trimmedDate = normalizeTrimmed(params.validUntilDate);
  const validUntil = parseValidUntilMs(
    trimmedDate.length > 0 ? trimmedDate : undefined,
    params.now,
  );
  const existing = await getStudentVerificationOrThrow(ctx, params.id);

  if (existing.status !== "PENDING") {
    throw createAppError("CONFLICT", "该学籍认证申请已处理");
  }

  const user = await ctx.db.get("users", existing.userId);

  if (!user) {
    throw createAppError("NOT_FOUND", "关联用户不存在");
  }

  const verificationPatch = {
    reviewedAt: params.now,
    reviewedBy: params.actor,
    reviewNote: "",
    status: "VERIFIED" as const,
    updatedAt: params.now,
    validUntil,
  };

  await ctx.db.patch("studentVerifications", existing._id, verificationPatch);

  await ctx.db.patch("users", user._id, {
    school: existing.school,
    studentStatus: "VERIFIED",
    studentVerified: true,
    updatedAt: params.now,
    verificationExpiresAt: validUntil,
  });

  await recordAuditLog(ctx, {
    action: "STUDENT_VERIFICATION_APPROVED",
    actor: params.actor,
    detail:
      trimmedDate.length > 0 ? `有效期至 ${trimmedDate}` : "默认一年有效期",
    resourceId: existing._id,
    resourceType: "student_verification",
  });

  return await hydrateStudentVerification(
    ctx,
    {
      ...existing,
      ...verificationPatch,
    },
    { knownUserName: user.name },
  );
};

export const rejectStudentVerificationTx = async (
  ctx: MutationCtx,
  params: {
    actor: string;
    id: Id<"studentVerifications">;
    now: number;
    reason: string;
  },
): Promise<{
  item: StudentVerificationItem;
  reason: string;
}> => {
  const reason = validateRejectReason(params.reason);
  const existing = await getStudentVerificationOrThrow(ctx, params.id);

  if (existing.status !== "PENDING") {
    throw createAppError("CONFLICT", "该学籍认证申请已处理");
  }

  const user = await ctx.db.get("users", existing.userId);

  if (!user) {
    throw createAppError("NOT_FOUND", "关联用户不存在");
  }

  const verificationPatch = {
    reviewedAt: params.now,
    reviewedBy: params.actor,
    reviewNote: reason,
    status: "REJECTED" as const,
    updatedAt: params.now,
  };

  await ctx.db.patch("studentVerifications", existing._id, verificationPatch);

  await ctx.db.patch("users", user._id, {
    school: "",
    studentStatus: "REJECTED",
    studentVerified: false,
    updatedAt: params.now,
    verificationExpiresAt: null,
  });

  await recordAuditLog(ctx, {
    action: "STUDENT_VERIFICATION_REJECTED",
    actor: params.actor,
    detail: reason,
    resourceId: existing._id,
    resourceType: "student_verification",
  });

  const item = await hydrateStudentVerification(
    ctx,
    {
      ...existing,
      ...verificationPatch,
    },
    { knownUserName: user.name },
  );

  return { item, reason };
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

  const user = await getActiveUserOrThrow(ctx, params.userId);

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

  const keySet = await requireConfiguredPiiKeySet();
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
    encryptPiiValue(PII_SCOPE_STUDENT_NAME, realName, keySet),
    encryptPiiValue(PII_SCOPE_STUDENT_NO, studentNo, keySet),
    encryptPiiValue(PII_SCOPE_STUDENT_MAJOR, major, keySet),
    encryptPiiValue(PII_SCOPE_CHSI_CODE, chsiCode, keySet),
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
    school: "",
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
  const safeBatchSize = clampInt(batchSize, {
    defaultValue: DEFAULT_EXPIRY_BATCH_SIZE,
    max: MAX_EXPIRY_BATCH_SIZE,
    min: 1,
  });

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
      school: "",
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
