import { ConvexError } from "convex/values";
import { afterEach, describe, expect, test, vi } from "vitest";

import { api, internal } from "../_generated/api";
import { isValidCoord } from "../lib/geo";
import { clearAllWorkflows, workflow } from "../lib/workflow";
import {
  createTestConvex,
  expectConvexError,
  signUpTestAdmin,
} from "../test.setup";
import {
  BEIJING_PROMOTION_ZONES,
  BEIJING_UNIVERSITY_CAMPUSES,
  BEIJING_ZONE_BY_CODE,
} from "./model/beijingCatalog";
import {
  computeNearbyCampuses,
  mergeZoneWithSnapshot,
  resolveCatalogZone,
  scoreSiteSelectionZones,
  validateOpsOverrideInput,
} from "./model/scoring";

const makeAmapOkResponse = (count: number, prefix: string): Response => {
  return new Response(
    JSON.stringify({
      count: String(count),
      info: "OK",
      infocode: "10000",
      pois: [
        {
          address: `${prefix}地址1`,
          distance: "320",
          id: `${prefix}-1`,
          name: `${prefix}示例店`,
        },
      ],
      status: "1",
    }),
    {
      headers: { "Content-Type": "application/json" },
      status: 200,
    },
  );
};

describe("siteSelection/model", () => {
  test("maintains a valid 56-zone Beijing catalog and campus catalog", () => {
    expect(BEIJING_PROMOTION_ZONES).toHaveLength(56);
    expect(BEIJING_UNIVERSITY_CAMPUSES.length).toBeGreaterThanOrEqual(55);
    expect(BEIJING_ZONE_BY_CODE.size).toBe(BEIJING_PROMOTION_ZONES.length);

    for (const zone of BEIJING_PROMOTION_ZONES) {
      expect(isValidCoord(zone.lat, zone.lng)).toBe(true);
      expect(zone.lat).toBeGreaterThan(39.6);
      expect(zone.lat).toBeLessThan(40.4);
      expect(zone.lng).toBeGreaterThan(116.0);
      expect(zone.lng).toBeLessThan(117.0);
    }

    const campusIds = new Set(BEIJING_UNIVERSITY_CAMPUSES.map((c) => c.id));

    expect(campusIds.size).toBe(BEIJING_UNIVERSITY_CAMPUSES.length);
  });

  test("computes 5km university coverage accurately for dense campus zones and outer zones", () => {
    const wudaokou = BEIJING_ZONE_BY_CODE.get("bj-hd-wudaokou");

    expect(wudaokou).toBeDefined();

    if (!wudaokou) {
      return;
    }

    const coverage = computeNearbyCampuses(wudaokou.lat, wudaokou.lng);

    expect(coverage.campusesWithin3kmCount).toBeGreaterThanOrEqual(6);
    expect(coverage.campusesWithin5kmCount).toBeGreaterThanOrEqual(10);
    expect(coverage.estimatedStudentsWithin5km).toBeGreaterThan(200_000);
    expect(coverage.nearbyCampuses[0]?.distanceTier).toBe("WALK_BIKE");

    const farCoverage = computeNearbyCampuses(40.5, 117.0, 5);

    expect(farCoverage.campusesWithin5kmCount).toBe(0);
    expect(farCoverage.rawStudentSupply5km).toBe(0);
  });

  test("scores zones across BALANCED, FEEDING, WALKING scenarios, custom weights, and ops signals", () => {
    const emptyScored = scoreSiteSelectionZones([], "BALANCED");

    expect(emptyScored.zones).toEqual([]);
    expect(emptyScored.medians).toEqual({ demandAxis: 50, supplyAxis: 50 });

    const singleMerged = BEIJING_PROMOTION_ZONES.slice(0, 1).map((zone) =>
      mergeZoneWithSnapshot(zone, null),
    );
    const singleScored = scoreSiteSelectionZones(singleMerged, "BALANCED", {
      consumerPower: 0,
      fulfillment: 0,
      petDemand: 0,
      promoEfficiency: 0,
      studentSupply: 0,
    });

    expect(singleScored.zones).toHaveLength(1);
    expect(singleScored.zones[0]?.totalScore).toBe(0);

    const allMerged = BEIJING_PROMOTION_ZONES.map((zone) =>
      mergeZoneWithSnapshot(zone, null),
    );
    const wangjingIdx = allMerged.findIndex(
      (z) => z.zoneCode === "bj-cy-wangjing",
    );
    const shaheIdx = allMerged.findIndex((z) => z.zoneCode === "bj-cp-shahe");
    const houshayuIdx = allMerged.findIndex(
      (z) => z.zoneCode === "bj-sy-houshayu",
    );

    if (wangjingIdx >= 0 && allMerged[wangjingIdx]) {
      allMerged[wangjingIdx].socialHeatScore = 95;
      allMerged[wangjingIdx].groundPromoEaseScore = 90;
      allMerged[wangjingIdx].competitorAvgPriceYuan = 100;
    }

    if (shaheIdx >= 0 && allMerged[shaheIdx]) {
      allMerged[shaheIdx].competitorAvgPriceYuan = 30;
    }

    if (houshayuIdx >= 0 && allMerged[houshayuIdx]) {
      allMerged[houshayuIdx].competitorAvgPriceYuan = 65;
    }

    const balanced = scoreSiteSelectionZones(allMerged, "BALANCED");
    const feeding = scoreSiteSelectionZones(allMerged, "FEEDING");
    const walking = scoreSiteSelectionZones(allMerged, "WALKING");

    expect(balanced.zones).toHaveLength(56);
    expect(balanced.zones[0]?.rank).toBe(1);
    expect(balanced.zones[55]?.rank).toBe(56);
    expect(balanced.districtStats.length).toBe(10);

    const quadrants = new Set(balanced.zones.map((z) => z.quadrant));

    expect(quadrants.has("PRIORITY_LAUNCH")).toBe(true);
    expect(quadrants.has("SUBWAY_EXPANSION")).toBe(true);
    expect(quadrants.has("CAMPUS_RECRUITMENT")).toBe(true);
    expect(quadrants.has("HOLD")).toBe(true);

    const chaoyangParkFeeding = feeding.zones.find(
      (z) => z.zoneCode === "bj-cy-chaoyanggongyuan",
    );
    const chaoyangParkWalking = walking.zones.find(
      (z) => z.zoneCode === "bj-cy-chaoyanggongyuan",
    );

    expect(chaoyangParkWalking?.petDemandScore).toBeGreaterThan(
      chaoyangParkFeeding?.petDemandScore ?? 100,
    );
  });

  test("resolves catalog zones by code or name and validates ops override bounds", () => {
    expect(resolveCatalogZone("bj-cy-wangjing")?.name).toBe("望京核心");
    expect(resolveCatalogZone("望京核心")?.code).toBe("bj-cy-wangjing");
    expect(resolveCatalogZone("   ")).toBeNull();
    expect(resolveCatalogZone("unknown-zone")).toBeNull();

    expect(
      validateOpsOverrideInput({
        competitorAvgPriceYuan: 58.46,
        groundPromoEaseScore: 84.6,
        opsNote: "  物业配合度高  ",
        socialHeatScore: 91.2,
      }),
    ).toEqual({
      competitorAvgPriceYuan: 58.5,
      groundPromoEaseScore: 85,
      opsNote: "物业配合度高",
      socialHeatScore: 91,
    });

    expect(() =>
      validateOpsOverrideInput({
        competitorAvgPriceYuan: null,
        groundPromoEaseScore: null,
        opsNote: "",
        socialHeatScore: 101,
      }),
    ).toThrow(ConvexError);

    expect(() =>
      validateOpsOverrideInput({
        competitorAvgPriceYuan: null,
        groundPromoEaseScore: -1,
        opsNote: "",
        socialHeatScore: null,
      }),
    ).toThrow(ConvexError);

    expect(() =>
      validateOpsOverrideInput({
        competitorAvgPriceYuan: 5,
        groundPromoEaseScore: null,
        opsNote: "",
        socialHeatScore: null,
      }),
    ).toThrow(ConvexError);
  });

  test("falls back cleanly for non-catalog coordinates, breaks score ties deterministically, and aggregates multi-AMAP districts", () => {
    const baseZone = BEIJING_ZONE_BY_CODE.get("bj-cy-wangjing");

    expect(baseZone).toBeDefined();

    if (!baseZone) {
      return;
    }

    const outerZoneA = mergeZoneWithSnapshot(
      {
        ...baseZone,
        code: "bj-custom-b",
        lat: 40.5,
        lng: 117.0,
        name: "自定义板块B",
      },
      null,
    );
    const outerZoneB = mergeZoneWithSnapshot(
      {
        ...baseZone,
        code: "bj-custom-a",
        lat: 40.5,
        lng: 117.0,
        name: "自定义板块A",
      },
      null,
    );
    const outerZoneLowDemand = mergeZoneWithSnapshot(
      {
        ...baseZone,
        baselineOfficeCount: 1,
        baselineParkCount: 1,
        baselinePetHospitalCount: 1,
        baselinePetShopCount: 1,
        baselineResidentialCount: 1,
        baselineSubwayStationCount: 20,
        code: "bj-custom-c",
        lat: 40.5,
        lng: 117.0,
        name: "自定义板块C",
        rentAffordabilityIndex: 10,
        youngPopulationIndex: 10,
      },
      null,
    );

    expect(outerZoneA.campusesWithin5kmCount).toBe(0);

    const sameScoreWeights = {
      consumerPower: 0,
      fulfillment: 0,
      petDemand: 0,
      promoEfficiency: 0,
      studentSupply: 0,
    };

    const tiedA = {
      ...outerZoneA,
      petHospitalCount: 20,
      poiSource: "AMAP" as const,
    };
    const tiedB = {
      ...outerZoneB,
      petHospitalCount: 20,
      poiSource: "AMAP" as const,
    };
    const tiedC = {
      ...outerZoneLowDemand,
      petHospitalCount: 5,
      poiSource: "AMAP" as const,
    };

    const tiedResult = scoreSiteSelectionZones(
      [tiedA, tiedB, tiedC],
      "BALANCED",
      sameScoreWeights,
    );

    expect(tiedResult.zones.map((z) => z.zoneCode)).toEqual([
      "bj-custom-a",
      "bj-custom-b",
      "bj-custom-c",
    ]);
    expect(tiedResult.districtStats[0]?.syncedCount).toBe(3);

    const singleOuterResult = scoreSiteSelectionZones([outerZoneA], "BALANCED");

    expect(singleOuterResult.zones[0]?.quadrant).toBe("PRIORITY_LAUNCH");
    expect(singleOuterResult.zones[0]?.recommendedAction).toContain(
      "高需求与交通履约双优",
    );

    const campusRecResult = scoreSiteSelectionZones(
      [outerZoneA, outerZoneLowDemand],
      "BALANCED",
    );
    const campusRecZone = campusRecResult.zones.find(
      (z) => z.zoneCode === "bj-custom-c",
    );

    expect(campusRecZone?.quadrant).toBe("CAMPUS_RECRUITMENT");
    expect(campusRecZone?.recommendedAction).toContain("高校供给充沛");
  });
});

describe("siteSelection/admin, ops & durable workflow", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  test("enforces admin authentication on all public admin endpoints", async () => {
    const t = createTestConvex();

    await expectConvexError(
      t.query(api.siteSelection.admin.getDashboard, {}),
      "UNAUTHORIZED",
    );
    await expectConvexError(
      t.mutation(api.siteSelection.admin.updateZoneOpsOverride, {
        competitorAvgPriceYuan: 60,
        groundPromoEaseScore: 80,
        opsNote: "测试",
        socialHeatScore: 85,
        zoneCode: "bj-cy-wangjing",
      }),
      "UNAUTHORIZED",
    );
    await expectConvexError(
      t.mutation(api.siteSelection.admin.importZoneOpsCsv, {
        rows: [
          {
            competitorAvgPriceYuan: 60,
            groundPromoEaseScore: 80,
            opsNote: "测试",
            socialHeatScore: 85,
            zoneKey: "bj-cy-wangjing",
          },
        ],
      }),
      "UNAUTHORIZED",
    );
    await expectConvexError(
      t.action(api.siteSelection.admin.syncZonesFromAmap, {
        zoneCodes: ["bj-cy-wangjing"],
      }),
      "UNAUTHORIZED",
    );
    await expectConvexError(
      t.query(api.siteSelection.admin.getAmapSyncStatus, {
        workflowId: "wf_unauth" as never,
      }),
      "UNAUTHORIZED",
    );
  });

  test("returns baseline dashboard, short-circuits no-op overrides, deduplicates CSV imports, and skips unchanged snapshots", async () => {
    vi.useFakeTimers();
    const baseMs = Date.UTC(2030, 5, 15, 10, 0, 0);

    vi.setSystemTime(baseMs);
    vi.stubEnv("AMAP_WEB_SERVICE_KEY", "");
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);

    const initial = await asAdmin.query(
      api.siteSelection.admin.getDashboard,
      {},
    );

    expect(initial.amapConfigured).toBe(false);
    expect(initial.summary.totalZones).toBe(56);
    expect(initial.summary.amapSyncedZones).toBe(0);
    expect(initial.summary.opsEnrichedZones).toBe(0);

    await expectConvexError(
      asAdmin.mutation(api.siteSelection.admin.updateZoneOpsOverride, {
        competitorAvgPriceYuan: null,
        groundPromoEaseScore: null,
        opsNote: "",
        socialHeatScore: null,
        zoneCode: "not-exist",
      }),
      "NOT_FOUND",
    );

    await asAdmin.mutation(api.siteSelection.admin.updateZoneOpsOverride, {
      competitorAvgPriceYuan: 68,
      groundPromoEaseScore: 88,
      opsNote: "首批合作 3 家宠物医院",
      socialHeatScore: 92,
      zoneCode: "bj-cy-wangjing",
    });

    vi.setSystemTime(baseMs + 5_000);
    const secondOverride = await asAdmin.mutation(
      api.siteSelection.admin.updateZoneOpsOverride,
      {
        competitorAvgPriceYuan: 70,
        groundPromoEaseScore: 90,
        opsNote: "更新地推备注",
        socialHeatScore: 94,
        zoneCode: "bj-cy-wangjing",
      },
    );

    vi.setSystemTime(baseMs + 10_000);
    const noOpOverride = await asAdmin.mutation(
      api.siteSelection.admin.updateZoneOpsOverride,
      {
        competitorAvgPriceYuan: 70,
        groundPromoEaseScore: 90,
        opsNote: "更新地推备注",
        socialHeatScore: 94,
        zoneCode: "bj-cy-wangjing",
      },
    );

    expect(noOpOverride.updatedAt).toBe(secondOverride.updatedAt);

    const emptyUntouchedResult = await asAdmin.mutation(
      api.siteSelection.admin.updateZoneOpsOverride,
      {
        competitorAvgPriceYuan: null,
        groundPromoEaseScore: null,
        opsNote: "   ",
        socialHeatScore: null,
        zoneCode: "bj-sy-houshayu",
      },
    );

    expect(emptyUntouchedResult).toEqual({
      updatedAt: baseMs + 10_000,
      zoneCode: "bj-sy-houshayu",
    });

    const untouchedSnap = await t.run(async (ctx) => {
      return await ctx.db
        .query("siteSelectionSnapshots")
        .withIndex("by_zone_code", (q) => q.eq("zoneCode", "bj-sy-houshayu"))
        .unique();
    });

    expect(untouchedSnap).toBeNull();

    await expectConvexError(
      asAdmin.mutation(api.siteSelection.admin.importZoneOpsCsv, { rows: [] }),
      "VALIDATION_ERROR",
    );

    await expectConvexError(
      asAdmin.mutation(api.siteSelection.admin.importZoneOpsCsv, {
        rows: Array.from({ length: 101 }, () => ({
          competitorAvgPriceYuan: null,
          groundPromoEaseScore: null,
          opsNote: "",
          socialHeatScore: 70,
          zoneKey: "bj-cy-wangjing",
        })),
      }),
      "VALIDATION_ERROR",
    );

    const csvRows = [
      {
        competitorAvgPriceYuan: 65,
        groundPromoEaseScore: 82,
        opsNote: "按编码更新",
        socialHeatScore: 89,
        zoneKey: "bj-cy-wangjing",
      },
      {
        competitorAvgPriceYuan: 62,
        groundPromoEaseScore: 85,
        opsNote: "按中文名导入",
        socialHeatScore: 90,
        zoneKey: "五道口·清华园",
      },
      {
        competitorAvgPriceYuan: 63,
        groundPromoEaseScore: 86,
        opsNote: "按中文名二次覆盖",
        socialHeatScore: 91,
        zoneKey: "bj-hd-wudaokou",
      },
      {
        competitorAvgPriceYuan: null,
        groundPromoEaseScore: null,
        opsNote: "",
        socialHeatScore: null,
        zoneKey: "不存在板块",
      },
      {
        competitorAvgPriceYuan: null,
        groundPromoEaseScore: null,
        opsNote: "",
        socialHeatScore: null,
        zoneKey: "   ",
      },
    ];

    const csvResult = await asAdmin.mutation(
      api.siteSelection.admin.importZoneOpsCsv,
      { rows: csvRows },
    );

    expect(csvResult).toEqual({
      skippedKeys: ["不存在板块", "(空板块)"],
      updatedCount: 2,
    });

    const csvNoOpResult = await asAdmin.mutation(
      api.siteSelection.admin.importZoneOpsCsv,
      { rows: csvRows },
    );

    expect(csvNoOpResult).toEqual({
      skippedKeys: ["不存在板块", "(空板块)"],
      updatedCount: 0,
    });

    const afterOps = await asAdmin.query(
      api.siteSelection.admin.getDashboard,
      {},
    );

    expect(afterOps.summary.opsEnrichedZones).toBe(2);
    const wudaokou = afterOps.zones.find(
      (z) => z.zoneCode === "bj-hd-wudaokou",
    );

    expect(wudaokou?.socialHeatScore).toBe(91);
    expect(wudaokou?.opsNote).toBe("按中文名二次覆盖");

    const wudaokouSnapshots = await t.run(async (ctx) => {
      const rows = [];

      for await (const doc of ctx.db
        .query("siteSelectionSnapshots")
        .withIndex("by_zone_code", (q) => q.eq("zoneCode", "bj-hd-wudaokou"))) {
        rows.push(doc);
      }

      return rows;
    });
    expect(wudaokouSnapshots).toHaveLength(1);

    await expectConvexError(
      t.mutation(internal.siteSelection.ops.upsertAmapSnapshot, {
        now: Date.now(),
        officeCount: 1,
        parkCount: 1,
        petHospitalCount: 1,
        petShopCount: 1,
        residentialCount: 1,
        sampleCommunities: [],
        sampleParks: [],
        samplePetHospitals: [],
        samplePetShops: [],
        subwayStationCount: 1,
        zoneCode: "unknown-code",
      }),
      "NOT_FOUND",
    );

    const samplePayload = {
      officeCount: 12,
      parkCount: 3,
      petHospitalCount: 8,
      petShopCount: 15,
      residentialCount: 40,
      sampleCommunities: [
        { address: "望京北路", distanceM: 300, name: "小区A" },
      ],
      sampleParks: [{ address: "望京西路", distanceM: 500, name: "公园A" }],
      samplePetHospitals: [
        { address: "阜通东大街", distanceM: 200, name: "医院A" },
      ],
      samplePetShops: [{ address: "SOHO", distanceM: 400, name: "宠物店A" }],
      subwayStationCount: 4,
      zoneCode: "bj-cy-wangjing",
    };

    await t.mutation(internal.siteSelection.ops.upsertAmapSnapshot, {
      ...samplePayload,
      now: baseMs + 20_000,
    });
    await t.mutation(internal.siteSelection.ops.upsertAmapSnapshot, {
      ...samplePayload,
      now: baseMs + 30_000,
    });

    const unchangedSnap = await t.run(async (ctx) => {
      return await ctx.db
        .query("siteSelectionSnapshots")
        .withIndex("by_zone_code", (q) => q.eq("zoneCode", "bj-cy-wangjing"))
        .unique();
    });

    expect(unchangedSnap?.amapSyncedAt).toBe(baseMs + 20_000);

    await t.mutation(internal.siteSelection.ops.upsertAmapSnapshot, {
      ...samplePayload,
      now: baseMs + 40_000,
      sampleCommunities: [
        { address: "望京北路", distanceM: 300, name: "小区B" },
      ],
    });

    const changedSnap = await t.run(async (ctx) => {
      return await ctx.db
        .query("siteSelectionSnapshots")
        .withIndex("by_zone_code", (q) => q.eq("zoneCode", "bj-cy-wangjing"))
        .unique();
    });

    expect(changedSnap?.amapSyncedAt).toBe(baseMs + 40_000);

    await t.mutation(internal.siteSelection.ops.upsertAmapSnapshot, {
      ...samplePayload,
      now: baseMs + 50_000,
      sampleCommunities: [
        { address: "望京北路", distanceM: 300, name: "小区B" },
        { address: "望京南路", distanceM: 420, name: "小区C" },
      ],
    });

    const resizedSnap = await t.run(async (ctx) => {
      return await ctx.db
        .query("siteSelectionSnapshots")
        .withIndex("by_zone_code", (q) => q.eq("zoneCode", "bj-cy-wangjing"))
        .unique();
    });

    expect(resizedSnap?.amapSyncedAt).toBe(baseMs + 50_000);
    expect(resizedSnap?.sampleCommunities).toHaveLength(2);
  });

  test("runs durable AMap workflow with retries, sanitized failures, guaranteed audit log, and reactive getAmapSyncStatus", async () => {
    vi.useFakeTimers();
    const baseMs = Date.UTC(2030, 5, 15, 10, 0, 0);

    vi.setSystemTime(baseMs);
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);

    await expectConvexError(
      asAdmin.action(api.siteSelection.admin.syncZonesFromAmap, {
        zoneCodes: [],
      }),
      "VALIDATION_ERROR",
    );

    await expectConvexError(
      asAdmin.action(api.siteSelection.admin.syncZonesFromAmap, {
        zoneCodes: Array.from(
          { length: 11 },
          (_, idx) => `bj-z-${String(idx)}`,
        ),
      }),
      "VALIDATION_ERROR",
    );

    vi.stubEnv("AMAP_WEB_SERVICE_KEY", "");
    await expectConvexError(
      asAdmin.action(api.siteSelection.admin.syncZonesFromAmap, {
        zoneCodes: ["bj-cy-wangjing"],
      }),
      "AMAP_NOT_CONFIGURED",
    );

    await expectConvexError(
      t.action(internal.siteSelection.ops.fetchSingleZoneAmapPoi, {
        zoneCode: "unknown-code",
      }),
      "NOT_FOUND",
    );
    await expectConvexError(
      t.action(internal.siteSelection.ops.fetchSingleZoneAmapPoi, {
        zoneCode: "bj-cy-wangjing",
      }),
      "AMAP_NOT_CONFIGURED",
    );

    await asAdmin.mutation(api.siteSelection.admin.updateZoneOpsOverride, {
      competitorAvgPriceYuan: 72,
      groundPromoEaseScore: 86,
      opsNote: "已对接望京宠物店",
      socialHeatScore: 93,
      zoneCode: "bj-cy-wangjing",
    });

    vi.stubEnv("AMAP_WEB_SERVICE_KEY", "test-amap-secret-key");

    const invalidOnly = await asAdmin.action(
      api.siteSelection.admin.syncZonesFromAmap,
      {
        zoneCodes: ["invalid-zone"],
      },
    );

    expect(invalidOnly).toMatchObject({
      failedZones: [{ reason: "未知板块编码", zoneCode: "invalid-zone" }],
      queuedCount: 0,
      syncedCount: 0,
      workflowId: null,
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const urlString = typeof input === "string" ? input : input.toString();
        const url = new URL(urlString);
        const location = url.searchParams.get("location") ?? "";
        const types = url.searchParams.get("types") ?? "";

        if (location.startsWith("116.4912")) {
          throw new Error(`network failure calling ${urlString}`);
        }

        if (types === "090701|090702") {
          return makeAmapOkResponse(31, "宠物医院");
        }

        if (types === "061211|060503|070000") {
          return makeAmapOkResponse(64, "宠物店");
        }

        if (types === "110101|110105") {
          return makeAmapOkResponse(12, "公园");
        }

        if (types === "120302|120300") {
          return makeAmapOkResponse(130, "小区");
        }

        if (types === "120201|120203") {
          return makeAmapOkResponse(58, "写字楼");
        }

        return makeAmapOkResponse(9, "地铁站");
      }),
    );

    const started = await asAdmin.action(
      api.siteSelection.admin.syncZonesFromAmap,
      {
        zoneCodes: [
          "bj-cy-wangjing",
          "bj-hd-wudaokou",
          "bj-cy-jiuxianqiao",
          "invalid-zone",
        ],
      },
    );

    expect(started.queuedCount).toBe(3);
    expect(started.syncedCount).toBe(0);
    expect(started.failedZones).toEqual([
      { reason: "未知板块编码", zoneCode: "invalid-zone" },
    ]);
    expect(started.workflowId).toBeTruthy();

    if (started.workflowId === null) {
      throw new Error("Expected workflowId to be non-null");
    }

    const inProgressStatus = await asAdmin.query(
      api.siteSelection.admin.getAmapSyncStatus,
      { workflowId: started.workflowId },
    );

    expect(inProgressStatus.status).toBe("inProgress");

    await t.finishAllScheduledFunctions(() => {
      vi.advanceTimersToNextTimer();
    });

    const finalStatus = await asAdmin.query(
      api.siteSelection.admin.getAmapSyncStatus,
      { workflowId: started.workflowId },
    );

    expect(finalStatus.status).toBe("completed");

    if (finalStatus.status !== "completed") {
      throw new Error("Expected workflow status to be completed");
    }

    expect(finalStatus.syncedCount).toBe(2);
    expect(finalStatus.syncedAt).toBe(started.syncedAt);
    expect(finalStatus.failedZones).toHaveLength(2);
    expect(finalStatus.failedZones[0]).toEqual({
      reason: "未知板块编码",
      zoneCode: "invalid-zone",
    });
    expect(finalStatus.failedZones[1]?.zoneCode).toBe("bj-cy-jiuxianqiao");
    expect(finalStatus.failedZones[1]?.reason).not.toContain(
      "test-amap-secret-key",
    );
    expect(finalStatus.failedZones[1]?.reason).not.toContain("https://");

    const dashboard = await asAdmin.query(
      api.siteSelection.admin.getDashboard,
      {},
    );

    expect(dashboard.amapConfigured).toBe(true);
    expect(dashboard.summary.amapSyncedZones).toBe(2);
    expect(dashboard.summary.lastAmapSyncedAt).toBe(started.syncedAt);

    const wangjing = dashboard.zones.find(
      (z) => z.zoneCode === "bj-cy-wangjing",
    );

    expect(wangjing?.poiSource).toBe("AMAP");
    expect(wangjing?.petHospitalCount).toBe(31);
    expect(wangjing?.petShopCount).toBe(64);
    expect(wangjing?.samplePetHospitals).toHaveLength(1);
    expect(wangjing?.opsNote).toBe("已对接望京宠物店");
    expect(wangjing?.socialHeatScore).toBe(93);

    const wudaokou = dashboard.zones.find(
      (z) => z.zoneCode === "bj-hd-wudaokou",
    );

    expect(wudaokou?.poiSource).toBe("AMAP");
    expect(wudaokou?.petHospitalCount).toBe(31);

    const syncAudits = await t.run(async (ctx) => {
      return await ctx.db
        .query("adminAuditLogs")
        .withIndex("by_action", (q) => q.eq("action", "SITE_SELECTION_SYNCED"))
        .take(5);
    });

    expect(syncAudits).toHaveLength(1);
    expect(syncAudits[0]?.detail).toContain("成功 2 个板块，失败 2 个");

    const allFailStarted = await asAdmin.action(
      api.siteSelection.admin.syncZonesFromAmap,
      {
        zoneCodes: ["bj-cy-jiuxianqiao"],
      },
    );

    expect(allFailStarted.workflowId).toBeTruthy();

    await t.finishAllScheduledFunctions(() => {
      vi.advanceTimersToNextTimer();
    });

    if (allFailStarted.workflowId !== null) {
      const allFailStatus = await asAdmin.query(
        api.siteSelection.admin.getAmapSyncStatus,
        { workflowId: allFailStarted.workflowId },
      );

      expect(allFailStatus).toMatchObject({
        status: "completed",
        syncedCount: 0,
      });
    }

    const auditsAfterAllFail = await t.run(async (ctx) => {
      return await ctx.db
        .query("adminAuditLogs")
        .withIndex("by_action", (q) => q.eq("action", "SITE_SELECTION_SYNCED"))
        .take(5);
    });

    expect(auditsAfterAllFail).toHaveLength(1);

    const cancelStarted = await asAdmin.action(
      api.siteSelection.admin.syncZonesFromAmap,
      {
        zoneCodes: ["bj-cy-wangjing"],
      },
    );

    if (cancelStarted.workflowId !== null) {
      const cancelWorkflowId = cancelStarted.workflowId;

      await t.run(async (ctx) => {
        await workflow.cancel(ctx, cancelWorkflowId);
      });

      const canceledStatus = await asAdmin.query(
        api.siteSelection.admin.getAmapSyncStatus,
        { workflowId: cancelWorkflowId },
      );

      expect(canceledStatus).toEqual({ status: "canceled" });

      await t.run(async (ctx) => {
        await clearAllWorkflows(ctx);
      });
    }
  });
});
