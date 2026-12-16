import { v } from "convex/values";

import { internal } from "../_generated/api";
import {
  fetchZoneAmapPoiSummary,
  getAmapClientConfigFromEnv,
  isAmapConfigured,
} from "../lib/amap";
import { createAppError } from "../lib/errors";
import { adminAction, adminMutation, adminQuery } from "../lib/functions";
import { BEIJING_ZONE_BY_CODE } from "./model/beijingCatalog";
import { siteSelectionDashboardValidator } from "./model/scoring";
import {
  getSiteSelectionDashboard,
  importZoneOpsCsvTx,
  updateZoneOpsOverrideTx,
} from "./model/snapshots";

const MAX_SYNC_BATCH_SIZE = 10;

export const getDashboard = adminQuery({
  args: {},
  handler: async (ctx) => {
    return await getSiteSelectionDashboard(ctx, isAmapConfigured());
  },
  returns: siteSelectionDashboardValidator,
});

export const updateZoneOpsOverride = adminMutation({
  args: {
    competitorAvgPriceYuan: v.nullable(v.number()),
    groundPromoEaseScore: v.nullable(v.number()),
    opsNote: v.string(),
    socialHeatScore: v.nullable(v.number()),
    zoneCode: v.string(),
  },
  handler: async (ctx, args) => {
    return await updateZoneOpsOverrideTx(ctx, {
      ...args,
      actor: ctx.admin.actor,
      now: Date.now(),
    });
  },
  returns: v.object({
    updatedAt: v.number(),
    zoneCode: v.string(),
  }),
});

export const importZoneOpsCsv = adminMutation({
  args: {
    rows: v.array(
      v.object({
        competitorAvgPriceYuan: v.nullable(v.number()),
        groundPromoEaseScore: v.nullable(v.number()),
        opsNote: v.string(),
        socialHeatScore: v.nullable(v.number()),
        zoneKey: v.string(),
      }),
    ),
  },
  handler: async (ctx, args) => {
    return await importZoneOpsCsvTx(ctx, {
      actor: ctx.admin.actor,
      now: Date.now(),
      rows: args.rows,
    });
  },
  returns: v.object({
    skippedKeys: v.array(v.string()),
    updatedCount: v.number(),
  }),
});

export const syncZonesFromAmap = adminAction({
  args: {
    zoneCodes: v.array(v.string()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    failedZones: { reason: string; zoneCode: string }[];
    syncedAt: number;
    syncedCount: number;
  }> => {
    const uniqueCodes = Array.from(
      new Set(args.zoneCodes.map((code) => code.trim()).filter(Boolean)),
    );

    if (uniqueCodes.length === 0) {
      throw createAppError(
        "VALIDATION_ERROR",
        "请至少选择 1 个推广板块进行同步",
      );
    }

    if (uniqueCodes.length > MAX_SYNC_BATCH_SIZE) {
      throw createAppError(
        "VALIDATION_ERROR",
        `单批最多同步 ${String(MAX_SYNC_BATCH_SIZE)} 个板块，请分批调用`,
      );
    }

    const config = getAmapClientConfigFromEnv();

    if (config === null) {
      throw createAppError(
        "AMAP_NOT_CONFIGURED",
        "尚未配置高德 Web 服务 API Key（AMAP_WEB_SERVICE_KEY），请先在 Convex 后端配置环境变量后再同步",
      );
    }

    const syncedAt = Date.now();
    const failedZones: { reason: string; zoneCode: string }[] = [];
    const succeededCodes: string[] = [];

    for (const zoneCode of uniqueCodes) {
      const catalogZone = BEIJING_ZONE_BY_CODE.get(zoneCode);

      if (!catalogZone) {
        failedZones.push({
          reason: "未知板块编码",
          zoneCode,
        });
        continue;
      }

      try {
        const poiSummary = await fetchZoneAmapPoiSummary(config, {
          lat: catalogZone.lat,
          lng: catalogZone.lng,
        });

        await ctx.runMutation(internal.siteSelection.ops.upsertAmapSnapshot, {
          now: syncedAt,
          officeCount: poiSummary.officeCount,
          parkCount: poiSummary.parkCount,
          petHospitalCount: poiSummary.petHospitalCount,
          petShopCount: poiSummary.petShopCount,
          residentialCount: poiSummary.residentialCount,
          sampleCommunities: poiSummary.sampleCommunities,
          sampleParks: poiSummary.sampleParks,
          samplePetHospitals: poiSummary.samplePetHospitals,
          samplePetShops: poiSummary.samplePetShops,
          subwayStationCount: poiSummary.subwayStationCount,
          zoneCode: catalogZone.code,
        });
        succeededCodes.push(catalogZone.code);
      } catch (error) {
        failedZones.push({
          reason: error instanceof Error ? error.message : "高德接口请求失败",
          zoneCode: catalogZone.code,
        });
      }
    }

    if (succeededCodes.length > 0) {
      await ctx.runMutation(internal.siteSelection.ops.recordAmapSyncAudit, {
        actor: ctx.admin.actor,
        failedCount: failedZones.length,
        syncedCount: succeededCodes.length,
        zoneCodes: succeededCodes,
      });
    }

    return {
      failedZones,
      syncedAt,
      syncedCount: succeededCodes.length,
    };
  },
  returns: v.object({
    failedZones: v.array(
      v.object({
        reason: v.string(),
        zoneCode: v.string(),
      }),
    ),
    syncedAt: v.number(),
    syncedCount: v.number(),
  }),
});
