import type { QueryStream } from "convex-helpers/server/stream";
import type { Infer } from "convex/values";

import { stream } from "convex-helpers/server/stream";
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

import { createAppError } from "../lib/errors";
import {
  DEFAULT_DISPATCH_RADIUS_KM,
  haversineDistanceKm,
  isValidCoord,
  MAX_DISPATCH_RADIUS_KM,
  roundKm,
} from "../lib/geo";
import {
  decryptPii,
  encryptPii,
  getConfiguredPiiKeySet,
} from "../lib/piiCrypto";
import {
  generateSessionToken,
  hashSessionToken,
  SESSION_TTL_MS,
} from "../lib/session";
import { charLength, normalizeTrimmed, truncateChars } from "../lib/text";
import { getShanghaiDateParts, toIsoString } from "../lib/time";
import { ownerTasksByStatusAggregate } from "../lib/triggers";
import {
  agreementRoleValidator,
  serviceCategoryValidator,
} from "../lib/validators";
import schema from "../schema";
import { resolveMediaUrl, resolveOwnedStorageId } from "../uploads/model";

export type LoginSessionView = Infer<typeof loginSessionValidator>;
export type MatchedSitterView = Infer<typeof matchedSitterValidator>;
export type OwnerAddressView = Infer<typeof ownerAddressViewValidator>;
export type PetView = Infer<typeof petViewValidator>;
export type ProfileView = Infer<typeof profileViewValidator>;
export type ReviewView = Infer<typeof reviewViewValidator>;
export type SitterMatchResultView = Infer<typeof sitterMatchResultValidator>;
export type StudentLocationView = Infer<typeof studentLocationViewValidator>;
export type StudentView = Infer<typeof studentViewValidator>;

type MatchCandidate = {
  in5Km: boolean;
  score: number;
  sitter: MatchedSitterView;
};

type ServiceCategory = Doc<"users">["acceptedCategories"][number];
type UserAccountStatus = Doc<"users">["accountStatus"];

type UserListFilters = {
  search?: string;
  status?: UserAccountStatus;
};

export const ACTIVE_ORDER_STATUSES = [
  "UNPAID",
  "PAID",
  "IN_SERVICE",
  "PENDING_CONFIRM",
] as const satisfies readonly Doc<"orders">["status"][];

const BADGE_COLLEGE_VERIFIED = "COLLEGE_VERIFIED";
const BADGE_EARLY_BIRD = "EARLY_BIRD";
const BADGE_GOLD_SITTER = "GOLD_SITTER";
const BADGE_IDENTITY_VERIFIED = "IDENTITY_VERIFIED";
const DEFAULT_CAT_IMAGE = "/assets/pets/cat.jpg";
const DEFAULT_DOG_IMAGE = "/assets/pets/dog.jpg";
const DEFAULT_EARLY_BIRD_QUOTA = 10;
const EXPIRED_SESSION_CLEANUP_BATCH = 50;
const HTTPS_AVATAR_PATTERN = /^https:\/\/\S+$/i;
const MATCH_EXPANDED_RADIUS_KM = 10;
const MATCH_PRIMARY_RADIUS_KM = 5;
const MATCH_TARGET_COUNT = 5;
const MAX_DISABLE_REASON_LENGTH = 200;
const MAX_EARLY_BIRD_QUOTA = 100;
const MAX_INTRO_CHARS = 200;
const MAX_NAME_CHARS = 24;
const MAX_PET_NAME_CHARS = 30;
const MAX_PET_NOTE_CHARS = 300;
const MAX_REVIEWS_LIMIT = 100;
const MAX_WALK_DOG_WEIGHT_KG = 15;
const PII_SCOPE_ADDRESS_DETAIL = "owner_addresses.detail";
const PII_SCOPE_ADDRESS_NAME = "owner_addresses.location_name";

export const userDocValidator = schema.doc("users");

export const adminUserItemValidator = userDocValidator.extend({
  activeOrders: v.number(),
  resolvedAvatarUrl: v.union(v.string(), v.null()),
});

export const profileViewValidator = v.object({
  avatar: v.string(),
  badges: v.array(v.string()),
  completedOrders: v.number(),
  doneCount: v.number(),
  earlyBird: v.boolean(),
  earlyBirdQuota: v.number(),
  earlyBirdUsed: v.number(),
  id: v.id("users"),
  identityMasked: v.string(),
  identityStatus: v.string(),
  intro: v.string(),
  name: v.string(),
  phoneMask: v.string(),
  rating: v.number(),
  school: v.string(),
  serviceRadiusKm: v.number(),
  studentStatus: v.string(),
  studentVerified: v.boolean(),
  verified: v.boolean(),
});

export const loginSessionValidator = v.object({
  expiresAt: v.string(),
  isNewUser: v.boolean(),
  profile: profileViewValidator,
  token: v.string(),
});

export const ownerAddressViewValidator = v.object({
  community: v.string(),
  detail: v.string(),
  latitude: v.number(),
  locationName: v.string(),
  longitude: v.number(),
});

export const petViewValidator = v.object({
  age: v.string(),
  breed: v.string(),
  flags: v.array(v.string()),
  id: v.id("pets"),
  image: v.string(),
  name: v.string(),
  note: v.string(),
  ownerId: v.id("users"),
  species: v.string(),
});

export const studentViewValidator = v.object({
  acceptedCategories: v.array(serviceCategoryValidator),
  avatar: v.string(),
  badges: v.array(v.string()),
  distanceKm: v.number(),
  doneCount: v.number(),
  earlyBird: v.boolean(),
  earlyBirdRemaining: v.number(),
  id: v.id("users"),
  intro: v.string(),
  locationEnabled: v.boolean(),
  maxDogWeightKg: v.number(),
  name: v.string(),
  rating: v.number(),
  school: v.string(),
  serviceRadiusKm: v.number(),
  verification: v.string(),
  verificationExpiresAt: v.optional(v.string()),
  verificationNote: v.string(),
  verificationStatus: v.string(),
  verified: v.boolean(),
});

export const studentLocationViewValidator = v.object({
  latitude: v.number(),
  locationEnabled: v.boolean(),
  longitude: v.number(),
  radiusKm: v.number(),
  updatedAt: v.string(),
});

export const sitterReviewSnippetValidator = v.object({
  comment: v.string(),
  dateText: v.string(),
  reviewerName: v.string(),
  stars: v.number(),
});

export const matchedSitterValidator = v.object({
  acceptedCategories: v.array(serviceCategoryValidator),
  avatar: v.string(),
  badges: v.array(v.string()),
  distanceKm: v.number(),
  distanceTier: v.string(),
  doneCount: v.number(),
  id: v.id("users"),
  intro: v.string(),
  name: v.string(),
  rating: v.number(),
  recommended: v.boolean(),
  recommendReason: v.string(),
  reviews: v.array(sitterReviewSnippetValidator),
  school: v.string(),
});

export const sitterMatchResultValidator = v.object({
  expandedTo10Km: v.boolean(),
  matchSummary: v.string(),
  originName: v.string(),
  searchRadiusKm: v.number(),
  sitters: v.array(matchedSitterValidator),
});

export const reviewViewValidator = v.object({
  comment: v.string(),
  createdAt: v.string(),
  dimensions: v.record(v.string(), v.number()),
  id: v.id("reviews"),
  orderId: v.id("orders"),
  revieweeId: v.id("users"),
  reviewerId: v.id("users"),
  role: agreementRoleValidator,
  stars: v.number(),
  taskId: v.id("tasks"),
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

export const countUserActiveOrders = async (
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

export const resolveUserAvatarUrl = async (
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

const normalizeOptionalCategory = (
  raw: string | undefined,
): null | ServiceCategory => {
  const normalized = (raw ?? "").trim().toUpperCase();

  if (normalized.length === 0) {
    return null;
  }

  if (normalized === "FEEDING" || normalized === "WALKING") {
    return normalized;
  }

  return null;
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

const defaultDisplayName = (raw: string): string => {
  const trimmed = raw.trim();

  if (trimmed.length === 0) {
    return "喂宠用户";
  }

  return truncateChars(trimmed, MAX_NAME_CHARS);
};

export const maskReviewerName = (name: string): string => {
  const chars = [...name.trim()];

  if (chars.length === 0) {
    return "邻里宠友";
  }

  const first = chars[0] ?? "邻";

  if (chars.length <= 2) {
    return `${first}同学`;
  }

  const last = chars[chars.length - 1] ?? "";

  return `${first}*${last}`;
};

const computeMatchScore = (
  rating: number,
  doneCount: number,
  distKm: number,
  badgeCount: number,
  in5Km: boolean,
): number => {
  const effectiveRating = rating > 0 ? rating : 4.6;
  const proximity = Math.max(0, 10 - distKm) * 2.2;
  const experience = Math.min(doneCount, 60) * 0.35;
  const tierBonus = in5Km ? 6 : 0;

  return (
    effectiveRating * 10 + experience + proximity + badgeCount * 1.8 + tierBonus
  );
};

const buildRecommendReason = (sitter: MatchedSitterView): string => {
  const parts: string[] = [];

  if (sitter.distanceKm <= 2.5) {
    parts.push(`离你最近（约 ${sitter.distanceKm.toFixed(1)}km）`);
  } else {
    parts.push(`距离约 ${sitter.distanceKm.toFixed(1)}km`);
  }

  if (sitter.rating >= 4.8) {
    parts.push(`服务评分 ${sitter.rating.toFixed(1)} 高口碑`);
  } else if (sitter.rating > 0) {
    parts.push(`服务评分 ${sitter.rating.toFixed(1)}`);
  }

  if (sitter.doneCount >= 10) {
    parts.push(`已累计完成 ${String(sitter.doneCount)} 单照护`);
  } else if (sitter.doneCount > 0) {
    parts.push(`已完成 ${String(sitter.doneCount)} 单照护`);
  }

  return `系统推荐：${parts.join(" · ")}`;
};

const getEffectiveStudentFields = (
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
    name: user.name,
    phoneMask: user.phoneMask,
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
    locationEnabled,
    maxDogWeightKg:
      user.maxDogWeightKg > 0 ? user.maxDogWeightKg : MAX_WALK_DOG_WEIGHT_KG,
    name: user.name,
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

export const loginWithOpenIdTx = async (
  ctx: MutationCtx,
  params: {
    avatar: string;
    nickname: string;
    now: number;
    openId: string;
    phoneMask: string;
  },
): Promise<LoginSessionView> => {
  const openId = params.openId.trim();

  if (openId.length === 0) {
    throw createAppError("VALIDATION_ERROR", "登录凭证无效");
  }

  const expiredSessions = await ctx.db
    .query("userSessions")
    .withIndex("by_expires_at", (q) => q.lte("expiresAt", params.now))
    .take(EXPIRED_SESSION_CLEANUP_BATCH);

  for (const session of expiredSessions) {
    await ctx.db.delete("userSessions", session._id);
  }

  const existing = await ctx.db
    .query("users")
    .withIndex("by_open_id", (q) => q.eq("openId", openId))
    .unique();

  let user: Doc<"users">;
  let isNewUser = false;

  if (existing === null) {
    isNewUser = true;
    const trimmedAvatar = params.avatar.trim();

    if (trimmedAvatar.length > 0 && !HTTPS_AVATAR_PATTERN.test(trimmedAvatar)) {
      throw createAppError(
        "VALIDATION_ERROR",
        "新用户头像必须使用微信授权头像",
      );
    }

    const userId = await ctx.db.insert("users", {
      acceptedCategories: ["FEEDING", "WALKING"],
      accountStatus: "ACTIVE",
      avatarStorageId: null,
      avatarUrl: trimmedAvatar,
      disabledAt: null,
      disabledReason: "",
      doneCount: 0,
      earlyBird: false,
      earlyBirdQuota: DEFAULT_EARLY_BIRD_QUOTA,
      earlyBirdUsed: 0,
      intro: "",
      locationUpdatedAt: null,
      maxDogWeightKg: MAX_WALK_DOG_WEIGHT_KG,
      name: defaultDisplayName(params.nickname),
      openId,
      ownerVerified: false,
      phoneMask: params.phoneMask.trim(),
      rating: 0,
      school: "",
      serviceLatitude: null,
      serviceLongitude: null,
      serviceRadiusKm: DEFAULT_DISPATCH_RADIUS_KM,
      studentStatus: "UNVERIFIED",
      studentVerified: false,
      updatedAt: params.now,
      verificationExpiresAt: null,
    });

    user = await getUserOrThrow(ctx, userId);
  } else {
    if (existing.accountStatus === "DISABLED") {
      throw createAppError("FORBIDDEN", "账号已被停用，请联系平台客服");
    }

    const trimmedName = params.nickname.trim();
    const trimmedAvatar = params.avatar.trim();
    const trimmedPhone = params.phoneMask.trim();

    let nextAvatarStorageId = existing.avatarStorageId;
    let nextAvatarUrl = existing.avatarUrl;

    if (trimmedAvatar.length > 0) {
      const resolvedAvatar = await resolveOwnedStorageId(
        ctx,
        trimmedAvatar,
        existing._id,
        { allowHttpsUrls: true },
      );
      nextAvatarStorageId = resolvedAvatar.storageId;
      nextAvatarUrl = resolvedAvatar.fallbackUrl;
    }

    const patch = {
      avatarStorageId: nextAvatarStorageId,
      avatarUrl: nextAvatarUrl,
      name:
        trimmedName.length > 0
          ? truncateChars(trimmedName, MAX_NAME_CHARS)
          : existing.name,
      phoneMask: trimmedPhone.length > 0 ? trimmedPhone : existing.phoneMask,
      updatedAt: params.now,
    };

    await ctx.db.patch("users", existing._id, patch);
    user = { ...existing, ...patch };
  }

  const token = generateSessionToken();
  const tokenHash = await hashSessionToken(token);
  const expiresAt = params.now + SESSION_TTL_MS;

  await ctx.db.insert("userSessions", {
    expiresAt,
    tokenHash,
    userId: user._id,
  });

  const profile = await buildProfileView(ctx, user, params.now);

  return {
    expiresAt: toIsoString(expiresAt),
    isNewUser,
    profile,
    token,
  };
};

export const logoutByTokenTx = async (
  ctx: MutationCtx,
  token: string,
): Promise<void> => {
  const trimmed = token.trim();

  if (trimmed.length === 0) {
    return;
  }

  const tokenHash = await hashSessionToken(trimmed);
  const session = await ctx.db
    .query("userSessions")
    .withIndex("by_token_hash", (q) => q.eq("tokenHash", tokenHash))
    .unique();

  if (session !== null) {
    await ctx.db.delete("userSessions", session._id);
  }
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

export const getOwnerAddressForUser = async (
  ctx: MutationCtx | QueryCtx,
  ownerId: Id<"users">,
): Promise<null | OwnerAddressView> => {
  await getUserOrThrow(ctx, ownerId);

  const address = await ctx.db
    .query("ownerAddresses")
    .withIndex("by_owner_id", (q) => q.eq("ownerId", ownerId))
    .unique();

  if (address === null) {
    return null;
  }

  const keySet = await getConfiguredPiiKeySet();
  const [detail, locationName] = await Promise.all([
    decryptPii(PII_SCOPE_ADDRESS_DETAIL, address.detail, keySet),
    decryptPii(PII_SCOPE_ADDRESS_NAME, address.locationName, keySet),
  ]);

  return {
    community: address.community,
    detail,
    latitude: address.latitude,
    locationName,
    longitude: address.longitude,
  };
};

export const saveOwnerAddressTx = async (
  ctx: MutationCtx,
  params: {
    community: string;
    detail: string;
    latitude: number;
    locationName: string;
    longitude: number;
    now: number;
    ownerId: Id<"users">;
  },
): Promise<OwnerAddressView> => {
  await getUserOrThrow(ctx, params.ownerId);

  let community = params.community.trim();
  const detail = params.detail.trim();
  let locationName = params.locationName.trim();

  if (locationName.length === 0) {
    locationName = community;
  }

  if (community.length === 0) {
    community = locationName;
  }

  if (community.length === 0) {
    throw createAppError("VALIDATION_ERROR", "请填写小区或位置名称");
  }

  if (detail.length === 0) {
    throw createAppError("VALIDATION_ERROR", "请填写详细门牌信息");
  }

  if (!isValidCoord(params.latitude, params.longitude)) {
    throw createAppError("VALIDATION_ERROR", "请先在地图中选择有效位置坐标");
  }

  const keySet = await getConfiguredPiiKeySet();
  const encryptedDetail =
    keySet !== null
      ? await encryptPii(PII_SCOPE_ADDRESS_DETAIL, detail, keySet)
      : detail;
  const encryptedLocationName =
    keySet !== null
      ? await encryptPii(PII_SCOPE_ADDRESS_NAME, locationName, keySet)
      : locationName;

  const existing = await ctx.db
    .query("ownerAddresses")
    .withIndex("by_owner_id", (q) => q.eq("ownerId", params.ownerId))
    .unique();

  const record = {
    community,
    detail: encryptedDetail,
    latitude: params.latitude,
    locationName: encryptedLocationName,
    longitude: params.longitude,
    ownerId: params.ownerId,
    updatedAt: params.now,
  };

  if (existing !== null) {
    await ctx.db.patch("ownerAddresses", existing._id, record);
  } else {
    await ctx.db.insert("ownerAddresses", record);
  }

  return {
    community,
    detail,
    latitude: params.latitude,
    locationName,
    longitude: params.longitude,
  };
};

export const buildPetView = async (
  ctx: MutationCtx | QueryCtx,
  pet: Doc<"pets">,
): Promise<PetView> => {
  const defaultImage =
    pet.species === "猫" ? DEFAULT_CAT_IMAGE : DEFAULT_DOG_IMAGE;
  const resolvedImage = await resolveMediaUrl(
    ctx,
    pet.imageStorageId,
    pet.imageUrl,
  );

  return {
    age: pet.age,
    breed: pet.breed,
    flags: pet.flags ?? [],
    id: pet._id,
    image: resolvedImage.length > 0 ? resolvedImage : defaultImage,
    name: pet.name,
    note: pet.note,
    ownerId: pet.ownerId,
    species: pet.species,
  };
};

export const listPetsForOwner = async (
  ctx: MutationCtx | QueryCtx,
  ownerId: Id<"users">,
): Promise<PetView[]> => {
  await getUserOrThrow(ctx, ownerId);

  const pets: Doc<"pets">[] = [];

  for await (const pet of ctx.db
    .query("pets")
    .withIndex("by_owner_id", (q) => q.eq("ownerId", ownerId))
    .order("asc")) {
    pets.push(pet);
  }

  return await Promise.all(pets.map((pet) => buildPetView(ctx, pet)));
};

export const createPetTx = async (
  ctx: MutationCtx,
  params: {
    age: string;
    breed: string;
    flags: string[];
    image: string;
    name: string;
    note: string;
    now: number;
    ownerId: Id<"users">;
    species: string;
  },
): Promise<PetView> => {
  await getUserOrThrow(ctx, params.ownerId);

  const name = params.name.trim();

  if (name.length === 0 || charLength(name) > MAX_PET_NAME_CHARS) {
    throw createAppError(
      "VALIDATION_ERROR",
      "宠物名称不能为空且不能超过 30 字",
    );
  }

  if (params.species !== "猫" && params.species !== "狗") {
    throw createAppError("VALIDATION_ERROR", "目前仅支持猫、狗");
  }

  const note = params.note.trim();

  if (charLength(note) > MAX_PET_NOTE_CHARS) {
    throw createAppError("VALIDATION_ERROR", "宠物说明不能超过 300 字");
  }

  const trimmedImage = params.image.trim();
  const defaultImage =
    params.species === "猫" ? DEFAULT_CAT_IMAGE : DEFAULT_DOG_IMAGE;
  let imageStorageId: Id<"_storage"> | null = null;
  let imageUrl = defaultImage;

  if (trimmedImage.length > 0) {
    const resolved = await resolveOwnedStorageId(
      ctx,
      trimmedImage,
      params.ownerId,
      { allowAssetPaths: true },
    );
    imageStorageId = resolved.storageId;
    imageUrl = resolved.fallbackUrl;
  }

  const flags = params.flags
    .map((flag) => flag.trim())
    .filter((flag) => flag.length > 0);

  const petFields = {
    age: params.age.trim(),
    breed: params.breed.trim(),
    flags,
    imageStorageId,
    imageUrl,
    name,
    note,
    ownerId: params.ownerId,
    species: params.species,
    updatedAt: params.now,
  };
  const petId = await ctx.db.insert("pets", petFields);

  return await buildPetView(ctx, {
    ...petFields,
    _creationTime: params.now,
    _id: petId,
  });
};

export const updateSitterProfileTx = async (
  ctx: MutationCtx,
  params: {
    acceptedCategories?: string[];
    intro: string;
    maxDogWeightKg?: number;
    now: number;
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

  const patch = {
    acceptedCategories,
    intro,
    maxDogWeightKg,
    updatedAt: params.now,
  };

  await ctx.db.patch("users", user._id, patch);

  return await buildStudentView(ctx, { ...user, ...patch }, params.now);
};

export const updateStudentLocationTx = async (
  ctx: MutationCtx,
  params: {
    latitude: number;
    longitude: number;
    now: number;
    radiusKm?: number;
    userId: Id<"users">;
  },
): Promise<StudentLocationView> => {
  await getUserOrThrow(ctx, params.userId);

  if (!isValidCoord(params.latitude, params.longitude)) {
    throw createAppError(
      "VALIDATION_ERROR",
      "定位坐标无效，请重新选择当前位置",
    );
  }

  const rawRadius = params.radiusKm ?? 0;
  const radiusKm = rawRadius === 0 ? DEFAULT_DISPATCH_RADIUS_KM : rawRadius;

  if (radiusKm < 1 || radiusKm > MAX_DISPATCH_RADIUS_KM) {
    throw createAppError("VALIDATION_ERROR", "接单范围必须在 1–5 公里之间");
  }

  await ctx.db.patch("users", params.userId, {
    locationUpdatedAt: params.now,
    serviceLatitude: params.latitude,
    serviceLongitude: params.longitude,
    serviceRadiusKm: radiusKm,
    updatedAt: params.now,
  });

  return {
    latitude: params.latitude,
    locationEnabled: true,
    longitude: params.longitude,
    radiusKm,
    updatedAt: toIsoString(params.now),
  };
};

export const findNearbySitters = async (
  ctx: QueryCtx,
  params: {
    category?: string;
    lat: number;
    lng: number;
    now: number;
    radiusKm?: number;
  },
): Promise<StudentView[]> => {
  if (!isValidCoord(params.lat, params.lng)) {
    throw createAppError("VALIDATION_ERROR", "请提供有效的位置坐标");
  }

  const rawRadius = params.radiusKm ?? 0;
  const effectiveSearchRadius =
    rawRadius <= 0 || rawRadius > MAX_DISPATCH_RADIUS_KM
      ? DEFAULT_DISPATCH_RADIUS_KM
      : rawRadius;
  const category = normalizeOptionalCategory(params.category);
  const results: StudentView[] = [];

  for await (const user of ctx.db
    .query("users")
    .withIndex("by_owner_verified_and_account_status", (q) =>
      q.eq("ownerVerified", true).eq("accountStatus", "ACTIVE"),
    )) {
    if (
      user.serviceLatitude === null ||
      user.serviceLongitude === null ||
      !isValidCoord(user.serviceLatitude, user.serviceLongitude)
    ) {
      continue;
    }

    const dist = haversineDistanceKm(
      params.lat,
      params.lng,
      user.serviceLatitude,
      user.serviceLongitude,
    );
    const sitterRadius =
      user.serviceRadiusKm > 0 ? user.serviceRadiusKm : effectiveSearchRadius;
    const effectiveRadius = Math.min(effectiveSearchRadius, sitterRadius);

    if (dist > effectiveRadius) {
      continue;
    }

    const acceptedCategories: ServiceCategory[] =
      user.acceptedCategories.length > 0
        ? user.acceptedCategories
        : ["FEEDING", "WALKING"];

    if (category !== null && !acceptedCategories.includes(category)) {
      continue;
    }

    const avatar = await resolveMediaUrl(
      ctx,
      user.avatarStorageId,
      user.avatarUrl,
    );
    const activeBadge = isStudentVerificationActive(user, params.now);
    const effectiveStudent = getEffectiveStudentFields(user, params.now);
    const earlyBirdRemaining =
      user.earlyBird && user.earlyBirdQuota > user.earlyBirdUsed
        ? user.earlyBirdQuota - user.earlyBirdUsed
        : 0;

    results.push({
      acceptedCategories,
      avatar,
      badges: computeSitterBadges(user, params.now),
      distanceKm: roundKm(dist),
      doneCount: user.doneCount,
      earlyBird: user.earlyBird,
      earlyBirdRemaining,
      id: user._id,
      intro: user.intro,
      locationEnabled: true,
      maxDogWeightKg:
        user.maxDogWeightKg > 0 ? user.maxDogWeightKg : MAX_WALK_DOG_WEIGHT_KG,
      name: user.name,
      rating: user.rating,
      school: user.school,
      serviceRadiusKm: user.serviceRadiusKm,
      verification: activeBadge ? "实名+高校学籍徽章" : "实名核验",
      verificationNote: "",
      verificationStatus: effectiveStudent.studentStatus,
      verified: true,
    });
  }

  results.sort((a, b) => {
    if (a.rating !== b.rating) {
      return b.rating - a.rating;
    }

    if (a.doneCount !== b.doneCount) {
      return b.doneCount - a.doneCount;
    }

    return a.distanceKm - b.distanceKm;
  });

  return results;
};

const loadSitterReviewSnippets = async (
  ctx: QueryCtx,
  sitterId: Id<"users">,
  limit: number,
): Promise<Infer<typeof sitterReviewSnippetValidator>[]> => {
  const recent = await ctx.db
    .query("reviews")
    .withIndex("by_reviewee_id_and_role", (q) =>
      q.eq("revieweeId", sitterId).eq("role", "OWNER"),
    )
    .order("desc")
    .take(limit * 3);

  const snippets: Infer<typeof sitterReviewSnippetValidator>[] = [];

  for (const review of recent) {
    if (snippets.length >= limit) {
      break;
    }

    const trimmedComment = review.comment.trim();

    if (trimmedComment.length === 0) {
      continue;
    }

    const reviewer = await ctx.db.get("users", review.reviewerId);
    const parts = getShanghaiDateParts(review._creationTime);
    const month = String(parts.month).padStart(2, "0");
    const day = String(parts.day).padStart(2, "0");

    snippets.push({
      comment: trimmedComment,
      dateText: `${month}-${day}`,
      reviewerName: maskReviewerName(reviewer?.name ?? ""),
      stars: review.stars,
    });
  }

  return snippets;
};

export const matchSittersForOrigin = async (
  ctx: QueryCtx,
  params: {
    category?: string;
    lat: number;
    lng: number;
    now: number;
    originName?: string;
  },
): Promise<SitterMatchResultView> => {
  if (!isValidCoord(params.lat, params.lng)) {
    throw createAppError("VALIDATION_ERROR", "请提供有效的位置坐标");
  }

  const category = normalizeOptionalCategory(params.category);
  const within5: MatchCandidate[] = [];
  const within10: MatchCandidate[] = [];

  for await (const user of ctx.db
    .query("users")
    .withIndex("by_owner_verified_and_account_status", (q) =>
      q.eq("ownerVerified", true).eq("accountStatus", "ACTIVE"),
    )) {
    if (
      user.serviceLatitude === null ||
      user.serviceLongitude === null ||
      !isValidCoord(user.serviceLatitude, user.serviceLongitude)
    ) {
      continue;
    }

    const acceptedCategories: ServiceCategory[] =
      user.acceptedCategories.length > 0
        ? user.acceptedCategories
        : ["FEEDING", "WALKING"];

    if (category !== null && !acceptedCategories.includes(category)) {
      continue;
    }

    const dist = haversineDistanceKm(
      params.lat,
      params.lng,
      user.serviceLatitude,
      user.serviceLongitude,
    );

    if (dist > MATCH_EXPANDED_RADIUS_KM) {
      continue;
    }

    const in5Km = dist <= MATCH_PRIMARY_RADIUS_KM;
    const badges = computeSitterBadges(user, params.now);
    const score = computeMatchScore(
      user.rating,
      user.doneCount,
      dist,
      badges.length,
      in5Km,
    );
    const avatar = await resolveMediaUrl(
      ctx,
      user.avatarStorageId,
      user.avatarUrl,
    );

    const candidate: MatchCandidate = {
      in5Km,
      score,
      sitter: {
        acceptedCategories,
        avatar,
        badges,
        distanceKm: roundKm(dist),
        distanceTier: in5Km ? "5km" : "10km",
        doneCount: user.doneCount,
        id: user._id,
        intro: user.intro,
        name: user.name,
        rating: user.rating,
        recommended: false,
        recommendReason: "",
        reviews: [],
        school: user.school,
      },
    };

    if (in5Km) {
      within5.push(candidate);
    } else {
      within10.push(candidate);
    }
  }

  const sortCandidates = (list: MatchCandidate[]): void => {
    list.sort((a, b) => {
      if (a.score !== b.score) {
        return b.score - a.score;
      }

      if (a.sitter.distanceKm !== b.sitter.distanceKm) {
        return a.sitter.distanceKm - b.sitter.distanceKm;
      }

      return b.sitter.doneCount - a.sitter.doneCount;
    });
  };

  sortCandidates(within5);
  sortCandidates(within10);

  const selected = within5.slice(0, MATCH_TARGET_COUNT);
  let expandedTo10Km = false;
  let searchRadiusKm = MATCH_PRIMARY_RADIUS_KM;

  if (selected.length < MATCH_TARGET_COUNT && within10.length > 0) {
    expandedTo10Km = true;
    searchRadiusKm = MATCH_EXPANDED_RADIUS_KM;
    const remaining = MATCH_TARGET_COUNT - selected.length;
    selected.push(...within10.slice(0, remaining));
  }

  const sitters: MatchedSitterView[] = [];

  for (const [index, entry] of selected.entries()) {
    const reviews = await loadSitterReviewSnippets(ctx, entry.sitter.id, 2);
    const hydrated: MatchedSitterView = {
      ...entry.sitter,
      recommended: index === 0,
      recommendReason: index === 0 ? buildRecommendReason(entry.sitter) : "",
      reviews,
    };

    sitters.push(hydrated);
  }

  let matchSummary = `已按你的地址优先匹配 5km 内，为你精选 ${String(sitters.length)} 位宠护师`;

  if (expandedTo10Km) {
    matchSummary = `5km 内不足 5 位，已自动扩展至 10km，为你精选 ${String(sitters.length)} 位宠护师`;
  } else if (sitters.length === 0) {
    matchSummary = "周边 10km 内暂无在线宠护师，请稍后重试或调整服务地址";
  }

  return {
    expandedTo10Km,
    matchSummary,
    originName: (params.originName ?? "").trim(),
    searchRadiusKm,
    sitters,
  };
};

export const listReviewsForUser = async (
  ctx: QueryCtx,
  params: {
    limit: number;
    role: string;
    targetId: string;
  },
): Promise<ReviewView[]> => {
  const userId = ctx.db.normalizeId("users", params.targetId.trim());

  if (userId === null) {
    return [];
  }

  const normalizedRole = params.role.trim().toUpperCase();
  const role: Doc<"reviews">["role"] =
    normalizedRole === "SITTER" ? "SITTER" : "OWNER";
  const safeLimit =
    params.limit <= 0 || params.limit > MAX_REVIEWS_LIMIT ? 20 : params.limit;

  const docs = await ctx.db
    .query("reviews")
    .withIndex("by_reviewee_id_and_role", (q) =>
      q.eq("revieweeId", userId).eq("role", role),
    )
    .order("desc")
    .take(safeLimit);

  return docs.map((doc) => ({
    comment: doc.comment,
    createdAt: toIsoString(doc._creationTime),
    dimensions: doc.dimensions,
    id: doc._id,
    orderId: doc.orderId,
    revieweeId: doc.revieweeId,
    reviewerId: doc.reviewerId,
    role: doc.role,
    stars: doc.stars,
    taskId: doc.taskId,
  }));
};
