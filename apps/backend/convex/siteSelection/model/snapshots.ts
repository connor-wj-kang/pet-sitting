import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { BeijingZoneCatalogItem } from "./beijingCatalog";
import type { SiteSelectionDashboard, ValidatedOpsOverride } from "./scoring";

import { recordAuditLog } from "../../lib/audit";
import { createAppError } from "../../lib/errors";
import {
  BEIJING_PROMOTION_ZONES,
  BEIJING_UNIVERSITY_CAMPUSES,
  BEIJING_ZONE_BY_CODE,
} from "./beijingCatalog";
import {
  mergeZoneWithSnapshot,
  resolveCatalogZone,
  scoreSiteSelectionZones,
  validateOpsOverrideInput,
} from "./scoring";

type AmapSnapshotInput = {
  now: number;
  officeCount: number;
  parkCount: number;
  petHospitalCount: number;
  petShopCount: number;
  residentialCount: number;
  sampleCommunities: PoiSample[];
  sampleParks: PoiSample[];
  samplePetHospitals: PoiSample[];
  samplePetShops: PoiSample[];
  subwayStationCount: number;
  zoneCode: string;
};

type CsvOverrideRow = {
  competitorAvgPriceYuan: null | number;
  groundPromoEaseScore: null | number;
  opsNote: string;
  socialHeatScore: null | number;
  zoneKey: string;
};

type PoiSample = Doc<"siteSelectionSnapshots">["sampleCommunities"][number];

type SnapshotInsert = Omit<
  Doc<"siteSelectionSnapshots">,
  "_creationTime" | "_id"
>;

const MAX_CSV_IMPORT_ROWS = 100;
const MAX_SNAPSHOTS_READ = 200;

export const buildDefaultSnapshotFields = (
  catalogZone: BeijingZoneCatalogItem,
  now: number,
): SnapshotInsert => {
  return {
    amapSyncedAt: null,
    competitorAvgPriceYuan: null,
    district: catalogZone.district,
    groundPromoEaseScore: null,
    officeCount: catalogZone.baselineOfficeCount,
    opsNote: "",
    opsUpdatedAt: null,
    opsUpdatedBy: "",
    parkCount: catalogZone.baselineParkCount,
    petHospitalCount: catalogZone.baselinePetHospitalCount,
    petShopCount: catalogZone.baselinePetShopCount,
    poiSource: "BASELINE",
    residentialCount: catalogZone.baselineResidentialCount,
    sampleCommunities: [],
    sampleParks: [],
    samplePetHospitals: [],
    samplePetShops: [],
    socialHeatScore: null,
    subwayStationCount: catalogZone.baselineSubwayStationCount,
    updatedAt: now,
    zoneCode: catalogZone.code,
  };
};

const loadSnapshotMap = async (
  ctx: MutationCtx | QueryCtx,
): Promise<Map<string, Doc<"siteSelectionSnapshots">>> => {
  const snapshots = await ctx.db
    .query("siteSelectionSnapshots")
    .withIndex("by_zone_code")
    .take(MAX_SNAPSHOTS_READ);

  return new Map(snapshots.map((item) => [item.zoneCode, item]));
};

export const getSiteSelectionDashboard = async (
  ctx: QueryCtx,
  amapConfigured: boolean,
): Promise<SiteSelectionDashboard> => {
  const snapshotByCode = await loadSnapshotMap(ctx);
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
    amapConfigured,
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
};

export const upsertZoneOpsOverrideTx = async (
  ctx: MutationCtx,
  params: {
    actor: string;
    catalogZone: BeijingZoneCatalogItem;
    existing: Doc<"siteSelectionSnapshots"> | null;
    now: number;
    validated: ValidatedOpsOverride;
  },
): Promise<Doc<"siteSelectionSnapshots">> => {
  const opsPatch = {
    competitorAvgPriceYuan: params.validated.competitorAvgPriceYuan,
    groundPromoEaseScore: params.validated.groundPromoEaseScore,
    opsNote: params.validated.opsNote,
    opsUpdatedAt: params.now,
    opsUpdatedBy: params.actor,
    socialHeatScore: params.validated.socialHeatScore,
    updatedAt: params.now,
  };

  if (params.existing !== null) {
    await ctx.db.patch("siteSelectionSnapshots", params.existing._id, opsPatch);

    return {
      ...params.existing,
      ...opsPatch,
    };
  }

  const record: SnapshotInsert = {
    ...buildDefaultSnapshotFields(params.catalogZone, params.now),
    ...opsPatch,
  };
  const snapshotId = await ctx.db.insert("siteSelectionSnapshots", record);

  return {
    ...record,
    _creationTime: params.now,
    _id: snapshotId,
  };
};

export const updateZoneOpsOverrideTx = async (
  ctx: MutationCtx,
  params: {
    actor: string;
    competitorAvgPriceYuan: null | number;
    groundPromoEaseScore: null | number;
    now: number;
    opsNote: string;
    socialHeatScore: null | number;
    zoneCode: string;
  },
): Promise<{
  updatedAt: number;
  zoneCode: string;
}> => {
  const catalogZone = BEIJING_ZONE_BY_CODE.get(params.zoneCode.trim());

  if (!catalogZone) {
    throw createAppError("NOT_FOUND", `未找到推广板块：${params.zoneCode}`);
  }

  const validated = validateOpsOverrideInput({
    competitorAvgPriceYuan: params.competitorAvgPriceYuan,
    groundPromoEaseScore: params.groundPromoEaseScore,
    opsNote: params.opsNote,
    socialHeatScore: params.socialHeatScore,
  });
  const existing = await ctx.db
    .query("siteSelectionSnapshots")
    .withIndex("by_zone_code", (q) => q.eq("zoneCode", catalogZone.code))
    .unique();

  await upsertZoneOpsOverrideTx(ctx, {
    actor: params.actor,
    catalogZone,
    existing,
    now: params.now,
    validated,
  });

  await recordAuditLog(ctx, {
    action: "SITE_SELECTION_OVERRIDE_UPDATED",
    actor: params.actor,
    detail: `更新板块「${catalogZone.name}」运营调研数据（社媒热度 ${String(validated.socialHeatScore ?? "-")} / 竞品均价 ${String(validated.competitorAvgPriceYuan ?? "-")} / 地推友好度 ${String(validated.groundPromoEaseScore ?? "-")}）`,
    resourceId: catalogZone.code,
    resourceType: "siteSelectionSnapshots",
  });

  return {
    updatedAt: params.now,
    zoneCode: catalogZone.code,
  };
};

export const importZoneOpsCsvTx = async (
  ctx: MutationCtx,
  params: {
    actor: string;
    now: number;
    rows: readonly CsvOverrideRow[];
  },
): Promise<{
  skippedKeys: string[];
  updatedCount: number;
}> => {
  if (params.rows.length === 0) {
    throw createAppError("VALIDATION_ERROR", "请至少提供 1 行有效的调研数据");
  }

  if (params.rows.length > MAX_CSV_IMPORT_ROWS) {
    throw createAppError(
      "VALIDATION_ERROR",
      `单次最多导入 ${String(MAX_CSV_IMPORT_ROWS)} 行调研数据`,
    );
  }

  const snapshotByCode = await loadSnapshotMap(ctx);
  let updatedCount = 0;
  const skippedKeys: string[] = [];

  for (const row of params.rows) {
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
    const saved = await upsertZoneOpsOverrideTx(ctx, {
      actor: params.actor,
      catalogZone,
      existing: snapshotByCode.get(catalogZone.code) ?? null,
      now: params.now,
      validated,
    });

    snapshotByCode.set(catalogZone.code, saved);
    updatedCount += 1;
  }

  if (updatedCount > 0) {
    await recordAuditLog(ctx, {
      action: "SITE_SELECTION_CSV_IMPORTED",
      actor: params.actor,
      detail: `批量导入北京选址调研 CSV：更新 ${String(updatedCount)} 个板块，跳过 ${String(skippedKeys.length)} 项`,
      resourceId: "csv-import",
      resourceType: "siteSelectionSnapshots",
    });
  }

  return {
    skippedKeys,
    updatedCount,
  };
};

export const upsertAmapSnapshotTx = async (
  ctx: MutationCtx,
  args: AmapSnapshotInput,
): Promise<{
  snapshotId: Id<"siteSelectionSnapshots">;
}> => {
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

  if (existing !== null) {
    await ctx.db.patch("siteSelectionSnapshots", existing._id, poiFields);

    return { snapshotId: existing._id };
  }

  const snapshotId = await ctx.db.insert("siteSelectionSnapshots", {
    ...buildDefaultSnapshotFields(catalogZone, args.now),
    ...poiFields,
  });

  return { snapshotId };
};
