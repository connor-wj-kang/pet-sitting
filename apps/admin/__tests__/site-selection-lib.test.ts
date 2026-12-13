import { describe, expect, test, vi } from "vitest";

import type { SiteSelectionZoneItem } from "@/lib/site-selection";

import {
  BEIJING_DISTRICT_GEO_JSON_STRING,
  BEIJING_GEO_DISTRICT_NAMES,
  BEIJING_MAP_NAME,
} from "@/lib/beijing-geojson";
import {
  buildBeijingHeatmapOption,
  buildOpsCsvTemplate,
  buildQuadrantScatterOption,
  buildSiteSelectionReportCsv,
  chunkZoneCodes,
  downloadTextCsv,
  normalizeWeightsToPercent,
  parseOpsCsvText,
  recalculateSiteSelectionRanking,
  SITE_SELECTION_PRESETS,
} from "@/lib/site-selection";

const createZoneFixture = (
  overrides: Partial<SiteSelectionZoneItem> = {},
): SiteSelectionZoneItem => ({
  amapSyncedAt: null,
  campusesWithin3kmCount: 2,
  campusesWithin5kmCount: 5,
  competitorAvgPriceYuan: null,
  consumerPowerScore: 0,
  demandAxisScore: 0,
  district: "朝阳区",
  estimatedStudentsWithin5km: 60_000,
  fulfillmentScore: 0,
  geohash: "wx4g8x",
  groundPromoEaseScore: null,
  landmarkSummary: "望京SOHO",
  lat: 39.9968,
  lng: 116.4706,
  name: "望京核心",
  nearbyCampuses: [
    {
      campus: "望京校区",
      distanceKm: 1.5,
      distanceTier: "WALK_BIKE",
      estimatedStudents: 6_500,
      id: "cafa-wj",
      name: "中央美术学院",
    },
  ],
  officeCount: 50,
  opsNote: "",
  opsUpdatedAt: null,
  opsUpdatedBy: "",
  parkCount: 10,
  petDemandScore: 0,
  petHospitalCount: 26,
  petShopCount: 54,
  poiSource: "BASELINE",
  promoEfficiencyScore: 0,
  quadrant: "PRIORITY_LAUNCH",
  rank: 1,
  rawStudentSupply3km: 80,
  rawStudentSupply5km: 260,
  recommendedAction: "",
  rentAffordabilityIndex: 88,
  residentialCount: 110,
  sampleCommunities: [],
  sampleParks: [],
  samplePetHospitals: [],
  samplePetShops: [],
  socialHeatScore: null,
  studentSupplyScore: 0,
  subwayStationCount: 8,
  supplyAxisScore: 0,
  totalScore: 0,
  youngPopulationIndex: 94,
  zoneCode: "bj-cy-wangjing",
  ...overrides,
});

describe("lib/beijing-geojson", () => {
  test("bundles all 16 official Beijing districts", () => {
    expect(BEIJING_MAP_NAME).toBe("beijing-districts");
    expect(BEIJING_GEO_DISTRICT_NAMES).toHaveLength(16);
    expect(BEIJING_GEO_DISTRICT_NAMES).toContain("朝阳区");
    expect(BEIJING_GEO_DISTRICT_NAMES).toContain("海淀区");
    expect(BEIJING_DISTRICT_GEO_JSON_STRING).toContain("FeatureCollection");
  });
});

describe("lib/site-selection", () => {
  test("normalizes weights and handles zero weight totals", () => {
    expect(
      normalizeWeightsToPercent(SITE_SELECTION_PRESETS.BALANCED.weights),
    ).toEqual({
      consumerPower: 25,
      fulfillment: 10,
      petDemand: 30,
      promoEfficiency: 10,
      studentSupply: 25,
    });

    expect(
      normalizeWeightsToPercent({
        consumerPower: 0,
        fulfillment: 0,
        petDemand: 0,
        promoEfficiency: 0,
        studentSupply: 0,
      }),
    ).toEqual({
      consumerPower: 20,
      fulfillment: 20,
      petDemand: 20,
      promoEfficiency: 20,
      studentSupply: 20,
    });
  });

  test("recalculates scores across BALANCED, FEEDING, and WALKING scenarios and handles edge cases", () => {
    const empty = recalculateSiteSelectionRanking(
      [],
      "BALANCED",
      SITE_SELECTION_PRESETS.BALANCED.weights,
    );

    expect(empty.zones).toEqual([]);
    expect(empty.medians).toEqual({ demandAxis: 50, supplyAxis: 50 });

    const zones: SiteSelectionZoneItem[] = [
      createZoneFixture({
        competitorAvgPriceYuan: 98,
        groundPromoEaseScore: 90,
        poiSource: "AMAP",
        socialHeatScore: 92,
        zoneCode: "z-priority",
      }),
      createZoneFixture({
        campusesWithin3kmCount: 0,
        campusesWithin5kmCount: 0,
        competitorAvgPriceYuan: 32,
        district: "朝阳区",
        name: "朝阳公园",
        nearbyCampuses: [],
        officeCount: 30,
        parkCount: 20,
        petHospitalCount: 25,
        petShopCount: 50,
        rawStudentSupply3km: 0,
        rawStudentSupply5km: 0,
        subwayStationCount: 4,
        zoneCode: "z-expansion",
      }),
      createZoneFixture({
        campusesWithin3kmCount: 4,
        campusesWithin5kmCount: 6,
        competitorAvgPriceYuan: 62,
        district: "昌平区",
        name: "沙河高教园",
        officeCount: 10,
        parkCount: 5,
        petHospitalCount: 8,
        petShopCount: 18,
        rawStudentSupply3km: 420,
        rawStudentSupply5km: 460,
        rentAffordabilityIndex: 62,
        residentialCount: 68,
        subwayStationCount: 3,
        zoneCode: "z-campus",
      }),
      createZoneFixture({
        campusesWithin3kmCount: 0,
        campusesWithin5kmCount: 0,
        district: "顺义区",
        name: "顺义城区",
        nearbyCampuses: [],
        officeCount: 8,
        parkCount: 4,
        petHospitalCount: 6,
        petShopCount: 14,
        rawStudentSupply3km: 0,
        rawStudentSupply5km: 0,
        rentAffordabilityIndex: 60,
        residentialCount: 60,
        subwayStationCount: 2,
        youngPopulationIndex: 70,
        zoneCode: "z-hold",
      }),
    ];

    const balanced = recalculateSiteSelectionRanking(
      zones,
      "BALANCED",
      SITE_SELECTION_PRESETS.BALANCED.weights,
    );
    const feeding = recalculateSiteSelectionRanking(
      zones,
      "FEEDING",
      SITE_SELECTION_PRESETS.FEEDING.weights,
    );
    const walking = recalculateSiteSelectionRanking(
      zones,
      "WALKING",
      SITE_SELECTION_PRESETS.WALKING.weights,
    );

    expect(balanced.zones).toHaveLength(4);
    expect(balanced.zones[0]?.rank).toBe(1);
    expect(balanced.districtStats).toHaveLength(3);
    expect(
      walking.zones.find((z) => z.zoneCode === "z-expansion")?.petDemandScore,
    ).toBeGreaterThan(
      feeding.zones.find((z) => z.zoneCode === "z-expansion")?.petDemandScore ??
        100,
    );

    const single = recalculateSiteSelectionRanking(
      zones.slice(0, 1),
      "BALANCED",
      {
        consumerPower: 0,
        fulfillment: 0,
        petDemand: 0,
        promoEfficiency: 0,
        studentSupply: 0,
      },
    );

    expect(single.zones[0]?.totalScore).toBe(0);
  });

  test("parses CSV text, builds templates/reports, chunks codes, and triggers CSV download", () => {
    expect(parseOpsCsvText("   ").errors).toEqual(["CSV 内容为空"]);

    const template = buildOpsCsvTemplate();
    const parsedTemplate = parseOpsCsvText(template);

    expect(parsedTemplate.errors).toEqual([]);
    expect(parsedTemplate.rows).toHaveLength(3);
    expect(parsedTemplate.rows[0]?.zoneKey).toBe("bj-cy-wangjing");

    const parsedMixed = parseOpsCsvText(
      [
        'bj-cy-wangjing,90,68,85,"备注,带""引号"""',
        ",80,50,70,缺板块",
        "bj-hd-wudaokou,120,5,105,越界值",
        "bj-cp-shahe,,,,纯备注",
      ].join("\n"),
    );

    expect(parsedMixed.rows).toHaveLength(2);
    expect(parsedMixed.rows[0]?.opsNote).toBe('备注,带"引号"');
    expect(parsedMixed.rows[1]?.socialHeatScore).toBeNull();
    expect(parsedMixed.errors).toHaveLength(4);

    const ranked = recalculateSiteSelectionRanking(
      [createZoneFixture()],
      "BALANCED",
      SITE_SELECTION_PRESETS.BALANCED.weights,
    );
    const reportCsv = buildSiteSelectionReportCsv(ranked.zones, "BALANCED");

    expect(reportCsv).toContain("综合 MVP 选址");
    expect(reportCsv).toContain("望京核心");

    expect(chunkZoneCodes(["a", "b", "c", "d", "e"], 2)).toEqual([
      ["a", "b"],
      ["c", "d"],
      ["e"],
    ]);

    const createObjectURL = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:test");
    const revokeObjectURL = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => undefined);
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);

    try {
      downloadTextCsv("test.csv", reportCsv);
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:test");
    } finally {
      createObjectURL.mockRestore();
      revokeObjectURL.mockRestore();
      clickSpy.mockRestore();
    }
  });

  test("builds Beijing GeoJSON heatmap and quadrant ECharts options with safe tooltips", () => {
    const ranked = recalculateSiteSelectionRanking(
      [
        createZoneFixture({ zoneCode: "bj-cy-wangjing" }),
        createZoneFixture({
          district: "海淀区",
          name: "五道口",
          zoneCode: "bj-hd-wudaokou",
        }),
      ],
      "BALANCED",
      SITE_SELECTION_PRESETS.BALANCED.weights,
    );

    const mapOption = buildBeijingHeatmapOption({
      districtStats: ranked.districtStats,
      focusMode: "URBAN_CORE",
      isDark: false,
      mapName: BEIJING_MAP_NAME,
      selectedZoneCode: "bj-cy-wangjing",
      zones: ranked.zones,
    });
    const mapDarkAll = buildBeijingHeatmapOption({
      districtStats: ranked.districtStats,
      focusMode: "ALL_BEIJING",
      isDark: true,
      mapName: BEIJING_MAP_NAME,
      selectedZoneCode: null,
      zones: ranked.zones,
    });

    expect(Array.isArray(mapOption.series)).toBe(true);
    expect(Array.isArray(mapDarkAll.series)).toBe(true);

    const mapTooltip = mapOption.tooltip;

    if (
      mapTooltip &&
      !Array.isArray(mapTooltip) &&
      typeof mapTooltip.formatter === "function"
    ) {
      expect(
        mapTooltip.formatter(
          { name: "朝阳区", seriesType: "map" } as never,
          "",
          () => undefined,
        ),
      ).toContain("朝阳区");
      expect(
        mapTooltip.formatter(
          { name: "延庆区", seriesType: "map" } as never,
          "",
          () => undefined,
        ),
      ).toContain("暂未纳入");
      expect(
        mapTooltip.formatter(
          {
            data: { zoneCode: "bj-cy-wangjing" },
            name: "望京核心",
            seriesType: "scatter",
          } as never,
          "",
          () => undefined,
        ),
      ).toContain("望京核心");
      expect(
        mapTooltip.formatter(
          { name: "未知点", seriesType: "scatter" } as never,
          "",
          () => undefined,
        ),
      ).toBe("未知点");
      expect(mapTooltip.formatter(null as never, "", () => undefined)).toBe("");
    }

    const scatterOption = buildQuadrantScatterOption({
      isDark: true,
      medians: ranked.medians,
      selectedZoneCode: "bj-cy-wangjing",
      zones: ranked.zones,
    });
    const scatterTooltip = scatterOption.tooltip;

    if (
      scatterTooltip &&
      !Array.isArray(scatterTooltip) &&
      typeof scatterTooltip.formatter === "function"
    ) {
      expect(
        scatterTooltip.formatter(
          { data: { zoneCode: "bj-cy-wangjing" } } as never,
          "",
          () => undefined,
        ),
      ).toContain("望京核心");
      expect(scatterTooltip.formatter(null as never, "", () => undefined)).toBe(
        "",
      );
    }
  });
});
