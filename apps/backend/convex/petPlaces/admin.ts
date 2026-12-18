import { literals } from "convex-helpers/validators";
import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";

import type { PetPlaceIngestInput, UpsertPlacesResult } from "./model";

import { internal } from "../_generated/api";
import { env } from "../_generated/server";
import { recordAuditLog } from "../lib/audit";
import { createAppError } from "../lib/errors";
import { adminAction, adminMutation, adminQuery } from "../lib/functions";
import {
  boundPetPlacesPaginationOpts,
  buildPetPlacesStream,
  createManualPetPlaceTx,
  deletePetPlaceTx,
  fetchAmapPlaces,
  geocodeBeijingPlace,
  getPetPlacesStatsData,
  listPetPlaceMapPointsData,
  parseBeijingOpenDataPayload,
  petPlaceItemValidator,
  petPlaceMapPointValidator,
  petPlacesStatsValidator,
  updatePetPlaceTx,
} from "./model";
import {
  dogPolicyValidator,
  partnerStatusValidator,
  petPlaceCategoryValidator,
  petPlaceSourceValidator,
} from "./schema";

const MAX_GEOCODE_PER_IMPORT = 40;

const syncAmapResultValidator = v.object({
  created: v.number(),
  district: v.string(),
  fetched: v.number(),
  requestsMade: v.number(),
  skipped: v.number(),
  updated: v.number(),
});

const importOpenDataResultValidator = v.object({
  created: v.number(),
  geocoded: v.number(),
  parsed: v.number(),
  skipped: v.number(),
  updated: v.number(),
});

export const getStats = adminQuery({
  args: {},
  handler: async (ctx) => {
    const amapConfigured = (env.AMAP_WEB_SERVICE_KEY ?? "").trim().length > 0;

    return await getPetPlacesStatsData(ctx, amapConfigured);
  },
  returns: petPlacesStatsValidator,
});

export const list = adminQuery({
  args: {
    category: v.optional(petPlaceCategoryValidator),
    district: v.optional(v.string()),
    dogPolicy: v.optional(dogPolicyValidator),
    paginationOpts: paginationOptsValidator,
    partnerStatus: v.optional(partnerStatusValidator),
    search: v.optional(v.string()),
    source: v.optional(petPlaceSourceValidator),
  },
  handler: async (ctx, args) => {
    return await buildPetPlacesStream(ctx, {
      category: args.category,
      district: args.district,
      dogPolicy: args.dogPolicy,
      partnerStatus: args.partnerStatus,
      search: args.search,
      source: args.source,
    }).paginate(boundPetPlacesPaginationOpts(args.paginationOpts));
  },
  returns: paginationResultValidator(petPlaceItemValidator),
});

export const listMapPoints = adminQuery({
  args: {
    category: v.optional(petPlaceCategoryValidator),
    district: v.optional(v.string()),
    dogPolicy: v.optional(dogPolicyValidator),
    partnerStatus: v.optional(partnerStatusValidator),
    search: v.optional(v.string()),
    source: v.optional(petPlaceSourceValidator),
  },
  handler: async (ctx, args) => {
    return await listPetPlaceMapPointsData(ctx, {
      category: args.category,
      district: args.district,
      dogPolicy: args.dogPolicy,
      partnerStatus: args.partnerStatus,
      search: args.search,
      source: args.source,
    });
  },
  returns: v.array(petPlaceMapPointValidator),
});

export const syncFromAmap = adminAction({
  args: {
    category: literals("ALL", "GROOMING", "PARK", "VET"),
    districtAdcode: v.string(),
    maxPages: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const apiKey = (env.AMAP_WEB_SERVICE_KEY ?? "").trim();

    if (apiKey.length === 0) {
      throw createAppError(
        "AMAP_NOT_CONFIGURED",
        "尚未配置高德 Web 服务 Key（AMAP_WEB_SERVICE_KEY），请先在后端环境变量中配置",
      );
    }

    const fetched = await fetchAmapPlaces({
      apiKey,
      category: args.category,
      districtAdcode: args.districtAdcode,
      maxPages: args.maxPages,
    });

    const summary: UpsertPlacesResult = await ctx.runMutation(
      internal.petPlaces.ops.upsertPlacesBatch,
      {
        actor: ctx.admin.actor,
        auditAction: "PET_PLACES_AMAP_SYNCED",
        auditDetail: `高德 POI 同步：${fetched.district.name}（${args.category}）`,
        now: Date.now(),
        places: fetched.places,
      },
    );

    return {
      created: summary.created,
      district: fetched.district.name,
      fetched: fetched.places.length,
      requestsMade: fetched.requestsMade,
      skipped: summary.skipped,
      updated: summary.updated,
    };
  },
  returns: syncAmapResultValidator,
});

export const importOpenData = adminAction({
  args: {
    defaultCategory: v.optional(petPlaceCategoryValidator),
    geocodeMissing: v.optional(v.boolean()),
    rawText: v.string(),
  },
  handler: async (ctx, args) => {
    const parsedCandidates = parseBeijingOpenDataPayload(
      args.rawText,
      args.defaultCategory ?? "PARK",
    );
    const apiKey = (env.AMAP_WEB_SERVICE_KEY ?? "").trim();
    const shouldGeocode = Boolean(args.geocodeMissing) && apiKey.length > 0;

    let geocodedCount = 0;
    const ingestBatch: PetPlaceIngestInput[] = [];

    for (const candidate of parsedCandidates) {
      let latitude = candidate.latitude;
      let longitude = candidate.longitude;
      let district = candidate.district;
      let adcode = candidate.adcode;

      if (
        shouldGeocode &&
        (latitude === null || longitude === null) &&
        geocodedCount < MAX_GEOCODE_PER_IMPORT
      ) {
        const resolved = await geocodeBeijingPlace({
          address: candidate.address,
          apiKey,
          district: candidate.district,
          name: candidate.name,
        });

        if (resolved !== null) {
          latitude = resolved.latitude;
          longitude = resolved.longitude;
          district = resolved.district;
          adcode = resolved.adcode;
          geocodedCount += 1;
        }
      }

      ingestBatch.push({
        adcode,
        address: candidate.address,
        category: candidate.category,
        city: candidate.city,
        district,
        ...(candidate.dogPolicy !== undefined
          ? { dogPolicy: candidate.dogPolicy }
          : {}),
        latitude,
        longitude,
        name: candidate.name,
        openDataAuthority: candidate.openDataAuthority,
        openDataParkLevel: candidate.openDataParkLevel,
        openTime: candidate.openTime,
        operatorNote: candidate.operatorNote,
        phone: candidate.phone,
        source: "BEIJING_OPEN_DATA",
      });
    }

    const summary: UpsertPlacesResult = await ctx.runMutation(
      internal.petPlaces.ops.upsertPlacesBatch,
      {
        actor: ctx.admin.actor,
        auditAction: "PET_PLACES_OPEN_DATA_IMPORTED",
        auditDetail: `北京市公共数据导入（共解析 ${String(parsedCandidates.length)} 条，高德补齐坐标 ${String(geocodedCount)} 条）`,
        now: Date.now(),
        places: ingestBatch,
      },
    );

    return {
      created: summary.created,
      geocoded: geocodedCount,
      parsed: parsedCandidates.length,
      skipped: summary.skipped,
      updated: summary.updated,
    };
  },
  returns: importOpenDataResultValidator,
});

export const createPlace = adminMutation({
  args: {
    acceptsLargeDog: v.optional(v.boolean()),
    address: v.string(),
    businessArea: v.optional(v.string()),
    category: petPlaceCategoryValidator,
    catFriendly: v.optional(v.boolean()),
    costText: v.optional(v.string()),
    district: v.string(),
    dogPolicy: dogPolicyValidator,
    hasOffLeashArea: v.optional(v.boolean()),
    hasSelfWash: v.optional(v.boolean()),
    hasWasteBag: v.optional(v.boolean()),
    latitude: v.union(v.number(), v.null()),
    longitude: v.union(v.number(), v.null()),
    name: v.string(),
    openTime: v.optional(v.string()),
    operatorNote: v.optional(v.string()),
    parkingNote: v.optional(v.string()),
    partnerStatus: v.optional(partnerStatusValidator),
    phone: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const created = await createManualPetPlaceTx(ctx, {
      ...args,
      now: Date.now(),
    });

    await recordAuditLog(ctx, {
      action: "PET_PLACE_CREATED",
      actor: ctx.admin.actor,
      detail: `手动录入点位：${created.district} · ${created.name}`,
      resourceId: created._id,
      resourceType: "pet_place",
    });

    return created;
  },
  returns: petPlaceItemValidator,
});

export const updatePlace = adminMutation({
  args: {
    acceptsLargeDog: v.optional(v.boolean()),
    address: v.optional(v.string()),
    businessArea: v.optional(v.string()),
    catFriendly: v.optional(v.boolean()),
    costText: v.optional(v.string()),
    dogPolicy: v.optional(dogPolicyValidator),
    hasOffLeashArea: v.optional(v.boolean()),
    hasSelfWash: v.optional(v.boolean()),
    hasWasteBag: v.optional(v.boolean()),
    id: v.id("petPlaces"),
    latitude: v.optional(v.union(v.number(), v.null())),
    longitude: v.optional(v.union(v.number(), v.null())),
    openTime: v.optional(v.string()),
    operatorNote: v.optional(v.string()),
    parkingNote: v.optional(v.string()),
    partnerStatus: v.optional(partnerStatusValidator),
    phone: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const updated = await updatePetPlaceTx(ctx, {
      ...args,
      now: Date.now(),
    });

    await recordAuditLog(ctx, {
      action: "PET_PLACE_UPDATED",
      actor: ctx.admin.actor,
      detail: `更新点位标注：${updated.district} · ${updated.name}（${updated.dogPolicy} / ${updated.partnerStatus}）`,
      resourceId: updated._id,
      resourceType: "pet_place",
    });

    return updated;
  },
  returns: petPlaceItemValidator,
});

export const deletePlace = adminMutation({
  args: {
    id: v.id("petPlaces"),
  },
  handler: async (ctx, args) => {
    const result = await deletePetPlaceTx(ctx, args.id);

    await recordAuditLog(ctx, {
      action: "PET_PLACE_DELETED",
      actor: ctx.admin.actor,
      detail: `删除点位：${result.name}`,
      resourceId: args.id,
      resourceType: "pet_place",
    });

    return result;
  },
  returns: v.object({
    deleted: v.literal(true),
    name: v.string(),
  }),
});
