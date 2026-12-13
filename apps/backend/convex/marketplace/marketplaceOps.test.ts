import { ConvexError } from "convex/values";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import type { TestConvexInstance } from "../test.setup";

import { api, internal } from "../_generated/api";
import { createApiRouter } from "../lib/http";
import { triggers } from "../lib/triggers";
import {
  createTestConvex,
  createTestUserSession,
  signUpTestAdmin,
} from "../test.setup";
import { marketplaceHttp } from "./http";
import {
  DEFAULT_FEE_RULES,
  getWithdrawalPolicyLimits,
  normalizeServiceCategoryInput,
} from "./model";

const expectConvexError = async (
  promise: Promise<unknown>,
  expected: { code: string; message?: string },
): Promise<void> => {
  try {
    await promise;
    expect.unreachable("Expected ConvexError to be thrown");
  } catch (error) {
    expect(error).toBeInstanceOf(ConvexError);
    const data = (error as ConvexError<{ code: string; message: string }>).data;

    expect(data.code).toBe(expected.code);

    if (expected.message !== undefined) {
      expect(data.message).toBe(expected.message);
    }
  }
};

const seedOrderWithSettlement = async (
  t: TestConvexInstance,
  options: {
    baseAmountFen?: number;
    eligibleAt?: null | number;
    now: number;
    orderStatus?:
      | "CANCELLED"
      | "COMPLETED"
      | "DISPUTED"
      | "IN_SERVICE"
      | "PAID"
      | "PENDING_CONFIRM"
      | "REFUNDED"
      | "REFUNDING"
      | "SETTLED"
      | "UNPAID";
    ownerId: Id<"users">;
    petSnapshot?: string;
    serviceCategory?: "FEEDING" | "WALKING";
    settlementStatus?:
      | "CANCELLED"
      | "ELIGIBLE"
      | "FAILED"
      | "NOT_READY"
      | "ON_HOLD"
      | "PROCESSING"
      | "SETTLED";
    sitterId: Id<"users">;
    sitterPayoutFen?: number;
    taskStatus?:
      | "BIDDING"
      | "BOOKED"
      | "CANCELLED"
      | "COMPLETED"
      | "DISPUTED"
      | "EXPIRED"
      | "IN_SERVICE"
      | "PENDING_CONFIRM"
      | "PENDING_PAYMENT"
      | "REFUNDING"
      | "SETTLED";
  },
) => {
  const baseAmountFen = options.baseAmountFen ?? 6000;
  const ownerFeeFen = 360;
  const sitterPayoutFen = options.sitterPayoutFen ?? 5100;
  const sitterFeeFen = baseAmountFen - sitterPayoutFen;
  const amountFen = baseAmountFen + ownerFeeFen;
  const feeFen = ownerFeeFen + sitterFeeFen;
  const orderStatus = options.orderStatus ?? "COMPLETED";
  const taskStatus = options.taskStatus ?? "COMPLETED";
  const settlementStatus = options.settlementStatus ?? "ELIGIBLE";

  return await t.run(async (rawCtx) => {
    const ctx = triggers.wrapDB(rawCtx);
    const taskId = await ctx.db.insert("tasks", {
      addressMasked: "海淀区朗润园",
      bidDeadlineAt: options.now + 3_600_000,
      budgetFen: baseAmountFen,
      community: "朗润园",
      dogWeightKg: null,
      latitude: 39.99,
      longitude: 116.31,
      mode: "fixed",
      note: "",
      orderId: null,
      ownerId: options.ownerId,
      petId: null,
      petSnapshot: options.petSnapshot ?? JSON.stringify({ name: "团子" }),
      priceFen: baseAmountFen,
      serviceCategory: options.serviceCategory ?? "FEEDING",
      serviceDate: "2026-12-10",
      serviceDateText: "12月10日",
      startAt: options.now + 7_200_000,
      status: taskStatus,
      timeWindow: "09:00-10:00",
      version: 1,
      visitDays: 1,
      walkDurationMin: null,
    });

    const orderId = await ctx.db.insert("orders", {
      amountFen,
      autoConfirmAt:
        orderStatus === "PENDING_CONFIRM" ? options.now + 86_400_000 : null,
      baseAmountFen,
      checkInAt: options.now,
      community: "朗润园",
      completedAt:
        orderStatus === "COMPLETED" || orderStatus === "SETTLED"
          ? options.now
          : null,
      confirmedAt:
        orderStatus === "COMPLETED" || orderStatus === "SETTLED"
          ? options.now
          : null,
      feeFen,
      ownerFeeFen,
      ownerId: options.ownerId,
      paidAt: options.now,
      petId: null,
      ratingStars: null,
      serviceCategory: options.serviceCategory ?? "FEEDING",
      serviceDate: "2026-12-10",
      sitterFeeFen,
      status: orderStatus,
      studentFen: sitterPayoutFen,
      studentId: options.sitterId,
      taskId,
      timeWindow: "09:00-10:00",
      version: 1,
    });

    await ctx.db.patch("tasks", taskId, { orderId });

    const settlementId = await ctx.db.insert("settlementRecords", {
      baseAmountFen,
      channel: "WECHAT_PARTNER_PENDING",
      channelOrderId: "",
      earlyBirdApplied: false,
      eligibleAt:
        options.eligibleAt !== undefined
          ? options.eligibleAt
          : settlementStatus === "ELIGIBLE"
            ? options.now
            : null,
      holdReason: settlementStatus === "ON_HOLD" ? "争议冻结" : "",
      lastError: "",
      orderId,
      outOrderNo: `zooS_${orderId}`,
      ownerFeeFen,
      ownerPayFen: amountFen,
      platformRevenueFen: feeFen,
      settledAt: settlementStatus === "SETTLED" ? options.now : null,
      sitterFeeFen,
      sitterId: options.sitterId,
      sitterPayoutFen,
      status: settlementStatus,
      taskId,
      updatedAt: options.now,
      version: 1,
      withdrawalId: null,
    });

    return { orderId, settlementId, taskId };
  });
};

describe("marketplace non-admin ops and http routes", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  test("parses withdrawal policy env limits and normalizes service categories", () => {
    expect(getWithdrawalPolicyLimits()).toEqual({
      coolingHours: 24,
      coolingMs: 24 * 60 * 60 * 1000,
      maxDailyFen: 500_000,
      minFen: 5000,
      weeklyLimit: 2,
    });

    vi.stubEnv("WITHDRAWAL_COOLING_HOURS", "-5");
    vi.stubEnv("WITHDRAWAL_MIN_FEN", "0");
    vi.stubEnv("WITHDRAWAL_MAX_DAILY_FEN", "invalid");
    vi.stubEnv("WITHDRAWAL_WEEKLY_LIMIT", "3");
    expect(getWithdrawalPolicyLimits()).toEqual({
      coolingHours: 0,
      coolingMs: 0,
      maxDailyFen: 500_000,
      minFen: 5000,
      weeklyLimit: 3,
    });

    expect(normalizeServiceCategoryInput(undefined)).toBe("FEEDING");
    expect(normalizeServiceCategoryInput("  ")).toBe("FEEDING");
    expect(normalizeServiceCategoryInput("walking")).toBe("WALKING");
    expect(() => normalizeServiceCategoryInput("GROOMING")).toThrow(
      ConvexError,
    );
  });

  test("previews pricing via ops and HTTP route across defaults, repeat tiers, and early-bird", async () => {
    const t = createTestConvex();
    const now = Date.now();
    const owner = await createTestUserSession(t, { now });
    const earlyBirdSitter = await createTestUserSession(t, {
      now,
      user: { earlyBird: true, earlyBirdQuota: 5, earlyBirdUsed: 0 },
    });
    const regularSitter = await createTestUserSession(t, { now });

    await seedOrderWithSettlement(t, {
      now,
      orderStatus: "COMPLETED",
      ownerId: owner.userId,
      sitterId: regularSitter.userId,
    });

    await expectConvexError(
      t.query(internal.marketplace.ops.previewPricing, {
        baseAmountFen: 1999,
        currentUserId: owner.userId,
        serviceCategory: "FEEDING",
      }),
      { code: "VALIDATION_ERROR", message: "基础服务费不能低于 ¥20 底价" },
    );

    const walkingEarlyBird = await t.query(
      internal.marketplace.ops.previewPricing,
      {
        baseAmountFen: 5000,
        currentUserId: owner.userId,
        serviceCategory: "WALKING",
        sitterId: earlyBirdSitter.userId,
      },
    );
    expect(walkingEarlyBird.earlyBirdApplied).toBe(true);
    expect(walkingEarlyBird.ownerFeeFen).toBe(400);
    expect(walkingEarlyBird.sitterFeeFen).toBe(0);
    expect(walkingEarlyBird.ownerPayFen).toBe(5400);

    const repeatTier2 = await t.query(internal.marketplace.ops.previewPricing, {
      baseAmountFen: 10_000,
      currentUserId: owner.userId,
      ownerId: "",
      serviceCategory: "",
      sitterId: regularSitter.userId,
    });
    expect(repeatTier2.repeatOrderCount).toBe(1);
    expect(repeatTier2.ownerFeeBps).toBe(500);
    expect(repeatTier2.sitterFeeBps).toBe(1000);

    const emptySitterPreview = await t.query(
      internal.marketplace.ops.previewPricing,
      {
        baseAmountFen: 10_000,
        currentUserId: owner.userId,
        serviceCategory: "FEEDING",
        sitterId: "",
      },
    );
    expect(emptySitterPreview.earlyBirdApplied).toBe(false);
    expect(emptySitterPreview.ownerFeeBps).toBe(600);
  });

  test("opens disputes with evidence ownership check, freezes settlements, and serves list/detail", async () => {
    const t = createTestConvex();
    const now = Date.now();
    const owner = await createTestUserSession(t, {
      now,
      user: { ownerVerified: true },
    });
    const sitter = await createTestUserSession(t, {
      now,
      user: { ownerVerified: true },
    });
    const stranger = await createTestUserSession(t, {
      now,
      user: { ownerVerified: true },
    });

    const { orderId, settlementId, taskId } = await seedOrderWithSettlement(t, {
      now,
      orderStatus: "PENDING_CONFIRM",
      ownerId: owner.userId,
      settlementStatus: "NOT_READY",
      sitterId: sitter.userId,
      taskStatus: "PENDING_CONFIRM",
    });

    const { ownerStorageId, strangerStorageId } = await t.run(async (ctx) => {
      const s1 = await ctx.storage.store(new Blob(["img1"]));
      const s2 = await ctx.storage.store(new Blob(["img2"]));

      await ctx.db.insert("uploads", {
        mimeType: "image/jpeg",
        originalName: "a.jpg",
        ownerId: owner.userId,
        sizeBytes: 4,
        storageId: s1,
      });
      await ctx.db.insert("uploads", {
        mimeType: "image/jpeg",
        originalName: "b.jpg",
        ownerId: stranger.userId,
        sizeBytes: 4,
        storageId: s2,
      });

      return { ownerStorageId: s1, strangerStorageId: s2 };
    });

    await expectConvexError(
      t.mutation(internal.marketplace.ops.openDispute, {
        actorId: stranger.userId,
        description: "无关人发起",
        now,
        orderId,
      }),
      { code: "FORBIDDEN" },
    );
    await expectConvexError(
      t.mutation(internal.marketplace.ops.openDispute, {
        actorId: owner.userId,
        description: "   ",
        now,
        orderId,
      }),
      { code: "VALIDATION_ERROR" },
    );
    await expectConvexError(
      t.mutation(internal.marketplace.ops.openDispute, {
        actorId: owner.userId,
        category: "分".repeat(65),
        description: "描述",
        now,
        orderId,
      }),
      { code: "VALIDATION_ERROR" },
    );
    await expectConvexError(
      t.mutation(internal.marketplace.ops.openDispute, {
        actorId: owner.userId,
        description: "盗用别人证据图",
        evidencePhotos: [`storage:${strangerStorageId}`],
        now,
        orderId,
      }),
      { code: "FORBIDDEN" },
    );

    const opened = await t.mutation(internal.marketplace.ops.openDispute, {
      actorId: owner.userId,
      category: "",
      description: "猫砂盆未清理",
      evidencePhotos: [`storage:${ownerStorageId}`],
      now,
      orderId,
    });
    expect(opened.status).toBe("OPEN");
    expect(opened.category).toBe("SERVICE_ISSUE");
    expect(opened.openedRole).toBe("OWNER");
    expect(opened.evidencePhotos).toHaveLength(1);

    const frozenState = await t.run(async (ctx) => ({
      order: await ctx.db.get("orders", orderId),
      settlement: await ctx.db.get("settlementRecords", settlementId),
      task: await ctx.db.get("tasks", taskId),
    }));
    expect(frozenState.order?.status).toBe("DISPUTED");
    expect(frozenState.order?.autoConfirmAt).toBeNull();
    expect(frozenState.task?.status).toBe("DISPUTED");
    expect(frozenState.settlement?.status).toBe("ON_HOLD");

    await expectConvexError(
      t.mutation(internal.marketplace.ops.openDispute, {
        actorId: sitter.userId,
        description: "重复发起",
        now,
        orderId,
      }),
      { code: "CONFLICT" },
    );

    const ownerList = await t.query(internal.marketplace.ops.listDisputes, {
      userId: owner.userId,
    });
    expect(ownerList.map((item) => item.id)).toEqual([opened.id]);

    const sitterList = await t.query(internal.marketplace.ops.listDisputes, {
      userId: sitter.userId,
    });
    expect(sitterList.map((item) => item.id)).toEqual([opened.id]);

    const orderList = await t.query(internal.marketplace.ops.listDisputes, {
      orderId,
      userId: sitter.userId,
    });
    expect(orderList.map((item) => item.id)).toEqual([opened.id]);

    const detail = await t.query(internal.marketplace.ops.getDispute, {
      disputeId: opened.id,
      viewerId: sitter.userId,
    });
    expect(detail.id).toBe(opened.id);

    await expectConvexError(
      t.query(internal.marketplace.ops.listDisputes, {
        orderId,
        userId: stranger.userId,
      }),
      { code: "FORBIDDEN" },
    );
    await expectConvexError(
      t.query(internal.marketplace.ops.getDispute, {
        disputeId: opened.id,
        viewerId: stranger.userId,
      }),
      { code: "FORBIDDEN" },
    );
    await expectConvexError(
      t.query(internal.marketplace.ops.getDispute, {
        disputeId: "invalid",
        viewerId: owner.userId,
      }),
      { code: "NOT_FOUND" },
    );

    const settledOrder = await seedOrderWithSettlement(t, {
      now,
      orderStatus: "SETTLED",
      ownerId: owner.userId,
      settlementStatus: "SETTLED",
      sitterId: sitter.userId,
      taskStatus: "SETTLED",
    });
    await expectConvexError(
      t.mutation(internal.marketplace.ops.openDispute, {
        actorId: sitter.userId,
        description: "已结算订单",
        now,
        orderId: settledOrder.orderId,
      }),
      { code: "CONFLICT", message: "订单已完成资金结算，请联系人工客服处理" },
    );

    const processingOrder = await seedOrderWithSettlement(t, {
      now,
      orderStatus: "COMPLETED",
      ownerId: owner.userId,
      settlementStatus: "PROCESSING",
      sitterId: sitter.userId,
      taskStatus: "COMPLETED",
    });
    await expectConvexError(
      t.mutation(internal.marketplace.ops.openDispute, {
        actorId: sitter.userId,
        description: "出款中订单",
        now,
        orderId: processingOrder.orderId,
      }),
      {
        code: "CONFLICT",
        message: "订单结算已进入出款阶段，请联系人工客服介入",
      },
    );

    const unpaidOrder = await seedOrderWithSettlement(t, {
      now,
      orderStatus: "UNPAID",
      ownerId: owner.userId,
      settlementStatus: "NOT_READY",
      sitterId: sitter.userId,
      taskStatus: "PENDING_PAYMENT",
    });
    await expectConvexError(
      t.mutation(internal.marketplace.ops.openDispute, {
        actorId: owner.userId,
        description: "未支付订单",
        now,
        orderId: unpaidOrder.orderId,
      }),
      { code: "CONFLICT", message: "当前订单状态不能发起争议" },
    );

    const sitterDisputeOrder = await seedOrderWithSettlement(t, {
      now,
      orderStatus: "IN_SERVICE",
      ownerId: owner.userId,
      settlementStatus: "NOT_READY",
      sitterId: sitter.userId,
      taskStatus: "IN_SERVICE",
    });
    const sitterOpened = await t.mutation(
      internal.marketplace.ops.openDispute,
      {
        actorId: sitter.userId,
        category: "PET_HEALTH",
        description: "猫咪精神不佳",
        now,
        orderId: sitterDisputeOrder.orderId,
      },
    );
    expect(sitterOpened.openedRole).toBe("SITTER");
  });

  test("computes student earnings, enforces cooling/min/daily/weekly withdrawal rules, and releases settlements", async () => {
    vi.useFakeTimers();
    const baseNow = Date.UTC(2026, 11, 1, 10, 0, 0);
    vi.setSystemTime(baseNow);

    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);
    const owner = await createTestUserSession(t, {
      now: baseNow,
      user: { ownerVerified: true },
    });
    const unverifiedSitter = await createTestUserSession(t, {
      now: baseNow,
      user: { ownerVerified: false },
    });
    const sitter = await createTestUserSession(t, {
      now: baseNow,
      user: {
        earlyBird: true,
        earlyBirdQuota: 3,
        earlyBirdUsed: 0,
        ownerVerified: true,
      },
    });

    await expectConvexError(
      t.mutation(internal.marketplace.ops.requestWithdrawal, {
        now: baseNow,
        sitterId: unverifiedSitter.userId,
      }),
      { code: "FORBIDDEN", message: "请先完成实名认证后再申请提现" },
    );

    await seedOrderWithSettlement(t, {
      baseAmountFen: 4000,
      eligibleAt: baseNow,
      now: baseNow,
      orderStatus: "COMPLETED",
      ownerId: owner.userId,
      settlementStatus: "ELIGIBLE",
      sitterId: sitter.userId,
      sitterPayoutFen: 3400,
    });
    await seedOrderWithSettlement(t, {
      baseAmountFen: 5000,
      eligibleAt: null,
      now: baseNow,
      orderStatus: "PAID",
      ownerId: owner.userId,
      petSnapshot: "纯文本小猫",
      settlementStatus: "NOT_READY",
      sitterId: sitter.userId,
      sitterPayoutFen: 4250,
      taskStatus: "BOOKED",
    });
    await seedOrderWithSettlement(t, {
      baseAmountFen: 5000,
      eligibleAt: null,
      now: baseNow,
      orderStatus: "CANCELLED",
      ownerId: owner.userId,
      settlementStatus: "CANCELLED",
      sitterId: sitter.userId,
      sitterPayoutFen: 4250,
      taskStatus: "CANCELLED",
    });

    const duringCooling = await t.query(
      internal.marketplace.ops.getStudentEarnings,
      {
        now: baseNow + 2 * 60 * 60 * 1000,
        studentId: sitter.userId,
      },
    );
    expect(duringCooling.coolingFen).toBe(3400);
    expect(duringCooling.availableFen).toBe(0);
    expect(duringCooling.pendingFen).toBe(4250);
    expect(duringCooling.totalFen).toBe(7650);
    expect(duringCooling.completedOrders).toBe(1);
    expect(duringCooling.records).toHaveLength(2);

    await expectConvexError(
      t.mutation(internal.marketplace.ops.requestWithdrawal, {
        now: baseNow + 2 * 60 * 60 * 1000,
        sitterId: sitter.userId,
      }),
      { code: "CONFLICT" },
    );

    const afterCool = baseNow + 25 * 60 * 60 * 1000;
    vi.setSystemTime(afterCool);

    const belowMinEarnings = await t.query(
      internal.marketplace.ops.getStudentEarnings,
      {
        now: afterCool,
        studentId: sitter.userId,
      },
    );
    expect(belowMinEarnings.coolingFen).toBe(0);
    expect(belowMinEarnings.availableFen).toBe(3400);

    await expectConvexError(
      t.mutation(internal.marketplace.ops.requestWithdrawal, {
        now: afterCool,
        sitterId: sitter.userId,
      }),
      { code: "VALIDATION_ERROR" },
    );

    await seedOrderWithSettlement(t, {
      baseAmountFen: 6000,
      eligibleAt: baseNow,
      now: baseNow,
      orderStatus: "COMPLETED",
      ownerId: owner.userId,
      settlementStatus: "ELIGIBLE",
      sitterId: sitter.userId,
      sitterPayoutFen: 5400,
    });

    const wd1 = await t.mutation(internal.marketplace.ops.requestWithdrawal, {
      note: "首次提现",
      now: afterCool,
      sitterId: sitter.userId,
    });
    expect(wd1.amountFen).toBe(8800);
    expect(wd1.status).toBe("PENDING");
    expect(wd1.settlementIds).toHaveLength(2);
    expect(wd1.note).toBe("首次提现");

    const listedWithdrawals = await t.query(
      internal.marketplace.ops.listSitterWithdrawals,
      { sitterId: sitter.userId },
    );
    expect(listedWithdrawals.map((item) => item.id)).toEqual([wd1.id]);

    const whileWithdrawing = await t.query(
      internal.marketplace.ops.getStudentEarnings,
      {
        now: afterCool,
        studentId: sitter.userId,
      },
    );
    expect(whileWithdrawing.availableFen).toBe(0);
    expect(whileWithdrawing.withdrawingFen).toBe(8800);
    expect(whileWithdrawing.policy.weeklyUsed).toBe(1);

    vi.stubEnv("IS_TEST", "true");
    await asAdmin.mutation(api.marketplace.admin.rejectWithdrawal, {
      id: wd1.id,
      note: "通道维护",
    });

    const afterReject = await t.query(
      internal.marketplace.ops.getStudentEarnings,
      {
        now: afterCool + 120_000,
        studentId: sitter.userId,
      },
    );
    expect(afterReject.availableFen).toBe(8800);
    expect(afterReject.withdrawingFen).toBe(0);
    expect(afterReject.policy.weeklyUsed).toBe(0);

    const wd2 = await t.mutation(internal.marketplace.ops.requestWithdrawal, {
      now: afterCool + 180_000,
      sitterId: sitter.userId,
    });
    await asAdmin.action(api.marketplace.admin.approveWithdrawal, {
      id: wd2.id,
    });

    const afterApprove = await t.query(
      internal.marketplace.ops.getStudentEarnings,
      {
        now: afterCool + 300_000,
        studentId: sitter.userId,
      },
    );
    expect(afterApprove.withdrawnFen).toBe(8800);
    expect(afterApprove.policy.weeklyUsed).toBe(1);

    await seedOrderWithSettlement(t, {
      baseAmountFen: 6000,
      eligibleAt: baseNow,
      now: baseNow,
      orderStatus: "COMPLETED",
      ownerId: owner.userId,
      settlementStatus: "ELIGIBLE",
      sitterId: sitter.userId,
      sitterPayoutFen: 5400,
    });
    const wd3 = await t.mutation(internal.marketplace.ops.requestWithdrawal, {
      now: afterCool + 360_000,
      sitterId: sitter.userId,
    });
    expect(wd3.amountFen).toBe(5400);

    await seedOrderWithSettlement(t, {
      baseAmountFen: 6000,
      eligibleAt: baseNow,
      now: baseNow,
      orderStatus: "COMPLETED",
      ownerId: owner.userId,
      settlementStatus: "ELIGIBLE",
      sitterId: sitter.userId,
      sitterPayoutFen: 5400,
    });
    await expectConvexError(
      t.mutation(internal.marketplace.ops.requestWithdrawal, {
        now: afterCool + 420_000,
        sitterId: sitter.userId,
      }),
      { code: "CONFLICT" },
    );

    const notReadyCompleted = await seedOrderWithSettlement(t, {
      baseAmountFen: 6000,
      eligibleAt: null,
      now: afterCool,
      orderStatus: "COMPLETED",
      ownerId: owner.userId,
      settlementStatus: "NOT_READY",
      sitterId: sitter.userId,
      sitterPayoutFen: 5400,
    });
    const notReadyDisputed = await seedOrderWithSettlement(t, {
      baseAmountFen: 6000,
      eligibleAt: null,
      now: afterCool,
      orderStatus: "COMPLETED",
      ownerId: owner.userId,
      settlementStatus: "NOT_READY",
      sitterId: sitter.userId,
      sitterPayoutFen: 5400,
    });
    await t.run(async (ctx) => {
      await ctx.db.insert("disputes", {
        category: "SERVICE_ISSUE",
        description: "未结案争议",
        evidenceStorageIds: [],
        evidenceUrls: [],
        openedBy: owner.userId,
        openedRole: "OWNER",
        orderId: notReadyDisputed.orderId,
        resolution: "",
        resolvedAt: null,
        resolvedBy: "",
        status: "OPEN",
        taskId: notReadyDisputed.taskId,
      });
    });

    vi.setSystemTime(afterCool + 500_000);
    const swept = await t.mutation(
      internal.marketplace.ops.releaseEligibleSettlements,
      { batchSize: 50 },
    );
    expect(swept.released).toBe(1);
    expect(swept.held).toBe(1);

    const releasedDoc = await t.run(
      async (ctx) =>
        await ctx.db.get("settlementRecords", notReadyCompleted.settlementId),
    );
    expect(releasedDoc?.status).toBe("ELIGIBLE");

    vi.useRealTimers();
  });

  test("mounts all 4 marketplace HTTP routes with strict auth and Zod validation", async () => {
    vi.stubEnv("WITHDRAWAL_COOLING_HOURS", "0");

    const t = createTestConvex();
    const now = Date.now();
    const owner = await createTestUserSession(t, {
      now,
      user: { ownerVerified: true },
    });
    const sitter = await createTestUserSession(t, {
      now,
      user: { ownerVerified: true },
    });
    const { orderId } = await seedOrderWithSettlement(t, {
      baseAmountFen: 6000,
      eligibleAt: now - 1000,
      now,
      orderStatus: "COMPLETED",
      ownerId: owner.userId,
      settlementStatus: "ELIGIBLE",
      sitterId: sitter.userId,
      sitterPayoutFen: 5400,
    });

    await t.run(async (ctx) => {
      await ctx.db.insert("feeRules", {
        ...DEFAULT_FEE_RULES.FEEDING,
        updatedAt: now,
      });
    });

    const runAction = vi.fn(async () => ({
      amountFen: 5400,
      channel: "WECHAT_CHANGE",
      createdAt: new Date(now).toISOString(),
      feeFen: 0,
      id: "wd_sync_mock",
      netAmountFen: 5400,
      settlementIds: [],
      sitterId: sitter.userId,
      status: "WAIT_USER_CONFIRM",
    })) as ActionCtx["runAction"];

    const actionCtx = {
      runAction,
      runMutation: t.mutation,
      runQuery: t.query,
    } as ActionCtx;

    const app = createApiRouter();
    app.route("/v1", marketplaceHttp);

    const unauth = await app.fetch(
      new Request("https://example.test/v1/student/earnings"),
      actionCtx,
    );
    expect(unauth.status).toBe(401);

    const previewResp = await app.fetch(
      new Request("https://example.test/v1/pricing/preview", {
        body: JSON.stringify({
          baseAmountFen: 5000,
          serviceCategory: "FEEDING",
          sitterId: "",
        }),
        headers: {
          Authorization: `Bearer ${owner.token}`,
          "Content-Type": "application/json",
        },
        method: "POST",
      }),
      actionCtx,
    );
    expect(previewResp.status).toBe(200);
    const previewBody = (await previewResp.json()) as {
      data: { ownerFeeFen: number; ownerPayFen: number };
    };
    expect(previewBody.data.ownerFeeFen).toBe(300);
    expect(previewBody.data.ownerPayFen).toBe(5300);

    const strictReject = await app.fetch(
      new Request("https://example.test/v1/pricing/preview", {
        body: JSON.stringify({
          baseAmountFen: 5000,
          extraField: true,
        }),
        headers: {
          Authorization: `Bearer ${owner.token}`,
          "Content-Type": "application/json",
        },
        method: "POST",
      }),
      actionCtx,
    );
    expect(strictReject.status).toBe(400);

    const earningsResp = await app.fetch(
      new Request("https://example.test/v1/student/earnings", {
        headers: { Authorization: `Bearer ${sitter.token}` },
      }),
      actionCtx,
    );
    expect(earningsResp.status).toBe(200);
    const earningsBody = (await earningsResp.json()) as {
      data: { availableFen: number };
    };
    expect(earningsBody.data.availableFen).toBe(5400);

    const withdrawResp = await app.fetch(
      new Request("https://example.test/v1/student/withdrawals", {
        body: JSON.stringify({}),
        headers: {
          Authorization: `Bearer ${sitter.token}`,
          "Content-Type": "application/json",
        },
        method: "POST",
      }),
      actionCtx,
    );
    expect(withdrawResp.status).toBe(200);
    const withdrawBody = (await withdrawResp.json()) as {
      data: { amountFen: number; status: string };
    };
    expect(withdrawBody.data.amountFen).toBe(5400);
    expect(withdrawBody.data.status).toBe("PENDING");

    const syncWithdrawResp = await app.fetch(
      new Request(
        "https://example.test/v1/student/withdrawals/wd_sync_1/sync",
        {
          headers: {
            Authorization: `Bearer ${sitter.token}`,
          },
          method: "POST",
        },
      ),
      actionCtx,
    );
    expect(syncWithdrawResp.status).toBe(200);
    expect(runAction).toHaveBeenCalledTimes(1);

    const disputable = await seedOrderWithSettlement(t, {
      now,
      orderStatus: "PAID",
      ownerId: owner.userId,
      settlementStatus: "NOT_READY",
      sitterId: sitter.userId,
      taskStatus: "BOOKED",
    });

    const disputeResp = await app.fetch(
      new Request(
        `https://example.test/v1/orders/${disputable.orderId}/disputes`,
        {
          body: JSON.stringify({
            category: "SERVICE_ISSUE",
            description: "现场服务异常",
          }),
          headers: {
            Authorization: `Bearer ${owner.token}`,
            "Content-Type": "application/json",
          },
          method: "POST",
        },
      ),
      actionCtx,
    );
    expect(disputeResp.status).toBe(201);
    const disputeBody = (await disputeResp.json()) as {
      data: { orderId: string; status: string };
    };
    expect(disputeBody.data.orderId).toBe(disputable.orderId);
    expect(disputeBody.data.status).toBe("OPEN");

    expect(orderId).toBeTruthy();
  });

  test("covers remaining marketplace edge cases, earnings buckets, and daily withdrawal caps", async () => {
    vi.useFakeTimers();
    const baseNow = Date.UTC(2026, 11, 10, 10, 0, 0);
    vi.setSystemTime(baseNow);

    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);
    const owner = await createTestUserSession(t, {
      now: baseNow,
      user: { ownerVerified: true },
    });
    const sitter = await createTestUserSession(t, {
      now: baseNow,
      user: { ownerVerified: true },
    });

    const explicitOwnerPreview = await t.query(
      internal.marketplace.ops.previewPricing,
      {
        baseAmountFen: 5000,
        currentUserId: sitter.userId,
        ownerId: owner.userId,
        serviceCategory: "FEEDING",
        sitterId: "invalid_sitter_id",
      },
    );
    expect(explicitOwnerPreview.ownerFeeFen).toBe(300);

    await expectConvexError(
      t.mutation(internal.marketplace.ops.openDispute, {
        actorId: owner.userId,
        description: "不存在订单",
        now: baseNow,
        orderId: "bad_order_id",
      }),
      { code: "NOT_FOUND" },
    );
    await expectConvexError(
      t.query(internal.marketplace.ops.listDisputes, {
        orderId: "bad_order_id",
        userId: owner.userId,
      }),
      { code: "NOT_FOUND" },
    );

    const disputeForResolve = await seedOrderWithSettlement(t, {
      now: baseNow,
      orderStatus: "PAID",
      ownerId: owner.userId,
      settlementStatus: "NOT_READY",
      sitterId: sitter.userId,
      taskStatus: "BOOKED",
    });
    const opened = await t.mutation(internal.marketplace.ops.openDispute, {
      actorId: owner.userId,
      category: "SERVICE_ISSUE",
      description: "测试已解决争议视图",
      now: baseNow,
      orderId: disputeForResolve.orderId,
    });
    await asAdmin.mutation(api.marketplace.admin.resolveDispute, {
      action: "RELEASE",
      id: opened.id,
      resolution: "已协商放款",
    });
    const resolvedDetail = await t.query(internal.marketplace.ops.getDispute, {
      disputeId: opened.id,
      viewerId: owner.userId,
    });
    expect(resolvedDetail.resolution).toBe("已协商放款");
    expect(resolvedDetail.resolvedBy).toBe("admin");
    expect(resolvedDetail.resolvedAt).toBeTruthy();

    const dupDisputeOrder = await seedOrderWithSettlement(t, {
      now: baseNow,
      orderStatus: "PAID",
      ownerId: owner.userId,
      settlementStatus: "NOT_READY",
      sitterId: sitter.userId,
      taskStatus: "BOOKED",
    });
    await t.run(async (ctx) => {
      await ctx.db.insert("disputes", {
        category: "SERVICE_ISSUE",
        description: "已存在工单",
        evidenceStorageIds: [],
        evidenceUrls: [],
        openedBy: owner.userId,
        openedRole: "OWNER",
        orderId: dupDisputeOrder.orderId,
        resolution: "",
        resolvedAt: null,
        resolvedBy: "",
        status: "OPEN",
        taskId: dupDisputeOrder.taskId,
      });
    });
    await expectConvexError(
      t.mutation(internal.marketplace.ops.openDispute, {
        actorId: owner.userId,
        description: "重复打开",
        now: baseNow,
        orderId: dupDisputeOrder.orderId,
      }),
      { code: "CONFLICT", message: "该订单已有处理中的争议工单" },
    );

    await seedOrderWithSettlement(t, {
      baseAmountFen: 6000,
      eligibleAt: baseNow,
      now: baseNow,
      orderStatus: "COMPLETED",
      ownerId: owner.userId,
      petSnapshot: "{bad-json",
      settlementStatus: "ON_HOLD",
      sitterId: sitter.userId,
      sitterPayoutFen: 5100,
    });
    await seedOrderWithSettlement(t, {
      baseAmountFen: 6000,
      eligibleAt: baseNow,
      now: baseNow,
      orderStatus: "COMPLETED",
      ownerId: owner.userId,
      settlementStatus: "SETTLED",
      sitterId: sitter.userId,
      sitterPayoutFen: 5100,
    });
    const withObjTask = await seedOrderWithSettlement(t, {
      baseAmountFen: 6000,
      eligibleAt: baseNow,
      now: baseNow,
      orderStatus: "SETTLED",
      ownerId: owner.userId,
      settlementStatus: "SETTLED",
      sitterId: sitter.userId,
      sitterPayoutFen: 5100,
      taskStatus: "SETTLED",
    });
    await t.run(async (ctx) => {
      const petId = await ctx.db.insert("pets", {
        age: "1岁",
        breed: "美短",
        name: "雪球",
        note: "",
        ownerId: owner.userId,
        species: "猫",
        updatedAt: baseNow,
      });
      await ctx.db.patch("tasks", withObjTask.taskId, {
        petSnapshotObj: {
          age: "1岁",
          breed: "美短",
          flags: [],
          id: petId,
          imageStorageId: null,
          imageUrl: "",
          name: "雪球",
          note: "",
          species: "猫",
        },
      });
    });

    const earningsBuckets = await t.query(
      internal.marketplace.ops.getStudentEarnings,
      { now: baseNow, studentId: sitter.userId },
    );
    expect(earningsBuckets.pendingFen).toBeGreaterThanOrEqual(5100);
    expect(earningsBuckets.withdrawnFen).toBeGreaterThanOrEqual(10_200);
    expect(
      earningsBuckets.records.some((record) => record.petName === "雪球"),
    ).toBe(true);

    vi.stubEnv("WITHDRAWAL_COOLING_HOURS", "0");
    vi.stubEnv("WITHDRAWAL_MAX_DAILY_FEN", "10000");
    vi.stubEnv("WITHDRAWAL_WEEKLY_LIMIT", "5");

    const freshSitter = await createTestUserSession(t, {
      now: baseNow,
      user: { ownerVerified: true },
    });
    await expectConvexError(
      t.mutation(internal.marketplace.ops.requestWithdrawal, {
        now: baseNow,
        sitterId: freshSitter.userId,
      }),
      { code: "CONFLICT", message: "当前暂无可提现余额" },
    );

    const disputedEligible = await seedOrderWithSettlement(t, {
      baseAmountFen: 7000,
      eligibleAt: baseNow - 1000,
      now: baseNow,
      orderStatus: "COMPLETED",
      ownerId: owner.userId,
      settlementStatus: "ELIGIBLE",
      sitterId: freshSitter.userId,
      sitterPayoutFen: 6000,
    });
    await t.run(async (ctx) => {
      await ctx.db.insert("disputes", {
        category: "SERVICE_ISSUE",
        description: "阻塞提现",
        evidenceStorageIds: [],
        evidenceUrls: [],
        openedBy: owner.userId,
        openedRole: "OWNER",
        orderId: disputedEligible.orderId,
        resolution: "",
        resolvedAt: null,
        resolvedBy: "",
        status: "OPEN",
        taskId: disputedEligible.taskId,
      });
    });

    await seedOrderWithSettlement(t, {
      baseAmountFen: 7000,
      eligibleAt: baseNow - 2000,
      now: baseNow,
      orderStatus: "COMPLETED",
      ownerId: owner.userId,
      settlementStatus: "ELIGIBLE",
      sitterId: freshSitter.userId,
      sitterPayoutFen: 6000,
    });
    await seedOrderWithSettlement(t, {
      baseAmountFen: 7000,
      eligibleAt: baseNow - 1000,
      now: baseNow,
      orderStatus: "COMPLETED",
      ownerId: owner.userId,
      settlementStatus: "ELIGIBLE",
      sitterId: freshSitter.userId,
      sitterPayoutFen: 6000,
    });

    const cappedWd = await t.mutation(
      internal.marketplace.ops.requestWithdrawal,
      { now: baseNow, sitterId: freshSitter.userId },
    );
    expect(cappedWd.amountFen).toBe(6000);
    expect(cappedWd.settlementIds).toHaveLength(1);

    await expectConvexError(
      t.mutation(internal.marketplace.ops.requestWithdrawal, {
        now: baseNow,
        sitterId: freshSitter.userId,
      }),
      { code: "CONFLICT", message: "超出单日提现上限 ¥100" },
    );

    const releaseDefault = await t.mutation(
      internal.marketplace.ops.releaseEligibleSettlements,
      {},
    );
    expect(releaseDefault.checked).toBeGreaterThanOrEqual(0);

    const disputedSitter = await createTestUserSession(t, {
      now: baseNow,
      user: { ownerVerified: true },
    });
    await seedOrderWithSettlement(t, {
      baseAmountFen: 5000,
      eligibleAt: null,
      now: baseNow,
      orderStatus: "DISPUTED",
      ownerId: owner.userId,
      settlementStatus: "ON_HOLD",
      sitterId: disputedSitter.userId,
      sitterPayoutFen: 4250,
      taskStatus: "DISPUTED",
    });

    const disputedEarnings = await t.query(
      internal.marketplace.ops.getStudentEarnings,
      { now: baseNow, studentId: disputedSitter.userId },
    );
    expect(disputedEarnings.pendingFen).toBe(4250);
    expect(disputedEarnings.totalFen).toBe(4250);
    expect(disputedEarnings.availableFen).toBe(0);

    vi.useRealTimers();
  });
});
