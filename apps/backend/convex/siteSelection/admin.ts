import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";

import { internal } from "../_generated/api";
import { action } from "../_generated/server";
import {
  fetchZoneAmapPoiSummary,
  getAmapClientConfigFromEnv,
  isAmapConfigured,
} from "../lib/amap";
import { recordAuditLog } from "../lib/audit";
import { requireAdmin } from "../lib/auth";
import { createAppError } from "../lib/errors";
import { adminMutation, adminQuery } from "../lib/functions";
import {
  BEIJING_PROMOTION_ZONES,
  BEIJING_UNIVERSITY_CAMPUSES,
  BEIJING_ZONE_BY_CODE,
} from "./model/beijingCatalog";
import {
  mergeZoneWithSnapshot,
  resolveCatalogZone,
  scoreSiteSelectionZones,
  siteSelectionDashboardValidator,
  validateOpsOverrideInput,
} from "./model/scoring";

const MAX_SYNC_BATCH_SIZE = 10;
const MAX_CSV_IMPORT_ROWS = 100;

export const getDashboard = adminQuery({
  args: {},
  handler: async (ctx) => {
    const snapshots = await ctx.db
      .query("siteSelectionSnapshots")
      .withIndex("by_zone_code")
      .take(200);
    const snapshotByCode = new Map<string, Doc<"siteSelectionSnapshots">>(
      snapshots.map((item) => [item.zoneCode, item]),
    );

    const mergedZones = BEIJING_PROMOTION_ZONES.map((catalogZone) =>
      mergeZoneWithSnapshot(
        catalogZone,
        snapshotByCode.get(catalogZone.code) ?? null,
      ),
    );
    const scored = scoreSiteSelectionZones(mergedZones, "BALANCED");

    let amapSyncedZones = 0;
    let lastAmapSyncedAt: null | number = null;
    let opsEnrichedZones = 0;
    let priorityLaunchCount = 0;
    let campusRecruitmentCount = 0;

    for (const zone of scored.zones) {
      if (zone.poiSource === "AMAP") {
        amapSyncedZones += 1;

        if (
          zone.amapSyncedAt !== null &&
          (lastAmapSyncedAt === null || zone.amapSyncedAt > lastAmapSyncedAt)
        ) {
          lastAmapSyncedAt = zone.amapSyncedAt;
        }
      }

      if (
        zone.socialHeatScore !== null ||
        zone.groundPromoEaseScore !== null ||
        zone.competitorAvgPriceYuan !== null ||
        zone.opsNote.length > 0
      ) {
        opsEnrichedZones += 1;
      }

      if (zone.quadrant === "PRIORITY_LAUNCH") {
        priorityLaunchCount += 1;
      } else if (zone.quadrant === "CAMPUS_RECRUITMENT") {
        campusRecruitmentCount += 1;
      }
    }

    const topZone = scored.zones[0];

    return {
      amapConfigured: isAmapConfigured(),
      districtStats: scored.districtStats,
      medians: scored.medians,
      summary: {
        amapSyncedZones,
        campusRecruitmentCount,
        lastAmapSyncedAt,
        opsEnrichedZones,
        priorityLaunchCount,
        topZoneCode: topZone?.zoneCode ?? "",
        topZoneName: topZone?.name ?? "",
        topZoneScore: topZone?.totalScore ?? 0,
        totalCampuses: BEIJING_UNIVERSITY_CAMPUSES.length,
        totalZones: scored.zones.length,
      },
      zones: scored.zones,
    };
  },
  returns: siteSelectionDashboardValidator,
});

export const updateZoneOpsOverride = adminMutation({
  args: {
    competitorAvgPriceYuan: v.union(v.number(), v.null()),
    groundPromoEaseScore: v.union(v.number(), v.null()),
    opsNote: v.string(),
    socialHeatScore: v.union(v.number(), v.null()),
    zoneCode: v.string(),
  },
  handler: async (ctx, args) => {
    const catalogZone = BEIJING_ZONE_BY_CODE.get(args.zoneCode.trim());

    if (!catalogZone) {
      throw createAppError("NOT_FOUND", `未找到推广板块：${args.zoneCode}`);
    }

    const validated = validateOpsOverrideInput({
      competitorAvgPriceYuan: args.competitorAvgPriceYuan,
      groundPromoEaseScore: args.groundPromoEaseScore,
      opsNote: args.opsNote,
      socialHeatScore: args.socialHeatScore,
    });
    const now = Date.now();
    const existing = await ctx.db
      .query("siteSelectionSnapshots")
      .withIndex("by_zone_code", (q) => q.eq("zoneCode", catalogZone.code))
      .unique();

    if (existing) {
      await ctx.db.patch("siteSelectionSnapshots", existing._id, {
        competitorAvgPriceYuan: validated.competitorAvgPriceYuan,
        groundPromoEaseScore: validated.groundPromoEaseScore,
        opsNote: validated.opsNote,
        opsUpdatedAt: now,
        opsUpdatedBy: ctx.admin.actor,
        socialHeatScore: validated.socialHeatScore,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("siteSelectionSnapshots", {
        amapSyncedAt: null,
        competitorAvgPriceYuan: validated.competitorAvgPriceYuan,
        district: catalogZone.district,
        groundPromoEaseScore: validated.groundPromoEaseScore,
        officeCount: catalogZone.baselineOfficeCount,
        opsNote: validated.opsNote,
        opsUpdatedAt: now,
        opsUpdatedBy: ctx.admin.actor,
        parkCount: catalogZone.baselineParkCount,
        petHospitalCount: catalogZone.baselinePetHospitalCount,
        petShopCount: catalogZone.baselinePetShopCount,
        poiSource: "BASELINE",
        residentialCount: catalogZone.baselineResidentialCount,
        sampleCommunities: [],
        sampleParks: [],
        samplePetHospitals: [],
        samplePetShops: [],
        socialHeatScore: validated.socialHeatScore,
        subwayStationCount: catalogZone.baselineSubwayStationCount,
        updatedAt: now,
        zoneCode: catalogZone.code,
      });
    }

    await recordAuditLog(ctx, {
      action: "SITE_SELECTION_OVERRIDE_UPDATED",
      actor: ctx.admin.actor,
      detail: `更新板块「${catalogZone.name}」运营调研数据（社媒热度 ${String(validated.socialHeatScore ?? "-")} / 竞品均价 ${String(validated.competitorAvgPriceYuan ?? "-")} / 地推友好度 ${String(validated.groundPromoEaseScore ?? "-")}）`,
      resourceId: catalogZone.code,
      resourceType: "siteSelectionSnapshots",
    });

    return {
      updatedAt: now,
      zoneCode: catalogZone.code,
    };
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
        competitorAvgPriceYuan: v.union(v.number(), v.null()),
        groundPromoEaseScore: v.union(v.number(), v.null()),
        opsNote: v.string(),
        socialHeatScore: v.union(v.number(), v.null()),
        zoneKey: v.string(),
      }),
    ),
  },
  handler: async (ctx, args) => {
    if (args.rows.length === 0) {
      throw createAppError("VALIDATION_ERROR", "请至少提供 1 行有效的调研数据");
    }

    if (args.rows.length > MAX_CSV_IMPORT_ROWS) {
      throw createAppError(
        "VALIDATION_ERROR",
        `单次最多导入 ${String(MAX_CSV_IMPORT_ROWS)} 行调研数据`,
      );
    }

    const now = Date.now();
    let updatedCount = 0;
    const skippedKeys: string[] = [];

    for (const row of args.rows) {
      const catalogZone = resolveCatalogZone(row.zoneKey);

      if (!catalogZone) {
        skippedKeys.push(row.zoneKey.trim() || "(空板块)");
        continue;
      }

      const validated = validateOpsOverrideInput({
        competitorAvgPriceYuan: row.competitorAvgPriceYuan,
        groundPromoEaseScore: row.groundPromoEaseScore,
        opsNote: row.opsNote,
        socialHeatScore: row.socialHeatScore,
      });
      const existing = await ctx.db
        .query("siteSelectionSnapshots")
        .withIndex("by_zone_code", (q) => q.eq("zoneCode", catalogZone.code))
        .unique();

      if (existing) {
        await ctx.db.patch("siteSelectionSnapshots", existing._id, {
          competitorAvgPriceYuan: validated.competitorAvgPriceYuan,
          groundPromoEaseScore: validated.groundPromoEaseScore,
          opsNote: validated.opsNote,
          opsUpdatedAt: now,
          opsUpdatedBy: ctx.admin.actor,
          socialHeatScore: validated.socialHeatScore,
          updatedAt: now,
        });
      } else {
        await ctx.db.insert("siteSelectionSnapshots", {
          amapSyncedAt: null,
          competitorAvgPriceYuan: validated.competitorAvgPriceYuan,
          district: catalogZone.district,
          groundPromoEaseScore: validated.groundPromoEaseScore,
          officeCount: catalogZone.baselineOfficeCount,
          opsNote: validated.opsNote,
          opsUpdatedAt: now,
          opsUpdatedBy: ctx.admin.actor,
          parkCount: catalogZone.baselineParkCount,
          petHospitalCount: catalogZone.baselinePetHospitalCount,
          petShopCount: catalogZone.baselinePetShopCount,
          poiSource: "BASELINE",
          residentialCount: catalogZone.baselineResidentialCount,
          sampleCommunities: [],
          sampleParks: [],
          samplePetHospitals: [],
          samplePetShops: [],
          socialHeatScore: validated.socialHeatScore,
          subwayStationCount: catalogZone.baselineSubwayStationCount,
          updatedAt: now,
          zoneCode: catalogZone.code,
        });
      }

      updatedCount += 1;
    }

    if (updatedCount > 0) {
      await recordAuditLog(ctx, {
        action: "SITE_SELECTION_CSV_IMPORTED",
        actor: ctx.admin.actor,
        detail: `批量导入北京选址调研 CSV：更新 ${String(updatedCount)} 个板块，跳过 ${String(skippedKeys.length)} 项`,
        resourceId: "csv-import",
        resourceType: "siteSelectionSnapshots",
      });
    }

    return {
      skippedKeys,
      updatedCount,
    };
  },
  returns: v.object({
    skippedKeys: v.array(v.string()),
    updatedCount: v.number(),
  }),
});

export const syncZonesFromAmap = action({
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
    const admin = await requireAdmin(ctx);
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
        actor: admin.actor,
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
