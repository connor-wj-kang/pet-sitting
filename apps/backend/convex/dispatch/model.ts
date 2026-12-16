import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

import { clampInt } from "../lib/db";
import { createAppError } from "../lib/errors";
import {
  DEFAULT_DISPATCH_RADIUS_KM,
  haversineDistanceKm,
  isValidCoord,
} from "../lib/geo";
import {
  effectiveAcceptedCategories,
  effectiveMaxDogWeight,
  effectiveServiceRadiusKm,
  resolveEffectiveIsSitter,
} from "../users/model";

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
  dogWeightKg?: null | number;
  id: TId;
  latitude: number;
  longitude: number;
  ownerId?: string;
  serviceCategory?: ServiceCategory;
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
  acceptedCategories?: readonly ServiceCategory[];
  doneCount: number;
  id: TId;
  latitude: number;
  longitude: number;
  maxDogWeightKg?: number;
  rating: number;
  serviceRadiusKm?: number;
};

type ServiceCategory = Doc<"tasks">["serviceCategory"];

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

const readAt = (values: readonly number[], index: number): number => {
  const value = values[index];

  if (value === undefined) {
    throw new RangeError(
      `Hungarian matrix index out of bounds: ${String(index)}`,
    );
  }

  return value;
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
  return clampInt(limit, {
    defaultValue: DEFAULT_DISPATCH_LIMIT,
    max: MAX_DISPATCH_LIMIT,
    min: 1,
  });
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

      if (demand.ownerId !== undefined && demand.ownerId === supply.id) {
        continue;
      }

      if (
        demand.serviceCategory !== undefined &&
        supply.acceptedCategories !== undefined &&
        !supply.acceptedCategories.includes(demand.serviceCategory)
      ) {
        continue;
      }

      if (
        demand.serviceCategory === "WALKING" &&
        demand.dogWeightKg !== undefined &&
        demand.dogWeightKg !== null &&
        demand.dogWeightKg > 0 &&
        supply.maxDogWeightKg !== undefined &&
        demand.dogWeightKg > supply.maxDogWeightKg
      ) {
        continue;
      }

      const distanceKm = haversineDistanceKm(
        demand.latitude,
        demand.longitude,
        supply.latitude,
        supply.longitude,
      );
      const effectiveRadiusKm =
        supply.serviceRadiusKm !== undefined && supply.serviceRadiusKm > 0
          ? Math.min(radiusKm, supply.serviceRadiusKm)
          : radiusKm;

      if (distanceKm > effectiveRadiusKm) {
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
      const i0 = readAt(p, j0);
      let delta = HUNGARIAN_INF;
      let j1 = 0;

      for (let col = 1; col <= size; col += 1) {
        if (used[col]) {
          continue;
        }

        const cur =
          readAt(cost, (i0 - 1) * size + (col - 1)) -
          readAt(u, i0) -
          readAt(v, col);

        if (cur < readAt(minv, col)) {
          minv[col] = cur;
          way[col] = j0;
        }

        const colMin = readAt(minv, col);

        if (colMin < delta) {
          delta = colMin;
          j1 = col;
        }
      }

      for (let col = 0; col <= size; col += 1) {
        if (used[col]) {
          const matchedRow = readAt(p, col);
          u[matchedRow] = readAt(u, matchedRow) + delta;
          v[col] = readAt(v, col) - delta;
        } else {
          minv[col] = readAt(minv, col) - delta;
        }
      }

      j0 = j1;
    } while (readAt(p, j0) !== 0);

    do {
      const j1 = readAt(way, j0);
      p[j0] = readAt(p, j1);
      j0 = j1;
    } while (j0 !== 0);
  }

  const assignment = new Array<number>(size).fill(-1);

  for (let col = 1; col <= size; col += 1) {
    const matchedRow = readAt(p, col);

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
    const col = readAt(assignment, row);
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

export const compareAdminDispatch = async (
  ctx: QueryCtx,
  args: {
    asOfMs: number;
    limit?: number;
  },
) => {
  if (!Number.isFinite(args.asOfMs)) {
    throw createAppError("VALIDATION_ERROR", "基准时间参数无效");
  }

  const limit = normalizeDispatchLimit(args.limit);
  const [rawTasks, rawStudents] = await Promise.all([
    ctx.db
      .query("tasks")
      .withIndex("by_status_and_bid_deadline_at", (q) =>
        q.eq("status", "BIDDING").gt("bidDeadlineAt", args.asOfMs),
      )
      .order("asc")
      .take(limit * 2),
    ctx.db
      .query("users")
      .withIndex("by_student_verified_and_account_and_student_status", (q) =>
        q
          .eq("studentVerified", true)
          .eq("accountStatus", "ACTIVE")
          .eq("studentStatus", "VERIFIED"),
      )
      .order("desc")
      .take(limit * 2),
  ]);

  const demands: DispatchDemand<Id<"tasks">>[] = [];
  const taskCommunities = new Map<Id<"tasks">, string>();

  for (const task of rawTasks) {
    if (demands.length >= limit) {
      break;
    }

    if (
      task.mode === "direct" ||
      task.latitude === null ||
      task.longitude === null ||
      !isValidCoord(task.latitude, task.longitude)
    ) {
      continue;
    }

    demands.push({
      dogWeightKg: task.dogWeightKg,
      id: task._id,
      latitude: task.latitude,
      longitude: task.longitude,
      ownerId: task.ownerId,
      serviceCategory: task.serviceCategory,
    });
    taskCommunities.set(task._id, task.community);
  }

  const supplies: DispatchSupply<Id<"users">>[] = [];
  const studentNames = new Map<Id<"users">, string>();

  for (const student of rawStudents) {
    if (
      !resolveEffectiveIsSitter(student) ||
      (student.verificationExpiresAt !== null &&
        student.verificationExpiresAt <= args.asOfMs) ||
      student.serviceLatitude === null ||
      student.serviceLongitude === null ||
      !isValidCoord(student.serviceLatitude, student.serviceLongitude)
    ) {
      continue;
    }

    supplies.push({
      acceptedCategories: effectiveAcceptedCategories(student),
      doneCount: student.doneCount,
      id: student._id,
      latitude: student.serviceLatitude,
      longitude: student.serviceLongitude,
      maxDogWeightKg: effectiveMaxDogWeight(student),
      rating: student.rating,
      serviceRadiusKm: effectiveServiceRadiusKm(student),
    });
    studentNames.set(student._id, student.name);
  }

  const comparison = compareDispatchStrategies({
    demands,
    radiusKm: DEFAULT_DISPATCH_RADIUS_KM,
    supplies,
  });

  return {
    candidateEdges: comparison.candidateEdges,
    greedy: enrichDispatchStrategy(
      comparison.greedy,
      taskCommunities,
      studentNames,
    ),
    km: enrichDispatchStrategy(comparison.km, taskCommunities, studentNames),
    radiusKm: comparison.radiusKm,
    readOnly: comparison.readOnly,
    scoreGap: comparison.scoreGap,
    studentCount: comparison.studentCount,
    taskCount: comparison.taskCount,
  };
};
