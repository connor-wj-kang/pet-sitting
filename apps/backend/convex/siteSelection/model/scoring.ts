import { v } from "convex/values";

import type { Doc } from "../../_generated/dataModel";
import type { BeijingZoneCatalogItem } from "./beijingCatalog";

import { createAppError } from "../../lib/errors";
import {
  DEFAULT_DISPATCH_RADIUS_KM,
  encodeGeohash,
  haversineDistanceKm,
  roundKm,
} from "../../lib/geo";
import { truncateChars } from "../../lib/text";
import {
  siteSelectionPoiSampleValidator,
  siteSelectionPoiSourceValidator,
} from "../schema";
import {
  BEIJING_UNIVERSITY_CAMPUSES,
  BEIJING_ZONE_BY_CODE,
  BEIJING_ZONE_BY_NAME,
} from "./beijingCatalog";

export type SiteSelectionDistrictStat = {
  avgScore: number;
  district: string;
  priorityLaunchCount: number;
  syncedCount: number;
  topZoneName: string;
  zoneCount: number;
};

export type SiteSelectionNearbyCampus = {
  campus: string;
  distanceKm: number;
  distanceTier: "SUBWAY_5KM" | "WALK_BIKE";
  estimatedStudents: number;
  id: string;
  name: string;
};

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

export type SiteSelectionZoneMerged = {
  amapSyncedAt: null | number;
  campusesWithin3kmCount: number;
  campusesWithin5kmCount: number;
  competitorAvgPriceYuan: null | number;
  district: string;
  estimatedStudentsWithin5km: number;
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
  petHospitalCount: number;
  petShopCount: number;
  poiSource: "AMAP" | "BASELINE";
  rawStudentSupply3km: number;
  rawStudentSupply5km: number;
  rentAffordabilityIndex: number;
  residentialCount: number;
  sampleCommunities: { address: string; distanceM: number; name: string }[];
  sampleParks: { address: string; distanceM: number; name: string }[];
  samplePetHospitals: { address: string; distanceM: number; name: string }[];
  samplePetShops: { address: string; distanceM: number; name: string }[];
  socialHeatScore: null | number;
  subwayStationCount: number;
  youngPopulationIndex: number;
  zoneCode: string;
};

export type SiteSelectionZoneScored = SiteSelectionZoneMerged & {
  consumerPowerScore: number;
  demandAxisScore: number;
  fulfillmentScore: number;
  petDemandScore: number;
  promoEfficiencyScore: number;
  quadrant: SiteSelectionQuadrant;
  rank: number;
  recommendedAction: string;
  studentSupplyScore: number;
  supplyAxisScore: number;
  totalScore: number;
};

export type ValidatedOpsOverride = {
  competitorAvgPriceYuan: null | number;
  groundPromoEaseScore: null | number;
  opsNote: string;
  socialHeatScore: null | number;
};

export const MAX_OPS_NOTE_CHARS = 500;
export const WALK_BIKE_RADIUS_KM = 3;

export const SITE_SELECTION_PRESET_WEIGHTS: Record<
  SiteSelectionScenario,
  SiteSelectionWeights
> = {
  BALANCED: {
    consumerPower: 25,
    fulfillment: 10,
    petDemand: 30,
    promoEfficiency: 10,
    studentSupply: 25,
  },
  FEEDING: {
    consumerPower: 28,
    fulfillment: 12,
    petDemand: 30,
    promoEfficiency: 10,
    studentSupply: 20,
  },
  WALKING: {
    consumerPower: 18,
    fulfillment: 12,
    petDemand: 32,
    promoEfficiency: 8,
    studentSupply: 30,
  },
};

export const siteSelectionNearbyCampusValidator = v.object({
  campus: v.string(),
  distanceKm: v.number(),
  distanceTier: v.union(v.literal("SUBWAY_5KM"), v.literal("WALK_BIKE")),
  estimatedStudents: v.number(),
  id: v.string(),
  name: v.string(),
});

export const siteSelectionQuadrantValidator = v.union(
  v.literal("CAMPUS_RECRUITMENT"),
  v.literal("HOLD"),
  v.literal("PRIORITY_LAUNCH"),
  v.literal("SUBWAY_EXPANSION"),
);

export const siteSelectionDistrictStatValidator = v.object({
  avgScore: v.number(),
  district: v.string(),
  priorityLaunchCount: v.number(),
  syncedCount: v.number(),
  topZoneName: v.string(),
  zoneCount: v.number(),
});

export const siteSelectionZoneScoredValidator = v.object({
  amapSyncedAt: v.union(v.number(), v.null()),
  campusesWithin3kmCount: v.number(),
  campusesWithin5kmCount: v.number(),
  competitorAvgPriceYuan: v.union(v.number(), v.null()),
  consumerPowerScore: v.number(),
  demandAxisScore: v.number(),
  district: v.string(),
  estimatedStudentsWithin5km: v.number(),
  fulfillmentScore: v.number(),
  geohash: v.string(),
  groundPromoEaseScore: v.union(v.number(), v.null()),
  landmarkSummary: v.string(),
  lat: v.number(),
  lng: v.number(),
  name: v.string(),
  nearbyCampuses: v.array(siteSelectionNearbyCampusValidator),
  officeCount: v.number(),
  opsNote: v.string(),
  opsUpdatedAt: v.union(v.number(), v.null()),
  opsUpdatedBy: v.string(),
  parkCount: v.number(),
  petDemandScore: v.number(),
  petHospitalCount: v.number(),
  petShopCount: v.number(),
  poiSource: siteSelectionPoiSourceValidator,
  promoEfficiencyScore: v.number(),
  quadrant: siteSelectionQuadrantValidator,
  rank: v.number(),
  rawStudentSupply3km: v.number(),
  rawStudentSupply5km: v.number(),
  recommendedAction: v.string(),
  rentAffordabilityIndex: v.number(),
  residentialCount: v.number(),
  sampleCommunities: v.array(siteSelectionPoiSampleValidator),
  sampleParks: v.array(siteSelectionPoiSampleValidator),
  samplePetHospitals: v.array(siteSelectionPoiSampleValidator),
  samplePetShops: v.array(siteSelectionPoiSampleValidator),
  socialHeatScore: v.union(v.number(), v.null()),
  studentSupplyScore: v.number(),
  subwayStationCount: v.number(),
  supplyAxisScore: v.number(),
  totalScore: v.number(),
  youngPopulationIndex: v.number(),
  zoneCode: v.string(),
});

export const siteSelectionDashboardValidator = v.object({
  amapConfigured: v.boolean(),
  districtStats: v.array(siteSelectionDistrictStatValidator),
  medians: v.object({
    demandAxis: v.number(),
    supplyAxis: v.number(),
  }),
  summary: v.object({
    amapSyncedZones: v.number(),
    campusRecruitmentCount: v.number(),
    lastAmapSyncedAt: v.union(v.number(), v.null()),
    opsEnrichedZones: v.number(),
    priorityLaunchCount: v.number(),
    topZoneCode: v.string(),
    topZoneName: v.string(),
    topZoneScore: v.number(),
    totalCampuses: v.number(),
    totalZones: v.number(),
  }),
  zones: v.array(siteSelectionZoneScoredValidator),
});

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

  const leftVal = sorted[mid - 1] ?? 50;
  const rightVal = sorted[mid] ?? 50;

  return (leftVal + rightVal) / 2;
};

export const computeNearbyCampuses = (
  lat: number,
  lng: number,
  radiusKm: number = DEFAULT_DISPATCH_RADIUS_KM,
): {
  campusesWithin3kmCount: number;
  campusesWithin5kmCount: number;
  estimatedStudentsWithin5km: number;
  nearbyCampuses: SiteSelectionNearbyCampus[];
  rawStudentSupply3km: number;
  rawStudentSupply5km: number;
} => {
  const nearbyCampuses: SiteSelectionNearbyCampus[] = [];
  let campusesWithin3kmCount = 0;
  let estimatedStudentsWithin5km = 0;
  let rawStudentSupply3km = 0;
  let rawStudentSupply5km = 0;

  for (const campus of BEIJING_UNIVERSITY_CAMPUSES) {
    const distance = haversineDistanceKm(lat, lng, campus.lat, campus.lng);

    if (distance > radiusKm) {
      continue;
    }

    const distanceTier =
      distance <= WALK_BIKE_RADIUS_KM ? "WALK_BIKE" : "SUBWAY_5KM";
    const scaleFactor = Math.sqrt(campus.estimatedStudents);
    const decayWeight =
      distance <= WALK_BIKE_RADIUS_KM
        ? 1 - 0.12 * distance
        : 0.55 * (1 - (distance - WALK_BIKE_RADIUS_KM) / 4);
    const contribution = scaleFactor * Math.max(0.15, decayWeight);

    rawStudentSupply5km += contribution;
    estimatedStudentsWithin5km += campus.estimatedStudents;

    if (distanceTier === "WALK_BIKE") {
      campusesWithin3kmCount += 1;
      rawStudentSupply3km += contribution;
    }

    nearbyCampuses.push({
      campus: campus.campus,
      distanceKm: roundKm(distance),
      distanceTier,
      estimatedStudents: campus.estimatedStudents,
      id: campus.id,
      name: campus.name,
    });
  }

  nearbyCampuses.sort((left, right) => left.distanceKm - right.distanceKm);

  return {
    campusesWithin3kmCount,
    campusesWithin5kmCount: nearbyCampuses.length,
    estimatedStudentsWithin5km,
    nearbyCampuses,
    rawStudentSupply3km: roundOneDecimal(rawStudentSupply3km),
    rawStudentSupply5km: roundOneDecimal(rawStudentSupply5km),
  };
};

export const mergeZoneWithSnapshot = (
  catalogZone: BeijingZoneCatalogItem,
  snapshot: Doc<"siteSelectionSnapshots"> | null,
): SiteSelectionZoneMerged => {
  const campusMetrics = computeNearbyCampuses(catalogZone.lat, catalogZone.lng);

  return {
    amapSyncedAt: snapshot?.amapSyncedAt ?? null,
    campusesWithin3kmCount: campusMetrics.campusesWithin3kmCount,
    campusesWithin5kmCount: campusMetrics.campusesWithin5kmCount,
    competitorAvgPriceYuan: snapshot?.competitorAvgPriceYuan ?? null,
    district: catalogZone.district,
    estimatedStudentsWithin5km: campusMetrics.estimatedStudentsWithin5km,
    geohash: encodeGeohash(catalogZone.lat, catalogZone.lng, 6),
    groundPromoEaseScore: snapshot?.groundPromoEaseScore ?? null,
    landmarkSummary: catalogZone.landmarkSummary,
    lat: catalogZone.lat,
    lng: catalogZone.lng,
    name: catalogZone.name,
    nearbyCampuses: campusMetrics.nearbyCampuses,
    officeCount: snapshot?.officeCount ?? catalogZone.baselineOfficeCount,
    opsNote: snapshot?.opsNote ?? "",
    opsUpdatedAt: snapshot?.opsUpdatedAt ?? null,
    opsUpdatedBy: snapshot?.opsUpdatedBy ?? "",
    parkCount: snapshot?.parkCount ?? catalogZone.baselineParkCount,
    petHospitalCount:
      snapshot?.petHospitalCount ?? catalogZone.baselinePetHospitalCount,
    petShopCount: snapshot?.petShopCount ?? catalogZone.baselinePetShopCount,
    poiSource: snapshot?.poiSource ?? "BASELINE",
    rawStudentSupply3km: campusMetrics.rawStudentSupply3km,
    rawStudentSupply5km: campusMetrics.rawStudentSupply5km,
    rentAffordabilityIndex: catalogZone.rentAffordabilityIndex,
    residentialCount:
      snapshot?.residentialCount ?? catalogZone.baselineResidentialCount,
    sampleCommunities: snapshot?.sampleCommunities ?? [],
    sampleParks: snapshot?.sampleParks ?? [],
    samplePetHospitals: snapshot?.samplePetHospitals ?? [],
    samplePetShops: snapshot?.samplePetShops ?? [],
    socialHeatScore: snapshot?.socialHeatScore ?? null,
    subwayStationCount:
      snapshot?.subwayStationCount ?? catalogZone.baselineSubwayStationCount,
    youngPopulationIndex: catalogZone.youngPopulationIndex,
    zoneCode: catalogZone.code,
  };
};

const buildRecommendedAction = (
  zone: SiteSelectionZoneMerged,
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

const computePriceSupportScore = (avgPriceYuan: number): number => {
  if (avgPriceYuan <= 35) {
    return 35;
  }

  if (avgPriceYuan >= 95) {
    return 100;
  }

  return clampScore(35 + ((avgPriceYuan - 35) / 60) * 65);
};

export const scoreSiteSelectionZones = (
  zones: readonly SiteSelectionZoneMerged[],
  scenario: SiteSelectionScenario = "BALANCED",
  customWeights?: SiteSelectionWeights,
): {
  districtStats: SiteSelectionDistrictStat[];
  medians: { demandAxis: number; supplyAxis: number };
  zones: SiteSelectionZoneScored[];
} => {
  const weights = customWeights ?? SITE_SELECTION_PRESET_WEIGHTS[scenario];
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

  const scored: SiteSelectionZoneScored[] = prelim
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

export const resolveCatalogZone = (
  zoneKey: string,
): BeijingZoneCatalogItem | null => {
  const trimmed = zoneKey.trim();

  if (trimmed.length === 0) {
    return null;
  }

  return (
    BEIJING_ZONE_BY_CODE.get(trimmed) ??
    BEIJING_ZONE_BY_NAME.get(trimmed) ??
    null
  );
};

export const validateOpsOverrideInput = (input: {
  competitorAvgPriceYuan: null | number;
  groundPromoEaseScore: null | number;
  opsNote: string;
  socialHeatScore: null | number;
}): ValidatedOpsOverride => {
  if (
    input.socialHeatScore !== null &&
    (!Number.isFinite(input.socialHeatScore) ||
      input.socialHeatScore < 0 ||
      input.socialHeatScore > 100)
  ) {
    throw createAppError(
      "VALIDATION_ERROR",
      "社交平台热度分须在 0 到 100 之间",
    );
  }

  if (
    input.groundPromoEaseScore !== null &&
    (!Number.isFinite(input.groundPromoEaseScore) ||
      input.groundPromoEaseScore < 0 ||
      input.groundPromoEaseScore > 100)
  ) {
    throw createAppError("VALIDATION_ERROR", "地推友好度分须在 0 到 100 之间");
  }

  if (
    input.competitorAvgPriceYuan !== null &&
    (!Number.isFinite(input.competitorAvgPriceYuan) ||
      input.competitorAvgPriceYuan < 10 ||
      input.competitorAvgPriceYuan > 500)
  ) {
    throw createAppError(
      "VALIDATION_ERROR",
      "竞品上门均价须在 10 到 500 元之间",
    );
  }

  return {
    competitorAvgPriceYuan:
      input.competitorAvgPriceYuan === null
        ? null
        : roundOneDecimal(input.competitorAvgPriceYuan),
    groundPromoEaseScore:
      input.groundPromoEaseScore === null
        ? null
        : Math.round(input.groundPromoEaseScore),
    opsNote: truncateChars(input.opsNote.trim(), MAX_OPS_NOTE_CHARS),
    socialHeatScore:
      input.socialHeatScore === null ? null : Math.round(input.socialHeatScore),
  };
};
