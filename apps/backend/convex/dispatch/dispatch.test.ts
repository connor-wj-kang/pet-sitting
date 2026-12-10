import { ConvexError } from "convex/values";
import { describe, expect, test } from "vitest";

import type { Id } from "../_generated/dataModel";

import { api } from "../_generated/api";
import { createTestConvex, signUpTestAdmin } from "../test.setup";
import {
  buildDispatchCandidates,
  compareDispatchStrategies,
  computeEdgeScore,
  DEFAULT_DISPATCH_RADIUS_KM,
  EARTH_RADIUS_KM,
  enrichDispatchStrategy,
  haversineDistanceKm,
  isValidCoord,
  normalizeDispatchLimit,
  round1,
  runGreedyDispatch,
  runHungarianDispatch,
} from "./model";

const expectConvexError = async (
  promise: Promise<unknown>,
  expected: { code: string; message: string },
): Promise<void> => {
  try {
    await promise;
    expect.unreachable("Expected ConvexError to be thrown");
  } catch (error) {
    expect(error).toBeInstanceOf(ConvexError);
    expect((error as ConvexError<typeof expected>).data).toEqual(expected);
  }
};

describe("dispatch/model", () => {
  test("validates coordinates accurately including null, non-finite, out-of-range, and (0,0)", () => {
    expect(isValidCoord(39.9998, 116.3269)).toBe(true);
    expect(isValidCoord(-90, -180)).toBe(true);
    expect(isValidCoord(90, 180)).toBe(true);
    expect(isValidCoord(0, 116.3)).toBe(true);
    expect(isValidCoord(39.9, 0)).toBe(true);

    expect(isValidCoord(null, 116.3)).toBe(false);
    expect(isValidCoord(39.9, null)).toBe(false);
    expect(isValidCoord(Number.NaN, 116.3)).toBe(false);
    expect(isValidCoord(39.9, Number.POSITIVE_INFINITY)).toBe(false);
    expect(isValidCoord(90.001, 116.3)).toBe(false);
    expect(isValidCoord(-90.001, 116.3)).toBe(false);
    expect(isValidCoord(39.9, 180.001)).toBe(false);
    expect(isValidCoord(39.9, -180.001)).toBe(false);
    expect(isValidCoord(0, 0)).toBe(false);
  });

  test("computes Haversine distances accurately", () => {
    expect(haversineDistanceKm(39.9998, 116.3269, 39.9998, 116.3269)).toBe(0);

    const oneDegreeLatKm = haversineDistanceKm(39, 116.3, 40, 116.3);
    expect(oneDegreeLatKm).toBeCloseTo((Math.PI / 180) * EARTH_RADIUS_KM, 4);

    const shortDistKm = haversineDistanceKm(39.9998, 116.3269, 40.005, 116.33);
    expect(shortDistKm).toBeGreaterThan(0.6);
    expect(shortDistKm).toBeLessThan(0.7);

    const antipodalKm = haversineDistanceKm(0, 0, 0, 180);
    expect(antipodalKm).toBeCloseTo(Math.PI * EARTH_RADIUS_KM, 4);
  });

  test("computes edge score with exact weights, bounds, and clamping", () => {
    expect(computeEdgeScore(1, 5, 20, 0)).toBe(0);
    expect(computeEdgeScore(-0.1, 5, 20, 5)).toBe(0);
    expect(computeEdgeScore(5.1, 5, 20, 5)).toBe(0);

    expect(computeEdgeScore(0, 5, 20, 5)).toBe(100);
    expect(computeEdgeScore(0, 9, 50)).toBe(100);
    expect(computeEdgeScore(5, 0, 0, 5)).toBe(22.5);
    expect(computeEdgeScore(5, -3, -10, 5)).toBe(22.5);
    expect(computeEdgeScore(2.5, 4, 10)).toBe(65);
  });

  test("rounds to 1 decimal place without negative zero and normalizes limits", () => {
    expect(round1(12.34)).toBe(12.3);
    expect(round1(12.35)).toBe(12.4);
    expect(Object.is(round1(-0.01), 0)).toBe(true);

    expect(normalizeDispatchLimit(undefined)).toBe(50);
    expect(normalizeDispatchLimit(0)).toBe(50);
    expect(normalizeDispatchLimit(-5)).toBe(50);
    expect(normalizeDispatchLimit(101)).toBe(50);
    expect(normalizeDispatchLimit(12.5)).toBe(50);
    expect(normalizeDispatchLimit(1)).toBe(1);
    expect(normalizeDispatchLimit(100)).toBe(100);
  });

  test("breaks greedy ties deterministically and totals unrounded values before rounding", () => {
    const greedy = runGreedyDispatch([
      { demandId: "t-2", distanceKm: 1.04, score: 80.04, supplyId: "s-2" },
      { demandId: "t-1", distanceKm: 1.04, score: 80.04, supplyId: "s-2" },
      { demandId: "t-1", distanceKm: 1.04, score: 80.04, supplyId: "s-1" },
      { demandId: "t-2", distanceKm: 0.94, score: 80.04, supplyId: "s-3" },
    ]);

    expect(greedy).toEqual({
      assigned: 2,
      assignments: [
        { demandId: "t-1", distanceKm: 1, score: 80, supplyId: "s-1" },
        { demandId: "t-2", distanceKm: 0.9, score: 80, supplyId: "s-3" },
      ],
      strategy: "GREEDY",
      totalDistanceKm: 2,
      totalScore: 160.1,
    });
  });

  test("KM strictly beats Greedy on classic 2x2 augmenting path (cardinality) and complete graph (score)", () => {
    const augmentingCandidates = [
      { demandId: "task-1", distanceKm: 0.2, score: 95, supplyId: "student-1" },
      { demandId: "task-1", distanceKm: 1.0, score: 80, supplyId: "student-2" },
      { demandId: "task-2", distanceKm: 0.8, score: 85, supplyId: "student-1" },
    ];

    const greedyAug = runGreedyDispatch(augmentingCandidates);
    const kmAug = runHungarianDispatch(augmentingCandidates);

    expect(greedyAug.assigned).toBe(1);
    expect(greedyAug.totalScore).toBe(95);
    expect(kmAug.assigned).toBe(2);
    expect(kmAug.totalScore).toBe(165);
    expect(kmAug.assignments).toEqual([
      { demandId: "task-1", distanceKm: 1, score: 80, supplyId: "student-2" },
      { demandId: "task-2", distanceKm: 0.8, score: 85, supplyId: "student-1" },
    ]);

    const scoreCandidates = [
      { demandId: "task-1", distanceKm: 0.3, score: 95, supplyId: "student-1" },
      { demandId: "task-1", distanceKm: 0.5, score: 90, supplyId: "student-2" },
      { demandId: "task-2", distanceKm: 0.7, score: 89, supplyId: "student-1" },
      { demandId: "task-2", distanceKm: 4.8, score: 10, supplyId: "student-2" },
    ];

    const greedyScore = runGreedyDispatch(scoreCandidates);
    const kmScore = runHungarianDispatch(scoreCandidates);

    expect(greedyScore.assigned).toBe(2);
    expect(greedyScore.totalScore).toBe(105);
    expect(kmScore.assigned).toBe(2);
    expect(kmScore.totalScore).toBe(179);
  });

  test("handles empty candidates, rectangular matrices, disconnected components, and fallback labels", () => {
    expect(runHungarianDispatch([])).toEqual({
      assigned: 0,
      assignments: [],
      strategy: "KM",
      totalDistanceKm: 0,
      totalScore: 0,
    });

    const moreSupplies = runHungarianDispatch([
      { demandId: "task-1", distanceKm: 2, score: 70, supplyId: "student-1" },
      { demandId: "task-1", distanceKm: 0.5, score: 90, supplyId: "student-2" },
      { demandId: "task-1", distanceKm: 1.2, score: 80, supplyId: "student-3" },
    ]);
    expect(moreSupplies.assigned).toBe(1);
    expect(moreSupplies.assignments[0]?.supplyId).toBe("student-2");

    const moreDemands = runHungarianDispatch([
      { demandId: "task-1", distanceKm: 0.3, score: 95, supplyId: "student-1" },
      { demandId: "task-2", distanceKm: 0.5, score: 90, supplyId: "student-1" },
      { demandId: "task-3", distanceKm: 0.8, score: 85, supplyId: "student-1" },
    ]);
    expect(moreDemands.assigned).toBe(1);
    expect(moreDemands.assignments[0]?.demandId).toBe("task-1");

    const disconnected = runHungarianDispatch([
      { demandId: "task-1", distanceKm: 0.5, score: 90, supplyId: "student-1" },
      { demandId: "task-2", distanceKm: 0.6, score: 80, supplyId: "student-1" },
      { demandId: "task-3", distanceKm: 0.7, score: 70, supplyId: "student-2" },
    ]);
    expect(disconnected.assigned).toBe(2);
    expect(disconnected.assignments.map((item) => item.demandId)).toEqual([
      "task-1",
      "task-3",
    ]);

    const candidates = buildDispatchCandidates(
      [
        { id: "bad-demand", latitude: 0, longitude: 0 },
        { id: "good-demand", latitude: 40, longitude: 116.3 },
      ],
      [
        {
          doneCount: 10,
          id: "bad-supply",
          latitude: 0,
          longitude: 0,
          rating: 5,
        },
        {
          doneCount: 10,
          id: "near-supply",
          latitude: 40.005,
          longitude: 116.3,
          rating: 5,
        },
        {
          doneCount: 20,
          id: "far-supply",
          latitude: 40.2,
          longitude: 116.4,
          rating: 5,
        },
      ],
    );
    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.supplyId).toBe("near-supply");

    const defaultRadiusComparison = compareDispatchStrategies({
      demands: [{ id: "d1", latitude: 40, longitude: 116.3 }],
      radiusKm: -1,
      supplies: [
        {
          doneCount: 5,
          id: "s1",
          latitude: 40.01,
          longitude: 116.3,
          rating: 4,
        },
      ],
    });
    expect(defaultRadiusComparison.radiusKm).toBe(DEFAULT_DISPATCH_RADIUS_KM);
    expect(defaultRadiusComparison.readOnly).toBe(true);

    const enriched = enrichDispatchStrategy(
      {
        assigned: 1,
        assignments: [
          {
            demandId: "task_1" as Id<"tasks">,
            distanceKm: 1.2,
            score: 88.5,
            supplyId: "user_1" as Id<"users">,
          },
        ],
        strategy: "KM",
        totalDistanceKm: 1.2,
        totalScore: 88.5,
      },
      new Map(),
      new Map(),
    );
    expect(enriched.assignments[0]).toEqual({
      distanceKm: 1.2,
      score: 88.5,
      studentId: "user_1",
      studentName: "",
      taskCommunity: "",
      taskId: "task_1",
    });
  });
});

describe("dispatch/admin", () => {
  test("requires admin authentication for dispatch.admin.compare", async () => {
    const t = createTestConvex();

    await expectConvexError(
      t.query(api.dispatch.admin.compare, { asOfMs: 1_700_000_000_000 }),
      {
        code: "UNAUTHORIZED",
        message: "请先登录管理后台",
      },
    );
  });

  test("compares real eligible bidding tasks and verified students without exposing coordinates", async () => {
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);
    const asOfMs = Date.UTC(2026, 11, 9, 10, 0, 0);

    const seeded = await t.run(async (ctx) => {
      const insertUser = async (overrides: {
        accountStatus?: "ACTIVE" | "DISABLED";
        doneCount?: number;
        name: string;
        openId: string;
        rating?: number;
        serviceLatitude: null | number;
        serviceLongitude: null | number;
        studentStatus?:
          "EXPIRED" | "PENDING" | "REJECTED" | "UNVERIFIED" | "VERIFIED";
        studentVerified?: boolean;
        verificationExpiresAt?: null | number;
      }) => {
        return await ctx.db.insert("users", {
          acceptedCategories: ["FEEDING"],
          accountStatus: overrides.accountStatus ?? "ACTIVE",
          avatarStorageId: null,
          avatarUrl: "",
          disabledAt: null,
          disabledReason: "",
          doneCount: overrides.doneCount ?? 10,
          earlyBird: false,
          earlyBirdQuota: 10,
          earlyBirdUsed: 0,
          intro: "",
          locationUpdatedAt: asOfMs,
          maxDogWeightKg: 20,
          name: overrides.name,
          openId: overrides.openId,
          ownerVerified: true,
          phoneMask: "138****0000",
          rating: overrides.rating ?? 4.8,
          school: "北京大学",
          serviceLatitude: overrides.serviceLatitude,
          serviceLongitude: overrides.serviceLongitude,
          serviceRadiusKm: 5,
          studentStatus: overrides.studentStatus ?? "VERIFIED",
          studentVerified: overrides.studentVerified ?? true,
          updatedAt: asOfMs,
          verificationExpiresAt:
            overrides.verificationExpiresAt === undefined
              ? asOfMs + 86_400_000
              : overrides.verificationExpiresAt,
        });
      };

      const ownerId = await insertUser({
        name: "宠物主人",
        openId: "owner-1",
        serviceLatitude: null,
        serviceLongitude: null,
        studentStatus: "UNVERIFIED",
        studentVerified: false,
      });

      const studentCenter = await insertUser({
        doneCount: 20,
        name: "张同学",
        openId: "student-center",
        rating: 5,
        serviceLatitude: 40.0,
        serviceLongitude: 116.3,
        verificationExpiresAt: null,
      });

      const studentSouth = await insertUser({
        doneCount: 10,
        name: "李同学",
        openId: "student-south",
        rating: 4,
        serviceLatitude: 39.97,
        serviceLongitude: 116.3,
        verificationExpiresAt: asOfMs + 86_400_000,
      });

      await insertUser({
        name: "已过期同学",
        openId: "student-expired",
        serviceLatitude: 40.0,
        serviceLongitude: 116.3,
        verificationExpiresAt: asOfMs - 1000,
      });

      await insertUser({
        name: "零坐标同学",
        openId: "student-zero-coord",
        serviceLatitude: 0,
        serviceLongitude: 0,
      });

      await insertUser({
        name: "无坐标同学",
        openId: "student-null-coord",
        serviceLatitude: null,
        serviceLongitude: null,
      });

      await insertUser({
        accountStatus: "DISABLED",
        name: "停用同学",
        openId: "student-disabled",
        serviceLatitude: 40.0,
        serviceLongitude: 116.3,
      });

      const insertTask = async (overrides: {
        bidDeadlineAt?: number;
        community: string;
        latitude: null | number;
        longitude: null | number;
        startAt: number;
        status?: "BIDDING" | "BOOKED";
      }) => {
        return await ctx.db.insert("tasks", {
          addressMasked: "海淀区***",
          bidDeadlineAt: overrides.bidDeadlineAt ?? asOfMs + 3_600_000,
          budgetFen: 8000,
          community: overrides.community,
          dogWeightKg: null,
          latitude: overrides.latitude,
          longitude: overrides.longitude,
          mode: "bid",
          note: "",
          orderId: null,
          ownerId,
          petId: null,
          petSnapshot: "英短猫",
          priceFen: 8000,
          serviceCategory: "FEEDING",
          serviceDate: "2026-12-10",
          startAt: overrides.startAt,
          status: overrides.status ?? "BIDDING",
          timeWindow: "10:00-11:00",
          visitDays: 1,
          walkDurationMin: null,
        });
      };

      const taskCenter = await insertTask({
        community: "朗润园",
        latitude: 40.0,
        longitude: 116.3,
        startAt: asOfMs + 7_200_000,
      });

      const taskNorth = await insertTask({
        community: "清华园",
        latitude: 40.03,
        longitude: 116.3,
        startAt: asOfMs + 10_800_000,
      });

      await insertTask({
        bidDeadlineAt: asOfMs - 1000,
        community: "已截标小区",
        latitude: 40.0,
        longitude: 116.3,
        startAt: asOfMs + 14_400_000,
      });

      await insertTask({
        community: "无坐标小区",
        latitude: null,
        longitude: null,
        startAt: asOfMs + 18_000_000,
      });

      await insertTask({
        community: "已成单小区",
        latitude: 40.0,
        longitude: 116.3,
        startAt: asOfMs + 21_600_000,
        status: "BOOKED",
      });

      return { studentCenter, studentSouth, taskCenter, taskNorth };
    });

    const comparison = await asAdmin.query(api.dispatch.admin.compare, {
      asOfMs,
    });

    expect(comparison.radiusKm).toBe(5);
    expect(comparison.readOnly).toBe(true);
    expect(comparison.taskCount).toBe(2);
    expect(comparison.studentCount).toBe(2);
    expect(comparison.candidateEdges).toBe(3);

    expect(comparison.greedy.strategy).toBe("GREEDY");
    expect(comparison.greedy.assigned).toBe(1);
    expect(comparison.greedy.totalScore).toBe(100);

    expect(comparison.km.strategy).toBe("KM");
    expect(comparison.km.assigned).toBe(2);
    expect(comparison.km.totalScore).toBeGreaterThan(
      comparison.greedy.totalScore,
    );
    expect(comparison.scoreGap).toBe(
      round1(comparison.km.totalScore - comparison.greedy.totalScore),
    );
    expect(comparison.scoreGap).toBeGreaterThan(20);

    const kmByTask = new Map(
      comparison.km.assignments.map((item) => [item.taskId, item]),
    );
    expect(kmByTask.get(seeded.taskCenter)).toMatchObject({
      studentId: seeded.studentSouth,
      studentName: "李同学",
      taskCommunity: "朗润园",
    });
    expect(kmByTask.get(seeded.taskNorth)).toMatchObject({
      studentId: seeded.studentCenter,
      studentName: "张同学",
      taskCommunity: "清华园",
    });

    const serialized = JSON.stringify(comparison);
    expect(serialized).not.toContain("latitude");
    expect(serialized).not.toContain("longitude");
    expect(serialized).not.toContain("serviceLatitude");
    expect(serialized).not.toContain("serviceLongitude");

    const limited = await asAdmin.query(api.dispatch.admin.compare, {
      asOfMs,
      limit: 1,
    });
    expect(limited.taskCount).toBe(1);
    expect(limited.km.assigned).toBe(1);
    expect(limited.km.assignments[0]?.taskId).toBe(seeded.taskCenter);

    const invalidLimit = await asAdmin.query(api.dispatch.admin.compare, {
      asOfMs,
      limit: 999,
    });
    expect(invalidLimit.taskCount).toBe(2);
  });
});
