import { v } from "convex/values";

import { internalAction } from "../_generated/server";
import { recordAuditLog } from "../lib/audit";
import { createAppError } from "../lib/errors";
import { internalMutation } from "../lib/functions";
import {
  fetchZoneAmapPoiSummary,
  getAmapClientConfigFromEnv,
  sanitizeAmapErrorMessage,
} from "./amap";
import { BEIJING_ZONE_BY_CODE } from "./model/beijingCatalog";
import { upsertAmapSnapshotTx } from "./model/snapshots";
import { siteSelectionPoiSampleValidator } from "./schema";

export const fetchSingleZoneAmapPoi = internalAction({
  args: {
    zoneCode: v.string(),
  },
  handler: async (_ctx, args) => {
    const catalogZone = BEIJING_ZONE_BY_CODE.get(args.zoneCode);

    if (!catalogZone) {
      throw createAppError("NOT_FOUND", `未知推广板块编码：${args.zoneCode}`);
    }

    const config = getAmapClientConfigFromEnv();

    if (config === null) {
      throw createAppError(
        "AMAP_NOT_CONFIGURED",
        "尚未配置高德 Web 服务 API Key（AMAP_WEB_SERVICE_KEY）",
      );
    }

    let fetchErrorMessage: string;

    try {
      return await fetchZoneAmapPoiSummary(config, {
        lat: catalogZone.lat,
        lng: catalogZone.lng,
      });
    } catch (error) {
      fetchErrorMessage = sanitizeAmapErrorMessage(error, config.key);
    }

    throw new Error(fetchErrorMessage);
  },
  returns: v.object({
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
  }),
});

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
    return await upsertAmapSnapshotTx(ctx, args);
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
