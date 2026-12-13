import type { EChartsOption } from "echarts";

import type { SemanticBadgeVariant } from "@/lib/formatters";

export type BeijingMapFocusMode = "ALL_BEIJING" | "URBAN_CORE";

export type SiteSelectionCsvParseResult = {
  errors: string[];
  rows: SiteSelectionCsvRow[];
};

export type SiteSelectionDistrictStat = {
  avgScore: number;
  district: string;
  priorityLaunchCount: number;
  syncedCount: number;
  topZoneName: string;
  zoneCount: number;
};

export type SiteSelectionPoiSample = {
  address: string;
  distanceM: number;
  name: string;
};

export type SiteSelectionPoiSource = "AMAP" | "BASELINE";

export type SiteSelectionQuadrant =
  "CAMPUS_RECRUITMENT" | "HOLD" | "PRIORITY_LAUNCH" | "SUBWAY_EXPANSION";

export type SiteSelectionScenario = "BALANCED" | "FEEDING" | "WALKING";

export type SiteSelectionWeights = {
  consumerPower: number;
  fulfillment: number;
  petDemand: number;
  promoEfficiency: number;
  studentSupply: number;
};

export type SiteSelectionZoneItem = {
  amapSyncedAt: null | number;
  campusesWithin3kmCount: number;
  campusesWithin5kmCount: number;
  competitorAvgPriceYuan: null | number;
  consumerPowerScore: number;
  demandAxisScore: number;
  district: string;
  estimatedStudentsWithin5km: number;
  fulfillmentScore: number;
  geohash: string;
  groundPromoEaseScore: null | number;
  landmarkSummary: string;
  lat: number;
  lng: number;
  name: string;
  nearbyCampuses: SiteSelectionNearbyCampus[];
  officeCount: number;
  opsNote: string;
  opsUpdatedAt: null | number;
  opsUpdatedBy: string;
  parkCount: number;
  petDemandScore: number;
  petHospitalCount: number;
  petShopCount: number;
  poiSource: SiteSelectionPoiSource;
  promoEfficiencyScore: number;
  quadrant: SiteSelectionQuadrant;
  rank: number;
  rawStudentSupply3km: number;
  rawStudentSupply5km: number;
  recommendedAction: string;
  rentAffordabilityIndex: number;
  residentialCount: number;
  sampleCommunities: SiteSelectionPoiSample[];
  sampleParks: SiteSelectionPoiSample[];
  samplePetHospitals: SiteSelectionPoiSample[];
  samplePetShops: SiteSelectionPoiSample[];
  socialHeatScore: null | number;
  studentSupplyScore: number;
  subwayStationCount: number;
  supplyAxisScore: number;
  totalScore: number;
  youngPopulationIndex: number;
  zoneCode: string;
};

type SiteSelectionCsvRow = {
  competitorAvgPriceYuan: null | number;
  groundPromoEaseScore: null | number;
  opsNote: string;
  socialHeatScore: null | number;
  zoneKey: string;
};

type SiteSelectionNearbyCampus = {
  campus: string;
  distanceKm: number;
  distanceTier: "SUBWAY_5KM" | "WALK_BIKE";
  estimatedStudents: number;
  id: string;
  name: string;
};

export const SITE_SELECTION_PRESETS: Record<
  SiteSelectionScenario,
  {
    description: string;
    label: string;
    weights: SiteSelectionWeights;
  }
> = {
  BALANCED: {
    description:
      "兼顾养宠需求密度、消费力与 5km 大学生供给，适合首期综合冷启动选址",
    label: "综合 MVP 选址",
    weights: {
      consumerPower: 25,
      fulfillment: 10,
      petDemand: 30,
      promoEfficiency: 10,
      studentSupply: 25,
    },
  },
  FEEDING: {
    description:
      "侧重宠物医院密度、写字楼出差人群与年轻独居公寓，适合上门喂猫主攻",
    label: "上门喂养优先",
    weights: {
      consumerPower: 28,
      fulfillment: 12,
      petDemand: 30,
      promoEfficiency: 10,
      studentSupply: 20,
    },
  },
  WALKING: {
    description:
      "拉高公园绿地、改善社区与 3km 步行骑行高校供给权重，适合高频上门遛狗",
    label: "上门遛狗优先",
    weights: {
      consumerPower: 18,
      fulfillment: 12,
      petDemand: 32,
      promoEfficiency: 8,
      studentSupply: 30,
    },
  },
};

export const SITE_SELECTION_WEIGHT_META: readonly {
  description: string;
  key: keyof SiteSelectionWeights;
  label: string;
}[] = [
  {
    description: "宠物医院、宠物店与公园绿地密度",
    key: "petDemand",
    label: "养宠需求热度",
  },
  {
    description: "小区公寓、写字楼、年轻人口与租金档位",
    key: "consumerPower",
    label: "客群与消费力",
  },
  {
    description: "3km/5km 半径内高校校区与估算在校生供给",
    key: "studentSupply",
    label: "5km 高校供给",
  },
  {
    description: "地铁站覆盖密度与社区集聚度",
    key: "fulfillment",
    label: "5km 履约交通",
  },
  {
    description: "市场饱和度与运营调研热度/地推友好度",
    key: "promoEfficiency",
    label: "推广性价比",
  },
];

export const QUADRANT_META: Record<
  SiteSelectionQuadrant,
  {
    badgeVariant: SemanticBadgeVariant;
    darkColor: string;
    description: string;
    label: string;
    lightColor: string;
    shortLabel: string;
  }
> = {
  CAMPUS_RECRUITMENT: {
    badgeVariant: "secondary",
    darkColor: "#60a5fa",
    description: "高校供给充沛，优先校园招募向周边 5km 热门板块输血",
    label: "高校招募基地",
    lightColor: "#2563eb",
    shortLabel: "招募基地",
  },
  HOLD: {
    badgeVariant: "outline",
    darkColor: "#94a3b8",
    description: "需求密度与 5km 高校供给双偏低，MVP 阶段暂缓投入",
    label: "暂缓观察区",
    lightColor: "#64748b",
    shortLabel: "暂缓观察",
  },
  PRIORITY_LAUNCH: {
    badgeVariant: "default",
    darkColor: "#f97316",
    description: "高养宠需求 + 高高校供给，双边最易冷启动闭环",
    label: "首选冷启动区",
    lightColor: "#ea580c",
    shortLabel: "首选冷启动",
  },
  SUBWAY_EXPANSION: {
    badgeVariant: "secondary",
    darkColor: "#fbbf24",
    description: "养宠与消费旺盛，需借地铁由邻近高校跨区履约",
    label: "地铁跨区扩张池",
    lightColor: "#d97706",
    shortLabel: "跨区扩张",
  },
};

export const POI_SOURCE_LABELS: Record<SiteSelectionPoiSource, string> = {
  AMAP: "高德实时快照",
  BASELINE: "基准先验",
};

const roundOneDecimal = (value: number): number => {
  return Math.round(value * 10) / 10;
};

const clampScore = (value: number): number => {
  return Math.max(0, Math.min(100, value));
};

const normalizeMinMax = (values: readonly number[]): number[] => {
  if (values.length === 0) {
    return [];
  }

  let min = values[0] ?? 0;
  let max = values[0] ?? 0;

  for (const val of values) {
    if (val < min) {
      min = val;
    }

    if (val > max) {
      max = val;
    }
  }

  const span = max - min;

  if (span <= 0) {
    return values.map(() => 50);
  }

  return values.map((val) => ((val - min) / span) * 100);
};

const computeMedian = (values: readonly number[]): number => {
  if (values.length === 0) {
    return 50;
  }

  const sorted = values.slice().sort((left, right) => left - right);
  const mid = Math.floor(sorted.length / 2);

  if (sorted.length % 2 === 1) {
    return sorted[mid] ?? 50;
  }

  return ((sorted[mid - 1] ?? 50) + (sorted[mid] ?? 50)) / 2;
};

const computePriceSupportScore = (avgPriceYuan: number): number => {
  if (avgPriceYuan <= 35) {
    return 35;
  }

  if (avgPriceYuan >= 95) {
    return 100;
  }

  return clampScore(35 + ((avgPriceYuan - 35) / 60) * 65);
};

const buildRecommendedAction = (
  zone: SiteSelectionZoneItem,
  quadrant: SiteSelectionQuadrant,
): string => {
  const topCampuses = zone.nearbyCampuses
    .slice(0, 2)
    .map((item) => item.name)
    .join("、");

  if (quadrant === "PRIORITY_LAUNCH") {
    return topCampuses.length > 0
      ? `首批冷启动主攻：周边 5km 覆盖 ${topCampuses} 等 ${String(zone.campusesWithin5kmCount)} 处校区，同步开展校园宠托师招募与宠物医院/社区地推。`
      : "首批冷启动主攻：高需求与交通履约双优，优先投放宠物医院异业合作与社区地推。";
  }

  if (quadrant === "SUBWAY_EXPANSION") {
    return `第二梯队扩张：养宠与消费需求旺盛，但 5km 高校供给偏少，建议依托 ${String(zone.subwayStationCount)} 座地铁站由邻近高校招募池跨区履约。`;
  }

  if (quadrant === "CAMPUS_RECRUITMENT") {
    return topCampuses.length > 0
      ? `宠托师招募基地：聚焦 ${topCampuses} 等高校社团/表白墙招新，引导认证学生服务周边 5km 热门养宠板块。`
      : "宠托师招募基地：高校供给充沛，优先做校园供给侧获客而非本地重资产拉新。";
  }

  return "暂缓投入观察：MVP 阶段需求密度与 5km 高校供给均偏弱，待核心板块跑通后再评估。";
};

export const normalizeWeightsToPercent = (
  weights: SiteSelectionWeights,
): SiteSelectionWeights => {
  const sum =
    weights.petDemand +
    weights.consumerPower +
    weights.studentSupply +
    weights.fulfillment +
    weights.promoEfficiency;

  if (sum <= 0) {
    return {
      consumerPower: 20,
      fulfillment: 20,
      petDemand: 20,
      promoEfficiency: 20,
      studentSupply: 20,
    };
  }

  return {
    consumerPower: Math.round((weights.consumerPower / sum) * 100),
    fulfillment: Math.round((weights.fulfillment / sum) * 100),
    petDemand: Math.round((weights.petDemand / sum) * 100),
    promoEfficiency: Math.round((weights.promoEfficiency / sum) * 100),
    studentSupply: Math.round((weights.studentSupply / sum) * 100),
  };
};

export const recalculateSiteSelectionRanking = (
  zones: readonly SiteSelectionZoneItem[],
  scenario: SiteSelectionScenario,
  weights: SiteSelectionWeights,
): {
  districtStats: SiteSelectionDistrictStat[];
  medians: { demandAxis: number; supplyAxis: number };
  zones: SiteSelectionZoneItem[];
} => {
  const weightSum =
    weights.petDemand +
    weights.consumerPower +
    weights.studentSupply +
    weights.fulfillment +
    weights.promoEfficiency;
  const safeWeightSum = weightSum > 0 ? weightSum : 100;

  const hospitalNorm = normalizeMinMax(zones.map((z) => z.petHospitalCount));
  const shopNorm = normalizeMinMax(zones.map((z) => z.petShopCount));
  const parkNorm = normalizeMinMax(zones.map((z) => z.parkCount));
  const residentialNorm = normalizeMinMax(zones.map((z) => z.residentialCount));
  const officeNorm = normalizeMinMax(zones.map((z) => z.officeCount));
  const subwayNorm = normalizeMinMax(zones.map((z) => z.subwayStationCount));
  const supply5kmNorm = normalizeMinMax(
    zones.map((z) => z.rawStudentSupply5km),
  );
  const supply3kmNorm = normalizeMinMax(
    zones.map((z) => z.rawStudentSupply3km),
  );

  const prelim = zones.map((zone, index) => {
    const hScore = hospitalNorm[index] ?? 50;
    const sScore = shopNorm[index] ?? 50;
    const pScore = parkNorm[index] ?? 50;
    const rScore = residentialNorm[index] ?? 50;
    const oScore = officeNorm[index] ?? 50;
    const subScore = subwayNorm[index] ?? 50;
    const stu5 = supply5kmNorm[index] ?? 50;
    const stu3 = supply3kmNorm[index] ?? 50;

    let petDemandScore = 0.5 * hScore + 0.3 * sScore + 0.2 * pScore;
    let consumerPowerScore =
      0.3 * rScore +
      0.25 * oScore +
      0.25 * zone.youngPopulationIndex +
      0.2 * zone.rentAffordabilityIndex;
    let studentSupplyScore = 0.7 * stu5 + 0.3 * stu3;

    if (scenario === "FEEDING") {
      petDemandScore = 0.6 * hScore + 0.3 * sScore + 0.1 * pScore;
      consumerPowerScore =
        0.3 * rScore +
        0.3 * oScore +
        0.25 * zone.youngPopulationIndex +
        0.15 * zone.rentAffordabilityIndex;
    } else if (scenario === "WALKING") {
      petDemandScore = 0.3 * hScore + 0.2 * sScore + 0.5 * pScore;
      consumerPowerScore =
        0.35 * rScore +
        0.1 * oScore +
        0.2 * zone.youngPopulationIndex +
        0.35 * zone.rentAffordabilityIndex;
      studentSupplyScore = 0.45 * stu5 + 0.55 * stu3;
    }

    const fulfillmentScore = 0.65 * subScore + 0.35 * rScore;
    const marketValidation = 0.55 * hScore + 0.45 * zone.youngPopulationIndex;
    const saturationHeadroom = clampScore(100 - Math.abs(sScore - 62) * 1.15);
    const baselinePromoEfficiency =
      0.55 * marketValidation + 0.45 * saturationHeadroom;

    const opsSignals: number[] = [];

    if (zone.socialHeatScore !== null) {
      opsSignals.push(zone.socialHeatScore);
    }

    if (zone.groundPromoEaseScore !== null) {
      opsSignals.push(zone.groundPromoEaseScore);
    }

    if (zone.competitorAvgPriceYuan !== null) {
      opsSignals.push(computePriceSupportScore(zone.competitorAvgPriceYuan));
    }

    const promoEfficiencyScore =
      opsSignals.length > 0
        ? 0.4 * baselinePromoEfficiency +
          0.6 *
            (opsSignals.reduce((acc, item) => acc + item, 0) /
              opsSignals.length)
        : baselinePromoEfficiency;

    const demandAxisScore = 0.6 * petDemandScore + 0.4 * consumerPowerScore;
    const supplyAxisScore = 0.75 * studentSupplyScore + 0.25 * fulfillmentScore;
    const totalScore =
      (petDemandScore * weights.petDemand +
        consumerPowerScore * weights.consumerPower +
        studentSupplyScore * weights.studentSupply +
        fulfillmentScore * weights.fulfillment +
        promoEfficiencyScore * weights.promoEfficiency) /
      safeWeightSum;

    return {
      consumerPowerScore: roundOneDecimal(clampScore(consumerPowerScore)),
      demandAxisScore: roundOneDecimal(clampScore(demandAxisScore)),
      fulfillmentScore: roundOneDecimal(clampScore(fulfillmentScore)),
      petDemandScore: roundOneDecimal(clampScore(petDemandScore)),
      promoEfficiencyScore: roundOneDecimal(clampScore(promoEfficiencyScore)),
      studentSupplyScore: roundOneDecimal(clampScore(studentSupplyScore)),
      supplyAxisScore: roundOneDecimal(clampScore(supplyAxisScore)),
      totalScore: roundOneDecimal(clampScore(totalScore)),
      zone,
    };
  });

  const demandMedian = roundOneDecimal(
    computeMedian(prelim.map((item) => item.demandAxisScore)),
  );
  const supplyMedian = roundOneDecimal(
    computeMedian(prelim.map((item) => item.supplyAxisScore)),
  );

  const scored: SiteSelectionZoneItem[] = prelim
    .map((item) => {
      const highDemand = item.demandAxisScore >= demandMedian;
      const highSupply = item.supplyAxisScore >= supplyMedian;
      let quadrant: SiteSelectionQuadrant = "HOLD";

      if (highDemand && highSupply) {
        quadrant = "PRIORITY_LAUNCH";
      } else if (highDemand) {
        quadrant = "SUBWAY_EXPANSION";
      } else if (highSupply) {
        quadrant = "CAMPUS_RECRUITMENT";
      }

      return {
        ...item.zone,
        consumerPowerScore: item.consumerPowerScore,
        demandAxisScore: item.demandAxisScore,
        fulfillmentScore: item.fulfillmentScore,
        petDemandScore: item.petDemandScore,
        promoEfficiencyScore: item.promoEfficiencyScore,
        quadrant,
        rank: 0,
        recommendedAction: buildRecommendedAction(item.zone, quadrant),
        studentSupplyScore: item.studentSupplyScore,
        supplyAxisScore: item.supplyAxisScore,
        totalScore: item.totalScore,
      };
    })
    .sort((left, right) => {
      if (right.totalScore !== left.totalScore) {
        return right.totalScore - left.totalScore;
      }

      if (right.petHospitalCount !== left.petHospitalCount) {
        return right.petHospitalCount - left.petHospitalCount;
      }

      return left.zoneCode.localeCompare(right.zoneCode);
    })
    .map((item, idx) => ({
      ...item,
      rank: idx + 1,
    }));

  const districtAccumulator = new Map<
    string,
    {
      priorityLaunchCount: number;
      scoreSum: number;
      syncedCount: number;
      topZoneName: string;
      topZoneScore: number;
      zoneCount: number;
    }
  >();

  for (const zone of scored) {
    const current = districtAccumulator.get(zone.district);

    if (!current) {
      districtAccumulator.set(zone.district, {
        priorityLaunchCount: zone.quadrant === "PRIORITY_LAUNCH" ? 1 : 0,
        scoreSum: zone.totalScore,
        syncedCount: zone.poiSource === "AMAP" ? 1 : 0,
        topZoneName: zone.name,
        topZoneScore: zone.totalScore,
        zoneCount: 1,
      });
      continue;
    }

    current.zoneCount += 1;
    current.scoreSum += zone.totalScore;

    if (zone.quadrant === "PRIORITY_LAUNCH") {
      current.priorityLaunchCount += 1;
    }

    if (zone.poiSource === "AMAP") {
      current.syncedCount += 1;
    }

    if (zone.totalScore > current.topZoneScore) {
      current.topZoneScore = zone.totalScore;
      current.topZoneName = zone.name;
    }
  }

  const districtStats: SiteSelectionDistrictStat[] = Array.from(
    districtAccumulator.entries(),
  )
    .map(([district, stats]) => ({
      avgScore: roundOneDecimal(stats.scoreSum / stats.zoneCount),
      district,
      priorityLaunchCount: stats.priorityLaunchCount,
      syncedCount: stats.syncedCount,
      topZoneName: stats.topZoneName,
      zoneCount: stats.zoneCount,
    }))
    .sort((left, right) => right.avgScore - left.avgScore);

  return {
    districtStats,
    medians: {
      demandAxis: demandMedian,
      supplyAxis: supplyMedian,
    },
    zones: scored,
  };
};

const splitCsvLine = (line: string): string[] => {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const char = line[i] ?? "";

    if (inQuotes) {
      if (char === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ",") {
      cells.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }

  cells.push(current.trim());

  return cells;
};

const parseOptionalNumberCell = (
  raw: string,
  fieldLabel: string,
  min: number,
  max: number,
  rowNumber: number,
  errors: string[],
): null | number => {
  const trimmed = raw.trim();

  if (trimmed.length === 0) {
    return null;
  }

  const parsed = Number(trimmed);

  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    errors.push(
      `第 ${String(rowNumber)} 行「${fieldLabel}」需为 ${String(min)}–${String(max)} 的数字（当前值：${trimmed}）`,
    );
    return null;
  }

  return parsed;
};

export const parseOpsCsvText = (
  rawText: string,
): SiteSelectionCsvParseResult => {
  const cleaned = rawText.replace(/^\uFEFF/, "").trim();

  if (cleaned.length === 0) {
    return { errors: ["CSV 内容为空"], rows: [] };
  }

  const lines = cleaned
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length === 0) {
    return { errors: ["CSV 内容为空"], rows: [] };
  }

  const firstCells = splitCsvLine(lines[0] ?? "");
  const isHeader =
    firstCells[0]?.toLowerCase().includes("zone") ||
    firstCells[0]?.includes("板块");
  const startIndex = isHeader ? 1 : 0;
  const rows: SiteSelectionCsvRow[] = [];
  const errors: string[] = [];

  for (let idx = startIndex; idx < lines.length; idx += 1) {
    const rowNumber = idx + 1;
    const cells = splitCsvLine(lines[idx] ?? "");
    const zoneKey = (cells[0] ?? "").trim();

    if (zoneKey.length === 0) {
      errors.push(`第 ${String(rowNumber)} 行缺少板块编码或名称`);
      continue;
    }

    const rowErrors: string[] = [];
    const socialHeatScore = parseOptionalNumberCell(
      cells[1] ?? "",
      "社媒热度",
      0,
      100,
      rowNumber,
      rowErrors,
    );
    const competitorAvgPriceYuan = parseOptionalNumberCell(
      cells[2] ?? "",
      "竞品均价",
      10,
      500,
      rowNumber,
      rowErrors,
    );
    const groundPromoEaseScore = parseOptionalNumberCell(
      cells[3] ?? "",
      "地推友好度",
      0,
      100,
      rowNumber,
      rowErrors,
    );

    if (rowErrors.length > 0) {
      errors.push(...rowErrors);
      continue;
    }

    rows.push({
      competitorAvgPriceYuan,
      groundPromoEaseScore,
      opsNote: (cells[4] ?? "").trim(),
      socialHeatScore,
      zoneKey,
    });
  }

  return { errors, rows };
};

const escapeCsvCell = (value: string): string => {
  return `"${value.replaceAll('"', '""')}"`;
};

export const buildOpsCsvTemplate = (): string => {
  const header = [
    "板块编码或名称",
    "社媒热度(0-100)",
    "竞品上门均价(元)",
    "地推友好度(0-100)",
    "运营调研备注",
  ];
  const samples = [
    ["bj-cy-wangjing", "92", "68", "86", "小红书望京喂猫需求旺盛，物业可谈"],
    ["五道口·清华园", "88", "62", "90", "清华/北大/北语社团招募转化高"],
    ["双井·九龙山", "90", "75", "80", "富力城与合生汇周边养宠密度高"],
  ];

  return `\uFEFF${[
    header.map(escapeCsvCell).join(","),
    ...samples.map((row) => row.map(escapeCsvCell).join(",")),
  ].join("\r\n")}`;
};

export const buildSiteSelectionReportCsv = (
  zones: readonly SiteSelectionZoneItem[],
  scenario: SiteSelectionScenario,
): string => {
  const headers = [
    "排名",
    "板块名称",
    "板块编码",
    "行政区",
    "推广策略象限",
    "综合热力分",
    "养宠需求分",
    "客群消费分",
    "5km高校供给分",
    "履约交通分",
    "推广性价比分",
    "宠物医院(3km)",
    "宠物店(3km)",
    "公园绿地(3km)",
    "小区住宅(3km)",
    "地铁站(3km)",
    "5km内高校数",
    "5km高校估算学生",
    "代表高校",
    "数据来源",
    "运营备注",
    "推广建议",
    "评估场景",
  ];

  const rows = zones.map((zone) =>
    [
      String(zone.rank),
      zone.name,
      zone.zoneCode,
      zone.district,
      QUADRANT_META[zone.quadrant].label,
      String(zone.totalScore),
      String(zone.petDemandScore),
      String(zone.consumerPowerScore),
      String(zone.studentSupplyScore),
      String(zone.fulfillmentScore),
      String(zone.promoEfficiencyScore),
      String(zone.petHospitalCount),
      String(zone.petShopCount),
      String(zone.parkCount),
      String(zone.residentialCount),
      String(zone.subwayStationCount),
      String(zone.campusesWithin5kmCount),
      String(zone.estimatedStudentsWithin5km),
      zone.nearbyCampuses
        .slice(0, 3)
        .map((c) => `${c.name}(${String(c.distanceKm)}km)`)
        .join(" / "),
      POI_SOURCE_LABELS[zone.poiSource],
      zone.opsNote,
      zone.recommendedAction,
      SITE_SELECTION_PRESETS[scenario].label,
    ]
      .map(escapeCsvCell)
      .join(","),
  );

  return `\uFEFF${[headers.map(escapeCsvCell).join(","), ...rows].join("\r\n")}`;
};

export const downloadTextCsv = (filename: string, csvContent: string): void => {
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");

  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
};

export const chunkZoneCodes = (
  zoneCodes: readonly string[],
  batchSize = 8,
): string[][] => {
  const safeSize = Math.max(1, batchSize);
  const chunks: string[][] = [];

  for (let index = 0; index < zoneCodes.length; index += safeSize) {
    chunks.push(zoneCodes.slice(index, index + safeSize));
  }

  return chunks;
};

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

const readZoneCodeFromTooltipParams = (rawParams: unknown): string => {
  if (!isRecord(rawParams) || !isRecord(rawParams.data)) {
    return "";
  }

  return typeof rawParams.data.zoneCode === "string"
    ? rawParams.data.zoneCode
    : "";
};

const escapeHtml = (input: string): string => {
  return input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
};

export const buildBeijingHeatmapOption = (params: {
  districtStats: readonly SiteSelectionDistrictStat[];
  focusMode: BeijingMapFocusMode;
  isDark: boolean;
  mapName: string;
  selectedZoneCode: null | string;
  zones: readonly SiteSelectionZoneItem[];
}): EChartsOption => {
  const { districtStats, focusMode, isDark, mapName, selectedZoneCode, zones } =
    params;

  const textColor = isDark ? "#e5e7eb" : "#18181b";
  const mutedTextColor = isDark ? "#a1a1aa" : "#52525b";
  const borderColor = isDark ? "#3f3f46" : "#d4d4d8";
  const emptyAreaColor = isDark ? "#1f2937" : "#f4f4f5";
  const tooltipBg = isDark
    ? "rgba(24, 24, 27, 0.96)"
    : "rgba(255, 255, 255, 0.96)";

  const districtData = districtStats.map((item) => ({
    avgScore: item.avgScore,
    name: item.district,
    priorityLaunchCount: item.priorityLaunchCount,
    topZoneName: item.topZoneName,
    value: item.avgScore,
    zoneCount: item.zoneCount,
  }));

  const topPriorityCodes = new Set(
    zones
      .filter((z) => z.quadrant === "PRIORITY_LAUNCH")
      .slice(0, 6)
      .map((z) => z.zoneCode),
  );

  const regularZones = zones.filter((z) => !topPriorityCodes.has(z.zoneCode));
  const highlightZones = zones.filter((z) => topPriorityCodes.has(z.zoneCode));

  const mapScatterPoint = (zone: SiteSelectionZoneItem) => ({
    itemStyle: {
      borderColor:
        zone.zoneCode === selectedZoneCode
          ? isDark
            ? "#ffffff"
            : "#09090b"
          : isDark
            ? "#09090b"
            : "#ffffff",
      borderWidth: zone.zoneCode === selectedZoneCode ? 3 : 1.5,
      color: isDark
        ? QUADRANT_META[zone.quadrant].darkColor
        : QUADRANT_META[zone.quadrant].lightColor,
    },
    name: zone.name,
    quadrant: zone.quadrant,
    rank: zone.rank,
    symbolSize: Math.max(10, Math.round(8 + zone.totalScore * 0.16)),
    value: [zone.lng, zone.lat, zone.totalScore],
    zoneCode: zone.zoneCode,
  });

  const zoneByCode = new Map(zones.map((z) => [z.zoneCode, z]));
  const districtByName = new Map(districtStats.map((d) => [d.district, d]));

  return {
    animationDuration: 350,
    backgroundColor: "transparent",
    geo: {
      center: focusMode === "URBAN_CORE" ? [116.415, 39.945] : [116.42, 40.16],
      emphasis: {
        itemStyle: {
          areaColor: isDark ? "#334155" : "#fed7aa",
        },
        label: {
          color: textColor,
          show: true,
        },
      },
      itemStyle: {
        areaColor: emptyAreaColor,
        borderColor,
        borderWidth: 1,
      },
      label: {
        color: mutedTextColor,
        fontSize: 10,
        show: true,
      },
      map: mapName,
      roam: true,
      scaleLimit: {
        max: 8,
        min: 0.9,
      },
      zoom: focusMode === "URBAN_CORE" ? 3.2 : 1.15,
    },
    series: [
      {
        data: districtData,
        geoIndex: 0,
        name: "行政区均分",
        type: "map",
      },
      {
        coordinateSystem: "geo",
        data: regularZones.map(mapScatterPoint),
        emphasis: {
          label: {
            color: textColor,
            formatter: "{b}",
            position: "top",
            show: true,
          },
          scale: 1.25,
        },
        name: "推广板块",
        type: "scatter",
        zlevel: 2,
      },
      {
        coordinateSystem: "geo",
        data: highlightZones.map(mapScatterPoint),
        label: {
          color: textColor,
          distance: 6,
          fontSize: 11,
          fontWeight: 600,
          formatter: "{b}",
          position: "right",
          show: focusMode === "URBAN_CORE",
        },
        name: "Top 冷启动推荐",
        rippleEffect: {
          brushType: "stroke",
          period: 4,
          scale: 2.6,
        },
        showEffectOn: "render",
        type: "effectScatter",
        zlevel: 3,
      },
    ],
    tooltip: {
      backgroundColor: tooltipBg,
      borderColor,
      borderWidth: 1,
      confine: true,
      formatter: (rawParams: unknown) => {
        if (!isRecord(rawParams)) {
          return "";
        }

        const seriesType =
          typeof rawParams.seriesType === "string" ? rawParams.seriesType : "";
        const rawName =
          typeof rawParams.name === "string" ? rawParams.name : "";

        if (seriesType === "map") {
          const stat = districtByName.get(rawName);

          if (!stat) {
            return `<strong>${escapeHtml(rawName)}</strong><br/>暂未纳入首期 56 个核心板块`;
          }

          return [
            `<strong>${escapeHtml(stat.district)}</strong>`,
            `板块均分：<strong>${String(stat.avgScore)}</strong>`,
            `纳入板块：${String(stat.zoneCount)} 个（首选冷启动 ${String(stat.priorityLaunchCount)} 个）`,
            `区 Top1：${escapeHtml(stat.topZoneName)}`,
          ].join("<br/>");
        }

        const code = readZoneCodeFromTooltipParams(rawParams);
        const zone = zoneByCode.get(code);

        if (!zone) {
          return escapeHtml(rawName);
        }

        return [
          `<strong>#${String(zone.rank)} ${escapeHtml(zone.name)}</strong>（${escapeHtml(zone.district)}）`,
          `综合热力分：<strong>${String(zone.totalScore)}</strong> · ${escapeHtml(QUADRANT_META[zone.quadrant].label)}`,
          `宠物医院 ${String(zone.petHospitalCount)} · 宠物店 ${String(zone.petShopCount)} · 5km 高校 ${String(zone.campusesWithin5kmCount)} 处`,
          `<span style="opacity:0.75">点击查看高校与地推明细</span>`,
        ].join("<br/>");
      },
      textStyle: {
        color: textColor,
        fontSize: 12,
      },
      trigger: "item",
    },
    visualMap: {
      bottom: 12,
      calculable: false,
      inRange: {
        color: isDark
          ? ["#1e293b", "#334155", "#7c2d12", "#c2410c", "#ea580c"]
          : ["#f8fafc", "#ffedd5", "#fed7aa", "#fb923c", "#ea580c"],
      },
      left: 12,
      max: 85,
      min: 35,
      orient: "horizontal",
      seriesIndex: [0],
      text: ["高热", "低热"],
      textStyle: {
        color: mutedTextColor,
        fontSize: 11,
      },
    },
  };
};

export const buildQuadrantScatterOption = (params: {
  isDark: boolean;
  medians: { demandAxis: number; supplyAxis: number };
  selectedZoneCode: null | string;
  zones: readonly SiteSelectionZoneItem[];
}): EChartsOption => {
  const { isDark, medians, selectedZoneCode, zones } = params;
  const textColor = isDark ? "#e5e7eb" : "#18181b";
  const mutedTextColor = isDark ? "#a1a1aa" : "#52525b";
  const splitLineColor = isDark ? "#27272a" : "#e4e4e7";
  const tooltipBg = isDark
    ? "rgba(24, 24, 27, 0.96)"
    : "rgba(255, 255, 255, 0.96)";

  const quadrantOrder: readonly SiteSelectionQuadrant[] = [
    "PRIORITY_LAUNCH",
    "SUBWAY_EXPANSION",
    "CAMPUS_RECRUITMENT",
    "HOLD",
  ];
  const zoneByCode = new Map(zones.map((z) => [z.zoneCode, z]));

  return {
    animationDuration: 300,
    backgroundColor: "transparent",
    grid: {
      bottom: 42,
      left: 48,
      right: 22,
      top: 42,
    },
    legend: {
      data: quadrantOrder.map((q) => QUADRANT_META[q].shortLabel),
      itemHeight: 10,
      itemWidth: 10,
      textStyle: {
        color: mutedTextColor,
        fontSize: 11,
      },
      top: 4,
    },
    series: quadrantOrder.map((quadrant, idx) => {
      const items = zones.filter((z) => z.quadrant === quadrant);

      return {
        data: items.map((zone) => ({
          itemStyle: {
            borderColor:
              zone.zoneCode === selectedZoneCode
                ? isDark
                  ? "#ffffff"
                  : "#09090b"
                : "transparent",
            borderWidth: zone.zoneCode === selectedZoneCode ? 2.5 : 0,
            color: isDark
              ? QUADRANT_META[quadrant].darkColor
              : QUADRANT_META[quadrant].lightColor,
            opacity: 0.88,
          },
          name: zone.name,
          symbolSize: Math.max(9, Math.round(7 + zone.totalScore * 0.14)),
          value: [zone.supplyAxisScore, zone.demandAxisScore, zone.totalScore],
          zoneCode: zone.zoneCode,
        })),
        markLine:
          idx === 0
            ? {
                data: [
                  {
                    name: "供给中位线",
                    xAxis: medians.supplyAxis,
                  },
                  {
                    name: "需求中位线",
                    yAxis: medians.demandAxis,
                  },
                ],
                label: {
                  color: mutedTextColor,
                  fontSize: 10,
                  formatter: "{b}",
                },
                lineStyle: {
                  color: mutedTextColor,
                  type: "dashed",
                  width: 1,
                },
                silent: true,
                symbol: "none",
              }
            : undefined,
        name: QUADRANT_META[quadrant].shortLabel,
        type: "scatter",
      };
    }),
    tooltip: {
      backgroundColor: tooltipBg,
      borderColor: splitLineColor,
      borderWidth: 1,
      confine: true,
      formatter: (rawParams: unknown) => {
        const zone = zoneByCode.get(readZoneCodeFromTooltipParams(rawParams));

        if (!zone) {
          return "";
        }

        return [
          `<strong>#${String(zone.rank)} ${escapeHtml(zone.name)}</strong>（${escapeHtml(zone.district)}）`,
          `策略象限：${escapeHtml(QUADRANT_META[zone.quadrant].label)}`,
          `需求与消费轴：${String(zone.demandAxisScore)} · 高校与履约轴：${String(zone.supplyAxisScore)}`,
          `综合热力分：<strong>${String(zone.totalScore)}</strong>`,
        ].join("<br/>");
      },
      textStyle: {
        color: textColor,
        fontSize: 12,
      },
      trigger: "item",
    },
    xAxis: {
      axisLabel: { color: mutedTextColor, fontSize: 11 },
      axisLine: { lineStyle: { color: splitLineColor } },
      max: 100,
      min: 0,
      name: "高校供给与履约 →",
      nameGap: 24,
      nameLocation: "middle",
      nameTextStyle: { color: mutedTextColor, fontSize: 11 },
      splitLine: { lineStyle: { color: splitLineColor, type: "dashed" } },
      type: "value",
    },
    yAxis: {
      axisLabel: { color: mutedTextColor, fontSize: 11 },
      axisLine: { lineStyle: { color: splitLineColor } },
      max: 100,
      min: 0,
      name: "养宠需求与消费",
      nameGap: 30,
      nameLocation: "middle",
      nameTextStyle: { color: mutedTextColor, fontSize: 11 },
      splitLine: { lineStyle: { color: splitLineColor, type: "dashed" } },
      type: "value",
    },
  };
};
