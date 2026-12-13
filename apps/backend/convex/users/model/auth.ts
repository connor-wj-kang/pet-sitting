import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import type { LoginSessionView } from "./validators";

import { createAppError } from "../../lib/errors";
import { DEFAULT_DISPATCH_RADIUS_KM } from "../../lib/geo";
import {
  generateSessionToken,
  hashSessionToken,
  SESSION_TTL_MS,
} from "../../lib/session";
import { truncateChars } from "../../lib/text";
import { toIsoString } from "../../lib/time";
import { resolveOwnedStorageId } from "../../uploads/model";
import { buildProfileView, getUserOrThrow } from "./profile";
import {
  DEFAULT_EARLY_BIRD_QUOTA,
  MAX_NAME_CHARS,
  MAX_WALK_DOG_WEIGHT_KG,
} from "./validators";

const EXPIRED_SESSION_CLEANUP_BATCH = 50;
const HTTPS_AVATAR_PATTERN = /^https:\/\/\S+$/i;

const defaultDisplayName = (raw: string): string => {
  const trimmed = raw.trim();

  if (trimmed.length === 0) {
    return "喂宠用户";
  }

  return truncateChars(trimmed, MAX_NAME_CHARS);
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
      isSitter: false,
      locationUpdatedAt: null,
      maxDogWeightKg: MAX_WALK_DOG_WEIGHT_KG,
      name: defaultDisplayName(params.nickname),
      openId,
      ownerVerified: false,
      phoneMask: params.phoneMask.trim(),
      primaryRole: "OWNER",
      rating: 0,
      school: "",
      serviceGeohash4: "",
      serviceGeohash5: "",
      serviceLatitude: null,
      serviceLongitude: null,
      serviceRadiusKm: DEFAULT_DISPATCH_RADIUS_KM,
      sitterLocationActive: false,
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
