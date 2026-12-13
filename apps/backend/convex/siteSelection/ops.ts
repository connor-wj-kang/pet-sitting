import { v } from "convex/values";

import { recordAuditLog } from "../lib/audit";
import { createAppError } from "../lib/errors";
import { internalMutation } from "../lib/functions";
import { BEIJING_ZONE_BY_CODE } from "./model/beijingCatalog";
import { siteSelectionPoiSampleValidator } from "./schema";

export const upsertAmapSnapshot = internalMutation({
  args: {
    now: v.number(),
    officeCount: v.number(),
    parkCount: v.number(),
    petHospitalCount: v.number(),
    petShopCount: v.number(),
    residentialCount: v.number(),
    sampleCommunities: v.array(siteSelectionPoiSampleValidator),
    sampleParks: v.array(siteSelectionPoiSampleValidator),
    samplePetHospitals: v.array(siteSelectionPoiSampleValidator),
    samplePetShops: v.array(siteSelectionPoiSampleValidator),
    subwayStationCount: v.number(),
    zoneCode: v.string(),
  },
  handler: async (ctx, args) => {
    const catalogZone = BEIJING_ZONE_BY_CODE.get(args.zoneCode);

    if (!catalogZone) {
      throw createAppError("NOT_FOUND", `未知推广板块编码：${args.zoneCode}`);
    }

    const existing = await ctx.db
      .query("siteSelectionSnapshots")
      .withIndex("by_zone_code", (q) => q.eq("zoneCode", args.zoneCode))
      .unique();

    const poiFields = {
      amapSyncedAt: args.now,
      district: catalogZone.district,
      officeCount: args.officeCount,
      parkCount: args.parkCount,
      petHospitalCount: args.petHospitalCount,
      petShopCount: args.petShopCount,
      poiSource: "AMAP" as const,
      residentialCount: args.residentialCount,
      sampleCommunities: args.sampleCommunities,
      sampleParks: args.sampleParks,
      samplePetHospitals: args.samplePetHospitals,
      samplePetShops: args.samplePetShops,
      subwayStationCount: args.subwayStationCount,
      updatedAt: args.now,
    };

    if (existing) {
      await ctx.db.patch("siteSelectionSnapshots", existing._id, poiFields);
      return { snapshotId: existing._id };
    }

    const snapshotId = await ctx.db.insert("siteSelectionSnapshots", {
      ...poiFields,
      competitorAvgPriceYuan: null,
      groundPromoEaseScore: null,
      opsNote: "",
      opsUpdatedAt: null,
      opsUpdatedBy: "",
      socialHeatScore: null,
      zoneCode: catalogZone.code,
    });

    return { snapshotId };
  },
  returns: v.object({
    snapshotId: v.id("siteSelectionSnapshots"),
  }),
});

export const recordAmapSyncAudit = internalMutation({
  args: {
    actor: v.string(),
    failedCount: v.number(),
    syncedCount: v.number(),
    zoneCodes: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    await recordAuditLog(ctx, {
      action: "SITE_SELECTION_SYNCED",
      actor: args.actor,
      detail: `同步高德 POI 快照：成功 ${String(args.syncedCount)} 个板块，失败 ${String(args.failedCount)} 个（${args.zoneCodes.slice(0, 6).join(", ")}）`,
      resourceId: args.zoneCodes[0] ?? "batch",
      resourceType: "siteSelectionSnapshots",
    });

    return null;
  },
  returns: v.null(),
});
