import { v } from "convex/values";

import type { Id } from "../_generated/dataModel";

export type DispatchCandidate<
  TDemandId extends string = string,
  TSupplyId extends string = string,
> = {
  demandId: TDemandId;
  distanceKm: number;
  score: number;
  supplyId: TSupplyId;
};

export type DispatchComparisonSummary<
  TDemandId extends string = string,
  TSupplyId extends string = string,
> = {
  candidateEdges: number;
  greedy: DispatchRawStrategyResult<TDemandId, TSupplyId>;
  km: DispatchRawStrategyResult<TDemandId, TSupplyId>;
  radiusKm: number;
  readOnly: true;
  scoreGap: number;
  studentCount: number;
  taskCount: number;
};

export type DispatchDemand<TId extends string = string> = {
  id: TId;
  latitude: number;
  longitude: number;
};

export type DispatchRawAssignment<
  TDemandId extends string = string,
  TSupplyId extends string = string,
> = {
  demandId: TDemandId;
  distanceKm: number;
  score: number;
  supplyId: TSupplyId;
};

export type DispatchRawStrategyResult<
  TDemandId extends string = string,
  TSupplyId extends string = string,
> = {
  assigned: number;
  assignments: DispatchRawAssignment<TDemandId, TSupplyId>[];
  strategy: DispatchStrategy;
  totalDistanceKm: number;
  totalScore: number;
};

export type DispatchStrategy = "GREEDY" | "KM";

export type DispatchSupply<TId extends string = string> = {
  doneCount: number;
  id: TId;
  latitude: number;
  longitude: number;
  rating: number;
};

export const EARTH_RADIUS_KM = 6371.0088;
export const DEFAULT_DISPATCH_RADIUS_KM = 5.0;
export const DEFAULT_DISPATCH_LIMIT = 50;
export const MAX_DISPATCH_LIMIT = 100;

const HUNGARIAN_INF = 1_000_000_000_000_000;
const HUNGARIAN_MATCH_BONUS = 1_000_000;
const HUNGARIAN_SCORE_SCALE = 1000;
const HUNGARIAN_MAX_SCALED_SCORE = 100 * HUNGARIAN_SCORE_SCALE;
const HUNGARIAN_DUMMY_COST = HUNGARIAN_MATCH_BONUS + HUNGARIAN_MAX_SCALED_SCORE;

export const dispatchAssignmentValidator = v.object({
  distanceKm: v.number(),
  score: v.number(),
  studentId: v.id("users"),
  studentName: v.string(),
  taskCommunity: v.string(),
  taskId: v.id("tasks"),
});

export const dispatchStrategySummaryValidator = v.object({
  assigned: v.number(),
  assignments: v.array(dispatchAssignmentValidator),
  strategy: v.union(v.literal("GREEDY"), v.literal("KM")),
  totalDistanceKm: v.number(),
  totalScore: v.number(),
});

export const dispatchComparisonValidator = v.object({
  candidateEdges: v.number(),
  greedy: dispatchStrategySummaryValidator,
  km: dispatchStrategySummaryValidator,
  radiusKm: v.number(),
  readOnly: v.literal(true),
  scoreGap: v.number(),
  studentCount: v.number(),
  taskCount: v.number(),
});

const clamp = (value: number, min: number, max: number): number => {
  return Math.min(max, Math.max(min, value));
};

const compareLex = (left: string, right: string): number => {
  if (left < right) {
    return -1;
  }

  if (left > right) {
    return 1;
  }

  return 0;
};

const edgeKey = (demandId: string, supplyId: string): string => {
  return `${demandId}\0${supplyId}`;
};

export const round1 = (value: number): number => {
  return Math.round(value * 10) / 10 + 0;
};

export const normalizeDispatchLimit = (limit: number | undefined): number => {
  if (
    limit === undefined ||
    !Number.isInteger(limit) ||
    limit <= 0 ||
    limit > MAX_DISPATCH_LIMIT
  ) {
    return DEFAULT_DISPATCH_LIMIT;
  }

  return limit;
};

export const isValidCoord = (
  lat: null | number,
  lng: null | number,
): boolean => {
  if (lat === null || lng === null) {
    return false;
  }

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return false;
  }

  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return false;
  }

  return !(lat === 0 && lng === 0);
};

export const haversineDistanceKm = (
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number => {
  const radLat1 = (lat1 * Math.PI) / 180;
  const radLat2 = (lat2 * Math.PI) / 180;
  const deltaLat = ((lat2 - lat1) * Math.PI) / 180;
  const deltaLng = ((lng2 - lng1) * Math.PI) / 180;
  const sinLat = Math.sin(deltaLat / 2);
  const sinLng = Math.sin(deltaLng / 2);
  const rawA =
    sinLat * sinLat + Math.cos(radLat1) * Math.cos(radLat2) * sinLng * sinLng;
  const clampedA = clamp(rawA, 0, 1);

  return (
    EARTH_RADIUS_KM *
    2 *
    Math.atan2(Math.sqrt(clampedA), Math.sqrt(1 - clampedA))
  );
};

export const computeEdgeScore = (
  distanceKm: number,
  rating: number,
  doneCount: number,
  radiusKm = DEFAULT_DISPATCH_RADIUS_KM,
): number => {
  if (radiusKm <= 0 || distanceKm < 0 || distanceKm > radiusKm) {
    return 0;
  }

  const clampedRating = clamp(rating, 0, 5);
  const clampedDone = clamp(doneCount, 0, 20);
  const proximity = 50 * (1 - distanceKm / radiusKm);
  const quality = 12.5 + 12.5 * (clampedRating / 5);
  const experience = 15 * (clampedDone / 20);

  return proximity + quality + experience + 10;
};

export const buildDispatchCandidates = <
  TDemandId extends string,
  TSupplyId extends string,
>(
  demands: readonly DispatchDemand<TDemandId>[],
  supplies: readonly DispatchSupply<TSupplyId>[],
  radiusKm = DEFAULT_DISPATCH_RADIUS_KM,
): DispatchCandidate<TDemandId, TSupplyId>[] => {
  const candidates: DispatchCandidate<TDemandId, TSupplyId>[] = [];

  for (const demand of demands) {
    if (!isValidCoord(demand.latitude, demand.longitude)) {
      continue;
    }

    for (const supply of supplies) {
      if (!isValidCoord(supply.latitude, supply.longitude)) {
        continue;
      }

      const distanceKm = haversineDistanceKm(
        demand.latitude,
        demand.longitude,
        supply.latitude,
        supply.longitude,
      );

      if (distanceKm > radiusKm) {
        continue;
      }

      candidates.push({
        demandId: demand.id,
        distanceKm,
        score: computeEdgeScore(
          distanceKm,
          supply.rating,
          supply.doneCount,
          radiusKm,
        ),
        supplyId: supply.id,
      });
    }
  }

  return candidates;
};

const sortSelectedCandidates = <
  TDemandId extends string,
  TSupplyId extends string,
>(
  candidates: DispatchCandidate<TDemandId, TSupplyId>[],
): DispatchCandidate<TDemandId, TSupplyId>[] => {
  return candidates.sort((left, right) => {
    const demandOrder = compareLex(left.demandId, right.demandId);

    if (demandOrder !== 0) {
      return demandOrder;
    }

    return compareLex(left.supplyId, right.supplyId);
  });
};

const resultFromCandidates = <
  TDemandId extends string,
  TSupplyId extends string,
>(
  strategy: DispatchStrategy,
  candidates: readonly DispatchCandidate<TDemandId, TSupplyId>[],
): DispatchRawStrategyResult<TDemandId, TSupplyId> => {
  const assignments: DispatchRawAssignment<TDemandId, TSupplyId>[] = [];
  let sumScore = 0;
  let sumDistanceKm = 0;

  for (const candidate of candidates) {
    assignments.push({
      demandId: candidate.demandId,
      distanceKm: round1(candidate.distanceKm),
      score: round1(candidate.score),
      supplyId: candidate.supplyId,
    });
    sumScore += candidate.score;
    sumDistanceKm += candidate.distanceKm;
  }

  return {
    assigned: assignments.length,
    assignments,
    strategy,
    totalDistanceKm: round1(sumDistanceKm),
    totalScore: round1(sumScore),
  };
};

export const runGreedyDispatch = <
  TDemandId extends string,
  TSupplyId extends string,
>(
  candidates: readonly DispatchCandidate<TDemandId, TSupplyId>[],
): DispatchRawStrategyResult<TDemandId, TSupplyId> => {
  const ranked = [...candidates].sort((left, right) => {
    if (left.score !== right.score) {
      return right.score - left.score;
    }

    if (left.distanceKm !== right.distanceKm) {
      return left.distanceKm - right.distanceKm;
    }

    const demandOrder = compareLex(left.demandId, right.demandId);

    if (demandOrder !== 0) {
      return demandOrder;
    }

    return compareLex(left.supplyId, right.supplyId);
  });

  const usedDemands = new Set<TDemandId>();
  const usedSupplies = new Set<TSupplyId>();
  const selected: DispatchCandidate<TDemandId, TSupplyId>[] = [];

  for (const candidate of ranked) {
    if (
      usedDemands.has(candidate.demandId) ||
      usedSupplies.has(candidate.supplyId)
    ) {
      continue;
    }

    usedDemands.add(candidate.demandId);
    usedSupplies.add(candidate.supplyId);
    selected.push(candidate);
  }

  return resultFromCandidates("GREEDY", sortSelectedCandidates(selected));
};

const solveHungarian = (cost: readonly number[], size: number): number[] => {
  const u = new Array<number>(size + 1).fill(0);
  const v = new Array<number>(size + 1).fill(0);
  const p = new Array<number>(size + 1).fill(0);
  const way = new Array<number>(size + 1).fill(0);

  for (let row = 1; row <= size; row += 1) {
    p[0] = row;
    let j0 = 0;
    const minv = new Array<number>(size + 1).fill(HUNGARIAN_INF);
    const used = new Array<boolean>(size + 1).fill(false);

    do {
      used[j0] = true;
      const i0 = Number(p[j0]);
      let delta = HUNGARIAN_INF;
      let j1 = 0;

      for (let col = 1; col <= size; col += 1) {
        if (used[col]) {
          continue;
        }

        const cur =
          Number(cost[(i0 - 1) * size + (col - 1)]) -
          Number(u[i0]) -
          Number(v[col]);

        if (cur < Number(minv[col])) {
          minv[col] = cur;
          way[col] = j0;
        }

        if (Number(minv[col]) < delta) {
          delta = Number(minv[col]);
          j1 = col;
        }
      }

      for (let col = 0; col <= size; col += 1) {
        if (used[col]) {
          const matchedRow = Number(p[col]);
          u[matchedRow] = Number(u[matchedRow]) + delta;
          v[col] = Number(v[col]) - delta;
        } else {
          minv[col] = Number(minv[col]) - delta;
        }
      }

      j0 = j1;
    } while (Number(p[j0]) !== 0);

    do {
      const j1 = Number(way[j0]);
      p[j0] = Number(p[j1]);
      j0 = j1;
    } while (j0 !== 0);
  }

  const assignment = new Array<number>(size).fill(-1);

  for (let col = 1; col <= size; col += 1) {
    const matchedRow = Number(p[col]);

    if (matchedRow > 0) {
      assignment[matchedRow - 1] = col - 1;
    }
  }

  return assignment;
};

export const runHungarianDispatch = <
  TDemandId extends string,
  TSupplyId extends string,
>(
  candidates: readonly DispatchCandidate<TDemandId, TSupplyId>[],
): DispatchRawStrategyResult<TDemandId, TSupplyId> => {
  if (candidates.length === 0) {
    return resultFromCandidates("KM", []);
  }

  const demandSet = new Set<TDemandId>();
  const supplySet = new Set<TSupplyId>();
  const byEdge = new Map<string, DispatchCandidate<TDemandId, TSupplyId>>();

  for (const candidate of candidates) {
    demandSet.add(candidate.demandId);
    supplySet.add(candidate.supplyId);
    byEdge.set(edgeKey(candidate.demandId, candidate.supplyId), candidate);
  }

  const demandIds = [...demandSet].sort(compareLex);
  const supplyIds = [...supplySet].sort(compareLex);
  const size = Math.max(demandIds.length, supplyIds.length);
  const cost = new Array<number>(size * size).fill(HUNGARIAN_DUMMY_COST);

  for (const [row, demandId] of demandIds.entries()) {
    for (const [col, supplyId] of supplyIds.entries()) {
      const candidate = byEdge.get(edgeKey(demandId, supplyId));

      if (!candidate) {
        continue;
      }

      const scaledScore = clamp(
        Math.round(candidate.score * HUNGARIAN_SCORE_SCALE),
        0,
        HUNGARIAN_MAX_SCALED_SCORE,
      );

      cost[row * size + col] =
        HUNGARIAN_DUMMY_COST - HUNGARIAN_MATCH_BONUS - scaledScore;
    }
  }

  const assignment = solveHungarian(cost, size);
  const selected: DispatchCandidate<TDemandId, TSupplyId>[] = [];

  for (const [row, demandId] of demandIds.entries()) {
    const col = Number(assignment[row]);
    const supplyId = supplyIds[col];

    if (supplyId === undefined) {
      continue;
    }

    const candidate = byEdge.get(edgeKey(demandId, supplyId));

    if (candidate) {
      selected.push(candidate);
    }
  }

  return resultFromCandidates("KM", sortSelectedCandidates(selected));
};

export const compareDispatchStrategies = <
  TDemandId extends string,
  TSupplyId extends string,
>(input: {
  demands: readonly DispatchDemand<TDemandId>[];
  radiusKm?: number;
  supplies: readonly DispatchSupply<TSupplyId>[];
}): DispatchComparisonSummary<TDemandId, TSupplyId> => {
  const effectiveRadiusKm =
    input.radiusKm !== undefined && input.radiusKm > 0
      ? input.radiusKm
      : DEFAULT_DISPATCH_RADIUS_KM;
  const candidates = buildDispatchCandidates(
    input.demands,
    input.supplies,
    effectiveRadiusKm,
  );
  const greedy = runGreedyDispatch(candidates);
  const km = runHungarianDispatch(candidates);

  return {
    candidateEdges: candidates.length,
    greedy,
    km,
    radiusKm: effectiveRadiusKm,
    readOnly: true,
    scoreGap: round1(km.totalScore - greedy.totalScore),
    studentCount: input.supplies.length,
    taskCount: input.demands.length,
  };
};

export const enrichDispatchStrategy = (
  result: DispatchRawStrategyResult<Id<"tasks">, Id<"users">>,
  taskCommunities: ReadonlyMap<Id<"tasks">, string>,
  studentNames: ReadonlyMap<Id<"users">, string>,
) => {
  return {
    assigned: result.assigned,
    assignments: result.assignments.map((assignment) => ({
      distanceKm: assignment.distanceKm,
      score: assignment.score,
      studentId: assignment.supplyId,
      studentName: studentNames.get(assignment.supplyId) ?? "",
      taskCommunity: taskCommunities.get(assignment.demandId) ?? "",
      taskId: assignment.demandId,
    })),
    strategy: result.strategy,
    totalDistanceKm: result.totalDistanceKm,
    totalScore: result.totalScore,
  };
};
