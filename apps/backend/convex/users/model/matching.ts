import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type {
  MatchedSitterView,
  ReviewView,
  ServiceCategory,
  SitterMatchResultView,
  SitterReviewSnippet,
  StudentLocationView,
  StudentView,
} from "./validators";

import { batchGetById } from "../../lib/db";
import { createAppError } from "../../lib/errors";
import {
  DEFAULT_DISPATCH_RADIUS_KM,
  getGeohashSearchPrefixes,
  haversineDistanceKm,
  isValidCoord,
  MAX_DISPATCH_RADIUS_KM,
  roundKm,
} from "../../lib/geo";
import { getShanghaiDateParts, toIsoString } from "../../lib/time";
import { resolveMediaUrl } from "../../uploads/model";
import { getOwnerAddressForUser } from "./addresses";
import {
  buildStudentView,
  computeSitterBadges,
  computeSitterLocationIndexFields,
  effectiveAcceptedCategories,
  effectiveServiceRadiusKm,
  getActiveUserOrThrow,
  resolveEffectiveIsSitter,
} from "./profile";

type NearbyCandidate = {
  distanceKm: number;
  user: Doc<"users">;
};

type RawMatchCandidate = {
  acceptedCategories: ServiceCategory[];
  badges: string[];
  distanceKm: number;
  in5Km: boolean;
  score: number;
  user: Doc<"users">;
};

const LEGACY_UNINDEXED_SITTER_SCAN_LIMIT = 200;
const MATCH_EXPANDED_RADIUS_KM = 10;
const MATCH_PRIMARY_RADIUS_KM = 5;
const MATCH_TARGET_COUNT = 5;
const MAX_NEARBY_SITTERS_LIMIT = 50;
const MAX_REVIEWS_LIMIT = 100;
const MAX_SITTERS_PER_GEOHASH_CELL = 100;

const normalizeOptionalCategory = (
  raw: string | undefined,
): null | ServiceCategory => {
  const normalized = (raw ?? "").trim().toUpperCase();

  if (normalized === "FEEDING" || normalized === "WALKING") {
    return normalized;
  }

  return null;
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

const buildRecommendReason = (
  sitter: Pick<MatchedSitterView, "distanceKm" | "doneCount" | "rating">,
): string => {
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

const queryIndexedSittersByGeohash = async (
  ctx: QueryCtx,
  lat: number,
  lng: number,
  radiusKm: number,
  precision: 4 | 5,
): Promise<Doc<"users">[]> => {
  const prefixes = getGeohashSearchPrefixes(lat, lng, radiusKm, precision);
  const buckets = await Promise.all(
    prefixes.map((prefix) =>
      precision === 5
        ? ctx.db
            .query("users")
            .withIndex("by_sitter_active_and_geohash5", (q) =>
              q.eq("sitterLocationActive", true).eq("serviceGeohash5", prefix),
            )
            .take(MAX_SITTERS_PER_GEOHASH_CELL)
        : ctx.db
            .query("users")
            .withIndex("by_sitter_active_and_geohash4", (q) =>
              q.eq("sitterLocationActive", true).eq("serviceGeohash4", prefix),
            )
            .take(MAX_SITTERS_PER_GEOHASH_CELL),
    ),
  );

  return buckets.flat();
};

const queryLegacyUnindexedSitters = async (
  ctx: QueryCtx,
): Promise<Doc<"users">[]> => {
  const rows = await ctx.db
    .query("users")
    .withIndex("by_owner_verified_and_account_status", (q) =>
      q.eq("ownerVerified", true).eq("accountStatus", "ACTIVE"),
    )
    .take(LEGACY_UNINDEXED_SITTER_SCAN_LIMIT);

  return rows.filter(
    (user) =>
      user.sitterLocationActive === undefined && resolveEffectiveIsSitter(user),
  );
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
  const user = await getActiveUserOrThrow(ctx, params.userId);

  if (!isValidCoord(params.latitude, params.longitude)) {
    throw createAppError(
      "VALIDATION_ERROR",
      "定位坐标无效，请重新选择当前位置",
    );
  }

  const rawRadius = params.radiusKm ?? 0;
  const fallbackRadius =
    user.serviceRadiusKm >= 1 && user.serviceRadiusKm <= MAX_DISPATCH_RADIUS_KM
      ? user.serviceRadiusKm
      : DEFAULT_DISPATCH_RADIUS_KM;
  const radiusKm = rawRadius === 0 ? fallbackRadius : rawRadius;

  if (radiusKm < 1 || radiusKm > MAX_DISPATCH_RADIUS_KM) {
    throw createAppError("VALIDATION_ERROR", "接单范围必须在 1–20 公里之间");
  }

  await ctx.db.patch("users", params.userId, {
    ...computeSitterLocationIndexFields({
      ...user,
      serviceLatitude: params.latitude,
      serviceLongitude: params.longitude,
    }),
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
    viewerId?: Id<"users">;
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
  const precision: 4 | 5 =
    effectiveSearchRadius <= DEFAULT_DISPATCH_RADIUS_KM ? 5 : 4;

  let pool = await queryIndexedSittersByGeohash(
    ctx,
    params.lat,
    params.lng,
    effectiveSearchRadius,
    precision,
  );

  if (pool.length === 0) {
    pool = await queryLegacyUnindexedSitters(ctx);
  }

  const candidates: NearbyCandidate[] = [];

  for (const user of pool) {
    if (params.viewerId !== undefined && user._id === params.viewerId) {
      continue;
    }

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

    const acceptedCategories = effectiveAcceptedCategories(user);

    if (category !== null && !acceptedCategories.includes(category)) {
      continue;
    }

    candidates.push({
      distanceKm: roundKm(dist),
      user,
    });
  }

  candidates.sort((a, b) => {
    if (a.user.rating !== b.user.rating) {
      return b.user.rating - a.user.rating;
    }

    if (a.user.doneCount !== b.user.doneCount) {
      return b.user.doneCount - a.user.doneCount;
    }

    return a.distanceKm - b.distanceKm;
  });

  const topCandidates = candidates.slice(0, MAX_NEARBY_SITTERS_LIMIT);

  return await Promise.all(
    topCandidates.map(
      async ({ distanceKm, user }) =>
        await buildStudentView(ctx, user, params.now, {
          distanceKm,
          includeVerificationNote: false,
        }),
    ),
  );
};

const loadSitterReviewSnippets = async (
  ctx: QueryCtx,
  sitterId: Id<"users">,
  limit: number,
): Promise<SitterReviewSnippet[]> => {
  const recent = await ctx.db
    .query("reviews")
    .withIndex("by_reviewee_id_and_role", (q) =>
      q.eq("revieweeId", sitterId).eq("role", "OWNER"),
    )
    .order("desc")
    .take(limit * 3);

  const selected: { comment: string; review: Doc<"reviews"> }[] = [];

  for (const review of recent) {
    if (selected.length >= limit) {
      break;
    }

    const comment = review.comment.trim();

    if (comment.length > 0) {
      selected.push({ comment, review });
    }
  }

  if (selected.length === 0) {
    return [];
  }

  const reviewersById = await batchGetById(
    ctx.db,
    "users",
    selected.map((entry) => entry.review.reviewerId),
  );

  return selected.map(({ comment, review }) => {
    const reviewer = reviewersById.get(review.reviewerId);
    const parts = getShanghaiDateParts(review._creationTime);
    const month = String(parts.month).padStart(2, "0");
    const day = String(parts.day).padStart(2, "0");

    return {
      comment,
      dateText: `${month}-${day}`,
      reviewerName: maskReviewerName(reviewer?.name ?? ""),
      stars: review.stars,
    };
  });
};

const sortMatchCandidates = (list: RawMatchCandidate[]): void => {
  list.sort((a, b) => {
    if (a.score !== b.score) {
      return b.score - a.score;
    }

    if (a.distanceKm !== b.distanceKm) {
      return a.distanceKm - b.distanceKm;
    }

    return b.user.doneCount - a.user.doneCount;
  });
};

const matchSittersForOrigin = async (
  ctx: QueryCtx,
  params: {
    category?: string;
    lat: number;
    lng: number;
    now: number;
    originName?: string;
    viewerId?: Id<"users">;
  },
): Promise<SitterMatchResultView> => {
  if (!isValidCoord(params.lat, params.lng)) {
    throw createAppError("VALIDATION_ERROR", "请提供有效的位置坐标");
  }

  const category = normalizeOptionalCategory(params.category);
  const seenUserIds = new Set<Id<"users">>();
  const within5: RawMatchCandidate[] = [];
  const within10: RawMatchCandidate[] = [];

  const collectUsers = (users: readonly Doc<"users">[]): void => {
    for (const user of users) {
      if (seenUserIds.has(user._id)) {
        continue;
      }

      seenUserIds.add(user._id);

      if (params.viewerId !== undefined && user._id === params.viewerId) {
        continue;
      }

      if (
        user.serviceLatitude === null ||
        user.serviceLongitude === null ||
        !isValidCoord(user.serviceLatitude, user.serviceLongitude)
      ) {
        continue;
      }

      const acceptedCategories = effectiveAcceptedCategories(user);

      if (category !== null && !acceptedCategories.includes(category)) {
        continue;
      }

      const dist = haversineDistanceKm(
        params.lat,
        params.lng,
        user.serviceLatitude,
        user.serviceLongitude,
      );
      const sitterRadiusKm = effectiveServiceRadiusKm(user);

      if (dist > Math.min(MATCH_EXPANDED_RADIUS_KM, sitterRadiusKm)) {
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

      const candidate: RawMatchCandidate = {
        acceptedCategories,
        badges,
        distanceKm: roundKm(dist),
        in5Km,
        score,
        user,
      };

      if (in5Km) {
        within5.push(candidate);
      } else {
        within10.push(candidate);
      }
    }
  };

  const primaryDocs = await queryIndexedSittersByGeohash(
    ctx,
    params.lat,
    params.lng,
    MATCH_PRIMARY_RADIUS_KM,
    5,
  );
  collectUsers(primaryDocs);

  if (within5.length < MATCH_TARGET_COUNT) {
    const expandedDocs = await queryIndexedSittersByGeohash(
      ctx,
      params.lat,
      params.lng,
      MATCH_EXPANDED_RADIUS_KM,
      4,
    );
    collectUsers(expandedDocs);

    if (primaryDocs.length === 0 && expandedDocs.length === 0) {
      const legacyDocs = await queryLegacyUnindexedSitters(ctx);
      collectUsers(legacyDocs);
    }
  }

  sortMatchCandidates(within5);
  sortMatchCandidates(within10);

  const selected = within5.slice(0, MATCH_TARGET_COUNT);
  let expandedTo10Km = false;
  let searchRadiusKm = MATCH_PRIMARY_RADIUS_KM;

  if (selected.length < MATCH_TARGET_COUNT && within10.length > 0) {
    expandedTo10Km = true;
    searchRadiusKm = MATCH_EXPANDED_RADIUS_KM;
    const remaining = MATCH_TARGET_COUNT - selected.length;
    selected.push(...within10.slice(0, remaining));
  } else if (selected.length === 0) {
    searchRadiusKm = MATCH_EXPANDED_RADIUS_KM;
  }

  const sitters = await Promise.all(
    selected.map(async (entry, index): Promise<MatchedSitterView> => {
      const [avatar, reviews] = await Promise.all([
        resolveMediaUrl(ctx, entry.user.avatarStorageId, entry.user.avatarUrl),
        loadSitterReviewSnippets(ctx, entry.user._id, 2),
      ]);

      return {
        acceptedCategories: entry.acceptedCategories,
        avatar,
        badges: entry.badges,
        distanceKm: entry.distanceKm,
        distanceTier: entry.in5Km ? "5km" : "10km",
        doneCount: entry.user.doneCount,
        id: entry.user._id,
        intro: entry.user.intro,
        name: entry.user.name,
        rating: entry.user.rating,
        recommended: index === 0,
        recommendReason:
          index === 0
            ? buildRecommendReason({
                distanceKm: entry.distanceKm,
                doneCount: entry.user.doneCount,
                rating: entry.user.rating,
              })
            : "",
        reviews,
        school: entry.user.school,
      };
    }),
  );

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

export const matchSittersForUser = async (
  ctx: QueryCtx,
  params: {
    category?: string;
    lat?: number;
    lng?: number;
    now: number;
    userId: Id<"users">;
  },
): Promise<SitterMatchResultView> => {
  if (params.lat !== undefined && params.lng !== undefined) {
    return await matchSittersForOrigin(ctx, {
      ...(params.category !== undefined ? { category: params.category } : {}),
      lat: params.lat,
      lng: params.lng,
      now: params.now,
      originName: "",
      viewerId: params.userId,
    });
  }

  const address = await getOwnerAddressForUser(ctx, params.userId);

  if (address === null || !isValidCoord(address.latitude, address.longitude)) {
    throw createAppError(
      "ADDRESS_REQUIRED",
      "请先在「我的 → 地址管理」中设置服务地址",
    );
  }

  const originName =
    address.locationName.length > 0 ? address.locationName : address.community;

  return await matchSittersForOrigin(ctx, {
    ...(params.category !== undefined ? { category: params.category } : {}),
    lat: address.latitude,
    lng: address.longitude,
    now: params.now,
    originName,
    viewerId: params.userId,
  });
};

export const listReviewsForUser = async (
  ctx: QueryCtx,
  params: {
    limit: number;
    targetId: string;
    viewerId: Id<"users">;
  },
): Promise<ReviewView[]> => {
  const userId = ctx.db.normalizeId("users", params.targetId.trim());

  if (userId === null || userId === params.viewerId) {
    return [];
  }

  const targetUser = await ctx.db.get("users", userId);

  if (
    targetUser === null ||
    targetUser.accountStatus !== "ACTIVE" ||
    !resolveEffectiveIsSitter(targetUser)
  ) {
    return [];
  }

  const safeLimit =
    params.limit <= 0 || params.limit > MAX_REVIEWS_LIMIT ? 20 : params.limit;

  const docs = await ctx.db
    .query("reviews")
    .withIndex("by_reviewee_id_and_role", (q) =>
      q.eq("revieweeId", userId).eq("role", "OWNER"),
    )
    .order("desc")
    .take(safeLimit);

  const reviewersById = await batchGetById(
    ctx.db,
    "users",
    docs.map((doc) => doc.reviewerId),
  );

  return docs.map((doc) => {
    const reviewer = reviewersById.get(doc.reviewerId);

    return {
      comment: doc.comment,
      createdAt: toIsoString(doc._creationTime),
      dimensions: doc.dimensions,
      id: doc._id,
      revieweeId: doc.revieweeId,
      reviewerName: maskReviewerName(reviewer?.name ?? ""),
      role: "OWNER" as const,
      stars: doc.stars,
    };
  });
};
