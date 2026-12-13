import type { QueryStream } from "convex-helpers/server/stream";

import { stream } from "convex-helpers/server/stream";

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type {
  ProfileView,
  ServiceCategory,
  SitterRegistrationView,
  StudentView,
  UserAccountStatus,
  UserPrimaryRole,
} from "./validators";

import { createAppError } from "../../lib/errors";
import { isValidCoord, MAX_DISPATCH_RADIUS_KM } from "../../lib/geo";
import { charLength, normalizeTrimmed } from "../../lib/text";
import { toIsoString } from "../../lib/time";
import { ownerTasksByStatusAggregate } from "../../lib/triggers";
import schema from "../../schema";
import { resolveMediaUrl, resolveOwnedStorageId } from "../../uploads/model";
import {
  ACTIVE_ORDER_STATUSES,
  DEFAULT_EARLY_BIRD_QUOTA,
  MAX_NAME_CHARS,
  MAX_WALK_DOG_WEIGHT_KG,
} from "./validators";

type UserListFilters = {
  search?: string;
  status?: UserAccountStatus;
};

const BADGE_COLLEGE_VERIFIED = "COLLEGE_VERIFIED";
const BADGE_EARLY_BIRD = "EARLY_BIRD";
const BADGE_GOLD_SITTER = "GOLD_SITTER";
const BADGE_IDENTITY_VERIFIED = "IDENTITY_VERIFIED";
const MAX_DISABLE_REASON_LENGTH = 200;
const MAX_EARLY_BIRD_QUOTA = 100;
const MAX_INTRO_CHARS = 200;

export const getUserOrThrow = async (
  ctx: MutationCtx | QueryCtx,
  id: Id<"users">,
): Promise<Doc<"users">> => {
  const existing = await ctx.db.get("users", id);

  if (!existing) {
    throw createAppError("NOT_FOUND", "用户不存在");
  }

  return existing;
};

const countUserActiveOrders = async (
  ctx: MutationCtx | QueryCtx,
  userId: Id<"users">,
): Promise<number> => {
  const activeOrderIds = new Set<Id<"orders">>();

  for (const status of ACTIVE_ORDER_STATUSES) {
    for await (const order of ctx.db
      .query("orders")
      .withIndex("by_owner_id_and_status", (q) =>
        q.eq("ownerId", userId).eq("status", status),
      )) {
      activeOrderIds.add(order._id);
    }

    for await (const order of ctx.db
      .query("orders")
      .withIndex("by_student_id_and_status", (q) =>
        q.eq("studentId", userId).eq("status", status),
      )) {
      activeOrderIds.add(order._id);
    }
  }

  return activeOrderIds.size;
};

const resolveUserAvatarUrl = async (
  ctx: MutationCtx | QueryCtx,
  user: Pick<Doc<"users">, "avatarStorageId" | "avatarUrl">,
): Promise<null | string> => {
  if (user.avatarStorageId !== null) {
    return await ctx.storage.getUrl(user.avatarStorageId);
  }

  const trimmed = user.avatarUrl.trim();

  return trimmed.length > 0 ? trimmed : null;
};

export const hydrateAdminUser = async (
  ctx: MutationCtx | QueryCtx,
  user: Doc<"users">,
) => {
  const [activeOrders, resolvedAvatarUrl] = await Promise.all([
    countUserActiveOrders(ctx, user._id),
    resolveUserAvatarUrl(ctx, user),
  ]);

  return {
    ...user,
    activeOrders,
    resolvedAvatarUrl,
  };
};

const matchesUserSearch = (user: Doc<"users">, needle: string): boolean => {
  return (
    user.name.toLowerCase().includes(needle) ||
    user._id.toLowerCase().includes(needle) ||
    user.phoneMask.toLowerCase().includes(needle) ||
    user.school.toLowerCase().includes(needle)
  );
};

export const buildUsersStream = (
  ctx: QueryCtx,
  filters: UserListFilters,
): QueryStream<Doc<"users">> => {
  const db = stream(ctx.db, schema);
  const { status } = filters;
  const trimmedSearch = normalizeTrimmed(filters.search);

  const baseStream =
    status !== undefined
      ? db
          .query("users")
          .withIndex("by_account_status", (q) => q.eq("accountStatus", status))
          .order("desc")
      : db.query("users").order("desc");

  if (trimmedSearch.length === 0) {
    return baseStream;
  }

  const needle = trimmedSearch.toLowerCase();

  return baseStream.filterWith(async (user) => matchesUserSearch(user, needle));
};

export const validateDisableReason = (
  status: UserAccountStatus,
  reason?: string,
): string => {
  const trimmed = normalizeTrimmed(reason);

  if (charLength(trimmed) > MAX_DISABLE_REASON_LENGTH) {
    throw createAppError("VALIDATION_ERROR", "停用原因不能超过 200 字");
  }

  if (status === "DISABLED" && trimmed.length === 0) {
    throw createAppError("VALIDATION_ERROR", "停用账号必须填写原因");
  }

  return trimmed;
};

export const validateEarlyBirdQuota = (quota?: number): number => {
  if (quota === undefined) {
    return DEFAULT_EARLY_BIRD_QUOTA;
  }

  if (!Number.isInteger(quota)) {
    throw createAppError("VALIDATION_ERROR", "早鸟配额必须为整数");
  }

  if (quota <= 0) {
    return DEFAULT_EARLY_BIRD_QUOTA;
  }

  if (quota > MAX_EARLY_BIRD_QUOTA) {
    throw createAppError("VALIDATION_ERROR", "早鸟配额不能超过 100 单");
  }

  return quota;
};

export const isStudentVerificationActive = (
  user: Pick<
    Doc<"users">,
    "studentStatus" | "studentVerified" | "verificationExpiresAt"
  >,
  now: number,
): boolean => {
  if (!user.studentVerified || user.studentStatus !== "VERIFIED") {
    return false;
  }

  if (user.verificationExpiresAt === null) {
    return true;
  }

  return user.verificationExpiresAt > now;
};

export const computeSitterBadges = (
  user: Pick<
    Doc<"users">,
    | "doneCount"
    | "earlyBird"
    | "earlyBirdQuota"
    | "earlyBirdUsed"
    | "ownerVerified"
    | "rating"
    | "studentStatus"
    | "studentVerified"
    | "verificationExpiresAt"
  >,
  now: number,
): string[] => {
  const badges: string[] = [];

  if (user.ownerVerified) {
    badges.push(BADGE_IDENTITY_VERIFIED);
  }

  if (isStudentVerificationActive(user, now)) {
    badges.push(BADGE_COLLEGE_VERIFIED);
  }

  if (user.earlyBird && user.earlyBirdUsed < user.earlyBirdQuota) {
    badges.push(BADGE_EARLY_BIRD);
  }

  if (user.doneCount >= 20 && user.rating >= 4.8) {
    badges.push(BADGE_GOLD_SITTER);
  }

  return badges;
};

const normalizeAcceptedCategories = (
  categories: readonly string[] | undefined,
): ServiceCategory[] => {
  const result: ServiceCategory[] = [];
  const seen = new Set<ServiceCategory>();

  for (const raw of categories ?? []) {
    const normalized = raw.trim().toUpperCase();

    if (normalized === "") {
      continue;
    }

    if (normalized !== "FEEDING" && normalized !== "WALKING") {
      throw createAppError("VALIDATION_ERROR", `不支持的服务品类：${raw}`);
    }

    if (!seen.has(normalized)) {
      seen.add(normalized);
      result.push(normalized);
    }
  }

  if (result.length === 0) {
    return ["FEEDING", "WALKING"];
  }

  return result;
};

export const getEffectiveStudentFields = (
  user: Doc<"users">,
  now: number,
): {
  studentStatus: Doc<"users">["studentStatus"];
  studentVerified: boolean;
} => {
  if (
    user.studentVerified &&
    user.verificationExpiresAt !== null &&
    user.verificationExpiresAt <= now
  ) {
    return {
      studentStatus: "EXPIRED",
      studentVerified: false,
    };
  }

  return {
    studentStatus: user.studentStatus,
    studentVerified: user.studentVerified,
  };
};

export const resolveEffectiveIsSitter = (
  user: Pick<Doc<"users">, "isSitter" | "studentStatus" | "studentVerified">,
): boolean => {
  if (user.isSitter !== undefined) {
    return user.isSitter;
  }

  return user.studentVerified || user.studentStatus === "PENDING";
};

export const resolveEffectivePrimaryRole = (
  user: Pick<Doc<"users">, "primaryRole">,
): UserPrimaryRole => {
  return user.primaryRole ?? "OWNER";
};

export const buildProfileView = async (
  ctx: MutationCtx | QueryCtx,
  user: Doc<"users">,
  now: number,
): Promise<ProfileView> => {
  const [completedCount, settledCount, latestIdentity, avatar] =
    await Promise.all([
      ownerTasksByStatusAggregate.count(ctx, {
        namespace: `${user._id}:COMPLETED`,
      }),
      ownerTasksByStatusAggregate.count(ctx, {
        namespace: `${user._id}:SETTLED`,
      }),
      ctx.db
        .query("identityVerifications")
        .withIndex("by_user_id", (q) => q.eq("userId", user._id))
        .order("desc")
        .first(),
      resolveMediaUrl(ctx, user.avatarStorageId, user.avatarUrl),
    ]);

  const effectiveStudent = getEffectiveStudentFields(user, now);

  return {
    avatar,
    badges: computeSitterBadges(user, now),
    completedOrders: completedCount + settledCount,
    doneCount: user.doneCount,
    earlyBird: user.earlyBird,
    earlyBirdQuota: user.earlyBirdQuota,
    earlyBirdUsed: user.earlyBirdUsed,
    id: user._id,
    identityMasked: latestIdentity?.idNumberMask ?? "",
    identityStatus: latestIdentity?.status ?? "UNVERIFIED",
    intro: user.intro,
    isSitter: resolveEffectiveIsSitter(user),
    name: user.name,
    phoneMask: user.phoneMask,
    primaryRole: resolveEffectivePrimaryRole(user),
    rating: user.rating,
    school: user.school,
    serviceRadiusKm: user.serviceRadiusKm,
    studentStatus: effectiveStudent.studentStatus,
    studentVerified: effectiveStudent.studentVerified,
    verified: user.ownerVerified,
  };
};

export const buildStudentView = async (
  ctx: MutationCtx | QueryCtx,
  user: Doc<"users">,
  now: number,
  distanceKm = 0,
): Promise<StudentView> => {
  const [latestVerification, avatar] = await Promise.all([
    ctx.db
      .query("studentVerifications")
      .withIndex("by_user_id", (q) => q.eq("userId", user._id))
      .order("desc")
      .first(),
    resolveMediaUrl(ctx, user.avatarStorageId, user.avatarUrl),
  ]);

  const effectiveStudent = getEffectiveStudentFields(user, now);
  const activeBadge = isStudentVerificationActive(user, now);

  let verification = user.ownerVerified ? "实名认证可接单" : "待实名认证";

  switch (effectiveStudent.studentStatus) {
    case "EXPIRED": {
      if (user.ownerVerified) {
        verification = "实名核验（高校徽章已过期）";
      }
      break;
    }
    case "PENDING": {
      verification = "高校徽章审核中";
      break;
    }
    case "REJECTED": {
      if (user.ownerVerified) {
        verification = "实名核验（高校徽章未通过）";
      }
      break;
    }
    case "UNVERIFIED": {
      break;
    }
    case "VERIFIED": {
      verification = activeBadge
        ? "实名+高校学籍徽章"
        : "实名核验（高校徽章已过期）";
      break;
    }
  }

  const earlyBirdRemaining =
    user.earlyBird && user.earlyBirdQuota > user.earlyBirdUsed
      ? user.earlyBirdQuota - user.earlyBirdUsed
      : 0;
  const locationEnabled =
    user.serviceLatitude !== null &&
    user.serviceLongitude !== null &&
    isValidCoord(user.serviceLatitude, user.serviceLongitude);

  return {
    acceptedCategories:
      user.acceptedCategories.length > 0
        ? user.acceptedCategories
        : ["FEEDING", "WALKING"],
    avatar,
    badges: computeSitterBadges(user, now),
    distanceKm,
    doneCount: user.doneCount,
    earlyBird: user.earlyBird,
    earlyBirdRemaining,
    id: user._id,
    intro: user.intro,
    isSitter: resolveEffectiveIsSitter(user),
    locationEnabled,
    maxDogWeightKg:
      user.maxDogWeightKg > 0 ? user.maxDogWeightKg : MAX_WALK_DOG_WEIGHT_KG,
    name: user.name,
    primaryRole: resolveEffectivePrimaryRole(user),
    rating: user.rating,
    school: user.school,
    serviceRadiusKm: user.serviceRadiusKm,
    verification,
    ...(user.verificationExpiresAt !== null
      ? { verificationExpiresAt: toIsoString(user.verificationExpiresAt) }
      : {}),
    verificationNote: latestVerification?.reviewNote ?? "",
    verificationStatus: effectiveStudent.studentStatus,
    verified: effectiveStudent.studentVerified,
  };
};

export const updateProfileTx = async (
  ctx: MutationCtx,
  params: {
    avatar?: string;
    name: string;
    now: number;
    userId: Id<"users">;
  },
): Promise<ProfileView> => {
  const user = await getUserOrThrow(ctx, params.userId);
  const name = params.name.trim();

  if (name.length === 0) {
    throw createAppError("VALIDATION_ERROR", "昵称不能为空");
  }

  if (charLength(name) > MAX_NAME_CHARS) {
    throw createAppError("VALIDATION_ERROR", "昵称不能超过 24 字");
  }

  let avatarStorageId = user.avatarStorageId;
  let avatarUrl = user.avatarUrl;

  if (params.avatar !== undefined) {
    const trimmedAvatar = params.avatar.trim();

    if (trimmedAvatar.length === 0) {
      avatarStorageId = null;
      avatarUrl = "";
    } else {
      const currentStorageUrl =
        user.avatarStorageId !== null
          ? await ctx.storage.getUrl(user.avatarStorageId)
          : null;

      if (currentStorageUrl === null || trimmedAvatar !== currentStorageUrl) {
        const resolved = await resolveOwnedStorageId(
          ctx,
          trimmedAvatar,
          user._id,
          { allowHttpsUrls: true },
        );
        avatarStorageId = resolved.storageId;
        avatarUrl = resolved.fallbackUrl;
      }
    }
  }

  const patch = {
    avatarStorageId,
    avatarUrl,
    name,
    updatedAt: params.now,
  };

  await ctx.db.patch("users", user._id, patch);

  return await buildProfileView(ctx, { ...user, ...patch }, params.now);
};

const normalizeOptionalServiceRadius = (
  raw: number | undefined,
): number | undefined => {
  if (raw === undefined) {
    return undefined;
  }

  if (!Number.isFinite(raw) || raw < 1 || raw > MAX_DISPATCH_RADIUS_KM) {
    throw createAppError("VALIDATION_ERROR", "接单范围必须在 1–20 公里之间");
  }

  return Math.round(raw);
};

export const updateSitterProfileTx = async (
  ctx: MutationCtx,
  params: {
    acceptedCategories?: string[];
    intro: string;
    maxDogWeightKg?: number;
    now: number;
    serviceRadiusKm?: number;
    userId: Id<"users">;
  },
): Promise<StudentView> => {
  const user = await getUserOrThrow(ctx, params.userId);
  const intro = params.intro.trim();

  if (charLength(intro) > MAX_INTRO_CHARS) {
    throw createAppError("VALIDATION_ERROR", "个人简介不能超过 200 字");
  }

  const acceptedCategories = normalizeAcceptedCategories(
    params.acceptedCategories,
  );
  const rawWeight = params.maxDogWeightKg ?? 0;
  const maxDogWeightKg = rawWeight <= 0 ? MAX_WALK_DOG_WEIGHT_KG : rawWeight;

  if (maxDogWeightKg > MAX_WALK_DOG_WEIGHT_KG) {
    throw createAppError(
      "VALIDATION_ERROR",
      "首期上门遛狗仅支持 15kg 以下中小型犬",
    );
  }

  const serviceRadiusKm = normalizeOptionalServiceRadius(
    params.serviceRadiusKm,
  );
  const patch = {
    acceptedCategories,
    intro,
    maxDogWeightKg,
    ...(serviceRadiusKm !== undefined ? { serviceRadiusKm } : {}),
    updatedAt: params.now,
  };

  await ctx.db.patch("users", user._id, patch);

  return await buildStudentView(ctx, { ...user, ...patch }, params.now);
};

export const registerSitterTx = async (
  ctx: MutationCtx,
  params: {
    acceptedCategories?: string[];
    intro?: string;
    maxDogWeightKg?: number;
    now: number;
    serviceRadiusKm?: number;
    userId: Id<"users">;
  },
): Promise<SitterRegistrationView> => {
  const user = await getUserOrThrow(ctx, params.userId);
  const intro = (params.intro ?? user.intro).trim();

  if (charLength(intro) > MAX_INTRO_CHARS) {
    throw createAppError("VALIDATION_ERROR", "个人简介不能超过 200 字");
  }

  const acceptedCategories =
    params.acceptedCategories !== undefined
      ? normalizeAcceptedCategories(params.acceptedCategories)
      : user.acceptedCategories.length > 0
        ? user.acceptedCategories
        : (["FEEDING", "WALKING"] satisfies ServiceCategory[]);
  const rawWeight = params.maxDogWeightKg ?? user.maxDogWeightKg;
  const maxDogWeightKg = rawWeight <= 0 ? MAX_WALK_DOG_WEIGHT_KG : rawWeight;

  if (maxDogWeightKg > MAX_WALK_DOG_WEIGHT_KG) {
    throw createAppError(
      "VALIDATION_ERROR",
      "首期上门遛狗仅支持 15kg 以下中小型犬",
    );
  }

  const serviceRadiusKm = normalizeOptionalServiceRadius(
    params.serviceRadiusKm,
  );
  const patch = {
    acceptedCategories,
    intro,
    isSitter: true,
    maxDogWeightKg,
    primaryRole: "SITTER" as const,
    ...(serviceRadiusKm !== undefined ? { serviceRadiusKm } : {}),
    sitterRegisteredAt: user.sitterRegisteredAt ?? params.now,
    updatedAt: params.now,
  };

  await ctx.db.patch("users", user._id, patch);

  const updated = { ...user, ...patch };
  const [profile, student] = await Promise.all([
    buildProfileView(ctx, updated, params.now),
    buildStudentView(ctx, updated, params.now),
  ]);

  return { profile, student };
};
