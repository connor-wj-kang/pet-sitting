import type { QueryStream } from "convex-helpers/server/stream";
import type { PaginationOptions } from "convex/server";

import { stream } from "convex-helpers/server/stream";

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type {
  ResolvedMediaRef,
  ResolveOwnedStorageOptions,
} from "../../uploads/model";
import type {
  AdminUserItem,
  ProfileView,
  ServiceCategory,
  SitterPersona,
  SitterRegistrationView,
  StudentView,
  UserAccountStatus,
  UserPrimaryRole,
} from "./validators";

import { getUserAgreementData } from "../../legal/model";
import { clampInt } from "../../lib/db";
import { createAppError } from "../../lib/errors";
import {
  DEFAULT_DISPATCH_RADIUS_KM,
  encodeGeohash,
  haversineDistanceKm,
  isValidCoord,
  MAX_DISPATCH_RADIUS_KM,
  roundKm,
} from "../../lib/geo";
import { charLength, normalizeTrimmed } from "../../lib/text";
import { getShanghaiDateString, toIsoString } from "../../lib/time";
import {
  ordersByOwnerStatusAggregate,
  ordersByStudentStatusAggregate,
  ownerTasksByStatusAggregate,
} from "../../lib/triggers";
import schema from "../../schema";
import { resolveMediaUrl, resolveOwnedStorageId } from "../../uploads/model";
import {
  ADMIN_ACTIVE_ORDER_STATUSES,
  DEFAULT_EARLY_BIRD_QUOTA,
  MAX_NAME_CHARS,
  MAX_WALK_DOG_WEIGHT_KG,
} from "./validators";

export type BuildStudentViewOptions = {
  distanceKm?: number;
  includeVerificationNote?: boolean;
  maskRating?: boolean;
  taskCoord?: { latitude: null | number; longitude: null | number };
};

export type SitterLocationIndexFields = {
  serviceGeohash4: string;
  serviceGeohash5: string;
  sitterLocationActive: boolean;
};

type UserListFilters = {
  search?: string;
  status?: UserAccountStatus;
};

const BADGE_COLLEGE_VERIFIED = "COLLEGE_VERIFIED";
const BADGE_EARLY_BIRD = "EARLY_BIRD";
const BADGE_GOLD_SITTER = "GOLD_SITTER";
const BADGE_IDENTITY_VERIFIED = "IDENTITY_VERIFIED";
const DEFAULT_USERS_PAGE_SIZE = 20;
const MAX_COMMUNITY_CHARS = 40;
const MAX_DISABLE_REASON_LENGTH = 200;
const MAX_EARLY_BIRD_QUOTA = 100;
const MAX_INTRO_CHARS = 200;
const MAX_USERS_PAGE_SIZE = 100;
const MAX_USERS_ROWS_READ = 1000;

export const ROLE_SWITCH_COOLDOWN_MS = 365 * 24 * 60 * 60 * 1000;

export const normalizeOptionalSitterPersona = (
  raw: string | undefined,
): SitterPersona | undefined => {
  if (raw === undefined) {
    return undefined;
  }

  const normalized = raw.trim().toUpperCase();

  if (normalized.length === 0) {
    return undefined;
  }

  if (
    normalized === "HOMEMAKER" ||
    normalized === "NEIGHBOR" ||
    normalized === "PRO_SITTER" ||
    normalized === "STUDENT"
  ) {
    return normalized;
  }

  throw createAppError("VALIDATION_ERROR", "宠护师身份标签无效");
};

export const normalizeOptionalCommunity = (
  raw: string | undefined,
): string | undefined => {
  if (raw === undefined) {
    return undefined;
  }

  const trimmed = raw.trim();

  if (charLength(trimmed) > MAX_COMMUNITY_CHARS) {
    throw createAppError("VALIDATION_ERROR", "所在小区或片区不能超过 40 字");
  }

  return trimmed;
};

export const boundUsersPaginationOpts = (
  paginationOpts: PaginationOptions,
): PaginationOptions => ({
  ...paginationOpts,
  maximumRowsRead: clampInt(paginationOpts.maximumRowsRead, {
    defaultValue: MAX_USERS_ROWS_READ,
    max: MAX_USERS_ROWS_READ,
    min: 1,
  }),
  numItems: clampInt(paginationOpts.numItems, {
    defaultValue: DEFAULT_USERS_PAGE_SIZE,
    max: MAX_USERS_PAGE_SIZE,
    min: 1,
  }),
});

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

export const getActiveUserOrThrow = async (
  ctx: MutationCtx | QueryCtx,
  id: Id<"users">,
): Promise<Doc<"users">> => {
  const existing = await getUserOrThrow(ctx, id);

  if (existing.accountStatus === "DISABLED") {
    throw createAppError("FORBIDDEN", "账号已被停用，请联系平台客服");
  }

  return existing;
};

export const effectiveAcceptedCategories = (
  user: Pick<Doc<"users">, "acceptedCategories">,
): ServiceCategory[] => {
  return user.acceptedCategories.length > 0
    ? [...user.acceptedCategories]
    : ["FEEDING", "WALKING"];
};

export const effectiveMaxDogWeight = (
  user: Pick<Doc<"users">, "maxDogWeightKg">,
): number => {
  return user.maxDogWeightKg > 0 ? user.maxDogWeightKg : MAX_WALK_DOG_WEIGHT_KG;
};

export const effectiveServiceRadiusKm = (
  user: Pick<Doc<"users">, "serviceRadiusKm">,
): number => {
  return user.serviceRadiusKm > 0 &&
    user.serviceRadiusKm <= MAX_DISPATCH_RADIUS_KM
    ? user.serviceRadiusKm
    : DEFAULT_DISPATCH_RADIUS_KM;
};

const countUserActiveOrders = async (
  ctx: MutationCtx | QueryCtx,
  userId: Id<"users">,
): Promise<number> => {
  const namespaces = ADMIN_ACTIVE_ORDER_STATUSES.map((status) => ({
    namespace: `${userId}:${status}` as const,
  }));
  const [ownerCounts, studentCounts] = await Promise.all([
    ordersByOwnerStatusAggregate.countBatch(ctx, namespaces),
    ordersByStudentStatusAggregate.countBatch(ctx, namespaces),
  ]);

  let total = 0;

  for (const count of ownerCounts) {
    total += count;
  }

  for (const count of studentCounts) {
    total += count;
  }

  return total;
};

export const hydrateAdminUser = async (
  ctx: MutationCtx | QueryCtx,
  user: Doc<"users">,
): Promise<AdminUserItem> => {
  const [activeOrders, avatarUrl] = await Promise.all([
    countUserActiveOrders(ctx, user._id),
    resolveMediaUrl(ctx, user.avatarStorageId, user.avatarUrl),
  ]);

  return {
    _creationTime: user._creationTime,
    _id: user._id,
    acceptedCategories: user.acceptedCategories,
    accountStatus: user.accountStatus,
    activeOrders,
    avatarUrl: user.avatarUrl,
    disabledAt: user.disabledAt,
    disabledReason: user.disabledReason,
    doneCount: user.doneCount,
    earlyBird: user.earlyBird,
    earlyBirdQuota: user.earlyBirdQuota,
    earlyBirdUsed: user.earlyBirdUsed,
    intro: user.intro,
    ...(user.isSitter !== undefined ? { isSitter: user.isSitter } : {}),
    locationUpdatedAt: user.locationUpdatedAt,
    maxDogWeightKg: user.maxDogWeightKg,
    name: user.name,
    ...(user.onboardingCompletedAt !== undefined
      ? { onboardingCompletedAt: user.onboardingCompletedAt }
      : {}),
    ownerVerified: user.ownerVerified,
    phoneMask: user.phoneMask,
    ...(user.primaryRole !== undefined
      ? { primaryRole: user.primaryRole }
      : {}),
    rating: user.rating,
    resolvedAvatarUrl: avatarUrl.length > 0 ? avatarUrl : null,
    ...(user.roleSwitchedAt !== undefined
      ? { roleSwitchedAt: user.roleSwitchedAt }
      : {}),
    school: user.school,
    serviceRadiusKm: user.serviceRadiusKm,
    ...(user.sitterLocationActive !== undefined
      ? { sitterLocationActive: user.sitterLocationActive }
      : {}),
    ...(user.sitterRegisteredAt !== undefined
      ? { sitterRegisteredAt: user.sitterRegisteredAt }
      : {}),
    studentStatus: user.studentStatus,
    studentVerified: user.studentVerified,
    updatedAt: user.updatedAt,
    ...(user.userAgreementVersion !== undefined
      ? { userAgreementVersion: user.userAgreementVersion }
      : {}),
    verificationExpiresAt: user.verificationExpiresAt,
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
    throw createAppError("VALIDATION_ERROR", "早鸟配额必须大于 0");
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
  categories: readonly string[],
): ServiceCategory[] => {
  const result: ServiceCategory[] = [];
  const seen = new Set<ServiceCategory>();

  for (const raw of categories) {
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
  user: Pick<
    Doc<"users">,
    "studentStatus" | "studentVerified" | "verificationExpiresAt"
  >,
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

export const studentVerificationLabel = (
  user: Pick<
    Doc<"users">,
    | "ownerVerified"
    | "studentStatus"
    | "studentVerified"
    | "verificationExpiresAt"
  >,
  now: number,
): string => {
  const effectiveStudent = getEffectiveStudentFields(user, now);

  switch (effectiveStudent.studentStatus) {
    case "EXPIRED": {
      return user.ownerVerified ? "实名核验（高校徽章已过期）" : "待实名认证";
    }
    case "PENDING": {
      return "高校徽章审核中";
    }
    case "REJECTED": {
      return user.ownerVerified ? "实名核验（高校徽章未通过）" : "待实名认证";
    }
    case "UNVERIFIED": {
      return user.ownerVerified ? "实名认证可接单" : "待实名认证";
    }
    case "VERIFIED": {
      return isStudentVerificationActive(user, now)
        ? "实名+高校学籍徽章"
        : "实名核验（高校徽章已过期）";
    }
  }
};

export const resolveEffectiveIsSitter = (
  user: Pick<Doc<"users">, "isSitter" | "studentStatus" | "studentVerified">,
): boolean => {
  if (user.isSitter !== undefined) {
    return user.isSitter;
  }

  return user.studentVerified || user.studentStatus === "PENDING";
};

export const computeSitterLocationIndexFields = (
  user: Pick<
    Doc<"users">,
    | "accountStatus"
    | "isSitter"
    | "ownerVerified"
    | "serviceLatitude"
    | "serviceLongitude"
    | "studentStatus"
    | "studentVerified"
  >,
): SitterLocationIndexFields => {
  if (
    user.serviceLatitude === null ||
    user.serviceLongitude === null ||
    !isValidCoord(user.serviceLatitude, user.serviceLongitude)
  ) {
    return {
      serviceGeohash4: "",
      serviceGeohash5: "",
      sitterLocationActive: false,
    };
  }

  return {
    serviceGeohash4: encodeGeohash(
      user.serviceLatitude,
      user.serviceLongitude,
      4,
    ),
    serviceGeohash5: encodeGeohash(
      user.serviceLatitude,
      user.serviceLongitude,
      5,
    ),
    sitterLocationActive:
      user.ownerVerified &&
      user.accountStatus === "ACTIVE" &&
      resolveEffectiveIsSitter(user),
  };
};

export const resolveEffectivePrimaryRole = (
  user: Pick<Doc<"users">, "primaryRole">,
): UserPrimaryRole => {
  return user.primaryRole ?? "OWNER";
};

export const resolveEffectiveOnboardingCompleted = (
  user: Pick<Doc<"users">, "onboardingCompletedAt">,
): boolean => {
  return user.onboardingCompletedAt !== undefined;
};

export const computeNextRoleSwitchAt = (
  user: Pick<Doc<"users">, "roleSwitchedAt">,
): null | number => {
  return user.roleSwitchedAt !== undefined
    ? user.roleSwitchedAt + ROLE_SWITCH_COOLDOWN_MS
    : null;
};

const assertRoleSwitchCooldownElapsed = (
  user: Pick<Doc<"users">, "roleSwitchedAt">,
  now: number,
): void => {
  const nextSwitchAt = computeNextRoleSwitchAt(user);

  if (nextSwitchAt !== null && now < nextSwitchAt) {
    const nextDate = getShanghaiDateString(nextSwitchAt);

    throw createAppError(
      "FORBIDDEN",
      `切换身份需等待 1 年后方可再次变更，下次可切换日期为 ${nextDate}`,
    );
  }
};

export const resolveUpdatedOwnedMedia = async (
  ctx: MutationCtx | QueryCtx,
  params: {
    currentStorageId: Id<"_storage"> | null;
    currentUrl: string;
    emptyFallbackUrl?: string;
    options?: ResolveOwnedStorageOptions;
    ownerId: Id<"users">;
    rawRef: string;
  },
): Promise<ResolvedMediaRef> => {
  const trimmed = params.rawRef.trim();

  if (trimmed.length === 0) {
    return {
      fallbackUrl: params.emptyFallbackUrl ?? "",
      storageId: null,
    };
  }

  if (params.currentStorageId !== null) {
    const currentStorageUrl = await ctx.storage.getUrl(params.currentStorageId);

    if (currentStorageUrl !== null && trimmed === currentStorageUrl) {
      return {
        fallbackUrl: params.currentUrl,
        storageId: params.currentStorageId,
      };
    }
  }

  return await resolveOwnedStorageId(
    ctx,
    trimmed,
    params.ownerId,
    params.options,
  );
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
    nextRoleSwitchAt: computeNextRoleSwitchAt(user),
    onboardingCompleted: resolveEffectiveOnboardingCompleted(user),
    onboardingCompletedAt: user.onboardingCompletedAt ?? null,
    phoneMask: user.phoneMask,
    primaryRole: resolveEffectivePrimaryRole(user),
    rating: user.rating,
    roleSwitchedAt: user.roleSwitchedAt ?? null,
    school: user.school,
    serviceRadiusKm: user.serviceRadiusKm,
    studentStatus: effectiveStudent.studentStatus,
    studentVerified: effectiveStudent.studentVerified,
    userAgreementVersion: user.userAgreementVersion ?? "",
    verified: user.ownerVerified,
  };
};

const computeStudentDistanceKm = (
  user: Pick<Doc<"users">, "serviceLatitude" | "serviceLongitude">,
  options?: BuildStudentViewOptions,
): number => {
  if (options?.distanceKm !== undefined) {
    return options.distanceKm;
  }

  const coord = options?.taskCoord;

  if (
    coord !== undefined &&
    coord.latitude !== null &&
    coord.longitude !== null &&
    user.serviceLatitude !== null &&
    user.serviceLongitude !== null &&
    isValidCoord(coord.latitude, coord.longitude) &&
    isValidCoord(user.serviceLatitude, user.serviceLongitude)
  ) {
    return roundKm(
      haversineDistanceKm(
        coord.latitude,
        coord.longitude,
        user.serviceLatitude,
        user.serviceLongitude,
      ),
    );
  }

  return 0;
};

export const buildStudentView = async (
  ctx: MutationCtx | QueryCtx,
  user: Doc<"users">,
  now: number,
  options?: BuildStudentViewOptions,
): Promise<StudentView> => {
  const includeVerificationNote = options?.includeVerificationNote ?? true;
  const [latestVerification, avatar] = await Promise.all([
    includeVerificationNote
      ? ctx.db
          .query("studentVerifications")
          .withIndex("by_user_id", (q) => q.eq("userId", user._id))
          .order("desc")
          .first()
      : Promise.resolve(null),
    resolveMediaUrl(ctx, user.avatarStorageId, user.avatarUrl),
  ]);

  const effectiveStudent = getEffectiveStudentFields(user, now);
  const earlyBirdRemaining =
    user.earlyBird && user.earlyBirdQuota > user.earlyBirdUsed
      ? user.earlyBirdQuota - user.earlyBirdUsed
      : 0;
  const locationEnabled =
    user.serviceLatitude !== null &&
    user.serviceLongitude !== null &&
    isValidCoord(user.serviceLatitude, user.serviceLongitude);

  return {
    acceptedCategories: effectiveAcceptedCategories(user),
    avatar,
    badges: computeSitterBadges(user, now),
    distanceKm: computeStudentDistanceKm(user, options),
    doneCount: user.doneCount,
    earlyBird: user.earlyBird,
    earlyBirdRemaining,
    id: user._id,
    intro: user.intro,
    isSitter: resolveEffectiveIsSitter(user),
    locationEnabled,
    maxDogWeightKg: effectiveMaxDogWeight(user),
    name: user.name,
    primaryRole: resolveEffectivePrimaryRole(user),
    rating: options?.maskRating === true ? 0 : user.rating,
    school: user.school,
    ...(user.serviceCommunity !== undefined && user.serviceCommunity.length > 0
      ? { serviceCommunity: user.serviceCommunity }
      : {}),
    serviceRadiusKm: user.serviceRadiusKm,
    ...(user.sitterPersona !== undefined
      ? { sitterPersona: user.sitterPersona }
      : {}),
    verification: studentVerificationLabel(user, now),
    ...(user.verificationExpiresAt !== null
      ? { verificationExpiresAt: toIsoString(user.verificationExpiresAt) }
      : {}),
    verificationNote: latestVerification?.reviewNote ?? "",
    verificationStatus: effectiveStudent.studentStatus,
    verified: effectiveStudent.studentVerified,
  };
};

export const getSelfStudentProfile = async (
  ctx: MutationCtx | QueryCtx,
  userId: Id<"users">,
  now: number,
): Promise<StudentView> => {
  const user = await getUserOrThrow(ctx, userId);

  return await buildStudentView(ctx, user, now, { maskRating: true });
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
  const user = await getActiveUserOrThrow(ctx, params.userId);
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
    const resolved = await resolveUpdatedOwnedMedia(ctx, {
      currentStorageId: user.avatarStorageId,
      currentUrl: user.avatarUrl,
      options: { allowWeChatAvatarUrls: true },
      ownerId: user._id,
      rawRef: params.avatar,
    });
    avatarStorageId = resolved.storageId;
    avatarUrl = resolved.fallbackUrl;
  }

  if (
    avatarStorageId === user.avatarStorageId &&
    avatarUrl === user.avatarUrl &&
    name === user.name
  ) {
    return await buildProfileView(ctx, user, params.now);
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

const buildValidatedSitterFieldsPatch = (params: {
  acceptedCategories: readonly string[] | undefined;
  fallbackCategories: readonly ServiceCategory[];
  intro: string;
  maxDogWeightKg: number;
  now: number;
  serviceRadiusKm: number | undefined;
}) => {
  const intro = params.intro.trim();

  if (charLength(intro) > MAX_INTRO_CHARS) {
    throw createAppError("VALIDATION_ERROR", "个人简介不能超过 200 字");
  }

  const acceptedCategories =
    params.acceptedCategories !== undefined
      ? normalizeAcceptedCategories(params.acceptedCategories)
      : [...params.fallbackCategories];

  if (!Number.isFinite(params.maxDogWeightKg)) {
    throw createAppError("VALIDATION_ERROR", "犬重上限必须为有效数字");
  }

  const maxDogWeightKg =
    params.maxDogWeightKg <= 0 ? MAX_WALK_DOG_WEIGHT_KG : params.maxDogWeightKg;

  if (maxDogWeightKg > MAX_WALK_DOG_WEIGHT_KG) {
    throw createAppError(
      "VALIDATION_ERROR",
      "首期上门遛狗仅支持 15kg 以下中小型犬",
    );
  }

  const serviceRadiusKm = normalizeOptionalServiceRadius(
    params.serviceRadiusKm,
  );

  return {
    acceptedCategories,
    intro,
    maxDogWeightKg,
    ...(serviceRadiusKm !== undefined ? { serviceRadiusKm } : {}),
    updatedAt: params.now,
  };
};

export const updateSitterProfileTx = async (
  ctx: MutationCtx,
  params: {
    acceptedCategories?: string[];
    intro?: string;
    maxDogWeightKg?: number;
    now: number;
    serviceRadiusKm?: number;
    userId: Id<"users">;
  },
): Promise<StudentView> => {
  const user = await getActiveUserOrThrow(ctx, params.userId);
  const patch = buildValidatedSitterFieldsPatch({
    acceptedCategories: params.acceptedCategories,
    fallbackCategories: effectiveAcceptedCategories(user),
    intro: params.intro ?? user.intro,
    maxDogWeightKg: params.maxDogWeightKg ?? user.maxDogWeightKg,
    now: params.now,
    serviceRadiusKm: params.serviceRadiusKm,
  });

  await ctx.db.patch("users", user._id, patch);

  return await buildStudentView(ctx, { ...user, ...patch }, params.now);
};

const normalizeOnboardingRole = (raw: string): UserPrimaryRole => {
  const normalized = raw.trim().toUpperCase();

  if (normalized === "OWNER") {
    return "OWNER";
  }

  if (normalized === "SITTER") {
    return "SITTER";
  }

  throw createAppError("VALIDATION_ERROR", "请选择有效的用户身份");
};

export const completeOnboardingTx = async (
  ctx: MutationCtx,
  params: {
    agreed: boolean;
    now: number;
    role: string;
    userId: Id<"users">;
  },
): Promise<ProfileView> => {
  if (!params.agreed) {
    throw createAppError(
      "VALIDATION_ERROR",
      "请先阅读并同意用户服务协议与隐私保护指引",
    );
  }

  const user = await getActiveUserOrThrow(ctx, params.userId);
  const role = normalizeOnboardingRole(params.role);

  if (
    user.onboardingCompletedAt !== undefined &&
    role !== resolveEffectivePrimaryRole(user)
  ) {
    throw createAppError(
      "FORBIDDEN",
      "已完成身份绑定，如需变更身份请在「我的-重新选择使用身份」中操作",
    );
  }

  const agreement = await getUserAgreementData(ctx);
  const onboardingPatch = {
    onboardingCompletedAt: user.onboardingCompletedAt ?? params.now,
    primaryRole: role,
    privacyPolicyAcceptedAt: params.now,
    updatedAt: params.now,
    userAgreementAcceptedAt: params.now,
    userAgreementHash: agreement.contentHash,
    userAgreementVersion: agreement.version,
  };
  const patch =
    role === "SITTER"
      ? {
          ...onboardingPatch,
          ...computeSitterLocationIndexFields({
            ...user,
            isSitter: true,
          }),
          isSitter: true,
          sitterRegisteredAt: user.sitterRegisteredAt ?? params.now,
        }
      : onboardingPatch;

  await ctx.db.patch("users", user._id, patch);

  return await buildProfileView(ctx, { ...user, ...patch }, params.now);
};

export const switchPrimaryRoleTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    role: string;
    userId: Id<"users">;
  },
): Promise<ProfileView> => {
  const user = await getActiveUserOrThrow(ctx, params.userId);

  if (user.onboardingCompletedAt === undefined) {
    throw createAppError("VALIDATION_ERROR", "请先完成首次身份与协议绑定");
  }

  const role = normalizeOnboardingRole(params.role);
  const currentRole = resolveEffectivePrimaryRole(user);

  if (role === currentRole) {
    throw createAppError(
      "VALIDATION_ERROR",
      "当前已处于该使用身份，无需重复切换",
    );
  }

  assertRoleSwitchCooldownElapsed(user, params.now);

  const basePatch = {
    primaryRole: role,
    roleSwitchedAt: params.now,
    updatedAt: params.now,
  };
  const patch =
    role === "SITTER"
      ? {
          ...basePatch,
          ...computeSitterLocationIndexFields({
            ...user,
            isSitter: true,
          }),
          isSitter: true,
          sitterRegisteredAt: user.sitterRegisteredAt ?? params.now,
        }
      : basePatch;

  await ctx.db.patch("users", user._id, patch);

  return await buildProfileView(ctx, { ...user, ...patch }, params.now);
};

export const registerSitterTx = async (
  ctx: MutationCtx,
  params: {
    acceptedCategories?: string[];
    intro?: string;
    maxDogWeightKg?: number;
    now: number;
    serviceCommunity?: string;
    serviceRadiusKm?: number;
    sitterPersona?: string;
    userId: Id<"users">;
  },
): Promise<SitterRegistrationView> => {
  const user = await getActiveUserOrThrow(ctx, params.userId);
  const isSwitchingFromBoundOwner =
    user.onboardingCompletedAt !== undefined &&
    resolveEffectivePrimaryRole(user) !== "SITTER";

  if (isSwitchingFromBoundOwner) {
    assertRoleSwitchCooldownElapsed(user, params.now);
  }

  const agreement = await getUserAgreementData(ctx);
  const sitterFields = buildValidatedSitterFieldsPatch({
    acceptedCategories: params.acceptedCategories,
    fallbackCategories: effectiveAcceptedCategories(user),
    intro: params.intro ?? user.intro,
    maxDogWeightKg: params.maxDogWeightKg ?? user.maxDogWeightKg,
    now: params.now,
    serviceRadiusKm: params.serviceRadiusKm,
  });
  const serviceCommunity = normalizeOptionalCommunity(params.serviceCommunity);
  const sitterPersona = normalizeOptionalSitterPersona(params.sitterPersona);
  const patch = {
    ...sitterFields,
    ...computeSitterLocationIndexFields({
      ...user,
      isSitter: true,
    }),
    isSitter: true,
    onboardingCompletedAt: user.onboardingCompletedAt ?? params.now,
    primaryRole: "SITTER" as const,
    privacyPolicyAcceptedAt: params.now,
    ...(isSwitchingFromBoundOwner ? { roleSwitchedAt: params.now } : {}),
    ...(serviceCommunity !== undefined ? { serviceCommunity } : {}),
    ...(sitterPersona !== undefined ? { sitterPersona } : {}),
    sitterRegisteredAt: user.sitterRegisteredAt ?? params.now,
    userAgreementAcceptedAt: params.now,
    userAgreementHash: agreement.contentHash,
    userAgreementVersion: agreement.version,
  };

  await ctx.db.patch("users", user._id, patch);

  const updated = { ...user, ...patch };
  const [profile, student] = await Promise.all([
    buildProfileView(ctx, updated, params.now),
    buildStudentView(ctx, updated, params.now),
  ]);

  return { profile, student };
};
