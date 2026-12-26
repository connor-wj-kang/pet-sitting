import { ConvexError } from "convex/values";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { Id } from "../_generated/dataModel";
import type { TestConvexInstance } from "../test.setup";

import { api, internal } from "../_generated/api";
import { triggers } from "../lib/triggers";
import {
  createDomainRouterClient,
  createTestConvex,
  createTestUserSession,
  expectConvexError,
  makeOrderDoc,
  makeSettlementDoc,
  makeTaskDoc,
  signUpTestAdmin,
} from "../test.setup";
import { marketplaceHttp } from "./http";
import {
  DEFAULT_FEE_RULES,
  formatDisputeView,
  getWithdrawalPolicyLimits,
  hydrateDispute,
  listInFlightWithdrawalTransfersQuery,
  normalizeServiceCategoryInput,
} from "./model";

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
    const taskId = await ctx.db.insert(
      "tasks",
      makeTaskDoc(options.ownerId, {
        bidDeadlineAt: options.now + 3_600_000,
        budgetFen: baseAmountFen,
        community: "朗润园",
        mode: "fixed",
        petSnapshot: options.petSnapshot ?? JSON.stringify({ name: "团子" }),
        priceFen: baseAmountFen,
        serviceCategory: options.serviceCategory ?? "FEEDING",
        serviceDateText: "12月10日",
        startAt: options.now + 7_200_000,
        status: taskStatus,
        timeWindow: "09:00-10:00",
      }),
    );

    const orderId = await ctx.db.insert(
      "orders",
      makeOrderDoc(taskId, options.ownerId, options.sitterId, {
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
        paidAt: options.now,
        serviceCategory: options.serviceCategory ?? "FEEDING",
        sitterFeeFen,
        status: orderStatus,
        studentFen: sitterPayoutFen,
        timeWindow: "09:00-10:00",
      }),
    );

    await ctx.db.patch("tasks", taskId, { orderId });

    const settlementId = await ctx.db.insert(
      "settlementRecords",
      makeSettlementDoc(orderId, options.sitterId, {
        baseAmountFen,
        eligibleAt:
          options.eligibleAt !== undefined
            ? options.eligibleAt
            : settlementStatus === "ELIGIBLE"
              ? options.now
              : null,
        holdReason: settlementStatus === "ON_HOLD" ? "争议冻结" : "",
        ownerFeeFen,
        ownerPayFen: amountFen,
        platformRevenueFen: feeFen,
        settledAt: settlementStatus === "SETTLED" ? options.now : null,
        sitterFeeFen,
        sitterPayoutFen,
        status: settlementStatus,
        taskId,
        updatedAt: options.now,
      }),
    );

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
      minFen: 30,
      weeklyLimit: 7,
    });

    vi.stubEnv("WITHDRAWAL_COOLING_HOURS", "-5");
    vi.stubEnv("WITHDRAWAL_MIN_FEN", "0");
    vi.stubEnv("WITHDRAWAL_MAX_DAILY_FEN", "invalid");
    vi.stubEnv("WITHDRAWAL_WEEKLY_LIMIT", "3");
    expect(getWithdrawalPolicyLimits()).toEqual({
      coolingHours: 0,
      coolingMs: 0,
      maxDailyFen: 500_000,
      minFen: 30,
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

  test("opens disputes with evidence ownership check and freezes settlements", async () => {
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
    const baseNow = Date.now();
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
    vi.stubEnv("WITHDRAWAL_MIN_FEN", "5000");
    vi.stubEnv("WITHDRAWAL_WEEKLY_LIMIT", "2");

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

    const whileWithdrawing = await t.query(
      internal.marketplace.ops.getStudentEarnings,
      {
        now: afterCool,
        studentId: sitter.userId,
      },
    );
    expect(whileWithdrawing.withdrawals.map((item) => item.id)).toEqual([
      wd1.id,
    ]);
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
  });

  test("mounts all 5 marketplace HTTP routes with strict auth and Zod validation", async () => {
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
    }));
    const client = createDomainRouterClient(t, marketplaceHttp, { runAction });

    const unauth = await client.get("/v1/student/earnings");
    expect(unauth.status).toBe(401);

    const previewResp = await client.post("/v1/pricing/preview", {
      body: {
        baseAmountFen: 5000,
        serviceCategory: "FEEDING",
        sitterId: "",
      },
      token: owner.token,
    });
    expect(previewResp.status).toBe(200);
    expect(previewResp.json).toMatchObject({
      data: { ownerFeeFen: 300, ownerPayFen: 5300 },
    });

    const strictReject = await client.post("/v1/pricing/preview", {
      body: {
        baseAmountFen: 5000,
        extraField: true,
      },
      token: owner.token,
    });
    expect(strictReject.status).toBe(400);

    const earningsResp = await client.get("/v1/student/earnings", {
      token: sitter.token,
    });
    expect(earningsResp.status).toBe(200);
    expect(earningsResp.json).toMatchObject({
      data: { availableFen: 5400 },
    });

    const withdrawResp = await client.post("/v1/student/withdrawals", {
      body: {},
      token: sitter.token,
    });
    expect(withdrawResp.status).toBe(200);
    expect(withdrawResp.json).toMatchObject({
      data: { amountFen: 5400, status: "PENDING" },
    });

    const syncWithdrawResp = await client.post(
      "/v1/student/withdrawals/wd_sync_1/sync",
      {
        token: sitter.token,
      },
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

    const disputeResp = await client.post(
      `/v1/orders/${disputable.orderId}/disputes`,
      {
        body: {
          category: "SERVICE_ISSUE",
          description: "现场服务异常",
        },
        token: owner.token,
      },
    );
    expect(disputeResp.status).toBe(201);
    expect(disputeResp.json).toMatchObject({
      data: { orderId: disputable.orderId, status: "OPEN" },
    });

    expect(orderId).toBeTruthy();
  });

  test("covers remaining marketplace edge cases, earnings buckets, and daily withdrawal caps", async () => {
    const baseNow = Date.now();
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
    const resolvedDetail = await t.run(async (ctx) => {
      const doc = await ctx.db.get("disputes", opened.id);

      return doc !== null ? await formatDisputeView(ctx, doc) : null;
    });
    expect(resolvedDetail?.resolution).toBe("已协商放款");
    expect(resolvedDetail?.resolvedBy).toBe("admin");
    expect(resolvedDetail?.resolvedAt).toBeTruthy();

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
  });

  test("enforces transfer amount/openId checks, NOT_FOUND grace period, terminal conflict alarms, and non-blocking PAID settlement reconciliation", async () => {
    const baseNow = Date.now();
    const t = createTestConvex();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {
      return;
    });
    const owner = await createTestUserSession(t, {
      now: baseNow,
      user: { ownerVerified: true },
    });
    const sitter = await createTestUserSession(t, {
      now: baseNow,
      user: { openId: "wx_sitter_real_001", ownerVerified: true },
    });

    const createProcessingWithdrawal = async (options?: {
      amountFen?: number;
      feeFen?: number;
      netAmountFen?: number;
      outBillNo?: string;
      status?:
        | "CANCELLED"
        | "FAILED"
        | "PAID"
        | "PROCESSING"
        | "REJECTED"
        | "WAIT_USER_CONFIRM";
      updatedAt?: number;
    }) => {
      const seeded = await seedOrderWithSettlement(t, {
        baseAmountFen: 6000,
        eligibleAt: baseNow - 30 * 3_600_000,
        now: baseNow,
        orderStatus: "COMPLETED",
        ownerId: owner.userId,
        settlementStatus: "PROCESSING",
        sitterId: sitter.userId,
        sitterPayoutFen: 5100,
      });
      const amountFen = options?.amountFen ?? 5100;
      const feeFen = options?.feeFen ?? 0;
      const netAmountFen = options?.netAmountFen ?? amountFen - feeFen;
      const withdrawalId = await t.run(async (ctx) => {
        const wdId = await ctx.db.insert("withdrawalRequests", {
          amountFen,
          channel: "WECHAT_CHANGE",
          channelOrderId: "",
          feeFen,
          netAmountFen,
          note: "",
          outBillNo: options?.outBillNo ?? `W_test_${seeded.orderId}`,
          processedAt: null,
          settlementIds: [seeded.settlementId],
          sitterId: sitter.userId,
          status: options?.status ?? "PROCESSING",
          updatedAt: options?.updatedAt ?? baseNow,
        });

        await ctx.db.patch("settlementRecords", seeded.settlementId, {
          withdrawalId: wdId,
        });

        return wdId;
      });

      return { ...seeded, netAmountFen, withdrawalId };
    };

    const graceWd = await createProcessingWithdrawal({
      outBillNo: "W_grace_check_1",
      updatedAt: baseNow,
    });

    const withinGrace = await t.mutation(
      internal.marketplace.ops.applyWithdrawalTransferResult,
      {
        failReason: "missing",
        notFoundGracePeriodMs: 10 * 60 * 1000,
        now: baseNow + 9 * 60 * 1000,
        outBillNo: "W_grace_check_1",
        state: "FAIL",
        withdrawalId: graceWd.withdrawalId,
      },
    );
    expect(withinGrace.status).toBe("PROCESSING");
    const lockedSettlement = await t.run(
      async (ctx) =>
        await ctx.db.get("settlementRecords", graceWd.settlementId),
    );
    expect(lockedSettlement?.status).toBe("PROCESSING");
    expect(lockedSettlement?.withdrawalId).toBe(graceWd.withdrawalId);

    const afterGrace = await t.mutation(
      internal.marketplace.ops.applyWithdrawalTransferResult,
      {
        failReason: "missing",
        notFoundGracePeriodMs: 10 * 60 * 1000,
        now: baseNow + 10 * 60 * 1000,
        outBillNo: "W_grace_check_1",
        state: "FAIL",
        withdrawalId: graceWd.withdrawalId,
      },
    );
    expect(afterGrace.status).toBe("FAILED");
    const unlockedSettlement = await t.run(
      async (ctx) =>
        await ctx.db.get("settlementRecords", graceWd.settlementId),
    );
    expect(unlockedSettlement).toMatchObject({
      status: "ELIGIBLE",
      withdrawalId: null,
    });

    const idempotentFail = await t.mutation(
      internal.marketplace.ops.applyWithdrawalTransferResult,
      {
        failReason: "duplicate fail",
        now: baseNow + 11 * 60 * 1000,
        outBillNo: "W_grace_check_1",
        state: "FAIL",
        withdrawalId: graceWd.withdrawalId,
      },
    );
    expect(idempotentFail.status).toBe("FAILED");

    await expectConvexError(
      t.mutation(internal.marketplace.ops.applyWithdrawalTransferResult, {
        amountFen: graceWd.netAmountFen,
        now: baseNow + 12 * 60 * 1000,
        openId: sitter.openId,
        outBillNo: "W_grace_check_1",
        state: "SUCCESS",
        transferBillNo: "wx_tb_conflict_1",
      }),
      { code: "CONFLICT" },
    );
    await expectConvexError(
      t.mutation(internal.marketplace.ops.applyWithdrawalTransferResult, {
        amountFen: graceWd.netAmountFen,
        now: baseNow + 12 * 60 * 1000,
        openId: sitter.openId,
        outBillNo: "W_grace_check_1",
        state: "WAIT_USER_CONFIRM",
      }),
      { code: "CONFLICT" },
    );
    expect(errorSpy).toHaveBeenCalled();

    const cancelledWd = await createProcessingWithdrawal({
      outBillNo: "W_cancelled_conflict_1",
      status: "CANCELLED",
    });
    await expectConvexError(
      t.mutation(internal.marketplace.ops.applyWithdrawalTransferResult, {
        amountFen: cancelledWd.netAmountFen,
        now: baseNow + 1000,
        openId: sitter.openId,
        outBillNo: "W_cancelled_conflict_1",
        state: "SUCCESS",
      }),
      { code: "CONFLICT" },
    );

    const waitConfirmWd = await createProcessingWithdrawal({
      outBillNo: "W_wait_confirm_grace_1",
      status: "WAIT_USER_CONFIRM",
      updatedAt: baseNow - 60 * 60 * 1000,
    });
    const staleNotFoundOnWait = await t.mutation(
      internal.marketplace.ops.applyWithdrawalTransferResult,
      {
        failReason: "stale not found",
        notFoundGracePeriodMs: 10 * 60 * 1000,
        now: baseNow,
        outBillNo: "W_wait_confirm_grace_1",
        state: "FAIL",
        withdrawalId: waitConfirmWd.withdrawalId,
      },
    );
    expect(staleNotFoundOnWait.status).toBe("WAIT_USER_CONFIRM");

    await expectConvexError(
      t.mutation(internal.marketplace.ops.applyWithdrawalTransferResult, {
        now: baseNow + 1000,
        openId: sitter.openId,
        outBillNo: "W_wait_confirm_grace_1",
        state: "SUCCESS",
      }),
      { code: "VALIDATION_ERROR", message: "微信转账金额与提现净额不一致" },
    );
    await expectConvexError(
      t.mutation(internal.marketplace.ops.applyWithdrawalTransferResult, {
        amountFen: waitConfirmWd.netAmountFen + 1,
        now: baseNow + 1000,
        openId: sitter.openId,
        outBillNo: "W_wait_confirm_grace_1",
        state: "SUCCESS",
      }),
      { code: "VALIDATION_ERROR", message: "微信转账金额与提现净额不一致" },
    );
    await expectConvexError(
      t.mutation(internal.marketplace.ops.applyWithdrawalTransferResult, {
        amountFen: waitConfirmWd.netAmountFen,
        now: baseNow + 1000,
        openId: "wx_wrong_sitter_openid",
        outBillNo: "W_wait_confirm_grace_1",
        state: "SUCCESS",
      }),
      { code: "VALIDATION_ERROR", message: "微信转账收款人与提现宠护师不一致" },
    );
    await expectConvexError(
      t.mutation(internal.marketplace.ops.applyWithdrawalTransferResult, {
        amountFen: waitConfirmWd.netAmountFen,
        now: baseNow + 1000,
        openId: "   ",
        outBillNo: "W_wait_confirm_grace_1",
        state: "SUCCESS",
      }),
      { code: "VALIDATION_ERROR", message: "微信转账收款人与提现宠护师不一致" },
    );
    await expectConvexError(
      t.mutation(internal.marketplace.ops.applyWithdrawalTransferResult, {
        amountFen: waitConfirmWd.netAmountFen,
        now: baseNow + 1000,
        openId: sitter.openId,
        outBillNo: "W_wait_confirm_grace_1",
        state: "UNKNOWN_STATE",
      }),
      { code: "VALIDATION_ERROR" },
    );

    await t.run(async (ctx) => {
      await ctx.db.insert("disputes", {
        category: "SERVICE_ISSUE",
        description: "打款发起后才提起的争议",
        evidenceStorageIds: [],
        evidenceUrls: [],
        openedBy: owner.userId,
        openedRole: "OWNER",
        orderId: waitConfirmWd.orderId,
        resolution: "",
        resolvedAt: null,
        resolvedBy: "",
        status: "OPEN",
        taskId: waitConfirmWd.taskId,
      });
    });

    const paidWithDispute = await t.mutation(
      internal.marketplace.ops.applyWithdrawalTransferResult,
      {
        amountFen: waitConfirmWd.netAmountFen,
        now: baseNow + 2000,
        openId: sitter.openId,
        outBillNo: "W_wait_confirm_grace_1",
        state: "SUCCESS",
        transferBillNo: "wx_tb_paid_dispute",
      },
    );
    expect(paidWithDispute.status).toBe("PAID");

    const postDisputePaid = await t.run(async (ctx) => ({
      order: await ctx.db.get("orders", waitConfirmWd.orderId),
      settlement: await ctx.db.get(
        "settlementRecords",
        waitConfirmWd.settlementId,
      ),
      withdrawal: await ctx.db.get(
        "withdrawalRequests",
        waitConfirmWd.withdrawalId,
      ),
    }));
    expect(postDisputePaid.settlement?.status).toBe("SETTLED");
    expect(postDisputePaid.order?.status).toBe("SETTLED");
    expect(postDisputePaid.withdrawal?.reconciliationAnomaly).toContain(
      "未结案争议",
    );

    const idempotentPaid = await t.mutation(
      internal.marketplace.ops.applyWithdrawalTransferResult,
      {
        amountFen: waitConfirmWd.netAmountFen,
        now: baseNow + 3000,
        openId: sitter.openId,
        outBillNo: "W_wait_confirm_grace_1",
        state: "SUCCESS",
        transferBillNo: "wx_tb_paid_dispute",
      },
    );
    expect(idempotentPaid.status).toBe("PAID");

    const anomalyWd = await createProcessingWithdrawal({
      outBillNo: "W_anomaly_mix_1",
    });
    const extraSettled = await seedOrderWithSettlement(t, {
      baseAmountFen: 6000,
      eligibleAt: baseNow - 30 * 3_600_000,
      now: baseNow,
      orderStatus: "SETTLED",
      ownerId: owner.userId,
      settlementStatus: "SETTLED",
      sitterId: sitter.userId,
      sitterPayoutFen: 5100,
    });
    const detachedRec = await seedOrderWithSettlement(t, {
      baseAmountFen: 6000,
      eligibleAt: baseNow - 30 * 3_600_000,
      now: baseNow,
      orderStatus: "COMPLETED",
      ownerId: owner.userId,
      settlementStatus: "PROCESSING",
      sitterId: sitter.userId,
      sitterPayoutFen: 5100,
    });
    const wrongStateRec = await seedOrderWithSettlement(t, {
      baseAmountFen: 6000,
      eligibleAt: baseNow - 30 * 3_600_000,
      now: baseNow,
      orderStatus: "COMPLETED",
      ownerId: owner.userId,
      settlementStatus: "ELIGIBLE",
      sitterId: sitter.userId,
      sitterPayoutFen: 5100,
    });
    const deletedRec = await seedOrderWithSettlement(t, {
      baseAmountFen: 6000,
      eligibleAt: baseNow - 30 * 3_600_000,
      now: baseNow,
      orderStatus: "COMPLETED",
      ownerId: owner.userId,
      settlementStatus: "PROCESSING",
      sitterId: sitter.userId,
      sitterPayoutFen: 5100,
    });

    await t.run(async (ctx) => {
      await ctx.db.patch("settlementRecords", extraSettled.settlementId, {
        withdrawalId: anomalyWd.withdrawalId,
      });
      await ctx.db.patch("settlementRecords", wrongStateRec.settlementId, {
        withdrawalId: anomalyWd.withdrawalId,
      });
      await ctx.db.delete("settlementRecords", deletedRec.settlementId);
      await ctx.db.patch("withdrawalRequests", anomalyWd.withdrawalId, {
        settlementIds: [
          anomalyWd.settlementId,
          anomalyWd.settlementId,
          extraSettled.settlementId,
          detachedRec.settlementId,
          wrongStateRec.settlementId,
          deletedRec.settlementId,
        ],
      });
    });

    const paidWithAnomalies = await t.mutation(
      internal.marketplace.ops.applyWithdrawalTransferResult,
      {
        amountFen: anomalyWd.netAmountFen,
        now: baseNow + 4000,
        openId: sitter.openId,
        outBillNo: "W_anomaly_mix_1",
        state: "SUCCESS",
        transferBillNo: "wx_tb_anomaly_mix",
      },
    );
    expect(paidWithAnomalies.status).toBe("PAID");
    const anomalyDoc = await t.run(async (ctx) => ({
      primarySettlement: await ctx.db.get(
        "settlementRecords",
        anomalyWd.settlementId,
      ),
      withdrawal: await ctx.db.get(
        "withdrawalRequests",
        anomalyWd.withdrawalId,
      ),
    }));
    expect(anomalyDoc.primarySettlement?.status).toBe("SETTLED");
    expect(anomalyDoc.withdrawal?.reconciliationAnomaly).toContain("重复");
    expect(anomalyDoc.withdrawal?.reconciliationAnomaly).toContain("缺失");
    expect(anomalyDoc.withdrawal?.reconciliationAnomaly).toContain(
      "归属不匹配",
    );
    expect(anomalyDoc.withdrawal?.reconciliationAnomaly).toContain("状态异常");
    expect(anomalyDoc.withdrawal?.reconciliationAnomaly).toContain(
      "金额守恒异常",
    );

    const failLabelWd = await createProcessingWithdrawal({
      outBillNo: "W_fail_label_1",
    });
    const mappedFail = await t.mutation(
      internal.marketplace.ops.applyWithdrawalTransferResult,
      {
        failReason: "NAME_MISMATCH",
        now: baseNow + 5000,
        outBillNo: "W_fail_label_1",
        state: "FAIL",
        withdrawalId: failLabelWd.withdrawalId,
      },
    );
    expect(mappedFail.transferFailReason).toContain("实名姓名不一致");

    const emptyReasonWd = await createProcessingWithdrawal({
      outBillNo: "W_empty_reason_1",
    });
    const fallbackFail = await t.mutation(
      internal.marketplace.ops.applyWithdrawalTransferResult,
      {
        failReason: "   ",
        now: baseNow + 5100,
        outBillNo: "W_empty_reason_1",
        state: "CANCELLED",
        withdrawalId: emptyReasonWd.withdrawalId,
      },
    );
    expect(fallbackFail.status).toBe("CANCELLED");
    expect(fallbackFail.transferFailReason).toContain("转账已撤销");

    const inFlightUpdateWd = await createProcessingWithdrawal({
      outBillNo: "W_in_flight_update_1",
    });
    const waitConfirmFirst = await t.mutation(
      internal.marketplace.ops.applyWithdrawalTransferResult,
      {
        amountFen: inFlightUpdateWd.netAmountFen,
        now: baseNow + 5200,
        openId: sitter.openId,
        outBillNo: "W_in_flight_update_1",
        packageInfo: "pkg_1",
        state: "WAIT_USER_CONFIRM",
      },
    );
    expect(waitConfirmFirst.status).toBe("WAIT_USER_CONFIRM");
    const waitConfirmRepeat = await t.mutation(
      internal.marketplace.ops.applyWithdrawalTransferResult,
      {
        amountFen: inFlightUpdateWd.netAmountFen,
        now: baseNow + 5300,
        openId: sitter.openId,
        outBillNo: "W_in_flight_update_1",
        state: "WAIT_USER_CONFIRM",
      },
    );
    expect(waitConfirmRepeat.status).toBe("WAIT_USER_CONFIRM");

    await expectConvexError(
      t.mutation(internal.marketplace.ops.applyWithdrawalTransferResult, {
        now: baseNow + 5400,
        outBillNo: "W_does_not_exist",
        state: "FAIL",
      }),
      { code: "NOT_FOUND", message: "提现申请不存在" },
    );

    const devSitter = await createTestUserSession(t, {
      now: baseNow,
      user: { openId: "dev:local_sitter", ownerVerified: true },
    });
    const devSeed = await seedOrderWithSettlement(t, {
      baseAmountFen: 6000,
      eligibleAt: baseNow - 30 * 3_600_000,
      now: baseNow,
      orderStatus: "COMPLETED",
      ownerId: owner.userId,
      settlementStatus: "PROCESSING",
      sitterId: devSitter.userId,
      sitterPayoutFen: 5100,
    });
    const highSeed = await seedOrderWithSettlement(t, {
      baseAmountFen: 200_000,
      eligibleAt: baseNow - 30 * 3_600_000,
      now: baseNow,
      orderStatus: "COMPLETED",
      ownerId: owner.userId,
      settlementStatus: "PROCESSING",
      sitterId: sitter.userId,
      sitterPayoutFen: 200_000,
    });
    const edgeIds = await t.run(async (ctx) => {
      const devWdId = await ctx.db.insert("withdrawalRequests", {
        amountFen: 5100,
        channel: "WECHAT_CHANGE",
        channelOrderId: "",
        feeFen: 0,
        netAmountFen: 5100,
        note: "",
        processedAt: null,
        settlementIds: [devSeed.settlementId],
        sitterId: devSitter.userId,
        status: "PENDING",
        updatedAt: baseNow,
      });
      await ctx.db.patch("settlementRecords", devSeed.settlementId, {
        withdrawalId: devWdId,
      });

      const highUnverifiedWdId = await ctx.db.insert("withdrawalRequests", {
        amountFen: 200_000,
        channel: "WECHAT_CHANGE",
        channelOrderId: "",
        feeFen: 0,
        netAmountFen: 200_000,
        note: "",
        processedAt: null,
        settlementIds: [highSeed.settlementId],
        sitterId: sitter.userId,
        status: "PENDING",
        updatedAt: baseNow,
      });
      await ctx.db.patch("settlementRecords", highSeed.settlementId, {
        withdrawalId: highUnverifiedWdId,
      });

      const noOutBillProcessingId = await ctx.db.insert("withdrawalRequests", {
        amountFen: 5100,
        channel: "WECHAT_CHANGE",
        channelOrderId: "",
        feeFen: 0,
        netAmountFen: 5100,
        note: "",
        outBillNo: "",
        processedAt: null,
        settlementIds: [],
        sitterId: sitter.userId,
        status: "PROCESSING",
        updatedAt: baseNow,
      });

      const missingSitterId = await ctx.db.insert("withdrawalRequests", {
        amountFen: 5100,
        channel: "WECHAT_CHANGE",
        channelOrderId: "",
        feeFen: 0,
        netAmountFen: 5100,
        note: "",
        processedAt: null,
        settlementIds: [],
        sitterId: devSitter.userId,
        status: "PENDING",
        updatedAt: baseNow,
      });
      const deletedWdId = await ctx.db.insert("withdrawalRequests", {
        amountFen: 5100,
        channel: "WECHAT_CHANGE",
        channelOrderId: "",
        feeFen: 0,
        netAmountFen: 5100,
        note: "",
        processedAt: null,
        settlementIds: [],
        sitterId: sitter.userId,
        status: "PENDING",
        updatedAt: baseNow,
      });
      await ctx.db.delete("withdrawalRequests", deletedWdId);

      return {
        deletedWdId,
        devWdId,
        highUnverifiedWdId,
        missingSitterId,
        noOutBillProcessingId,
      };
    });

    await expectConvexError(
      t.mutation(internal.marketplace.ops.startWithdrawalTransfer, {
        actor: "admin",
        now: baseNow,
        withdrawalId: edgeIds.deletedWdId,
      }),
      { code: "NOT_FOUND" },
    );
    await expectConvexError(
      t.mutation(internal.marketplace.ops.startWithdrawalTransfer, {
        actor: "admin",
        now: baseNow,
        withdrawalId: inFlightUpdateWd.withdrawalId,
      }),
      { code: "CONFLICT" },
    );
    await expectConvexError(
      t.mutation(internal.marketplace.ops.startWithdrawalTransfer, {
        actor: "admin",
        now: baseNow,
        withdrawalId: edgeIds.devWdId,
      }),
      {
        code: "CONFLICT",
        message: "该账号未使用真实微信登录，无法发起微信商家转账",
      },
    );
    await expectConvexError(
      t.mutation(internal.marketplace.ops.startWithdrawalTransfer, {
        actor: "admin",
        now: baseNow,
        withdrawalId: edgeIds.highUnverifiedWdId,
      }),
      {
        code: "CONFLICT",
        message: "单笔提现满 2000 元须校验实名姓名，当前缺少已核验实名记录",
      },
    );

    await t.run(async (ctx) => {
      await ctx.db.delete("users", devSitter.userId);
    });
    await expectConvexError(
      t.mutation(internal.marketplace.ops.startWithdrawalTransfer, {
        actor: "admin",
        now: baseNow,
        withdrawalId: edgeIds.missingSitterId,
      }),
      { code: "NOT_FOUND", message: "提现对应的宠护师账号不存在" },
    );

    await expectConvexError(
      t.mutation(internal.marketplace.ops.markWithdrawalCancelRequested, {
        actor: "admin",
        now: baseNow,
        withdrawalId: edgeIds.deletedWdId,
      }),
      { code: "NOT_FOUND" },
    );
    await expectConvexError(
      t.mutation(internal.marketplace.ops.markWithdrawalCancelRequested, {
        actor: "admin",
        now: baseNow,
        withdrawalId: edgeIds.highUnverifiedWdId,
      }),
      { code: "CONFLICT" },
    );
    await expectConvexError(
      t.mutation(internal.marketplace.ops.markWithdrawalCancelRequested, {
        actor: "admin",
        now: baseNow,
        withdrawalId: edgeIds.noOutBillProcessingId,
      }),
      { code: "CONFLICT", message: "缺少商户转账单号，无法撤销" },
    );
    const defaultCancelReq = await t.mutation(
      internal.marketplace.ops.markWithdrawalCancelRequested,
      {
        actor: "admin",
        now: baseNow + 6000,
        withdrawalId: inFlightUpdateWd.withdrawalId,
      },
    );
    expect(defaultCancelReq.outBillNo).toBe("W_in_flight_update_1");

    await expectConvexError(
      t.mutation(internal.marketplace.ops.approveWithdrawalInTestMode, {
        actor: "admin",
        now: baseNow,
        withdrawalId: inFlightUpdateWd.withdrawalId,
      }),
      { code: "CONFLICT" },
    );

    const extraInFlight = await createProcessingWithdrawal({
      outBillNo: "W_in_flight_limit_2",
    });
    expect(extraInFlight.withdrawalId).toBeTruthy();

    const limitedInFlight = await t.run(
      async (ctx) =>
        await listInFlightWithdrawalTransfersQuery(ctx, {
          limit: 1,
          now: baseNow + 10_000,
        }),
    );
    expect(limitedInFlight).toHaveLength(1);
    const defaultInFlight = await t.run(
      async (ctx) =>
        await listInFlightWithdrawalTransfersQuery(ctx, {
          limit: 50,
          now: baseNow + 10_000,
        }),
    );
    expect(defaultInFlight.length).toBeGreaterThanOrEqual(2);
    expect(
      defaultInFlight.some(
        (item) => item.withdrawalId === edgeIds.noOutBillProcessingId,
      ),
    ).toBe(false);
  });

  test("enforces Wave 2 settlement sweep pagination, 30-settlement withdrawal cap, accurate earnings formula, pricing preview IDOR, openDispute refund guard, and cancel rollback", async () => {
    const baseNow = Date.now();
    vi.useFakeTimers();
    vi.setSystemTime(baseNow);
    const t = createTestConvex();

    const owner = await createTestUserSession(t, {
      now: baseNow,
      user: { ownerVerified: true },
    });
    const otherOwner = await createTestUserSession(t, {
      now: baseNow,
      user: { ownerVerified: true },
    });
    const sitter = await createTestUserSession(t, {
      now: baseNow,
      user: { ownerVerified: true },
    });

    await seedOrderWithSettlement(t, {
      now: baseNow,
      orderStatus: "COMPLETED",
      ownerId: otherOwner.userId,
      settlementStatus: "SETTLED",
      sitterId: sitter.userId,
    });

    const idorAsOwner = await t.query(internal.marketplace.ops.previewPricing, {
      baseAmountFen: 10_000,
      currentUserId: owner.userId,
      ownerId: otherOwner.userId,
      serviceCategory: "FEEDING",
      sitterId: sitter.userId,
    });
    expect(idorAsOwner.repeatOrderCount).toBe(0);

    const idorAsSitterUnrelated = await t.query(
      internal.marketplace.ops.previewPricing,
      {
        baseAmountFen: 10_000,
        currentUserId: sitter.userId,
        ownerId: otherOwner.userId,
        serviceCategory: "FEEDING",
        sitterId: sitter.userId,
      },
    );
    expect(idorAsSitterUnrelated.repeatOrderCount).toBe(0);

    const bidTaskId = await t.run(async (ctx) => {
      const taskId = await ctx.db.insert(
        "tasks",
        makeTaskDoc(otherOwner.userId, { status: "BIDDING" }),
      );
      await ctx.db.insert("bids", {
        message: "可以接单",
        priceFen: 10_000,
        revision: 1,
        status: "ACTIVE",
        studentId: sitter.userId,
        taskId,
        updatedAt: baseNow,
      });

      return taskId;
    });
    expect(bidTaskId).toBeTruthy();

    const sitterWithBidPreview = await t.query(
      internal.marketplace.ops.previewPricing,
      {
        baseAmountFen: 10_000,
        currentUserId: sitter.userId,
        ownerId: otherOwner.userId,
        serviceCategory: "FEEDING",
        sitterId: sitter.userId,
      },
    );
    expect(sitterWithBidPreview.repeatOrderCount).toBe(1);

    const directSitter = await createTestUserSession(t, {
      now: baseNow,
      user: { ownerVerified: true },
    });
    await seedOrderWithSettlement(t, {
      now: baseNow,
      orderStatus: "COMPLETED",
      ownerId: otherOwner.userId,
      settlementStatus: "SETTLED",
      sitterId: directSitter.userId,
    });
    await t.run(async (ctx) => {
      await ctx.db.insert(
        "tasks",
        makeTaskDoc(otherOwner.userId, {
          mode: "direct",
          status: "BIDDING",
          targetSitterId: directSitter.userId,
        }),
      );
    });

    const httpClient = createDomainRouterClient(t, marketplaceHttp);
    const sitterDirectHttpPreview = await httpClient.post(
      "/v1/pricing/preview",
      {
        body: {
          baseAmountFen: 10_000,
          ownerId: otherOwner.userId,
          serviceCategory: "FEEDING",
          sitterId: directSitter.userId,
        },
        token: directSitter.token,
      },
    );
    expect(sitterDirectHttpPreview.status).toBe(200);
    expect(sitterDirectHttpPreview.json).toMatchObject({
      data: { repeatOrderCount: 1 },
    });

    const ownerNoSitterHttpPreview = await httpClient.post(
      "/v1/pricing/preview",
      {
        body: {
          baseAmountFen: 10_000,
          ownerId: otherOwner.userId,
          serviceCategory: "FEEDING",
        },
        token: owner.token,
      },
    );
    expect(ownerNoSitterHttpPreview.status).toBe(200);
    expect(ownerNoSitterHttpPreview.json).toMatchObject({
      data: { repeatOrderCount: 0 },
    });

    const refundBlockingOrder = await seedOrderWithSettlement(t, {
      now: baseNow,
      orderStatus: "PAID",
      ownerId: owner.userId,
      settlementStatus: "NOT_READY",
      sitterId: sitter.userId,
      taskStatus: "BOOKED",
    });
    await t.run(async (ctx) => {
      const pid = await ctx.db.insert("payments", {
        amountFen: 6360,
        lastError: "",
        orderId: refundBlockingOrder.orderId,
        outTradeNo: `zoo_blk_${refundBlockingOrder.orderId}`,
        paidAt: baseNow,
        status: "PAID",
        updatedAt: baseNow,
        wechatTransactionId: `wx_blk_${refundBlockingOrder.orderId}`,
      });
      await ctx.db.insert("refunds", {
        amountFen: 6360,
        lastError: "",
        orderId: refundBlockingOrder.orderId,
        outRefundNo: `zooR_blk_${refundBlockingOrder.orderId}`,
        paymentId: pid,
        reason: "退款中",
        requestedBy: owner.userId,
        reviewedBy: "",
        status: "REQUESTED",
        succeededAt: null,
        totalFen: 6360,
        updatedAt: baseNow,
      });
    });
    await expectConvexError(
      t.mutation(internal.marketplace.ops.openDispute, {
        actorId: owner.userId,
        description: "尝试并发发起争议",
        now: baseNow,
        orderId: refundBlockingOrder.orderId,
      }),
      { code: "CONFLICT", message: "该订单已有处理中的退款申请，无法发起争议" },
    );

    const orphanTaskOrder = await seedOrderWithSettlement(t, {
      now: baseNow,
      orderStatus: "PAID",
      ownerId: owner.userId,
      settlementStatus: "NOT_READY",
      sitterId: sitter.userId,
      taskStatus: "BOOKED",
    });
    await t.run(async (ctx) => {
      await ctx.db.delete("tasks", orphanTaskOrder.taskId);
    });
    await expectConvexError(
      t.mutation(internal.marketplace.ops.openDispute, {
        actorId: owner.userId,
        description: "孤立任务",
        now: baseNow,
        orderId: orphanTaskOrder.orderId,
      }),
      { code: "NOT_FOUND", message: "订单不存在" },
    );

    const earningsSitter = await createTestUserSession(t, {
      now: baseNow,
      user: { ownerVerified: true },
    });
    vi.stubEnv("WITHDRAWAL_COOLING_HOURS", "6");
    vi.stubEnv("WITHDRAWAL_MIN_FEN", "5050");
    vi.stubEnv("WITHDRAWAL_MAX_DAILY_FEN", "10050");

    await seedOrderWithSettlement(t, {
      baseAmountFen: 6000,
      eligibleAt: null,
      now: baseNow,
      orderStatus: "COMPLETED",
      ownerId: owner.userId,
      settlementStatus: "NOT_READY",
      sitterId: earningsSitter.userId,
      sitterPayoutFen: 5100,
    });
    await seedOrderWithSettlement(t, {
      baseAmountFen: 6000,
      eligibleAt: baseNow - 7 * 3_600_000,
      now: baseNow,
      orderStatus: "COMPLETED",
      ownerId: owner.userId,
      settlementStatus: "FAILED",
      sitterId: earningsSitter.userId,
      sitterPayoutFen: 5100,
    });
    await seedOrderWithSettlement(t, {
      baseAmountFen: 6000,
      eligibleAt: baseNow - 7 * 3_600_000,
      now: baseNow,
      orderStatus: "COMPLETED",
      ownerId: owner.userId,
      settlementStatus: "ELIGIBLE",
      sitterId: earningsSitter.userId,
      sitterPayoutFen: 5000,
    });
    await t.run(async (ctx) => {
      for (let idx = 0; idx < 22; idx += 1) {
        await ctx.db.insert("withdrawalRequests", {
          amountFen: 5000,
          channel: "WECHAT_CHANGE",
          channelOrderId: "",
          feeFen: 0,
          netAmountFen: 5000,
          note: "",
          processedAt: baseNow,
          settlementIds: [],
          sitterId: earningsSitter.userId,
          status: "REJECTED",
          updatedAt: baseNow,
        });
      }
    });

    const eightDaysLater = baseNow + 8 * 86_400_000;
    const accurateEarnings = await t.query(
      internal.marketplace.ops.getStudentEarnings,
      {
        now: eightDaysLater,
        studentId: earningsSitter.userId,
      },
    );
    expect(accurateEarnings.availableFen).toBe(5000);
    expect(accurateEarnings.pendingFen).toBe(10_200);
    expect(accurateEarnings.policy.scheduleText).toContain("验收后 6 小时");
    expect(accurateEarnings.policy.scheduleText).toContain("满 ¥50.50");
    expect(accurateEarnings.withdrawals).toHaveLength(20);
    expect(accurateEarnings.policy.weeklyUsed).toBe(0);

    const missingUser = await createTestUserSession(t, { now: baseNow });
    await t.run(async (ctx) => {
      await ctx.db.delete("users", missingUser.userId);
    });
    await expectConvexError(
      t.query(internal.marketplace.ops.getStudentEarnings, {
        now: eightDaysLater,
        studentId: missingUser.userId,
      }),
      { code: "NOT_FOUND", message: "用户不存在" },
    );

    await expectConvexError(
      t.mutation(internal.marketplace.ops.requestWithdrawal, {
        now: eightDaysLater,
        sitterId: earningsSitter.userId,
      }),
      {
        code: "VALIDATION_ERROR",
        message: "可提现余额需满 ¥50.50 方可提现（当前可提 ¥50.00）",
      },
    );

    vi.stubEnv("WITHDRAWAL_COOLING_HOURS", "0");
    vi.stubEnv("WITHDRAWAL_MIN_FEN", "100");
    vi.stubEnv("WITHDRAWAL_MAX_DAILY_FEN", "500000");

    const batchSitter = await createTestUserSession(t, {
      now: baseNow,
      user: { ownerVerified: true },
    });
    for (let idx = 0; idx < 35; idx += 1) {
      await seedOrderWithSettlement(t, {
        baseAmountFen: 2000,
        eligibleAt: baseNow - 1000,
        now: baseNow,
        orderStatus: "COMPLETED",
        ownerId: owner.userId,
        settlementStatus: "ELIGIBLE",
        sitterId: batchSitter.userId,
        sitterPayoutFen: 1700,
      });
    }
    const cappedBatchWd = await t.mutation(
      internal.marketplace.ops.requestWithdrawal,
      {
        now: baseNow,
        sitterId: batchSitter.userId,
      },
    );
    expect(cappedBatchWd.settlementIds).toHaveLength(30);
    expect(cappedBatchWd.amountFen).toBe(30 * 1700);

    const remainingEligible = await t.run(
      async (ctx) =>
        await ctx.db
          .query("settlementRecords")
          .withIndex("by_sitter_id_and_status_and_eligible_at", (q) =>
            q.eq("sitterId", batchSitter.userId).eq("status", "ELIGIBLE"),
          )
          .take(20),
    );
    expect(remainingEligible).toHaveLength(5);

    const rollbackWdId = await t.run(async (ctx) => {
      return await ctx.db.insert("withdrawalRequests", {
        amountFen: 5000,
        channel: "WECHAT_CHANGE",
        channelOrderId: "",
        feeFen: 0,
        netAmountFen: 5000,
        note: "原备注",
        outBillNo: "W_rollback_unit",
        processedAt: null,
        settlementIds: [],
        sitterId: batchSitter.userId,
        status: "WAIT_USER_CONFIRM",
        transferState: "WAIT_USER_CONFIRM",
        updatedAt: baseNow,
      });
    });
    const cancelRef = await t.mutation(
      internal.marketplace.ops.markWithdrawalCancelRequested,
      {
        actor: "admin",
        now: baseNow + 100,
        reason: "尝试撤销",
        withdrawalId: rollbackWdId,
      },
    );
    expect(cancelRef.previousTransferState).toBe("WAIT_USER_CONFIRM");
    expect(
      await t.mutation(
        internal.marketplace.ops.rollbackWithdrawalCancelRequest,
        {
          now: baseNow + 200,
          previousNote: cancelRef.previousNote,
          previousTransferState: cancelRef.previousTransferState,
          withdrawalId: rollbackWdId,
        },
      ),
    ).toBe(true);
    expect(
      await t.mutation(
        internal.marketplace.ops.rollbackWithdrawalCancelRequest,
        {
          now: baseNow + 300,
          previousNote: cancelRef.previousNote,
          previousTransferState: cancelRef.previousTransferState,
          withdrawalId: rollbackWdId,
        },
      ),
    ).toBe(false);

    const sweepT = createTestConvex();
    const sweepOwner = await createTestUserSession(sweepT, { now: baseNow });
    const sweepSitter = await createTestUserSession(sweepT, { now: baseNow });

    for (let idx = 0; idx < 55; idx += 1) {
      await seedOrderWithSettlement(sweepT, {
        eligibleAt: null,
        now: baseNow,
        orderStatus: "PAID",
        ownerId: sweepOwner.userId,
        settlementStatus: "NOT_READY",
        sitterId: sweepSitter.userId,
        taskStatus: "BOOKED",
      });
    }
    const lateCompletedA = await seedOrderWithSettlement(sweepT, {
      eligibleAt: null,
      now: baseNow,
      orderStatus: "COMPLETED",
      ownerId: sweepOwner.userId,
      settlementStatus: "NOT_READY",
      sitterId: sweepSitter.userId,
    });
    const lateCompletedB = await seedOrderWithSettlement(sweepT, {
      eligibleAt: null,
      now: baseNow,
      orderStatus: "COMPLETED",
      ownerId: sweepOwner.userId,
      settlementStatus: "NOT_READY",
      sitterId: sweepSitter.userId,
    });

    const noContinue = await sweepT.mutation(
      internal.marketplace.ops.releaseEligibleSettlements,
      { batchSize: 50, remainingPages: 0 },
    );
    expect(noContinue.checked).toBe(50);
    expect(noContinue.hasMore).toBe(true);
    expect(noContinue.released).toBe(0);

    const fullSweep = await sweepT.mutation(
      internal.marketplace.ops.releaseEligibleSettlements,
      { batchSize: 50 },
    );
    expect(fullSweep.hasMore).toBe(true);
    await sweepT.finishAllScheduledFunctions(vi.runAllTimers);

    const sweptRecords = await sweepT.run(async (ctx) => ({
      a: await ctx.db.get("settlementRecords", lateCompletedA.settlementId),
      b: await ctx.db.get("settlementRecords", lateCompletedB.settlementId),
    }));
    expect(sweptRecords.a?.status).toBe("ELIGIBLE");
    expect(sweptRecords.b?.status).toBe("ELIGIBLE");
  });

  test("enforces Wave 3 withdrawalSync rate limit and DISABLED guards on openDispute and requestWithdrawal", async () => {
    const baseNow = Date.now();
    vi.setSystemTime(baseNow);
    const t = createTestConvex();

    const owner = await createTestUserSession(t, { now: baseNow });
    const sitter = await createTestUserSession(t, {
      now: baseNow,
      user: { ownerVerified: true },
    });
    const orderGraph = await seedOrderWithSettlement(t, {
      eligibleAt: baseNow - 48 * 3_600_000,
      now: baseNow,
      orderStatus: "COMPLETED",
      ownerId: owner.userId,
      settlementStatus: "ELIGIBLE",
      sitterId: sitter.userId,
    });

    const runAction = vi.fn().mockResolvedValue({
      amountFen: 5000,
      channel: "WECHAT_CHANGE",
      createdAt: new Date(baseNow).toISOString(),
      feeFen: 0,
      id: "wd_stub",
      netAmountFen: 5000,
      settlementIds: [],
      sitterId: sitter.userId,
      status: "PROCESSING",
    });
    const httpClient = createDomainRouterClient(t, marketplaceHttp, {
      runAction,
    });

    for (let index = 0; index < 15; index += 1) {
      const okRes = await httpClient.post(
        "/v1/student/withdrawals/wd_stub/sync",
        { token: sitter.token },
      );
      expect(okRes.status).toBe(200);
    }

    const rateLimitedRes = await httpClient.post(
      "/v1/student/withdrawals/wd_stub/sync",
      { token: sitter.token },
    );
    expect(rateLimitedRes.status).toBe(429);
    expect(rateLimitedRes.json).toMatchObject({
      error: { code: "RATE_LIMITED" },
    });
    expect(runAction).toHaveBeenCalledTimes(15);

    await t.run(async (ctx) => {
      await ctx.db.patch("users", owner.userId, { accountStatus: "DISABLED" });
      await ctx.db.patch("users", sitter.userId, { accountStatus: "DISABLED" });
    });

    await expectConvexError(
      t.mutation(internal.marketplace.ops.openDispute, {
        actorId: owner.userId,
        description: "被停用账号尝试发起争议",
        now: baseNow,
        orderId: orderGraph.orderId,
      }),
      { code: "FORBIDDEN", message: "账号已被停用，请联系平台客服" },
    );

    await expectConvexError(
      t.mutation(internal.marketplace.ops.requestWithdrawal, {
        now: baseNow,
        sitterId: sitter.userId,
      }),
      { code: "FORBIDDEN", message: "账号已被停用，请联系平台客服" },
    );

    const activeOwner = await createTestUserSession(t, { now: baseNow });
    const activeSitter = await createTestUserSession(t, { now: baseNow });
    const cancelledSettlementGraph = await seedOrderWithSettlement(t, {
      eligibleAt: null,
      now: baseNow,
      orderStatus: "PAID",
      ownerId: activeOwner.userId,
      settlementStatus: "CANCELLED",
      sitterId: activeSitter.userId,
    });
    const openedDispute = await t.mutation(
      internal.marketplace.ops.openDispute,
      {
        actorId: activeOwner.userId,
        description: "测试已取消结算单跳过冻结",
        now: baseNow,
        orderId: cancelledSettlementGraph.orderId,
      },
    );
    const hydratedWithoutPrefetch = await t.run(async (ctx) => {
      const disputeDoc = await ctx.db.get("disputes", openedDispute.id);

      if (disputeDoc === null) {
        throw new Error("Expected dispute");
      }

      const hydratedNormal = await hydrateDispute(ctx, disputeDoc);

      await ctx.db.delete("orders", cancelledSettlementGraph.orderId);
      await ctx.db.delete("users", activeOwner.userId);
      const hydratedMissingRelations = await hydrateDispute(ctx, disputeDoc);

      return { hydratedMissingRelations, hydratedNormal };
    });
    expect(hydratedWithoutPrefetch.hydratedNormal.orderStatus).toBe("DISPUTED");
    expect(hydratedWithoutPrefetch.hydratedMissingRelations.orderStatus).toBe(
      null,
    );
    expect(hydratedWithoutPrefetch.hydratedMissingRelations.openerName).toBe(
      "",
    );
  });

  test("allows small single-order withdrawals under default ¥0.30 channel floor while blocking amounts below ¥0.30", async () => {
    vi.useFakeTimers();

    try {
      const baseNow = Date.UTC(2030, 5, 15, 10, 0, 0);
      vi.setSystemTime(baseNow);

      const t = createTestConvex();
      const owner = await createTestUserSession(t, { now: baseNow });
      const tinySitter = await createTestUserSession(t, {
        now: baseNow,
        user: { ownerVerified: true },
      });
      const normalSitter = await createTestUserSession(t, {
        now: baseNow,
        user: { ownerVerified: true },
      });

      await seedOrderWithSettlement(t, {
        baseAmountFen: 20,
        eligibleAt: baseNow,
        now: baseNow,
        orderStatus: "COMPLETED",
        ownerId: owner.userId,
        settlementStatus: "ELIGIBLE",
        sitterId: tinySitter.userId,
        sitterPayoutFen: 20,
      });
      await seedOrderWithSettlement(t, {
        baseAmountFen: 3400,
        eligibleAt: baseNow,
        now: baseNow,
        orderStatus: "COMPLETED",
        ownerId: owner.userId,
        settlementStatus: "ELIGIBLE",
        sitterId: normalSitter.userId,
        sitterPayoutFen: 3400,
      });

      const afterCool = baseNow + 25 * 60 * 60 * 1000;
      vi.setSystemTime(afterCool);

      await expectConvexError(
        t.mutation(internal.marketplace.ops.requestWithdrawal, {
          now: afterCool,
          sitterId: tinySitter.userId,
        }),
        {
          code: "VALIDATION_ERROR",
          message: "可提现余额需满 ¥0.30 方可提现（当前可提 ¥0.20）",
        },
      );

      const smallWithdrawal = await t.mutation(
        internal.marketplace.ops.requestWithdrawal,
        {
          now: afterCool,
          sitterId: normalSitter.userId,
        },
      );
      expect(smallWithdrawal.amountFen).toBe(3400);
      expect(smallWithdrawal.status).toBe("PENDING");
    } finally {
      vi.useRealTimers();
    }
  });
});
