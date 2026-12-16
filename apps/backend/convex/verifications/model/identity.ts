import type { QueryStream } from "convex-helpers/server/stream";
import type { PaginationOptions, PaginationResult } from "convex/server";

import { stream } from "convex-helpers/server/stream";

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type {
  HydrateVerificationOptions,
  IdentityPii,
  IdentityVerificationItem,
  IdentityVerificationView,
} from "./validators";

import {
  getIdentityConsentHash,
  IDENTITY_CONSENT_VERSION,
} from "../../legal/model";
import { recordAuditLog } from "../../lib/audit";
import { batchGetById } from "../../lib/db";
import { createAppError } from "../../lib/errors";
import { isValidChinaIdNumber, maskIdNumber, maskName } from "../../lib/pii";
import {
  computePiiLookupHash,
  decryptPii,
  encryptPiiValue,
  getConfiguredPiiKeySet,
  requireConfiguredPiiKeySet,
} from "../../lib/piiCrypto";
import { sanitizeFaceIdProviderResultJson } from "../../lib/tencentFaceId";
import { charLength, truncateChars } from "../../lib/text";
import { SHANGHAI_OFFSET_MS, toIsoString } from "../../lib/time";
import schema from "../../schema";
import {
  computeSitterLocationIndexFields,
  getActiveUserOrThrow,
} from "../../users/model";
import {
  MAX_REAL_NAME_CHARS,
  MAX_REJECT_REASON_LENGTH,
  MIN_REAL_NAME_CHARS,
  resolveUserName,
  validateRejectReason,
} from "./validators";

type CreateIdentityVerificationParams =
  | {
      bizToken: string;
      clientIp: string;
      consent: boolean;
      consentVersion: string;
      idNumber: string;
      now: number;
      provider: "TENCENT_FACEID";
      realName: string;
      userAgent: string;
      userId: Id<"users">;
      verifyUrl: string;
    }
  | {
      clientIp: string;
      consent: boolean;
      consentVersion: string;
      idNumber: string;
      now: number;
      provider: "MANUAL_REVIEW";
      realName: string;
      userAgent: string;
      userId: Id<"users">;
    };

type IdentityVerificationFilters = {
  status?: IdentityVerificationStatus;
};

type IdentityVerificationStatus = Doc<"identityVerifications">["status"];

export const FACEID_SESSION_TTL_MS = 30 * 60 * 1000;

const MAX_CLIENT_IP_CHARS = 64;
const MAX_PROVIDER_RESULT_CHARS = 4000;
const MAX_USER_AGENT_CHARS = 300;
const PII_SCOPE_IDENTITY_ID = "identity_verifications.id_number";
const PII_SCOPE_IDENTITY_NAME = "identity_verifications.real_name";

const isExpiredPendingFaceIdSession = (
  doc: Pick<
    Doc<"identityVerifications">,
    "provider" | "status" | "submittedAt"
  >,
  now: number,
): boolean => {
  return (
    doc.status === "PENDING" &&
    doc.provider === "TENCENT_FACEID" &&
    now - doc.submittedAt >= FACEID_SESSION_TTL_MS
  );
};

const assertIdNumberHashAvailableForApproval = async (
  ctx: MutationCtx,
  params: {
    idNumberHash: string | undefined;
    userId: Id<"users">;
  },
): Promise<void> => {
  if (params.idNumberHash === undefined || params.idNumberHash.length === 0) {
    return;
  }

  const targetHash = params.idNumberHash;

  for await (const doc of ctx.db
    .query("identityVerifications")
    .withIndex("by_id_number_hash", (q) => q.eq("idNumberHash", targetHash))) {
    if (doc.userId !== params.userId && doc.status === "VERIFIED") {
      throw createAppError("CONFLICT", "该身份证件号码已被其他账号实名认证");
    }
  }
};

const normalizeAndValidateChinaId = (raw: string): string => {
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

const decryptIdentityVerificationPii = async (
  existing: Doc<"identityVerifications">,
): Promise<IdentityPii> => {
  const keySet = await getConfiguredPiiKeySet();
  const [realName, idNumber] = await Promise.all([
    decryptPii(PII_SCOPE_IDENTITY_NAME, existing.realName, keySet),
    decryptPii(PII_SCOPE_IDENTITY_ID, existing.idNumber, keySet),
  ]);

  return {
    id: existing._id,
    idNumber,
    realName,
  };
};

export const hydrateIdentityVerification = async (
  ctx: MutationCtx | QueryCtx,
  doc: Doc<"identityVerifications">,
  options?: HydrateVerificationOptions,
): Promise<IdentityVerificationItem> => {
  const keySet =
    options?.piiKeySet !== undefined
      ? options.piiKeySet
      : await getConfiguredPiiKeySet();
  const trimmedMask = doc.idNumberMask.trim();
  const [userName, realName, idNumberMask] = await Promise.all([
    resolveUserName(ctx, doc.userId, options?.knownUserName),
    decryptPii(PII_SCOPE_IDENTITY_NAME, doc.realName, keySet),
    trimmedMask.length > 0
      ? Promise.resolve(trimmedMask)
      : decryptPii(PII_SCOPE_IDENTITY_ID, doc.idNumber, keySet).then(
          maskIdNumber,
        ),
  ]);

  return {
    _creationTime: doc._creationTime,
    _id: doc._id,
    consentVersion: doc.consentVersion,
    idNumberMask,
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

export const listIdentityVerificationsPage = async (
  ctx: QueryCtx,
  args: {
    paginationOpts: PaginationOptions;
    status?: IdentityVerificationStatus;
  },
): Promise<PaginationResult<IdentityVerificationItem>> => {
  const result = await buildIdentityVerificationsStream(ctx, {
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
      hydrateIdentityVerification(ctx, doc, {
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

export const revealIdentityVerificationPiiTx = async (
  ctx: MutationCtx,
  params: {
    actor: string;
    actorRole: Doc<"adminAccounts">["role"];
    id: Id<"identityVerifications">;
  },
): Promise<IdentityPii> => {
  const existing = await getIdentityVerificationOrThrow(ctx, params.id);

  if (params.actorRole !== "SUPER_ADMIN" && existing.status !== "PENDING") {
    throw createAppError(
      "FORBIDDEN",
      "仅超级管理员可查看已归档记录的完整隐私信息",
    );
  }

  const pii = await decryptIdentityVerificationPii(existing);

  await recordAuditLog(ctx, {
    action: "IDENTITY_PII_VIEWED",
    actor: params.actor,
    detail: "管理员查看实名核验敏感证件号",
    resourceId: pii.id,
    resourceType: "identity_verification",
  });

  return pii;
};

export const approveIdentityVerificationTx = async (
  ctx: MutationCtx,
  params: {
    actor: string;
    id: Id<"identityVerifications">;
    now: number;
  },
): Promise<IdentityVerificationItem> => {
  const existing = await getIdentityVerificationOrThrow(ctx, params.id);

  if (existing.status !== "PENDING") {
    throw createAppError("CONFLICT", "该实名认证申请已处理");
  }

  if (existing.provider !== "MANUAL_REVIEW") {
    throw createAppError("CONFLICT", "仅人工核验申请支持后台人工通过");
  }

  await assertIdNumberHashAvailableForApproval(ctx, {
    idNumberHash: existing.idNumberHash,
    userId: existing.userId,
  });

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
    verifiedAt: params.now,
  };

  await ctx.db.patch("identityVerifications", existing._id, verificationPatch);

  await ctx.db.patch("users", user._id, {
    ...computeSitterLocationIndexFields({
      ...user,
      ownerVerified: true,
    }),
    ownerVerified: true,
    updatedAt: params.now,
  });

  await recordAuditLog(ctx, {
    action: "IDENTITY_VERIFICATION_APPROVED",
    actor: params.actor,
    detail: "人工核验通过",
    resourceId: existing._id,
    resourceType: "identity_verification",
  });

  return await hydrateIdentityVerification(
    ctx,
    {
      ...existing,
      ...verificationPatch,
    },
    { knownUserName: user.name },
  );
};

export const rejectIdentityVerificationTx = async (
  ctx: MutationCtx,
  params: {
    actor: string;
    id: Id<"identityVerifications">;
    now: number;
    reason: string;
  },
): Promise<{
  item: IdentityVerificationItem;
  reason: string;
}> => {
  const reason = validateRejectReason(params.reason);
  const existing = await getIdentityVerificationOrThrow(ctx, params.id);

  if (existing.status !== "PENDING") {
    throw createAppError("CONFLICT", "该实名认证申请已处理");
  }

  const verificationPatch = {
    reviewedAt: params.now,
    reviewedBy: params.actor,
    reviewNote: reason,
    status: "REJECTED" as const,
    updatedAt: params.now,
  };

  await ctx.db.patch("identityVerifications", existing._id, verificationPatch);

  await recordAuditLog(ctx, {
    action: "IDENTITY_VERIFICATION_REJECTED",
    actor: params.actor,
    detail: reason,
    resourceId: existing._id,
    resourceType: "identity_verification",
  });

  const item = await hydrateIdentityVerification(ctx, {
    ...existing,
    ...verificationPatch,
  });

  return { item, reason };
};

const buildIdentityVerificationView = async (
  ctx: MutationCtx | QueryCtx,
  doc: Doc<"identityVerifications">,
  options?: {
    knownRealName?: string;
    knownUserName?: string;
  },
): Promise<IdentityVerificationView> => {
  const [userName, realName] = await Promise.all([
    resolveUserName(ctx, doc.userId, options?.knownUserName),
    options?.knownRealName !== undefined
      ? Promise.resolve(options.knownRealName)
      : getConfiguredPiiKeySet().then(
          async (keySet) =>
            await decryptPii(PII_SCOPE_IDENTITY_NAME, doc.realName, keySet),
        ),
  ]);

  return {
    bizToken: doc.bizToken ?? "",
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
  userName: string;
}> => {
  const user = await getActiveUserOrThrow(ctx, params.userId);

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
      if (latest.provider === "MANUAL_REVIEW") {
        throw createAppError("CONFLICT", "实名资料正在人工审核，请勿重复提交");
      }

      if (
        !params.allowReplacePendingFaceId &&
        !isExpiredPendingFaceIdSession(latest, params.now)
      ) {
        throw createAppError("CONFLICT", "实名资料正在审核，请勿重复提交");
      }
    }
  }

  const keySet = await requireConfiguredPiiKeySet();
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
    if (doc.userId === params.userId) {
      continue;
    }

    if (
      doc.status === "VERIFIED" ||
      (doc.status === "PENDING" &&
        !isExpiredPendingFaceIdSession(doc, params.now))
    ) {
      throw createAppError("CONFLICT", "该身份证件号码已被其他账号使用");
    }
  }

  return {
    idNumber,
    idNumberHash,
    realName,
    userName: user.name,
  };
};

const createIdentityVerificationRecordTx = async (
  ctx: MutationCtx,
  params: CreateIdentityVerificationParams,
): Promise<IdentityVerificationView> => {
  const isFaceId = params.provider === "TENCENT_FACEID";
  const validated = await validateIdentityRequestTx(ctx, {
    allowReplacePendingFaceId: isFaceId,
    consent: params.consent,
    consentVersion: params.consentVersion,
    idNumber: params.idNumber,
    now: params.now,
    realName: params.realName,
    userId: params.userId,
  });

  let bizToken: string | undefined;
  let faceVerifyUrl = "";

  if (params.provider === "TENCENT_FACEID") {
    const trimmedToken = params.bizToken.trim();

    if (trimmedToken.length === 0) {
      throw createAppError("VALIDATION_ERROR", "缺少人脸核身会话标识");
    }

    bizToken = trimmedToken;
    faceVerifyUrl = params.verifyUrl.trim();
  }

  for await (const existing of ctx.db
    .query("identityVerifications")
    .withIndex("by_user_id", (q) => q.eq("userId", params.userId))) {
    if (
      existing.status !== "PENDING" ||
      existing.provider !== "TENCENT_FACEID"
    ) {
      continue;
    }

    const expired = isExpiredPendingFaceIdSession(existing, params.now);

    if (isFaceId || expired) {
      await ctx.db.patch("identityVerifications", existing._id, {
        reviewedAt: params.now,
        reviewedBy: "TENCENT_FACEID",
        reviewNote: expired ? "人脸核身会话已超时" : "已重新发起人脸核身",
        status: "REJECTED",
        updatedAt: params.now,
      });
    }
  }

  const keySet = await requireConfiguredPiiKeySet();
  const [encryptedName, encryptedId, consentHash] = await Promise.all([
    encryptPiiValue(PII_SCOPE_IDENTITY_NAME, validated.realName, keySet),
    encryptPiiValue(PII_SCOPE_IDENTITY_ID, validated.idNumber, keySet),
    getIdentityConsentHash(),
  ]);

  const record = {
    ...(bizToken !== undefined ? { bizToken } : {}),
    clientIp: truncateChars(params.clientIp.trim(), MAX_CLIENT_IP_CHARS),
    consentHash,
    consentVersion: IDENTITY_CONSENT_VERSION,
    faceVerifyUrl,
    idNumber: encryptedId,
    idNumberHash: validated.idNumberHash,
    idNumberMask: maskIdNumber(validated.idNumber),
    provider: params.provider,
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

  return await buildIdentityVerificationView(
    ctx,
    {
      ...record,
      _creationTime: params.now,
      _id: id,
    },
    {
      knownRealName: validated.realName,
      knownUserName: validated.userName,
    },
  );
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
  return await createIdentityVerificationRecordTx(ctx, {
    ...params,
    provider: "MANUAL_REVIEW",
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
  return await createIdentityVerificationRecordTx(ctx, {
    ...params,
    provider: "TENCENT_FACEID",
  });
};

const assertOwnedFaceIdSession = async (
  ctx: MutationCtx | QueryCtx,
  params: {
    bizToken: string;
    userId: Id<"users">;
  },
): Promise<Doc<"identityVerifications">> => {
  const trimmedToken = params.bizToken.trim();

  if (trimmedToken.length === 0) {
    throw createAppError("VALIDATION_ERROR", "缺少人脸核身会话标识");
  }

  for await (const doc of ctx.db
    .query("identityVerifications")
    .withIndex("by_biz_token", (q) => q.eq("bizToken", trimmedToken))
    .order("desc")) {
    if (doc.userId === params.userId && doc.provider === "TENCENT_FACEID") {
      return doc;
    }
  }

  throw createAppError("NOT_FOUND", "人脸核身记录不存在");
};

export const resolveOwnedFaceIdSessionForUser = async (
  ctx: QueryCtx,
  params: {
    bizToken: string;
    userId: Id<"users">;
  },
): Promise<{
  bizToken: string;
  status: string;
  verification: IdentityVerificationView;
}> => {
  const requestedToken = params.bizToken.trim();

  if (requestedToken.length === 0) {
    const latest = await ctx.db
      .query("identityVerifications")
      .withIndex("by_user_id", (q) => q.eq("userId", params.userId))
      .order("desc")
      .first();
    const latestToken = (latest?.bizToken ?? "").trim();

    if (
      latest === null ||
      latest.provider !== "TENCENT_FACEID" ||
      latestToken.length === 0
    ) {
      throw createAppError("VALIDATION_ERROR", "缺少人脸核身会话标识");
    }

    return {
      bizToken: latestToken,
      status: latest.status,
      verification: await buildIdentityVerificationView(ctx, latest),
    };
  }

  const owned = await assertOwnedFaceIdSession(ctx, {
    bizToken: requestedToken,
    userId: params.userId,
  });

  return {
    bizToken: requestedToken,
    status: owned.status,
    verification: await buildIdentityVerificationView(ctx, owned),
  };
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
  const user = await getActiveUserOrThrow(ctx, params.userId);
  const matched = await assertOwnedFaceIdSession(ctx, {
    bizToken: params.bizToken,
    userId: params.userId,
  });

  if (matched.status === "VERIFIED") {
    return await buildIdentityVerificationView(ctx, matched, {
      knownUserName: user.name,
    });
  }

  if (matched.status !== "PENDING") {
    throw createAppError("CONFLICT", "该实名核验会话已结束");
  }

  const sanitizedRaw = truncateChars(
    sanitizeFaceIdProviderResultJson(params.rawResult),
    MAX_PROVIDER_RESULT_CHARS,
  );

  if (params.passed) {
    await assertIdNumberHashAvailableForApproval(ctx, {
      idNumberHash: matched.idNumberHash,
      userId: params.userId,
    });

    const patch = {
      providerResultJson: sanitizedRaw,
      reviewedAt: params.now,
      reviewedBy: matched.provider,
      reviewNote: "",
      status: "VERIFIED" as const,
      updatedAt: params.now,
      verifiedAt: params.now,
    };

    await ctx.db.patch("identityVerifications", matched._id, patch);
    await ctx.db.patch("users", user._id, {
      ...computeSitterLocationIndexFields({
        ...user,
        ownerVerified: true,
      }),
      ownerVerified: true,
      updatedAt: params.now,
    });

    return await buildIdentityVerificationView(
      ctx,
      { ...matched, ...patch },
      { knownUserName: user.name },
    );
  }

  const trimmedReason = truncateChars(
    params.reason.trim(),
    MAX_REJECT_REASON_LENGTH,
  );
  const note =
    trimmedReason.length > 0 ? trimmedReason : "人脸核身未通过，请重试";
  const patch = {
    providerResultJson: sanitizedRaw,
    reviewedAt: params.now,
    reviewedBy: matched.provider,
    reviewNote: note,
    status: "REJECTED" as const,
    updatedAt: params.now,
  };

  await ctx.db.patch("identityVerifications", matched._id, patch);

  return await buildIdentityVerificationView(
    ctx,
    { ...matched, ...patch },
    { knownUserName: user.name },
  );
};

export const getVerifiedIdentityRealNameForUser = async (
  ctx: MutationCtx | QueryCtx,
  userId: Id<"users">,
): Promise<null | string> => {
  for await (const verification of ctx.db
    .query("identityVerifications")
    .withIndex("by_user_id", (q) => q.eq("userId", userId))
    .order("desc")) {
    if (verification.status === "VERIFIED") {
      const piiKeys = await getConfiguredPiiKeySet();
      const decrypted = (
        await decryptPii(
          PII_SCOPE_IDENTITY_NAME,
          verification.realName,
          piiKeys,
        )
      ).trim();

      return decrypted.length > 0 ? decrypted : null;
    }
  }

  return null;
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
