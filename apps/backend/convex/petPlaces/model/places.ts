import type { PaginationOptions } from "convex/server";
import type { Infer } from "convex/values";

import { stream } from "convex-helpers/server/stream";
import { v } from "convex/values";

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";

import { clampInt } from "../../lib/db";
import { createAppError } from "../../lib/errors";
import { encodeGeohash, isValidCoord } from "../../lib/geo";
import { charLength, normalizeTrimmed } from "../../lib/text";
import schema from "../../schema";
import {
  dogPolicyValidator,
  partnerStatusValidator,
  petPlaceCategoryValidator,
  petPlaceSourceValidator,
} from "../schema";
import { BEIJING_CITY_NAME, resolveBeijingDistrict } from "./amap";

const DEFAULT_PLACES_PAGE_SIZE = 20;
const MAX_NAME_CHARS = 80;
const MAX_ADDRESS_CHARS = 160;
const MAX_NOTE_CHARS = 500;
const MAX_MAP_POINTS_LIMIT = 500;
const MAX_PLACES_PAGE_SIZE = 100;
const MAX_PLACES_ROWS_READ = 1000;
const STATS_SCAN_LIMIT = 2000;

export const boundPetPlacesPaginationOpts = (
  paginationOpts: PaginationOptions,
): PaginationOptions => ({
  ...paginationOpts,
  maximumRowsRead: clampInt(paginationOpts.maximumRowsRead, {
    defaultValue: MAX_PLACES_ROWS_READ,
    max: MAX_PLACES_ROWS_READ,
    min: 1,
  }),
  numItems: clampInt(paginationOpts.numItems, {
    defaultValue: DEFAULT_PLACES_PAGE_SIZE,
    max: MAX_PLACES_PAGE_SIZE,
    min: 1,
  }),
});

export const petPlaceItemValidator = v.object({
  _creationTime: v.number(),
  _id: v.id("petPlaces"),
  acceptsLargeDog: v.boolean(),
  adcode: v.string(),
  address: v.string(),
  amapPoiId: v.optional(v.string()),
  amapTypeCode: v.string(),
  businessArea: v.string(),
  category: petPlaceCategoryValidator,
  catFriendly: v.boolean(),
  city: v.string(),
  costText: v.string(),
  district: v.string(),
  dogPolicy: dogPolicyValidator,
  geohash4: v.optional(v.string()),
  geohash5: v.optional(v.string()),
  hasOffLeashArea: v.boolean(),
  hasSelfWash: v.boolean(),
  hasWasteBag: v.boolean(),
  latitude: v.union(v.number(), v.null()),
  longitude: v.union(v.number(), v.null()),
  name: v.string(),
  nameKey: v.string(),
  openDataAuthority: v.string(),
  openDataParkLevel: v.string(),
  openTime: v.string(),
  operatorNote: v.string(),
  parkingNote: v.string(),
  partnerStatus: partnerStatusValidator,
  phone: v.string(),
  rating: v.union(v.number(), v.null()),
  source: petPlaceSourceValidator,
  sources: v.array(petPlaceSourceValidator),
  syncedAt: v.number(),
  updatedAt: v.number(),
  verifiedAt: v.union(v.number(), v.null()),
});

export const petPlaceMapPointValidator = v.object({
  _id: v.id("petPlaces"),
  address: v.string(),
  businessArea: v.string(),
  category: petPlaceCategoryValidator,
  catFriendly: v.boolean(),
  district: v.string(),
  dogPolicy: dogPolicyValidator,
  hasOffLeashArea: v.boolean(),
  hasSelfWash: v.boolean(),
  latitude: v.number(),
  longitude: v.number(),
  name: v.string(),
  openTime: v.string(),
  partnerStatus: partnerStatusValidator,
  phone: v.string(),
  rating: v.union(v.number(), v.null()),
  sources: v.array(petPlaceSourceValidator),
});

export const petPlacesStatsValidator = v.object({
  amapConfigured: v.boolean(),
  byDistrict: v.array(
    v.object({
      count: v.number(),
      district: v.string(),
      groomingCount: v.number(),
      parkCount: v.number(),
    }),
  ),
  contactedOrPartneredCount: v.number(),
  dogFriendlyCount: v.number(),
  forbiddenCount: v.number(),
  geocodedCount: v.number(),
  groomingCount: v.number(),
  openDataCount: v.number(),
  parkCount: v.number(),
  totalCount: v.number(),
  unverifiedCount: v.number(),
  vetCount: v.number(),
});

export const placeIngestInputValidator = v.object({
  acceptsLargeDog: v.optional(v.boolean()),
  adcode: v.optional(v.string()),
  address: v.optional(v.string()),
  amapPoiId: v.optional(v.string()),
  amapTypeCode: v.optional(v.string()),
  businessArea: v.optional(v.string()),
  category: petPlaceCategoryValidator,
  catFriendly: v.optional(v.boolean()),
  city: v.optional(v.string()),
  costText: v.optional(v.string()),
  district: v.string(),
  dogPolicy: v.optional(dogPolicyValidator),
  hasOffLeashArea: v.optional(v.boolean()),
  hasSelfWash: v.optional(v.boolean()),
  hasWasteBag: v.optional(v.boolean()),
  latitude: v.union(v.number(), v.null()),
  longitude: v.union(v.number(), v.null()),
  name: v.string(),
  openDataAuthority: v.optional(v.string()),
  openDataParkLevel: v.optional(v.string()),
  openTime: v.optional(v.string()),
  operatorNote: v.optional(v.string()),
  phone: v.optional(v.string()),
  rating: v.optional(v.union(v.number(), v.null())),
  source: petPlaceSourceValidator,
});

export const upsertPlacesResultValidator = v.object({
  created: v.number(),
  skipped: v.number(),
  updated: v.number(),
});

export type PetPlaceCategory = Infer<typeof petPlaceCategoryValidator>;
export type PetPlaceDogPolicy = Infer<typeof dogPolicyValidator>;
export type PetPlaceIngestInput = Infer<typeof placeIngestInputValidator>;
export type PetPlaceItem = Infer<typeof petPlaceItemValidator>;
export type PetPlaceMapPoint = Infer<typeof petPlaceMapPointValidator>;
export type PetPlacePartnerStatus = Infer<typeof partnerStatusValidator>;
export type PetPlaceSource = Infer<typeof petPlaceSourceValidator>;
export type PetPlacesStats = Infer<typeof petPlacesStatsValidator>;
export type UpsertPlacesResult = Infer<typeof upsertPlacesResultValidator>;

export const normalizePlaceNameKey = (
  district: string,
  name: string,
): string => {
  const normalizedDistrict = normalizeTrimmed(district).toLowerCase();
  const normalizedName = normalizeTrimmed(name)
    .toLowerCase()
    .replace(/[（()）\s·•\-—_]/g, "");

  return `${normalizedDistrict}::${normalizedName}`;
};

const computeGeoFields = (
  latitude: null | number,
  longitude: null | number,
): {
  geohash4?: string;
  geohash5?: string;
  latitude: null | number;
  longitude: null | number;
} => {
  if (
    latitude !== null &&
    longitude !== null &&
    isValidCoord(latitude, longitude)
  ) {
    return {
      geohash4: encodeGeohash(latitude, longitude, 4),
      geohash5: encodeGeohash(latitude, longitude, 5),
      latitude,
      longitude,
    };
  }

  return {
    latitude: null,
    longitude: null,
  };
};

const mergeSources = (
  existing: readonly PetPlaceSource[],
  incoming: PetPlaceSource,
): PetPlaceSource[] => {
  const next = new Set<PetPlaceSource>(existing);
  next.add(incoming);

  return [...next].toSorted();
};

const pickNonEmpty = (
  incoming: string | undefined,
  fallback: string,
): string => {
  const trimmed = normalizeTrimmed(incoming);

  return trimmed.length > 0 ? trimmed : fallback;
};

export const buildPetPlacesStream = (
  ctx: QueryCtx,
  filters: {
    category?: PetPlaceCategory;
    district?: string;
    dogPolicy?: PetPlaceDogPolicy;
    partnerStatus?: PetPlacePartnerStatus;
    search?: string;
    source?: PetPlaceSource;
  },
) => {
  const db = stream(ctx.db, schema);
  const categoryFilter = filters.category;
  const districtFilter = normalizeTrimmed(filters.district);
  const dogPolicyFilter = filters.dogPolicy;
  const partnerStatusFilter = filters.partnerStatus;
  const searchLower = normalizeTrimmed(filters.search).toLowerCase();

  const base =
    categoryFilter !== undefined
      ? db
          .query("petPlaces")
          .withIndex("by_category_and_updated_at", (q) =>
            q.eq("category", categoryFilter),
          )
          .order("desc")
      : districtFilter.length > 0
        ? db
            .query("petPlaces")
            .withIndex("by_district_and_updated_at", (q) =>
              q.eq("district", districtFilter),
            )
            .order("desc")
        : dogPolicyFilter !== undefined
          ? db
              .query("petPlaces")
              .withIndex("by_dog_policy_and_updated_at", (q) =>
                q.eq("dogPolicy", dogPolicyFilter),
              )
              .order("desc")
          : partnerStatusFilter !== undefined
            ? db
                .query("petPlaces")
                .withIndex("by_partner_status_and_updated_at", (q) =>
                  q.eq("partnerStatus", partnerStatusFilter),
                )
                .order("desc")
            : db.query("petPlaces").order("desc");

  return base.filterWith(async (doc) => {
    if (filters.category !== undefined && doc.category !== filters.category) {
      return false;
    }

    if (districtFilter.length > 0 && doc.district !== districtFilter) {
      return false;
    }

    if (
      filters.dogPolicy !== undefined &&
      doc.dogPolicy !== filters.dogPolicy
    ) {
      return false;
    }

    if (
      filters.partnerStatus !== undefined &&
      doc.partnerStatus !== filters.partnerStatus
    ) {
      return false;
    }

    if (
      filters.source !== undefined &&
      !doc.sources.includes(filters.source) &&
      doc.source !== filters.source
    ) {
      return false;
    }

    if (searchLower.length > 0) {
      const haystack = [
        doc.name,
        doc.address,
        doc.businessArea,
        doc.district,
        doc.openDataParkLevel,
        doc.operatorNote,
        doc.phone,
      ]
        .join(" ")
        .toLowerCase();

      if (!haystack.includes(searchLower)) {
        return false;
      }
    }

    return true;
  });
};

export const listPetPlaceMapPointsData = async (
  ctx: QueryCtx,
  filters: {
    category?: PetPlaceCategory;
    district?: string;
    dogPolicy?: PetPlaceDogPolicy;
    partnerStatus?: PetPlacePartnerStatus;
    search?: string;
    source?: PetPlaceSource;
  },
): Promise<PetPlaceMapPoint[]> => {
  const docs = await buildPetPlacesStream(ctx, filters).take(
    MAX_MAP_POINTS_LIMIT,
  );
  const points: PetPlaceMapPoint[] = [];

  for (const doc of docs) {
    if (
      doc.latitude === null ||
      doc.longitude === null ||
      !isValidCoord(doc.latitude, doc.longitude)
    ) {
      continue;
    }

    points.push({
      _id: doc._id,
      address: doc.address,
      businessArea: doc.businessArea,
      category: doc.category,
      catFriendly: doc.catFriendly,
      district: doc.district,
      dogPolicy: doc.dogPolicy,
      hasOffLeashArea: doc.hasOffLeashArea,
      hasSelfWash: doc.hasSelfWash,
      latitude: doc.latitude,
      longitude: doc.longitude,
      name: doc.name,
      openTime: doc.openTime,
      partnerStatus: doc.partnerStatus,
      phone: doc.phone,
      rating: doc.rating,
      sources: doc.sources,
    });
  }

  return points;
};

export const getPetPlacesStatsData = async (
  ctx: QueryCtx,
  amapConfigured: boolean,
): Promise<PetPlacesStats> => {
  const docs = await ctx.db
    .query("petPlaces")
    .order("desc")
    .take(STATS_SCAN_LIMIT);
  const districtMap = new Map<
    string,
    {
      count: number;
      district: string;
      groomingCount: number;
      parkCount: number;
    }
  >();

  let parkCount = 0;
  let groomingCount = 0;
  let vetCount = 0;
  let dogFriendlyCount = 0;
  let forbiddenCount = 0;
  let unverifiedCount = 0;
  let contactedOrPartneredCount = 0;
  let geocodedCount = 0;
  let openDataCount = 0;

  for (const doc of docs) {
    if (doc.category === "PARK") {
      parkCount += 1;
    } else if (doc.category === "GROOMING") {
      groomingCount += 1;
    } else {
      vetCount += 1;
    }

    if (doc.dogPolicy === "FRIENDLY" || doc.dogPolicy === "LEASH_ONLY") {
      dogFriendlyCount += 1;
    } else if (doc.dogPolicy === "FORBIDDEN") {
      forbiddenCount += 1;
    } else if (doc.category === "PARK" && doc.dogPolicy === "UNKNOWN") {
      unverifiedCount += 1;
    }

    if (
      doc.partnerStatus === "CONTACTED" ||
      doc.partnerStatus === "PARTNERED"
    ) {
      contactedOrPartneredCount += 1;
    }

    if (
      doc.latitude !== null &&
      doc.longitude !== null &&
      isValidCoord(doc.latitude, doc.longitude)
    ) {
      geocodedCount += 1;
    }

    if (doc.sources.includes("BEIJING_OPEN_DATA")) {
      openDataCount += 1;
    }

    const existing = districtMap.get(doc.district) ?? {
      count: 0,
      district: doc.district,
      groomingCount: 0,
      parkCount: 0,
    };
    existing.count += 1;

    if (doc.category === "PARK") {
      existing.parkCount += 1;
    } else if (doc.category === "GROOMING") {
      existing.groomingCount += 1;
    }

    districtMap.set(doc.district, existing);
  }

  const byDistrict = [...districtMap.values()].toSorted(
    (left, right) => right.count - left.count,
  );

  return {
    amapConfigured,
    byDistrict,
    contactedOrPartneredCount,
    dogFriendlyCount,
    forbiddenCount,
    geocodedCount,
    groomingCount,
    openDataCount,
    parkCount,
    totalCount: docs.length,
    unverifiedCount,
    vetCount,
  };
};

export const upsertPlacesBatchTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    places: readonly PetPlaceIngestInput[];
  },
): Promise<UpsertPlacesResult> => {
  let created = 0;
  let updated = 0;
  let skipped = 0;

  for (const item of params.places) {
    const name = normalizeTrimmed(item.name);

    if (name.length === 0 || charLength(name) > MAX_NAME_CHARS) {
      skipped += 1;
      continue;
    }

    const resolvedDistrict = resolveBeijingDistrict(item.district, item.adcode);
    const district =
      resolvedDistrict?.name ??
      (normalizeTrimmed(item.district) || BEIJING_CITY_NAME);
    const adcode =
      resolvedDistrict?.adcode ?? (normalizeTrimmed(item.adcode) || "110000");
    const nameKey = normalizePlaceNameKey(district, name);
    const amapPoiId = normalizeTrimmed(item.amapPoiId);

    let existing: Doc<"petPlaces"> | null = null;

    if (amapPoiId.length > 0) {
      existing = await ctx.db
        .query("petPlaces")
        .withIndex("by_amap_poi_id", (q) => q.eq("amapPoiId", amapPoiId))
        .first();
    }

    if (existing === null) {
      existing = await ctx.db
        .query("petPlaces")
        .withIndex("by_name_key", (q) => q.eq("nameKey", nameKey))
        .first();
    }

    const geo = computeGeoFields(item.latitude, item.longitude);

    if (existing !== null) {
      const nextGeo =
        geo.latitude !== null && geo.longitude !== null
          ? geo
          : computeGeoFields(existing.latitude, existing.longitude);
      const nextDogPolicy =
        existing.dogPolicy !== "UNKNOWN"
          ? existing.dogPolicy
          : (item.dogPolicy ?? existing.dogPolicy);
      const nextSources = mergeSources(existing.sources, item.source);

      await ctx.db.patch("petPlaces", existing._id, {
        acceptsLargeDog:
          existing.verifiedAt !== null
            ? existing.acceptsLargeDog
            : existing.acceptsLargeDog || Boolean(item.acceptsLargeDog),
        adcode,
        address: pickNonEmpty(item.address, existing.address),
        ...(amapPoiId.length > 0
          ? { amapPoiId }
          : existing.amapPoiId !== undefined
            ? { amapPoiId: existing.amapPoiId }
            : {}),
        amapTypeCode: pickNonEmpty(item.amapTypeCode, existing.amapTypeCode),
        businessArea: pickNonEmpty(item.businessArea, existing.businessArea),
        catFriendly:
          existing.verifiedAt !== null
            ? existing.catFriendly
            : existing.catFriendly || Boolean(item.catFriendly),
        costText: pickNonEmpty(item.costText, existing.costText),
        district,
        dogPolicy: nextDogPolicy,
        ...(nextGeo.geohash4 !== undefined
          ? { geohash4: nextGeo.geohash4 }
          : {}),
        ...(nextGeo.geohash5 !== undefined
          ? { geohash5: nextGeo.geohash5 }
          : {}),
        hasOffLeashArea:
          existing.verifiedAt !== null
            ? existing.hasOffLeashArea
            : existing.hasOffLeashArea || Boolean(item.hasOffLeashArea),
        hasSelfWash:
          existing.verifiedAt !== null
            ? existing.hasSelfWash
            : existing.hasSelfWash || Boolean(item.hasSelfWash),
        hasWasteBag:
          existing.verifiedAt !== null
            ? existing.hasWasteBag
            : existing.hasWasteBag || Boolean(item.hasWasteBag),
        latitude: nextGeo.latitude,
        longitude: nextGeo.longitude,
        nameKey,
        openDataAuthority: pickNonEmpty(
          item.openDataAuthority,
          existing.openDataAuthority,
        ),
        openDataParkLevel: pickNonEmpty(
          item.openDataParkLevel,
          existing.openDataParkLevel,
        ),
        openTime: pickNonEmpty(item.openTime, existing.openTime),
        operatorNote:
          existing.operatorNote.length > 0
            ? existing.operatorNote
            : normalizeTrimmed(item.operatorNote),
        phone: pickNonEmpty(item.phone, existing.phone),
        rating:
          item.rating !== undefined && item.rating !== null
            ? item.rating
            : existing.rating,
        sources: nextSources,
        syncedAt: params.now,
        updatedAt: params.now,
      });

      updated += 1;
      continue;
    }

    await ctx.db.insert("petPlaces", {
      acceptsLargeDog: Boolean(item.acceptsLargeDog),
      adcode,
      address: normalizeTrimmed(item.address),
      ...(amapPoiId.length > 0 ? { amapPoiId } : {}),
      amapTypeCode: normalizeTrimmed(item.amapTypeCode),
      businessArea: normalizeTrimmed(item.businessArea),
      category: item.category,
      catFriendly: Boolean(item.catFriendly),
      city: normalizeTrimmed(item.city) || BEIJING_CITY_NAME,
      costText: normalizeTrimmed(item.costText),
      district,
      dogPolicy: item.dogPolicy ?? "UNKNOWN",
      ...(geo.geohash4 !== undefined ? { geohash4: geo.geohash4 } : {}),
      ...(geo.geohash5 !== undefined ? { geohash5: geo.geohash5 } : {}),
      hasOffLeashArea: Boolean(item.hasOffLeashArea),
      hasSelfWash: Boolean(item.hasSelfWash),
      hasWasteBag: Boolean(item.hasWasteBag),
      latitude: geo.latitude,
      longitude: geo.longitude,
      name,
      nameKey,
      openDataAuthority: normalizeTrimmed(item.openDataAuthority),
      openDataParkLevel: normalizeTrimmed(item.openDataParkLevel),
      openTime: normalizeTrimmed(item.openTime),
      operatorNote: normalizeTrimmed(item.operatorNote),
      parkingNote: "",
      partnerStatus: "NONE",
      phone: normalizeTrimmed(item.phone),
      rating: item.rating ?? null,
      source: item.source,
      sources: [item.source],
      syncedAt: params.now,
      updatedAt: params.now,
      verifiedAt: null,
    });

    created += 1;
  }

  return { created, skipped, updated };
};

export const createManualPetPlaceTx = async (
  ctx: MutationCtx,
  params: {
    acceptsLargeDog?: boolean;
    address: string;
    businessArea?: string;
    category: PetPlaceCategory;
    catFriendly?: boolean;
    costText?: string;
    district: string;
    dogPolicy: PetPlaceDogPolicy;
    hasOffLeashArea?: boolean;
    hasSelfWash?: boolean;
    hasWasteBag?: boolean;
    latitude: null | number;
    longitude: null | number;
    name: string;
    now: number;
    openTime?: string;
    operatorNote?: string;
    parkingNote?: string;
    partnerStatus?: PetPlacePartnerStatus;
    phone?: string;
  },
): Promise<PetPlaceItem> => {
  const name = normalizeTrimmed(params.name);

  if (name.length === 0 || charLength(name) > MAX_NAME_CHARS) {
    throw createAppError("VALIDATION_ERROR", "点位名称需在 1–80 字之间");
  }

  const address = normalizeTrimmed(params.address);

  if (charLength(address) > MAX_ADDRESS_CHARS) {
    throw createAppError("VALIDATION_ERROR", "地址不能超过 160 字");
  }

  const operatorNote = normalizeTrimmed(params.operatorNote);

  if (charLength(operatorNote) > MAX_NOTE_CHARS) {
    throw createAppError("VALIDATION_ERROR", "运营备注不能超过 500 字");
  }

  const resolvedDistrict = resolveBeijingDistrict(params.district);

  if (resolvedDistrict === null) {
    throw createAppError("VALIDATION_ERROR", "请选择有效的北京市行政区");
  }

  const nameKey = normalizePlaceNameKey(resolvedDistrict.name, name);
  const duplicate = await ctx.db
    .query("petPlaces")
    .withIndex("by_name_key", (q) => q.eq("nameKey", nameKey))
    .first();

  if (duplicate !== null) {
    throw createAppError("CONFLICT", "该区县下已存在同名点位，请直接搜索编辑");
  }

  const geo = computeGeoFields(params.latitude, params.longitude);
  const id = await ctx.db.insert("petPlaces", {
    acceptsLargeDog: Boolean(params.acceptsLargeDog),
    adcode: resolvedDistrict.adcode,
    address,
    amapTypeCode: "",
    businessArea: normalizeTrimmed(params.businessArea),
    category: params.category,
    catFriendly: Boolean(params.catFriendly),
    city: BEIJING_CITY_NAME,
    costText: normalizeTrimmed(params.costText),
    district: resolvedDistrict.name,
    dogPolicy: params.dogPolicy,
    ...(geo.geohash4 !== undefined ? { geohash4: geo.geohash4 } : {}),
    ...(geo.geohash5 !== undefined ? { geohash5: geo.geohash5 } : {}),
    hasOffLeashArea: Boolean(params.hasOffLeashArea),
    hasSelfWash: Boolean(params.hasSelfWash),
    hasWasteBag: Boolean(params.hasWasteBag),
    latitude: geo.latitude,
    longitude: geo.longitude,
    name,
    nameKey,
    openDataAuthority: "",
    openDataParkLevel: "",
    openTime: normalizeTrimmed(params.openTime),
    operatorNote,
    parkingNote: normalizeTrimmed(params.parkingNote),
    partnerStatus: params.partnerStatus ?? "NONE",
    phone: normalizeTrimmed(params.phone),
    rating: null,
    source: "MANUAL",
    sources: ["MANUAL"],
    syncedAt: params.now,
    updatedAt: params.now,
    verifiedAt: params.now,
  });

  const createdDoc = await ctx.db.get("petPlaces", id);

  if (createdDoc === null) {
    throw createAppError("INTERNAL_ERROR", "创建点位失败");
  }

  return createdDoc;
};

export const updatePetPlaceTx = async (
  ctx: MutationCtx,
  params: {
    acceptsLargeDog?: boolean;
    address?: string;
    businessArea?: string;
    catFriendly?: boolean;
    costText?: string;
    dogPolicy?: PetPlaceDogPolicy;
    hasOffLeashArea?: boolean;
    hasSelfWash?: boolean;
    hasWasteBag?: boolean;
    id: Id<"petPlaces">;
    latitude?: null | number;
    longitude?: null | number;
    now: number;
    openTime?: string;
    operatorNote?: string;
    parkingNote?: string;
    partnerStatus?: PetPlacePartnerStatus;
    phone?: string;
  },
): Promise<PetPlaceItem> => {
  const existing = await ctx.db.get("petPlaces", params.id);

  if (existing === null) {
    throw createAppError("NOT_FOUND", "点位不存在");
  }

  const nextAddress =
    params.address !== undefined
      ? normalizeTrimmed(params.address)
      : existing.address;

  if (charLength(nextAddress) > MAX_ADDRESS_CHARS) {
    throw createAppError("VALIDATION_ERROR", "地址不能超过 160 字");
  }

  const nextNote =
    params.operatorNote !== undefined
      ? normalizeTrimmed(params.operatorNote)
      : existing.operatorNote;

  if (charLength(nextNote) > MAX_NOTE_CHARS) {
    throw createAppError("VALIDATION_ERROR", "运营备注不能超过 500 字");
  }

  const nextParkingNote =
    params.parkingNote !== undefined
      ? normalizeTrimmed(params.parkingNote)
      : existing.parkingNote;

  if (charLength(nextParkingNote) > MAX_NOTE_CHARS) {
    throw createAppError("VALIDATION_ERROR", "停车与入园说明不能超过 500 字");
  }

  const nextLat =
    params.latitude !== undefined ? params.latitude : existing.latitude;
  const nextLng =
    params.longitude !== undefined ? params.longitude : existing.longitude;
  const nextGeo = computeGeoFields(nextLat, nextLng);

  const patch = {
    acceptsLargeDog: params.acceptsLargeDog ?? existing.acceptsLargeDog,
    address: nextAddress,
    businessArea:
      params.businessArea !== undefined
        ? normalizeTrimmed(params.businessArea)
        : existing.businessArea,
    catFriendly: params.catFriendly ?? existing.catFriendly,
    costText:
      params.costText !== undefined
        ? normalizeTrimmed(params.costText)
        : existing.costText,
    dogPolicy: params.dogPolicy ?? existing.dogPolicy,
    geohash4: nextGeo.geohash4,
    geohash5: nextGeo.geohash5,
    hasOffLeashArea: params.hasOffLeashArea ?? existing.hasOffLeashArea,
    hasSelfWash: params.hasSelfWash ?? existing.hasSelfWash,
    hasWasteBag: params.hasWasteBag ?? existing.hasWasteBag,
    latitude: nextGeo.latitude,
    longitude: nextGeo.longitude,
    openTime:
      params.openTime !== undefined
        ? normalizeTrimmed(params.openTime)
        : existing.openTime,
    operatorNote: nextNote,
    parkingNote: nextParkingNote,
    partnerStatus: params.partnerStatus ?? existing.partnerStatus,
    phone:
      params.phone !== undefined
        ? normalizeTrimmed(params.phone)
        : existing.phone,
    updatedAt: params.now,
    verifiedAt: params.now,
  };

  await ctx.db.patch("petPlaces", existing._id, patch);

  return {
    ...existing,
    ...patch,
  };
};

export const deletePetPlaceTx = async (
  ctx: MutationCtx,
  id: Id<"petPlaces">,
): Promise<{ deleted: true; name: string }> => {
  const existing = await ctx.db.get("petPlaces", id);

  if (existing === null) {
    throw createAppError("NOT_FOUND", "点位不存在");
  }

  await ctx.db.delete("petPlaces", existing._id);

  return {
    deleted: true,
    name: existing.name,
  };
};
