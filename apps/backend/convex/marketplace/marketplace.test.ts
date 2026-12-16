import { ConvexError } from "convex/values";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { Id } from "../_generated/dataModel";

import { api, internal } from "../_generated/api";
import {
  createTestConvex,
  expectConvexError,
  makeOrderDoc,
  makeSettlementDoc,
  makeTaskDoc,
  makeUserDoc,
  signUpTestAdmin,
  type TestConvexInstance,
} from "../test.setup";
import {
  assertSettlementAccountingInvariants,
  calculatePricingPreview,
  DEFAULT_FEE_RULES,
  hasOpenDisputeForOrder,
  validateDisputeResolution,
  validateFeeRuleInput,
} from "./model";

type SeedFixtureOptions = {
  amountFen?: number;
  baseAmountFen?: number;
  orderConfirmedAt?: null | number;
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
  ownerFeeFen?: number;
  ownerName?: string;
  settlementStatus?:
    | "CANCELLED"
    | "ELIGIBLE"
    | "FAILED"
    | "NOT_READY"
    | "ON_HOLD"
    | "PROCESSING"
    | "SETTLED";
  sitterFeeFen?: number;
  sitterName?: string;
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
  withPayment?: boolean;
  withSlots?: number;
};

const seedOrderGraph = async (
  t: TestConvexInstance,
  options: SeedFixtureOptions = {},
) => {
  const now = Date.now();
  const baseAmountFen = options.baseAmountFen ?? 10_000;
  const ownerFeeFen = options.ownerFeeFen ?? 600;
  const sitterFeeFen = options.sitterFeeFen ?? 1500;
  const amountFen = options.amountFen ?? baseAmountFen + ownerFeeFen;
  const feeFen = ownerFeeFen + sitterFeeFen;
  const studentFen = baseAmountFen - sitterFeeFen;

  return await t.run(async (ctx) => {
    const ownerId = await ctx.db.insert(
      "users",
      makeUserDoc({
        acceptedCategories: ["FEEDING"],
        name: options.ownerName ?? "张主人",
        ownerVerified: true,
        phoneMask: "138****0001",
        updatedAt: now,
      }),
    );

    const sitterId = await ctx.db.insert(
      "users",
      makeUserDoc({
        acceptedCategories: ["FEEDING", "WALKING"],
        doneCount: 3,
        earlyBirdQuota: 10,
        intro: "热爱小动物",
        name: options.sitterName ?? "李同学",
        ownerVerified: true,
        phoneMask: "139****0002",
        rating: 4.9,
        school: "北京大学",
        serviceLatitude: 39.99,
        serviceLongitude: 116.31,
        studentStatus: "VERIFIED",
        studentVerified: true,
        updatedAt: now,
        verificationExpiresAt: now + 86_400_000,
      }),
    );

    const taskId = await ctx.db.insert(
      "tasks",
      makeTaskDoc(ownerId, {
        bidDeadlineAt: now + 3_600_000,
        budgetFen: baseAmountFen,
        community: "朗润园",
        mode: "fixed",
        petSnapshot: "布偶猫",
        priceFen: baseAmountFen,
        startAt: now + 7_200_000,
        status: options.taskStatus ?? "DISPUTED",
        timeWindow: "10:00-11:00",
      }),
    );

    const orderId = await ctx.db.insert(
      "orders",
      makeOrderDoc(taskId, ownerId, sitterId, {
        amountFen,
        baseAmountFen,
        checkInAt: now,
        community: "朗润园",
        completedAt: now,
        confirmedAt: options.orderConfirmedAt ?? null,
        feeFen,
        ownerFeeFen,
        paidAt: now,
        sitterFeeFen,
        status: options.orderStatus ?? "DISPUTED",
        studentFen,
        timeWindow: "10:00-11:00",
      }),
    );

    await ctx.db.patch("tasks", taskId, { orderId });

    let paymentId: Id<"payments"> | null = null;

    if (options.withPayment !== false) {
      paymentId = await ctx.db.insert("payments", {
        amountFen,
        lastError: "",
        orderId,
        outTradeNo: `trade_${orderId}`,
        paidAt: now,
        status: "PAID",
        updatedAt: now,
        wechatTransactionId: `wx_${orderId}`,
      });
    }

    const slotIds: Id<"studentSlots">[] = [];
    const slotCount = options.withSlots ?? 0;

    for (let index = 0; index < slotCount; index += 1) {
      const slotId = await ctx.db.insert("studentSlots", {
        orderId,
        slotAt: now + index * 3_600_000,
        studentId: sitterId,
      });

      slotIds.push(slotId);
    }

    const settlementId = await ctx.db.insert(
      "settlementRecords",
      makeSettlementDoc(orderId, sitterId, {
        baseAmountFen,
        eligibleAt:
          options.settlementStatus === "ELIGIBLE" ||
          options.settlementStatus === "PROCESSING"
            ? now
            : null,
        holdReason: options.settlementStatus === "ON_HOLD" ? "争议冻结" : "",
        lastError: options.settlementStatus === "FAILED" ? "上次打款超时" : "",
        ownerFeeFen,
        ownerPayFen: amountFen,
        platformRevenueFen: feeFen,
        sitterFeeFen,
        sitterPayoutFen: studentFen,
        status: options.settlementStatus ?? "ON_HOLD",
        taskId,
        updatedAt: now,
      }),
    );

    return {
      orderId,
      ownerId,
      paymentId,
      settlementId,
      sitterId,
      slotIds,
      taskId,
    };
  });
};

describe("marketplace", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test("rejects unauthenticated access across all marketplace admin endpoints", async () => {
    const t = createTestConvex();
    const graph = await seedOrderGraph(t);
    const ids = await t.run(async (ctx) => {
      const disputeId = await ctx.db.insert("disputes", {
        category: "SERVICE_ISSUE",
        description: "未按时打卡",
        evidenceStorageIds: [],
        evidenceUrls: [],
        openedBy: graph.ownerId,
        openedRole: "OWNER",
        orderId: graph.orderId,
        resolution: "",
        resolvedAt: null,
        resolvedBy: "",
        status: "OPEN",
        taskId: graph.taskId,
      });
      const withdrawalId = await ctx.db.insert("withdrawalRequests", {
        amountFen: 8500,
        channel: "WECHAT_CHANGE",
        channelOrderId: "",
        feeFen: 0,
        netAmountFen: 8500,
        note: "",
        processedAt: null,
        settlementIds: [graph.settlementId],
        sitterId: graph.sitterId,
        status: "PENDING",
        updatedAt: Date.now(),
      });

      return { disputeId, withdrawalId };
    });

    const expected = {
      code: "UNAUTHORIZED",
      message: "请先登录管理后台",
    } as const;

    await expectConvexError(
      t.query(api.marketplace.admin.listFeeRules, {}),
      expected,
    );
    await expectConvexError(
      t.mutation(api.marketplace.admin.ensureDefaultFeeRules, {}),
      expected,
    );
    await expectConvexError(
      t.mutation(api.marketplace.admin.upsertFeeRule, {
        ...DEFAULT_FEE_RULES.FEEDING,
      }),
      expected,
    );
    await expectConvexError(
      t.query(api.marketplace.admin.listDisputes, {
        paginationOpts: { cursor: null, numItems: 10 },
      }),
      expected,
    );
    await expectConvexError(
      t.mutation(api.marketplace.admin.resolveDispute, {
        action: "RELEASE",
        id: ids.disputeId,
        resolution: "核实完成",
      }),
      expected,
    );
    await expectConvexError(
      t.query(api.marketplace.admin.listSettlements, {
        paginationOpts: { cursor: null, numItems: 10 },
      }),
      expected,
    );
    await expectConvexError(
      t.mutation(api.marketplace.admin.settleRecord, {
        id: graph.settlementId,
      }),
      expected,
    );
    await expectConvexError(
      t.query(api.marketplace.admin.listWithdrawals, {
        paginationOpts: { cursor: null, numItems: 10 },
      }),
      expected,
    );
    await expectConvexError(
      t.action(api.marketplace.admin.approveWithdrawal, {
        id: ids.withdrawalId,
      }),
      expected,
    );
    await expectConvexError(
      t.mutation(api.marketplace.admin.rejectWithdrawal, {
        id: ids.withdrawalId,
      }),
      expected,
    );
    await expectConvexError(
      t.action(api.marketplace.admin.cancelWithdrawal, {
        id: ids.withdrawalId,
      }),
      expected,
    );
    await expectConvexError(
      t.action(api.marketplace.admin.syncWithdrawal, {
        id: ids.withdrawalId,
      }),
      expected,
    );
  });

  test("seeds default fee rules idempotently, upserts updates, and records audit logs", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T00:00:00.000Z"));

    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);

    expect(await asAdmin.query(api.marketplace.admin.listFeeRules, {})).toEqual(
      [],
    );

    const insertedFeeding = await asAdmin.mutation(
      api.marketplace.admin.upsertFeeRule,
      {
        ...DEFAULT_FEE_RULES.FEEDING,
        ownerFeeBps: 700,
      },
    );

    expect(insertedFeeding.serviceCategory).toBe("FEEDING");
    expect(insertedFeeding.ownerFeeBps).toBe(700);
    expect(insertedFeeding.active).toBe(true);

    vi.advanceTimersByTime(10_000);

    const seeded = await asAdmin.mutation(
      api.marketplace.admin.ensureDefaultFeeRules,
      {},
    );

    expect(seeded.map((item) => item.serviceCategory)).toEqual([
      "FEEDING",
      "WALKING",
    ]);
    expect(seeded[0]?.ownerFeeBps).toBe(700);
    expect(seeded[1]).toMatchObject(DEFAULT_FEE_RULES.WALKING);

    const walkingUpdatedAt = seeded[1]?.updatedAt;

    vi.advanceTimersByTime(10_000);

    const seededAgain = await asAdmin.mutation(
      api.marketplace.admin.ensureDefaultFeeRules,
      {},
    );

    expect(seededAgain).toHaveLength(2);
    expect(seededAgain[1]?.updatedAt).toBe(walkingUpdatedAt);

    const updatedWalking = await asAdmin.mutation(
      api.marketplace.admin.upsertFeeRule,
      {
        earlyBirdQuota: 15,
        ownerFeeBps: 900,
        ownerFeeCapFen: 3500,
        ownerFeeMinFen: 500,
        repeatTier2MinOrders: 2,
        repeatTier2OwnerFeeBps: 700,
        repeatTier2SitterFeeBps: 1100,
        repeatTier3MinOrders: 5,
        repeatTier3OwnerFeeBps: 500,
        repeatTier3OwnerFeeCapFen: 1200,
        repeatTier3SitterFeeBps: 800,
        serviceCategory: "WALKING",
        sitterFeeBps: 1400,
      },
    );

    expect(updatedWalking.active).toBe(true);
    expect(updatedWalking.ownerFeeBps).toBe(900);
    expect(updatedWalking.earlyBirdQuota).toBe(15);

    const deactivatedWalking = await asAdmin.mutation(
      api.marketplace.admin.upsertFeeRule,
      {
        ...DEFAULT_FEE_RULES.WALKING,
        active: false,
      },
    );

    expect(deactivatedWalking.active).toBe(false);

    const listed = await asAdmin.query(api.marketplace.admin.listFeeRules, {});

    expect(listed.map((item) => item.serviceCategory)).toEqual([
      "FEEDING",
      "WALKING",
    ]);

    const audits = await t.run(
      async (ctx) =>
        await ctx.db
          .query("adminAuditLogs")
          .withIndex("by_action", (q) => q.eq("action", "FEE_RULE_UPDATED"))
          .take(10),
    );

    expect(audits).toHaveLength(3);
    expect(audits[0]).toMatchObject({
      action: "FEE_RULE_UPDATED",
      actor: "admin",
      detail: "更新双边服务费率配置",
      resourceId: "FEEDING",
      resourceType: "fee_rule",
    });
  });

  test("validates fee rule bounds and computes exact zoo-go pricing preview across tiers", () => {
    expect(validateFeeRuleInput(DEFAULT_FEE_RULES.FEEDING)).toEqual(
      DEFAULT_FEE_RULES.FEEDING,
    );

    const invalidInputs = [
      { ...DEFAULT_FEE_RULES.FEEDING, ownerFeeBps: -1 },
      { ...DEFAULT_FEE_RULES.FEEDING, ownerFeeBps: 3001 },
      { ...DEFAULT_FEE_RULES.FEEDING, ownerFeeBps: 600.5 },
      { ...DEFAULT_FEE_RULES.FEEDING, sitterFeeBps: 3500 },
      { ...DEFAULT_FEE_RULES.FEEDING, repeatTier2OwnerFeeBps: 3001 },
      { ...DEFAULT_FEE_RULES.FEEDING, repeatTier2SitterFeeBps: -10 },
      { ...DEFAULT_FEE_RULES.FEEDING, repeatTier3OwnerFeeBps: 3001 },
      { ...DEFAULT_FEE_RULES.FEEDING, repeatTier3SitterFeeBps: 400.2 },
      { ...DEFAULT_FEE_RULES.FEEDING, ownerFeeCapFen: -1 },
      { ...DEFAULT_FEE_RULES.FEEDING, ownerFeeMinFen: -1 },
      { ...DEFAULT_FEE_RULES.FEEDING, repeatTier3OwnerFeeCapFen: 99.5 },
      { ...DEFAULT_FEE_RULES.FEEDING, repeatTier2MinOrders: -1 },
      { ...DEFAULT_FEE_RULES.FEEDING, repeatTier3MinOrders: 1.5 },
      { ...DEFAULT_FEE_RULES.FEEDING, earlyBirdQuota: -1 },
      { ...DEFAULT_FEE_RULES.FEEDING, earlyBirdQuota: 101 },
      { ...DEFAULT_FEE_RULES.FEEDING, earlyBirdQuota: 10.5 },
    ];

    for (const invalid of invalidInputs) {
      expect(() => validateFeeRuleInput(invalid)).toThrow(ConvexError);
    }

    expect(() =>
      calculatePricingPreview({
        baseAmountFen: 0,
        earlyBirdEligible: false,
        repeatCompletedOrders: 0,
        rule: DEFAULT_FEE_RULES.FEEDING,
      }),
    ).toThrow(ConvexError);

    expect(() =>
      calculatePricingPreview({
        baseAmountFen: 1000,
        earlyBirdEligible: false,
        repeatCompletedOrders: -1,
        rule: DEFAULT_FEE_RULES.FEEDING,
      }),
    ).toThrow(ConvexError);

    const feedingTier1 = calculatePricingPreview({
      baseAmountFen: 3333,
      earlyBirdEligible: false,
      repeatCompletedOrders: 0,
      rule: DEFAULT_FEE_RULES.FEEDING,
    });

    expect(feedingTier1).toEqual({
      baseAmountFen: 3333,
      earlyBirdApplied: false,
      ownerFeeBps: 600,
      ownerFeeCapFen: 2500,
      ownerFeeFen: 199,
      ownerPayFen: 3532,
      platformRevenueFen: 698,
      repeatCompletedOrders: 0,
      serviceCategory: "FEEDING",
      sitterFeeBps: 1500,
      sitterFeeFen: 499,
      sitterPayoutFen: 2834,
      tierLabel: "首单标准费率",
    });

    const feedingTier1Cap = calculatePricingPreview({
      baseAmountFen: 50_000,
      earlyBirdEligible: false,
      repeatCompletedOrders: 0,
      rule: DEFAULT_FEE_RULES.FEEDING,
    });

    expect(feedingTier1Cap.ownerFeeFen).toBe(2500);
    expect(feedingTier1Cap.sitterFeeFen).toBe(7500);

    const feedingTier2 = calculatePricingPreview({
      baseAmountFen: 10_000,
      earlyBirdEligible: false,
      repeatCompletedOrders: 1,
      rule: DEFAULT_FEE_RULES.FEEDING,
    });

    expect(feedingTier2).toMatchObject({
      ownerFeeBps: 500,
      ownerFeeFen: 500,
      ownerPayFen: 10_500,
      platformRevenueFen: 1500,
      sitterFeeBps: 1000,
      sitterFeeFen: 1000,
      sitterPayoutFen: 9000,
      tierLabel: "熟人复购降佣",
    });

    const feedingTier3 = calculatePricingPreview({
      baseAmountFen: 50_000,
      earlyBirdEligible: false,
      repeatCompletedOrders: 3,
      rule: DEFAULT_FEE_RULES.FEEDING,
    });

    expect(feedingTier3).toMatchObject({
      ownerFeeBps: 400,
      ownerFeeCapFen: 990,
      ownerFeeFen: 990,
      ownerPayFen: 50_990,
      platformRevenueFen: 4990,
      sitterFeeBps: 800,
      sitterFeeFen: 4000,
      sitterPayoutFen: 46_000,
      tierLabel: "熟人长期复购特惠",
    });

    const walkingMinFloor = calculatePricingPreview({
      baseAmountFen: 2000,
      earlyBirdEligible: false,
      repeatCompletedOrders: 0,
      rule: DEFAULT_FEE_RULES.WALKING,
    });

    expect(walkingMinFloor).toMatchObject({
      ownerFeeBps: 800,
      ownerFeeFen: 400,
      ownerPayFen: 2400,
      sitterFeeFen: 300,
      sitterPayoutFen: 1700,
    });

    const floorThenCap = calculatePricingPreview({
      baseAmountFen: 2000,
      earlyBirdEligible: false,
      repeatCompletedOrders: 5,
      rule: {
        ...DEFAULT_FEE_RULES.WALKING,
        ownerFeeCapFen: 300,
        ownerFeeMinFen: 500,
        repeatTier2MinOrders: 0,
        repeatTier3MinOrders: 0,
      },
    });

    expect(floorThenCap.ownerFeeFen).toBe(300);
    expect(floorThenCap.tierLabel).toBe("首单标准费率");

    const earlyBirdPreview = calculatePricingPreview({
      baseAmountFen: 10_000,
      earlyBirdEligible: true,
      repeatCompletedOrders: 2,
      rule: DEFAULT_FEE_RULES.WALKING,
    });

    expect(earlyBirdPreview).toMatchObject({
      earlyBirdApplied: true,
      ownerFeeBps: 600,
      ownerFeeFen: 600,
      ownerPayFen: 10_600,
      platformRevenueFen: 600,
      sitterFeeBps: 0,
      sitterFeeFen: 0,
      sitterPayoutFen: 10_000,
      tierLabel: "早鸟宠护师 0 佣金",
    });

    expect(() =>
      calculatePricingPreview({
        baseAmountFen: 1000,
        earlyBirdEligible: false,
        repeatCompletedOrders: 0,
        rule: {
          ...DEFAULT_FEE_RULES.FEEDING,
          sitterFeeBps: 15_000,
        },
      }),
    ).toThrow(ConvexError);
  });

  test("lists disputes with resolved evidence URLs and handles RELEASE resolution", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T12:00:00.000Z"));

    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);
    const graph1 = await seedOrderGraph(t, {
      orderStatus: "DISPUTED",
      ownerName: "陈女士",
      settlementStatus: "ON_HOLD",
      taskStatus: "DISPUTED",
      withSlots: 2,
    });
    const graph2 = await seedOrderGraph(t, {
      orderConfirmedAt: Date.now() - 1000,
      orderStatus: "DISPUTED",
      ownerName: "林先生",
      settlementStatus: "NOT_READY",
      taskStatus: "DISPUTED",
      withSlots: 1,
    });

    const storageId = await t.run(
      async (ctx) =>
        await ctx.storage.store(new Blob(["proof"], { type: "text/plain" })),
    );

    const { dispute1Id, dispute2Id, extraSettlementId } = await t.run(
      async (ctx) => {
        const extraId = await ctx.db.insert("settlementRecords", {
          baseAmountFen: 10_000,
          channel: "WECHAT_PARTNER_PENDING",
          channelOrderId: "",
          earlyBirdApplied: false,
          eligibleAt: null,
          holdReason: "已取消历史记录",
          lastError: "",
          orderId: graph1.orderId,
          outOrderNo: `zooS_old_${graph1.orderId}`,
          ownerFeeFen: 600,
          ownerPayFen: 10_600,
          platformRevenueFen: 2100,
          settledAt: null,
          sitterFeeFen: 1500,
          sitterId: graph1.sitterId,
          sitterPayoutFen: 8500,
          status: "CANCELLED",
          taskId: graph1.taskId,
          updatedAt: Date.now(),
          withdrawalId: null,
        });

        const firstDisputeId = await ctx.db.insert("disputes", {
          category: "SERVICE_ISSUE",
          description: "上门迟到",
          evidenceStorageIds: [storageId],
          evidenceUrls: [
            "https://cdn.example.com/e1.jpg",
            "https://cdn.example.com/e1.jpg",
            "   ",
          ],
          openedBy: graph1.ownerId,
          openedRole: "OWNER",
          orderId: graph1.orderId,
          resolution: "",
          resolvedAt: null,
          resolvedBy: "",
          status: "OPEN",
          taskId: graph1.taskId,
        });

        const secondDisputeId = await ctx.db.insert("disputes", {
          category: "PET_CARE",
          description: "沟通异常",
          evidenceStorageIds: [],
          evidenceUrls: ["https://cdn.example.com/e2.jpg"],
          openedBy: graph2.ownerId,
          openedRole: "OWNER",
          orderId: graph2.orderId,
          resolution: "",
          resolvedAt: null,
          resolvedBy: "",
          status: "UNDER_REVIEW",
          taskId: graph2.taskId,
        });

        return {
          dispute1Id: firstDisputeId,
          dispute2Id: secondDisputeId,
          extraSettlementId: extraId,
        };
      },
    );

    const allDisputes = await asAdmin.query(
      api.marketplace.admin.listDisputes,
      {
        paginationOpts: { cursor: null, numItems: 10 },
      },
    );

    expect(allDisputes.page).toHaveLength(2);
    expect(allDisputes.page[0]?._id).toBe(dispute2Id);
    expect(allDisputes.page[1]).toMatchObject({
      _id: dispute1Id,
      openerName: "陈女士",
      orderAmountFen: 10_600,
      orderStatus: "DISPUTED",
    });
    expect(allDisputes.page[1]?.resolvedEvidenceUrls).toHaveLength(2);
    expect(allDisputes.page[1]?.resolvedEvidenceUrls[1]).toBe(
      "https://cdn.example.com/e1.jpg",
    );

    const openOnly = await asAdmin.query(api.marketplace.admin.listDisputes, {
      paginationOpts: { cursor: null, numItems: 10 },
      status: "OPEN",
    });

    expect(openOnly.page.map((item) => item._id)).toEqual([dispute1Id]);

    expect(() => validateDisputeResolution("   ")).toThrow(ConvexError);
    expect(() => validateDisputeResolution("评".repeat(301))).toThrow(
      ConvexError,
    );

    await expectConvexError(
      asAdmin.mutation(api.marketplace.admin.resolveDispute, {
        action: "RELEASE",
        id: dispute1Id,
        resolution: "   ",
      }),
      {
        code: "VALIDATION_ERROR",
        message: "请填写 1–300 字的处理结论",
      },
    );

    const resolved = await asAdmin.mutation(
      api.marketplace.admin.resolveDispute,
      {
        action: "RELEASE",
        id: dispute1Id,
        resolution: "  经核实服务已按时完成，同意放款  ",
      },
    );

    expect(resolved).toMatchObject({
      _id: dispute1Id,
      orderStatus: "COMPLETED",
      resolution: "经核实服务已按时完成，同意放款",
      resolvedBy: "admin",
      status: "RESOLVED_RELEASE",
    });
    expect(resolved.resolvedAt).not.toBeNull();

    await t.run(async (ctx) => {
      const order = await ctx.db.get("orders", graph1.orderId);
      const task = await ctx.db.get("tasks", graph1.taskId);
      const settlement = await ctx.db.get(
        "settlementRecords",
        graph1.settlementId,
      );
      const extraSettlement = await ctx.db.get(
        "settlementRecords",
        extraSettlementId,
      );
      const remainingSlots1 = await ctx.db
        .query("studentSlots")
        .withIndex("by_order_id", (q) => q.eq("orderId", graph1.orderId))
        .take(10);
      const remainingSlots2 = await ctx.db
        .query("studentSlots")
        .withIndex("by_order_id", (q) => q.eq("orderId", graph2.orderId))
        .take(10);

      expect(order?.status).toBe("COMPLETED");
      expect(order?.confirmedAt).not.toBeNull();
      expect(task?.status).toBe("COMPLETED");
      expect(settlement).toMatchObject({
        holdReason: "",
        status: "ELIGIBLE",
      });
      expect(settlement?.eligibleAt).not.toBeNull();
      expect(extraSettlement?.status).toBe("CANCELLED");
      expect(remainingSlots1).toHaveLength(0);
      expect(remainingSlots2).toHaveLength(1);
    });

    await expectConvexError(
      asAdmin.mutation(api.marketplace.admin.resolveDispute, {
        action: "RELEASE",
        id: dispute1Id,
        resolution: "重复仲裁",
      }),
      {
        code: "CONFLICT",
        message: "该争议工单已处理",
      },
    );

    const resolved2 = await asAdmin.mutation(
      api.marketplace.admin.resolveDispute,
      {
        action: "RELEASE",
        id: dispute2Id,
        resolution: "同意放款",
      },
    );

    expect(resolved2.status).toBe("RESOLVED_RELEASE");

    const audits = await t.run(
      async (ctx) =>
        await ctx.db
          .query("adminAuditLogs")
          .withIndex("by_action", (q) => q.eq("action", "DISPUTE_RESOLVED"))
          .take(10),
    );

    expect(audits).toHaveLength(2);
    expect(audits[0]).toMatchObject({
      action: "DISPUTE_RESOLVED",
      actor: "admin",
      detail: "RELEASE: 经核实服务已按时完成，同意放款",
      resourceId: dispute1Id,
      resourceType: "dispute",
    });
  });

  test("handles REFUND dispute resolution with settlement cancellation and non-duplicate refund insertion", async () => {
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);

    const graphWithRejectedRefund = await seedOrderGraph(t, {
      orderStatus: "DISPUTED",
      settlementStatus: "ON_HOLD",
      taskStatus: "DISPUTED",
      withPayment: true,
    });
    const graphWithActiveRefund = await seedOrderGraph(t, {
      orderStatus: "DISPUTED",
      settlementStatus: "ELIGIBLE",
      taskStatus: "DISPUTED",
      withPayment: true,
    });
    const graphWithoutPayment = await seedOrderGraph(t, {
      orderStatus: "DISPUTED",
      settlementStatus: "CANCELLED",
      taskStatus: "DISPUTED",
      withPayment: false,
    });
    const graphAlreadySettled = await seedOrderGraph(t, {
      orderStatus: "DISPUTED",
      settlementStatus: "SETTLED",
      taskStatus: "DISPUTED",
      withPayment: true,
    });
    const graphProcessingSettlement = await seedOrderGraph(t, {
      orderStatus: "DISPUTED",
      settlementStatus: "PROCESSING",
      taskStatus: "DISPUTED",
      withPayment: true,
    });

    const {
      disputeActiveId,
      disputeNoPayId,
      disputeProcessingId,
      disputeRejectedId,
      disputeSettledId,
    } = await t.run(async (ctx) => {
      if (graphWithRejectedRefund.paymentId) {
        await ctx.db.insert("refunds", {
          amountFen: 10_600,
          lastError: "先前被驳回",
          orderId: graphWithRejectedRefund.orderId,
          outRefundNo: "zooR_prev_rejected",
          paymentId: graphWithRejectedRefund.paymentId,
          reason: "历史申请",
          requestedBy: graphWithRejectedRefund.ownerId,
          reviewedBy: "admin",
          status: "REJECTED",
          succeededAt: null,
          totalFen: 10_600,
          updatedAt: Date.now(),
        });
      }

      if (graphWithActiveRefund.paymentId) {
        await ctx.db.insert("refunds", {
          amountFen: 10_600,
          lastError: "",
          orderId: graphWithActiveRefund.orderId,
          outRefundNo: "zooR_existing_active",
          paymentId: graphWithActiveRefund.paymentId,
          reason: "已申请退款",
          requestedBy: graphWithActiveRefund.ownerId,
          reviewedBy: "",
          status: "PROCESSING",
          succeededAt: null,
          totalFen: 10_600,
          updatedAt: Date.now(),
        });
      }

      const d1 = await ctx.db.insert("disputes", {
        category: "NO_SHOW",
        description: "未上门服务",
        evidenceStorageIds: [],
        evidenceUrls: [],
        openedBy: graphWithRejectedRefund.ownerId,
        openedRole: "OWNER",
        orderId: graphWithRejectedRefund.orderId,
        resolution: "",
        resolvedAt: null,
        resolvedBy: "",
        status: "UNDER_REVIEW",
        taskId: graphWithRejectedRefund.taskId,
      });

      const d2 = await ctx.db.insert("disputes", {
        category: "NO_SHOW",
        description: "未上门服务2",
        evidenceStorageIds: [],
        evidenceUrls: [],
        openedBy: graphWithActiveRefund.ownerId,
        openedRole: "OWNER",
        orderId: graphWithActiveRefund.orderId,
        resolution: "",
        resolvedAt: null,
        resolvedBy: "",
        status: "OPEN",
        taskId: graphWithActiveRefund.taskId,
      });

      const d3 = await ctx.db.insert("disputes", {
        category: "OTHER",
        description: "无支付记录订单",
        evidenceStorageIds: [],
        evidenceUrls: [],
        openedBy: graphWithoutPayment.ownerId,
        openedRole: "SITTER",
        orderId: graphWithoutPayment.orderId,
        resolution: "",
        resolvedAt: null,
        resolvedBy: "",
        status: "OPEN",
        taskId: graphWithoutPayment.taskId,
      });

      const d4 = await ctx.db.insert("disputes", {
        category: "OTHER",
        description: "已结算订单争议",
        evidenceStorageIds: [],
        evidenceUrls: [],
        openedBy: graphAlreadySettled.ownerId,
        openedRole: "OWNER",
        orderId: graphAlreadySettled.orderId,
        resolution: "",
        resolvedAt: null,
        resolvedBy: "",
        status: "OPEN",
        taskId: graphAlreadySettled.taskId,
      });

      const d5 = await ctx.db.insert("disputes", {
        category: "OTHER",
        description: "打款中订单争议",
        evidenceStorageIds: [],
        evidenceUrls: [],
        openedBy: graphProcessingSettlement.ownerId,
        openedRole: "OWNER",
        orderId: graphProcessingSettlement.orderId,
        resolution: "",
        resolvedAt: null,
        resolvedBy: "",
        status: "OPEN",
        taskId: graphProcessingSettlement.taskId,
      });

      return {
        disputeActiveId: d2,
        disputeNoPayId: d3,
        disputeProcessingId: d5,
        disputeRejectedId: d1,
        disputeSettledId: d4,
      };
    });

    await expectConvexError(
      asAdmin.mutation(api.marketplace.admin.resolveDispute, {
        action: "REFUND",
        id: disputeSettledId,
        resolution: "尝试对已结算订单退款",
      }),
      {
        code: "CONFLICT",
        message: "订单结算已进入打款或已完成，无法裁决退款",
      },
    );

    await expectConvexError(
      asAdmin.mutation(api.marketplace.admin.resolveDispute, {
        action: "REFUND",
        id: disputeProcessingId,
        resolution: "尝试对打款中订单退款",
      }),
      {
        code: "CONFLICT",
        message: "订单结算已进入打款或已完成，无法裁决退款",
      },
    );

    const longResolution = "核".repeat(120);
    const resolved1 = await asAdmin.mutation(
      api.marketplace.admin.resolveDispute,
      {
        action: "REFUND",
        id: disputeRejectedId,
        resolution: longResolution,
      },
    );

    expect(resolved1).toMatchObject({
      _id: disputeRejectedId,
      orderStatus: "REFUNDING",
      status: "RESOLVED_REFUND",
    });

    await t.run(async (ctx) => {
      const order = await ctx.db.get("orders", graphWithRejectedRefund.orderId);
      const task = await ctx.db.get("tasks", graphWithRejectedRefund.taskId);
      const settlement = await ctx.db.get(
        "settlementRecords",
        graphWithRejectedRefund.settlementId,
      );
      const refunds = await ctx.db
        .query("refunds")
        .withIndex("by_order_id", (q) =>
          q.eq("orderId", graphWithRejectedRefund.orderId),
        )
        .take(10);

      expect(order?.status).toBe("REFUNDING");
      expect(task?.status).toBe("REFUNDING");
      expect(settlement?.status).toBe("CANCELLED");
      expect(settlement?.holdReason.startsWith("争议裁决退款：")).toBe(true);
      expect(refunds).toHaveLength(2);
      const createdRefund = refunds.find((item) => item.status === "REQUESTED");

      expect(createdRefund).toMatchObject({
        amountFen: 10_600,
        lastError: "",
        orderId: graphWithRejectedRefund.orderId,
        paymentId: graphWithRejectedRefund.paymentId,
        requestedBy: graphWithRejectedRefund.ownerId,
        reviewedBy: "",
        source: "DISPUTE_REFUND",
        status: "REQUESTED",
        succeededAt: null,
        totalFen: 10_600,
      });
      expect(createdRefund?.wechatRefundId).toBeUndefined();
      expect(createdRefund?.outRefundNo).toMatch(/^zooR_[0-9A-Za-z_-]+$/);
      expect(createdRefund?.outRefundNo.length).toBeLessThanOrEqual(64);
      expect([...(createdRefund?.reason ?? "")].length).toBe(80);
    });

    await asAdmin.mutation(api.marketplace.admin.resolveDispute, {
      action: "REFUND",
      id: disputeActiveId,
      resolution: "确认退款",
    });

    await t.run(async (ctx) => {
      const refunds = await ctx.db
        .query("refunds")
        .withIndex("by_order_id", (q) =>
          q.eq("orderId", graphWithActiveRefund.orderId),
        )
        .take(10);

      expect(refunds).toHaveLength(1);
      expect(refunds[0]?.outRefundNo).toBe("zooR_existing_active");
    });

    const resolvedNoPay = await asAdmin.mutation(
      api.marketplace.admin.resolveDispute,
      {
        action: "REFUND",
        id: disputeNoPayId,
        resolution: "无支付记录关闭",
      },
    );

    expect(resolvedNoPay).toMatchObject({
      _id: disputeNoPayId,
      orderStatus: "CANCELLED",
      status: "RESOLVED_REFUND",
    });

    await t.run(async (ctx) => {
      const order = await ctx.db.get("orders", graphWithoutPayment.orderId);
      const task = await ctx.db.get("tasks", graphWithoutPayment.taskId);
      const settlement = await ctx.db.get(
        "settlementRecords",
        graphWithoutPayment.settlementId,
      );
      const refunds = await ctx.db
        .query("refunds")
        .withIndex("by_order_id", (q) =>
          q.eq("orderId", graphWithoutPayment.orderId),
        )
        .take(10);

      expect(order?.status).toBe("CANCELLED");
      expect(task?.status).toBe("CANCELLED");
      expect(settlement?.status).toBe("CANCELLED");
      expect(refunds).toHaveLength(0);
    });

    const missingDisputeId = await t.run(async (ctx) => {
      const tempId = await ctx.db.insert("disputes", {
        category: "OTHER",
        description: "临时",
        evidenceStorageIds: [],
        evidenceUrls: [],
        openedBy: graphWithoutPayment.ownerId,
        openedRole: "OWNER",
        orderId: graphWithoutPayment.orderId,
        resolution: "",
        resolvedAt: null,
        resolvedBy: "",
        status: "OPEN",
        taskId: graphWithoutPayment.taskId,
      });

      await ctx.db.delete("disputes", tempId);

      return tempId;
    });

    await expectConvexError(
      asAdmin.mutation(api.marketplace.admin.resolveDispute, {
        action: "RELEASE",
        id: missingDisputeId,
        resolution: "不存在测试",
      }),
      {
        code: "NOT_FOUND",
        message: "争议工单不存在",
      },
    );

    const orphanedDisputeId = await t.run(async (ctx) => {
      const orphanGraphId = await ctx.db.insert("disputes", {
        category: "OTHER",
        description: "孤立工单",
        evidenceStorageIds: [],
        evidenceUrls: [],
        openedBy: graphWithoutPayment.ownerId,
        openedRole: "OWNER",
        orderId: graphWithoutPayment.orderId,
        resolution: "",
        resolvedAt: null,
        resolvedBy: "",
        status: "OPEN",
        taskId: graphWithoutPayment.taskId,
      });

      await ctx.db.delete("orders", graphWithoutPayment.orderId);

      return orphanGraphId;
    });

    await expectConvexError(
      asAdmin.mutation(api.marketplace.admin.resolveDispute, {
        action: "RELEASE",
        id: orphanedDisputeId,
        resolution: "订单已删",
      }),
      {
        code: "NOT_FOUND",
        message: "关联订单或任务不存在",
      },
    );

    const listedWithMissingOrder = await asAdmin.query(
      api.marketplace.admin.listDisputes,
      {
        paginationOpts: { cursor: null, numItems: 10 },
        status: "OPEN",
      },
    );

    expect(listedWithMissingOrder.page[0]).toMatchObject({
      _id: orphanedDisputeId,
      orderAmountFen: 0,
      orderStatus: null,
    });
  });

  test("enforces settlement invariants, dispute blocks, idempotent settlement, and order/task cascade", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-02T08:00:00.000Z"));

    assertSettlementAccountingInvariants({
      baseAmountFen: 10_000,
      ownerFeeFen: 600,
      ownerPayFen: 10_600,
      platformRevenueFen: 2100,
      sitterFeeFen: 1500,
      sitterPayoutFen: 8500,
    });

    const brokenLedgers = [
      {
        baseAmountFen: -100,
        ownerFeeFen: 600,
        ownerPayFen: 500,
        platformRevenueFen: 2100,
        sitterFeeFen: 1500,
        sitterPayoutFen: -1600,
      },
      {
        baseAmountFen: 10_000,
        ownerFeeFen: 600,
        ownerPayFen: 10_700,
        platformRevenueFen: 2100,
        sitterFeeFen: 1500,
        sitterPayoutFen: 8600,
      },
      {
        baseAmountFen: 10_000,
        ownerFeeFen: 600,
        ownerPayFen: 10_600,
        platformRevenueFen: 2100,
        sitterFeeFen: 1500,
        sitterPayoutFen: 8400,
      },
      {
        baseAmountFen: 10_000,
        ownerFeeFen: 600,
        ownerPayFen: 10_600,
        platformRevenueFen: 2200,
        sitterFeeFen: 1500,
        sitterPayoutFen: 8400,
      },
    ];

    for (const broken of brokenLedgers) {
      expect(() => assertSettlementAccountingInvariants(broken)).toThrow(
        ConvexError,
      );
    }

    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);

    const eligibleGraph = await seedOrderGraph(t, {
      orderStatus: "COMPLETED",
      settlementStatus: "ELIGIBLE",
      sitterName: "王宠护师",
      taskStatus: "COMPLETED",
    });
    const failedGraph = await seedOrderGraph(t, {
      orderStatus: "PAID",
      settlementStatus: "FAILED",
      sitterName: "赵同学",
      taskStatus: "BOOKED",
    });
    const disputedGraph = await seedOrderGraph(t, {
      orderStatus: "COMPLETED",
      settlementStatus: "ELIGIBLE",
      taskStatus: "COMPLETED",
    });
    const onHoldGraph = await seedOrderGraph(t, {
      orderStatus: "DISPUTED",
      settlementStatus: "ON_HOLD",
      taskStatus: "DISPUTED",
    });
    const brokenAccountingGraph = await seedOrderGraph(t, {
      orderStatus: "COMPLETED",
      settlementStatus: "ELIGIBLE",
      taskStatus: "COMPLETED",
    });

    await t.run(async (ctx) => {
      await ctx.db.insert("disputes", {
        category: "SERVICE_ISSUE",
        description: "争议处理中",
        evidenceStorageIds: [],
        evidenceUrls: [],
        openedBy: disputedGraph.ownerId,
        openedRole: "OWNER",
        orderId: disputedGraph.orderId,
        resolution: "",
        resolvedAt: null,
        resolvedBy: "",
        status: "OPEN",
        taskId: disputedGraph.taskId,
      });

      await ctx.db.patch(
        "settlementRecords",
        brokenAccountingGraph.settlementId,
        {
          sitterPayoutFen: 9999,
        },
      );

      expect(await hasOpenDisputeForOrder(ctx, disputedGraph.orderId)).toBe(
        true,
      );
      expect(await hasOpenDisputeForOrder(ctx, eligibleGraph.orderId)).toBe(
        false,
      );
    });

    const allList = await asAdmin.query(api.marketplace.admin.listSettlements, {
      paginationOpts: { cursor: null, numItems: 10 },
    });

    expect(allList.page).toHaveLength(5);

    const eligibleList = await asAdmin.query(
      api.marketplace.admin.listSettlements,
      {
        paginationOpts: { cursor: null, numItems: 10 },
        status: "ELIGIBLE",
      },
    );

    const disputedItem = eligibleList.page.find(
      (item) => item._id === disputedGraph.settlementId,
    );

    expect(disputedItem?.hasOpenDispute).toBe(true);

    await expectConvexError(
      asAdmin.mutation(api.marketplace.admin.settleRecord, {
        id: eligibleGraph.settlementId,
        note: "长".repeat(201),
      }),
      {
        code: "VALIDATION_ERROR",
        message: "备注请控制在 200 字以内",
      },
    );

    await expectConvexError(
      asAdmin.mutation(api.marketplace.admin.settleRecord, {
        id: onHoldGraph.settlementId,
      }),
      {
        code: "CONFLICT",
      },
    );

    await expectConvexError(
      asAdmin.mutation(api.marketplace.admin.settleRecord, {
        id: disputedGraph.settlementId,
      }),
      {
        code: "CONFLICT",
        message: "订单存在未结案争议，无法放款结算",
      },
    );

    await expectConvexError(
      asAdmin.mutation(api.marketplace.admin.settleRecord, {
        id: brokenAccountingGraph.settlementId,
      }),
      {
        code: "CONFLICT",
        message: "结算账务守恒校验失败",
      },
    );

    const settled = await asAdmin.mutation(api.marketplace.admin.settleRecord, {
      channelOrderId: "  wx_batch_001  ",
      id: eligibleGraph.settlementId,
      note: "  周二批结完成  ",
    });

    expect(settled).toMatchObject({
      _id: eligibleGraph.settlementId,
      channel: "MANUAL_LEDGER",
      channelOrderId: "wx_batch_001",
      hasOpenDispute: false,
      lastError: "",
      orderStatus: "SETTLED",
      sitterName: "王宠护师",
      status: "SETTLED",
    });
    expect(settled.settledAt).not.toBeNull();

    await t.run(async (ctx) => {
      const order = await ctx.db.get("orders", eligibleGraph.orderId);
      const task = await ctx.db.get("tasks", eligibleGraph.taskId);

      expect(order?.status).toBe("SETTLED");
      expect(task?.status).toBe("SETTLED");
    });

    vi.advanceTimersByTime(60_000);

    const idempotent = await asAdmin.mutation(
      api.marketplace.admin.settleRecord,
      {
        channelOrderId: "wx_should_ignore",
        id: eligibleGraph.settlementId,
        note: "重复点击",
      },
    );

    expect(idempotent.channelOrderId).toBe("wx_batch_001");
    expect(idempotent.settledAt).toBe(settled.settledAt);

    await expectConvexError(
      asAdmin.mutation(api.marketplace.admin.settleRecord, {
        id: failedGraph.settlementId,
      }),
      {
        code: "CONFLICT",
        message: "仅已完成验收的订单可手动放款结算",
      },
    );

    await t.run(async (ctx) => {
      await ctx.db.patch("orders", failedGraph.orderId, {
        status: "COMPLETED",
      });
      await ctx.db.patch("tasks", failedGraph.taskId, {
        status: "COMPLETED",
      });
    });

    const settledFromFailed = await asAdmin.mutation(
      api.marketplace.admin.settleRecord,
      {
        id: failedGraph.settlementId,
      },
    );

    expect(settledFromFailed).toMatchObject({
      channel: "MANUAL_LEDGER",
      channelOrderId: `manual_${failedGraph.settlementId}`,
      lastError: "",
      orderStatus: "SETTLED",
      status: "SETTLED",
    });

    const missingSettlementId = await t.run(async (ctx) => {
      await ctx.db.delete("settlementRecords", onHoldGraph.settlementId);

      return onHoldGraph.settlementId;
    });

    await expectConvexError(
      asAdmin.mutation(api.marketplace.admin.settleRecord, {
        id: missingSettlementId,
      }),
      {
        code: "NOT_FOUND",
        message: "结算单不存在",
      },
    );

    const audits = await t.run(
      async (ctx) =>
        await ctx.db
          .query("adminAuditLogs")
          .withIndex("by_action", (q) => q.eq("action", "SETTLEMENT_COMPLETED"))
          .take(10),
    );

    expect(audits).toHaveLength(2);
    expect(audits[0]).toMatchObject({
      action: "SETTLEMENT_COMPLETED",
      actor: "admin",
      detail: "周二批结完成",
      resourceId: eligibleGraph.settlementId,
      resourceType: "settlement",
    });
  });

  test("processes withdrawal APPROVE cascade and REJECT settlement unlock", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-03T10:00:00.000Z"));

    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);

    const approveGraph = await seedOrderGraph(t, {
      orderStatus: "COMPLETED",
      settlementStatus: "PROCESSING",
      sitterName: "周同学",
      taskStatus: "COMPLETED",
    });
    const unrelatedGraph = await seedOrderGraph(t, {
      orderStatus: "COMPLETED",
      settlementStatus: "PROCESSING",
      sitterName: "吴同学",
      taskStatus: "COMPLETED",
    });
    const rejectGraph = await seedOrderGraph(t, {
      orderStatus: "COMPLETED",
      settlementStatus: "PROCESSING",
      sitterName: "郑同学",
      taskStatus: "COMPLETED",
    });
    const approveDefaultGraph = await seedOrderGraph(t, {
      orderStatus: "PAID",
      settlementStatus: "PROCESSING",
      sitterName: "孙同学",
      taskStatus: "BOOKED",
    });

    const { approveDefaultId, approveId, rejectId } = await t.run(
      async (ctx) => {
        const wdApprove = await ctx.db.insert("withdrawalRequests", {
          amountFen: 8500,
          channel: "WECHAT_CHANGE",
          channelOrderId: "",
          feeFen: 0,
          netAmountFen: 8500,
          note: "原申请备注",
          processedAt: null,
          settlementIds: [approveGraph.settlementId],
          sitterId: approveGraph.sitterId,
          status: "PENDING",
          updatedAt: Date.now(),
        });

        await ctx.db.patch("settlementRecords", approveGraph.settlementId, {
          withdrawalId: wdApprove,
        });

        const wdApproveDefault = await ctx.db.insert("withdrawalRequests", {
          amountFen: 8500,
          channel: "WECHAT_CHANGE",
          channelOrderId: "",
          feeFen: 0,
          netAmountFen: 8500,
          note: "默认保留备注",
          processedAt: null,
          settlementIds: [approveDefaultGraph.settlementId],
          sitterId: approveDefaultGraph.sitterId,
          status: "PENDING",
          updatedAt: Date.now(),
        });

        await ctx.db.patch(
          "settlementRecords",
          approveDefaultGraph.settlementId,
          {
            withdrawalId: wdApproveDefault,
          },
        );

        const wdReject = await ctx.db.insert("withdrawalRequests", {
          amountFen: 8500,
          channel: "WECHAT_CHANGE",
          channelOrderId: "",
          feeFen: 0,
          netAmountFen: 8500,
          note: "",
          processedAt: null,
          settlementIds: [rejectGraph.settlementId],
          sitterId: rejectGraph.sitterId,
          status: "PENDING",
          updatedAt: Date.now(),
        });

        await ctx.db.patch("settlementRecords", rejectGraph.settlementId, {
          withdrawalId: wdReject,
        });

        await ctx.db.insert("settlementRecords", {
          baseAmountFen: 5000,
          channel: "WECHAT_CHANGE",
          channelOrderId: "",
          earlyBirdApplied: false,
          eligibleAt: Date.now(),
          holdReason: "",
          lastError: "",
          orderId: rejectGraph.orderId,
          outOrderNo: "zooS_already_cancelled",
          ownerFeeFen: 300,
          ownerPayFen: 5300,
          platformRevenueFen: 1050,
          settledAt: null,
          sitterFeeFen: 750,
          sitterId: rejectGraph.sitterId,
          sitterPayoutFen: 4250,
          status: "CANCELLED",
          taskId: rejectGraph.taskId,
          updatedAt: Date.now(),
          withdrawalId: wdReject,
        });

        return {
          approveDefaultId: wdApproveDefault,
          approveId: wdApprove,
          rejectId: wdReject,
        };
      },
    );

    const allWithdrawals = await asAdmin.query(
      api.marketplace.admin.listWithdrawals,
      {
        paginationOpts: { cursor: null, numItems: 10 },
      },
    );

    expect(allWithdrawals.page).toHaveLength(3);

    const pendingOnly = await asAdmin.query(
      api.marketplace.admin.listWithdrawals,
      {
        paginationOpts: { cursor: null, numItems: 10 },
        status: "PENDING",
      },
    );

    expect(pendingOnly.page).toHaveLength(3);

    await expectConvexError(
      asAdmin.action(api.marketplace.admin.approveWithdrawal, {
        id: approveId,
      }),
      {
        code: "PAYMENT_NOT_CONFIGURED",
        message: "微信支付尚未配置，无法发起商家转账",
      },
    );

    vi.stubEnv("IS_TEST", "true");

    await expectConvexError(
      asAdmin.action(api.marketplace.admin.approveWithdrawal, {
        id: approveId,
        note: "注".repeat(201),
      }),
      {
        code: "VALIDATION_ERROR",
        message: "备注请控制在 200 字以内",
      },
    );

    const approved = await asAdmin.action(
      api.marketplace.admin.approveWithdrawal,
      {
        id: approveId,
        note: "  已打款至微信零钱  ",
      },
    );

    expect(approved).toMatchObject({
      _id: approveId,
      note: "已打款至微信零钱",
      settlementCount: 1,
      sitterName: "周同学",
      status: "PAID",
      transferState: "SUCCESS",
    });
    expect(approved.outBillNo).toMatch(/^W[A-Za-z0-9]+$/);
    expect(approved.channelOrderId).toBe(
      `wx_transfer_test_${approved.outBillNo}`,
    );
    expect(approved.processedAt).not.toBeNull();

    await t.run(async (ctx) => {
      const settledRec = await ctx.db.get(
        "settlementRecords",
        approveGraph.settlementId,
      );
      const unrelatedRec = await ctx.db.get(
        "settlementRecords",
        unrelatedGraph.settlementId,
      );
      const order = await ctx.db.get("orders", approveGraph.orderId);
      const task = await ctx.db.get("tasks", approveGraph.taskId);

      expect(settledRec).toMatchObject({
        channelOrderId: approved.channelOrderId,
        status: "SETTLED",
      });
      expect(settledRec?.settledAt).not.toBeNull();
      expect(unrelatedRec?.status).toBe("PROCESSING");
      expect(order?.status).toBe("SETTLED");
      expect(task?.status).toBe("SETTLED");
    });

    const approvedDefault = await asAdmin.action(
      api.marketplace.admin.approveWithdrawal,
      {
        id: approveDefaultId,
      },
    );

    expect(approvedDefault).toMatchObject({
      note: "默认保留备注",
      status: "PAID",
    });
    expect(approvedDefault.channelOrderId).toBe(
      `wx_transfer_test_${approvedDefault.outBillNo}`,
    );

    await expectConvexError(
      asAdmin.mutation(api.marketplace.admin.rejectWithdrawal, {
        id: approveId,
      }),
      {
        code: "CONFLICT",
        message: "该提现申请已处理：PAID",
      },
    );

    const rejected = await asAdmin.mutation(
      api.marketplace.admin.rejectWithdrawal,
      {
        id: rejectId,
      },
    );

    expect(rejected).toMatchObject({
      _id: rejectId,
      note: "审核未通过，金额已退回可提现余额",
      settlementCount: 1,
      sitterName: "郑同学",
      status: "REJECTED",
    });

    await t.run(async (ctx) => {
      const unlocked = await ctx.db.get(
        "settlementRecords",
        rejectGraph.settlementId,
      );

      expect(unlocked).toMatchObject({
        status: "ELIGIBLE",
        withdrawalId: null,
      });
    });

    const customRejectId = await t.run(async (ctx) => {
      return await ctx.db.insert("withdrawalRequests", {
        amountFen: 5000,
        channel: "WECHAT_CHANGE",
        channelOrderId: "",
        feeFen: 0,
        netAmountFen: 5000,
        note: "",
        processedAt: null,
        settlementIds: [],
        sitterId: rejectGraph.sitterId,
        status: "PENDING",
        updatedAt: Date.now(),
      });
    });

    const customRejected = await asAdmin.mutation(
      api.marketplace.admin.rejectWithdrawal,
      {
        id: customRejectId,
        note: "实名信息待复核",
      },
    );

    expect(customRejected.note).toBe("实名信息待复核");

    const missingWithdrawalId = await t.run(async (ctx) => {
      await ctx.db.delete("withdrawalRequests", customRejectId);

      return customRejectId;
    });

    await expectConvexError(
      asAdmin.action(api.marketplace.admin.approveWithdrawal, {
        id: missingWithdrawalId,
      }),
      {
        code: "NOT_FOUND",
        message: "提现申请不存在",
      },
    );

    const [approveAudits, rejectAudits] = await t.run(async (ctx) => {
      const approvedLogs = await ctx.db
        .query("adminAuditLogs")
        .withIndex("by_action", (q) => q.eq("action", "WITHDRAWAL_APPROVE"))
        .take(10);
      const rejectedLogs = await ctx.db
        .query("adminAuditLogs")
        .withIndex("by_action", (q) => q.eq("action", "WITHDRAWAL_REJECT"))
        .take(10);

      return [approvedLogs, rejectedLogs];
    });

    expect(approveAudits).toHaveLength(2);
    expect(rejectAudits).toHaveLength(2);
    expect(rejectAudits[0]).toMatchObject({
      action: "WITHDRAWAL_REJECT",
      actor: "admin",
      detail: "审核未通过，金额已退回可提现余额",
      resourceId: rejectId,
      resourceType: "withdrawal",
    });
  });

  test("blocks withdrawal APPROVE when linked settlement is non-PROCESSING, wrong sitter, or has an open dispute", async () => {
    vi.stubEnv("IS_TEST", "true");
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);

    const notProcessingGraph = await seedOrderGraph(t, {
      orderStatus: "COMPLETED",
      settlementStatus: "ELIGIBLE",
      taskStatus: "COMPLETED",
    });
    const wrongSitterGraph = await seedOrderGraph(t, {
      orderStatus: "COMPLETED",
      settlementStatus: "PROCESSING",
      taskStatus: "COMPLETED",
    });
    const openDisputeGraph = await seedOrderGraph(t, {
      orderStatus: "COMPLETED",
      settlementStatus: "PROCESSING",
      taskStatus: "COMPLETED",
    });

    const {
      disputeWithdrawalId,
      notProcessingWithdrawalId,
      wrongSitterWithdrawalId,
    } = await t.run(async (ctx) => {
      const now = Date.now();
      const w1 = await ctx.db.insert("withdrawalRequests", {
        amountFen: 8500,
        channel: "WECHAT_CHANGE",
        channelOrderId: "",
        feeFen: 0,
        netAmountFen: 8500,
        note: "",
        processedAt: null,
        settlementIds: [notProcessingGraph.settlementId],
        sitterId: notProcessingGraph.sitterId,
        status: "PENDING",
        updatedAt: now,
      });
      await ctx.db.patch("settlementRecords", notProcessingGraph.settlementId, {
        withdrawalId: w1,
      });

      const w2 = await ctx.db.insert("withdrawalRequests", {
        amountFen: 8500,
        channel: "WECHAT_CHANGE",
        channelOrderId: "",
        feeFen: 0,
        netAmountFen: 8500,
        note: "",
        processedAt: null,
        settlementIds: [wrongSitterGraph.settlementId],
        sitterId: notProcessingGraph.sitterId,
        status: "PENDING",
        updatedAt: now,
      });
      await ctx.db.patch("settlementRecords", wrongSitterGraph.settlementId, {
        withdrawalId: w2,
      });

      const w3 = await ctx.db.insert("withdrawalRequests", {
        amountFen: 8500,
        channel: "WECHAT_CHANGE",
        channelOrderId: "",
        feeFen: 0,
        netAmountFen: 8500,
        note: "",
        processedAt: null,
        settlementIds: [openDisputeGraph.settlementId],
        sitterId: openDisputeGraph.sitterId,
        status: "PENDING",
        updatedAt: now,
      });
      await ctx.db.patch("settlementRecords", openDisputeGraph.settlementId, {
        withdrawalId: w3,
      });
      await ctx.db.insert("disputes", {
        category: "SERVICE_ISSUE",
        description: "提现前存在未结案争议",
        evidenceStorageIds: [],
        evidenceUrls: [],
        openedBy: openDisputeGraph.ownerId,
        openedRole: "OWNER",
        orderId: openDisputeGraph.orderId,
        resolution: "",
        resolvedAt: null,
        resolvedBy: "",
        status: "OPEN",
        taskId: openDisputeGraph.taskId,
      });

      return {
        disputeWithdrawalId: w3,
        notProcessingWithdrawalId: w1,
        wrongSitterWithdrawalId: w2,
      };
    });

    await expectConvexError(
      asAdmin.action(api.marketplace.admin.approveWithdrawal, {
        id: notProcessingWithdrawalId,
      }),
      {
        code: "CONFLICT",
        message: "关联结算单状态异常，无法通过提现",
      },
    );

    await expectConvexError(
      asAdmin.action(api.marketplace.admin.approveWithdrawal, {
        id: wrongSitterWithdrawalId,
      }),
      {
        code: "CONFLICT",
        message: "关联结算单状态异常，无法通过提现",
      },
    );

    await expectConvexError(
      asAdmin.action(api.marketplace.admin.approveWithdrawal, {
        id: disputeWithdrawalId,
      }),
      {
        code: "CONFLICT",
        message: "关联订单存在未结案争议，无法放款",
      },
    );

    const detachedGraph = await seedOrderGraph(t, {
      orderStatus: "COMPLETED",
      settlementStatus: "PROCESSING",
      taskStatus: "COMPLETED",
    });
    const duplicateGraph = await seedOrderGraph(t, {
      orderStatus: "COMPLETED",
      settlementStatus: "PROCESSING",
      taskStatus: "COMPLETED",
    });
    const sumMismatchGraph = await seedOrderGraph(t, {
      orderStatus: "COMPLETED",
      settlementStatus: "PROCESSING",
      taskStatus: "COMPLETED",
    });
    const netMismatchGraph = await seedOrderGraph(t, {
      orderStatus: "COMPLETED",
      settlementStatus: "PROCESSING",
      taskStatus: "COMPLETED",
    });

    const conservationIds = await t.run(async (ctx) => {
      const now = Date.now();
      const emptyWdId = await ctx.db.insert("withdrawalRequests", {
        amountFen: 8500,
        channel: "WECHAT_CHANGE",
        channelOrderId: "",
        feeFen: 0,
        netAmountFen: 8500,
        note: "",
        processedAt: null,
        settlementIds: [],
        sitterId: detachedGraph.sitterId,
        status: "PENDING",
        updatedAt: now,
      });

      const detachedWdId = await ctx.db.insert("withdrawalRequests", {
        amountFen: 8500,
        channel: "WECHAT_CHANGE",
        channelOrderId: "",
        feeFen: 0,
        netAmountFen: 8500,
        note: "",
        processedAt: null,
        settlementIds: [detachedGraph.settlementId],
        sitterId: detachedGraph.sitterId,
        status: "PENDING",
        updatedAt: now,
      });

      const dupWdId = await ctx.db.insert("withdrawalRequests", {
        amountFen: 17_000,
        channel: "WECHAT_CHANGE",
        channelOrderId: "",
        feeFen: 0,
        netAmountFen: 17_000,
        note: "",
        processedAt: null,
        settlementIds: [
          duplicateGraph.settlementId,
          duplicateGraph.settlementId,
        ],
        sitterId: duplicateGraph.sitterId,
        status: "PENDING",
        updatedAt: now,
      });
      await ctx.db.patch("settlementRecords", duplicateGraph.settlementId, {
        withdrawalId: dupWdId,
      });

      const sumMismatchWdId = await ctx.db.insert("withdrawalRequests", {
        amountFen: 9000,
        channel: "WECHAT_CHANGE",
        channelOrderId: "",
        feeFen: 0,
        netAmountFen: 9000,
        note: "",
        processedAt: null,
        settlementIds: [sumMismatchGraph.settlementId],
        sitterId: sumMismatchGraph.sitterId,
        status: "PENDING",
        updatedAt: now,
      });
      await ctx.db.patch("settlementRecords", sumMismatchGraph.settlementId, {
        withdrawalId: sumMismatchWdId,
      });

      const netMismatchWdId = await ctx.db.insert("withdrawalRequests", {
        amountFen: 8500,
        channel: "WECHAT_CHANGE",
        channelOrderId: "",
        feeFen: 100,
        netAmountFen: 8500,
        note: "",
        processedAt: null,
        settlementIds: [netMismatchGraph.settlementId],
        sitterId: netMismatchGraph.sitterId,
        status: "PENDING",
        updatedAt: now,
      });
      await ctx.db.patch("settlementRecords", netMismatchGraph.settlementId, {
        withdrawalId: netMismatchWdId,
      });

      return {
        detachedWdId,
        dupWdId,
        emptyWdId,
        netMismatchWdId,
        sumMismatchWdId,
      };
    });

    await expectConvexError(
      asAdmin.action(api.marketplace.admin.approveWithdrawal, {
        id: conservationIds.emptyWdId,
      }),
      {
        code: "CONFLICT",
        message: "提现申请未关联有效结算单，无法通过提现",
      },
    );
    await expectConvexError(
      asAdmin.action(api.marketplace.admin.approveWithdrawal, {
        id: conservationIds.detachedWdId,
      }),
      {
        code: "CONFLICT",
        message: "关联结算单状态异常，无法通过提现",
      },
    );
    await expectConvexError(
      asAdmin.action(api.marketplace.admin.approveWithdrawal, {
        id: conservationIds.dupWdId,
      }),
      {
        code: "CONFLICT",
        message: "关联结算单存在重复记录，无法通过提现",
      },
    );
    await expectConvexError(
      asAdmin.action(api.marketplace.admin.approveWithdrawal, {
        id: conservationIds.sumMismatchWdId,
      }),
      {
        code: "CONFLICT",
        message: "提现金额与关联结算单金额守恒校验失败",
      },
    );
    await expectConvexError(
      asAdmin.action(api.marketplace.admin.approveWithdrawal, {
        id: conservationIds.netMismatchWdId,
      }),
      {
        code: "CONFLICT",
        message: "提现金额与关联结算单金额守恒校验失败",
      },
    );
  });

  test("handles missing optional hydration targets, deleted storage URLs, and UNDER_REVIEW dispute checks", async () => {
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);

    const insertedDefaultActive = await asAdmin.mutation(
      api.marketplace.admin.upsertFeeRule,
      {
        earlyBirdQuota: 10,
        ownerFeeBps: 600,
        ownerFeeCapFen: 2500,
        ownerFeeMinFen: 0,
        repeatTier2MinOrders: 1,
        repeatTier2OwnerFeeBps: 500,
        repeatTier2SitterFeeBps: 1000,
        repeatTier3MinOrders: 3,
        repeatTier3OwnerFeeBps: 400,
        repeatTier3OwnerFeeCapFen: 990,
        repeatTier3SitterFeeBps: 800,
        serviceCategory: "FEEDING",
        sitterFeeBps: 1500,
      },
    );

    expect(insertedDefaultActive.active).toBe(true);

    const graph = await seedOrderGraph(t, {
      orderStatus: "COMPLETED",
      settlementStatus: "ELIGIBLE",
      taskStatus: "COMPLETED",
    });

    await t.run(async (ctx) => {
      const deletedStorageId = await ctx.storage.store(
        new Blob(["gone"], { type: "text/plain" }),
      );

      await ctx.storage.delete(deletedStorageId);

      await ctx.db.insert("disputes", {
        category: "OTHER",
        description: "已结案争议",
        evidenceStorageIds: [deletedStorageId],
        evidenceUrls: [],
        openedBy: graph.ownerId,
        openedRole: "OWNER",
        orderId: graph.orderId,
        resolution: "已解决",
        resolvedAt: Date.now(),
        resolvedBy: "admin",
        status: "RESOLVED_RELEASE",
        taskId: graph.taskId,
      });

      expect(await hasOpenDisputeForOrder(ctx, graph.orderId)).toBe(false);

      await ctx.db.insert("disputes", {
        category: "OTHER",
        description: "审核中争议",
        evidenceStorageIds: [],
        evidenceUrls: [],
        openedBy: graph.ownerId,
        openedRole: "OWNER",
        orderId: graph.orderId,
        resolution: "",
        resolvedAt: null,
        resolvedBy: "",
        status: "UNDER_REVIEW",
        taskId: graph.taskId,
      });

      expect(await hasOpenDisputeForOrder(ctx, graph.orderId)).toBe(true);

      await ctx.db.insert("withdrawalRequests", {
        amountFen: 8500,
        channel: "WECHAT_CHANGE",
        channelOrderId: "",
        feeFen: 0,
        netAmountFen: 8500,
        note: "",
        processedAt: null,
        settlementIds: [graph.settlementId],
        sitterId: graph.sitterId,
        status: "PENDING",
        updatedAt: Date.now(),
      });

      await ctx.db.delete("users", graph.ownerId);
      await ctx.db.delete("users", graph.sitterId);
      await ctx.db.delete("orders", graph.orderId);
    });

    const disputes = await asAdmin.query(api.marketplace.admin.listDisputes, {
      paginationOpts: { cursor: null, numItems: 10 },
    });

    expect(disputes.page).toHaveLength(2);
    expect(disputes.page[0]?.openerName).toBe("");
    expect(disputes.page[1]?.resolvedEvidenceUrls).toEqual([]);

    const settlements = await asAdmin.query(
      api.marketplace.admin.listSettlements,
      {
        paginationOpts: { cursor: null, numItems: 10 },
      },
    );

    expect(settlements.page[0]).toMatchObject({
      hasOpenDispute: true,
      orderStatus: null,
      sitterName: "",
    });

    const withdrawals = await asAdmin.query(
      api.marketplace.admin.listWithdrawals,
      {
        paginationOpts: { cursor: null, numItems: 10 },
      },
    );

    expect(withdrawals.page[0]?.sitterName).toBe("");
  });

  test("enforces fee rule cross-field invariants, dispute RELEASE/REFUND accounting & slot release, settleRecord guards, and empty batch hydration", async () => {
    vi.stubEnv("IS_TEST", "true");
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);

    const emptyDisputes = await asAdmin.query(
      api.marketplace.admin.listDisputes,
      { paginationOpts: { cursor: null, numItems: 10 } },
    );
    const emptySettlements = await asAdmin.query(
      api.marketplace.admin.listSettlements,
      { paginationOpts: { cursor: null, numItems: 10 } },
    );
    const emptyWithdrawals = await asAdmin.query(
      api.marketplace.admin.listWithdrawals,
      { paginationOpts: { cursor: null, numItems: 10 } },
    );
    expect(emptyDisputes.page).toEqual([]);
    expect(emptySettlements.page).toEqual([]);
    expect(emptyWithdrawals.page).toEqual([]);

    const crossFieldInvalids = [
      {
        ...DEFAULT_FEE_RULES.FEEDING,
        ownerFeeCapFen: 500,
        ownerFeeMinFen: 600,
      },
      {
        ...DEFAULT_FEE_RULES.FEEDING,
        ownerFeeCapFen: 2500,
        ownerFeeMinFen: 1000,
        repeatTier3OwnerFeeCapFen: 990,
      },
      {
        ...DEFAULT_FEE_RULES.FEEDING,
        repeatTier2MinOrders: 3,
        repeatTier3MinOrders: 3,
      },
    ];

    for (const invalid of crossFieldInvalids) {
      expect(() => validateFeeRuleInput(invalid)).toThrow(ConvexError);
    }

    const freshReleaseGraph = await seedOrderGraph(t, {
      orderConfirmedAt: null,
      orderStatus: "DISPUTED",
      settlementStatus: "ON_HOLD",
      taskStatus: "DISPUTED",
    });
    const freshReleaseDisputeId = await t.run(async (ctx) => {
      await ctx.db.patch("users", freshReleaseGraph.sitterId, {
        doneCount: 4,
        earlyBird: true,
        earlyBirdQuota: 5,
        earlyBirdUsed: 1,
      });
      await ctx.db.patch("settlementRecords", freshReleaseGraph.settlementId, {
        earlyBirdApplied: true,
        eligibleAt: null,
      });

      return await ctx.db.insert("disputes", {
        category: "SERVICE_ISSUE",
        description: "未验收前争议",
        evidenceStorageIds: [],
        evidenceUrls: [],
        openedBy: freshReleaseGraph.ownerId,
        openedRole: "OWNER",
        orderId: freshReleaseGraph.orderId,
        resolution: "",
        resolvedAt: null,
        resolvedBy: "",
        status: "OPEN",
        taskId: freshReleaseGraph.taskId,
      });
    });

    await asAdmin.mutation(api.marketplace.admin.resolveDispute, {
      action: "RELEASE",
      id: freshReleaseDisputeId,
      resolution: "核实完成放款",
    });

    const sitterAfterFirstRelease = await t.run(
      async (ctx) => await ctx.db.get("users", freshReleaseGraph.sitterId),
    );
    expect(sitterAfterFirstRelease?.doneCount).toBe(5);
    expect(sitterAfterFirstRelease?.earlyBirdUsed).toBe(2);

    const alreadyConfirmedDispute = await t.mutation(
      internal.marketplace.ops.openDispute,
      {
        actorId: freshReleaseGraph.ownerId,
        category: "OTHER",
        description: "已验收后二次争议",
        now: Date.now() + 1000,
        orderId: freshReleaseGraph.orderId,
      },
    );

    await asAdmin.mutation(api.marketplace.admin.resolveDispute, {
      action: "RELEASE",
      id: alreadyConfirmedDispute.id,
      resolution: "再次核实放款",
    });

    const sitterAfterSecondRelease = await t.run(
      async (ctx) => await ctx.db.get("users", freshReleaseGraph.sitterId),
    );
    expect(sitterAfterSecondRelease?.doneCount).toBe(5);
    expect(sitterAfterSecondRelease?.earlyBirdUsed).toBe(2);

    const disputeRefundGraph = await seedOrderGraph(t, {
      orderStatus: "DISPUTED",
      settlementStatus: "ON_HOLD",
      taskStatus: "DISPUTED",
      withPayment: true,
    });
    const { disputeRefundId, promotedDisputeId, promotedOrderId } = await t.run(
      async (ctx) => {
        await ctx.db.patch("tasks", disputeRefundGraph.taskId, {
          startAt: Date.now() - 3_600_000,
        });
        await ctx.db.insert("studentSlots", {
          orderId: disputeRefundGraph.orderId,
          slotAt: Date.now() + 3_600_000,
          studentId: disputeRefundGraph.sitterId,
        });
        const dId = await ctx.db.insert("disputes", {
          category: "NO_SHOW",
          description: "未上门退款",
          evidenceStorageIds: [],
          evidenceUrls: [],
          openedBy: disputeRefundGraph.ownerId,
          openedRole: "OWNER",
          orderId: disputeRefundGraph.orderId,
          resolution: "",
          resolvedAt: null,
          resolvedBy: "",
          status: "OPEN",
          taskId: disputeRefundGraph.taskId,
        });

        const promoTaskId = await ctx.db.insert(
          "tasks",
          makeTaskDoc(disputeRefundGraph.ownerId, {
            startAt: Date.now() - 3_600_000,
            status: "DISPUTED",
          }),
        );
        const promoOrderId = await ctx.db.insert(
          "orders",
          makeOrderDoc(
            promoTaskId,
            disputeRefundGraph.ownerId,
            disputeRefundGraph.sitterId,
            { amountFen: 10_600, status: "DISPUTED" },
          ),
        );
        await ctx.db.patch("tasks", promoTaskId, { orderId: promoOrderId });
        const promoPayId = await ctx.db.insert("payments", {
          amountFen: 10_600,
          lastError: "",
          orderId: promoOrderId,
          outTradeNo: `zoo_promo_${promoOrderId}`,
          paidAt: Date.now() - 7_200_000,
          status: "PAID",
          updatedAt: Date.now() - 7_200_000,
          wechatTransactionId: `wx_promo_${promoOrderId}`,
        });
        await ctx.db.insert("refunds", {
          amountFen: 10_600,
          lastError: "",
          orderId: promoOrderId,
          outRefundNo: `zooR_promo_existing_${promoOrderId}`,
          paymentId: promoPayId,
          reason: "用户先申请退款",
          requestedBy: disputeRefundGraph.ownerId,
          reviewedBy: "",
          source: "USER_REQUEST",
          status: "REQUESTED",
          succeededAt: null,
          totalFen: 10_600,
          updatedAt: Date.now(),
        });
        const pDisputeId = await ctx.db.insert("disputes", {
          category: "NO_SHOW",
          description: "升级已有退款来源",
          evidenceStorageIds: [],
          evidenceUrls: [],
          openedBy: disputeRefundGraph.ownerId,
          openedRole: "OWNER",
          orderId: promoOrderId,
          resolution: "",
          resolvedAt: null,
          resolvedBy: "",
          status: "OPEN",
          taskId: promoTaskId,
        });

        return {
          disputeRefundId: dId,
          promotedDisputeId: pDisputeId,
          promotedOrderId: promoOrderId,
        };
      },
    );

    await asAdmin.mutation(api.marketplace.admin.resolveDispute, {
      action: "REFUND",
      id: disputeRefundId,
      resolution: "确认未上门，全额退款",
    });

    const postDisputeRefund = await t.run(async (ctx) => ({
      refund: await ctx.db
        .query("refunds")
        .withIndex("by_order_id", (q) =>
          q.eq("orderId", disputeRefundGraph.orderId),
        )
        .first(),
      slots: await ctx.db
        .query("studentSlots")
        .withIndex("by_order_id", (q) =>
          q.eq("orderId", disputeRefundGraph.orderId),
        )
        .take(5),
    }));
    expect(postDisputeRefund.slots).toHaveLength(0);
    expect(postDisputeRefund.refund?.source).toBe("DISPUTE_REFUND");

    if (postDisputeRefund.refund !== null) {
      await expectConvexError(
        asAdmin.mutation(api.orders.admin.rejectRefund, {
          id: postDisputeRefund.refund._id,
        }),
        { code: "CONFLICT", message: "争议裁决退款必须原路退款，不能驳回" },
      );

      const started = await asAdmin.action(api.orders.admin.approveRefund, {
        completeImmediately: false,
        id: postDisputeRefund.refund._id,
      });
      expect(started.status).toBe("PROCESSING");

      const failed = await asAdmin.mutation(api.orders.admin.failRefund, {
        errorMessage: "微信临时抖动",
        id: postDisputeRefund.refund._id,
      });
      expect(failed.orderStatus).toBe("REFUNDING");

      const completed = await asAdmin.action(api.orders.admin.approveRefund, {
        id: postDisputeRefund.refund._id,
      });
      expect(completed.status).toBe("SUCCESS");
      expect(completed.orderStatus).toBe("REFUNDED");
    }

    await asAdmin.mutation(api.marketplace.admin.resolveDispute, {
      action: "REFUND",
      id: promotedDisputeId,
      resolution: "仲裁升级原退款",
    });
    const promotedRefund = await t.run(
      async (ctx) =>
        await ctx.db
          .query("refunds")
          .withIndex("by_order_id", (q) => q.eq("orderId", promotedOrderId))
          .first(),
    );
    expect(promotedRefund?.source).toBe("DISPUTE_REFUND");

    const linkedGraph = await seedOrderGraph(t, {
      orderStatus: "COMPLETED",
      settlementStatus: "ELIGIBLE",
      taskStatus: "COMPLETED",
      withPayment: true,
    });
    const activeRefundGraph = await seedOrderGraph(t, {
      orderStatus: "COMPLETED",
      settlementStatus: "ELIGIBLE",
      taskStatus: "COMPLETED",
      withPayment: true,
    });
    await t.run(async (ctx) => {
      const wdId = await ctx.db.insert("withdrawalRequests", {
        amountFen: 8500,
        channel: "WECHAT_CHANGE",
        channelOrderId: "",
        feeFen: 0,
        netAmountFen: 8500,
        note: "",
        processedAt: null,
        settlementIds: [linkedGraph.settlementId],
        sitterId: linkedGraph.sitterId,
        status: "PENDING",
        updatedAt: Date.now(),
      });
      await ctx.db.patch("settlementRecords", linkedGraph.settlementId, {
        withdrawalId: wdId,
      });

      if (activeRefundGraph.paymentId !== null) {
        await ctx.db.insert("refunds", {
          amountFen: 10_600,
          lastError: "",
          orderId: activeRefundGraph.orderId,
          outRefundNo: `zooR_block_settle_${activeRefundGraph.orderId}`,
          paymentId: activeRefundGraph.paymentId,
          reason: "退款中",
          requestedBy: activeRefundGraph.ownerId,
          reviewedBy: "",
          status: "REQUESTED",
          succeededAt: null,
          totalFen: 10_600,
          updatedAt: Date.now(),
        });
      }
    });

    await expectConvexError(
      asAdmin.mutation(api.marketplace.admin.settleRecord, {
        id: linkedGraph.settlementId,
      }),
      { code: "CONFLICT", message: "该结算单已关联提现申请，无法手动放款结算" },
    );
    await expectConvexError(
      asAdmin.mutation(api.marketplace.admin.settleRecord, {
        id: activeRefundGraph.settlementId,
      }),
      { code: "CONFLICT", message: "订单存在处理中或已完成退款，无法放款结算" },
    );

    const unpaidPayGraph = await seedOrderGraph(t, {
      orderStatus: "DISPUTED",
      settlementStatus: "ON_HOLD",
      taskStatus: "DISPUTED",
      withPayment: false,
    });
    const unpaidDisputeId = await t.run(async (ctx) => {
      await ctx.db.insert("payments", {
        amountFen: 10_600,
        lastError: "closed",
        orderId: unpaidPayGraph.orderId,
        outTradeNo: `zoo_unpaid_${unpaidPayGraph.orderId}`,
        paidAt: null,
        status: "CLOSED",
        updatedAt: Date.now(),
        wechatTransactionId: "",
      });

      return await ctx.db.insert("disputes", {
        category: "OTHER",
        description: "仅有已关闭支付单的争议",
        evidenceStorageIds: [],
        evidenceUrls: [],
        openedBy: unpaidPayGraph.ownerId,
        openedRole: "OWNER",
        orderId: unpaidPayGraph.orderId,
        resolution: "",
        resolvedAt: null,
        resolvedBy: "",
        status: "OPEN",
        taskId: unpaidPayGraph.taskId,
      });
    });

    const resolvedUnpaid = await asAdmin.mutation(
      api.marketplace.admin.resolveDispute,
      {
        action: "REFUND",
        id: unpaidDisputeId,
        resolution: "未实际扣款无需退款单",
      },
    );
    expect(resolvedUnpaid.orderStatus).toBe("CANCELLED");

    const unpaidState = await t.run(async (ctx) => ({
      order: await ctx.db.get("orders", unpaidPayGraph.orderId),
      refunds: await ctx.db
        .query("refunds")
        .withIndex("by_order_id", (q) =>
          q.eq("orderId", unpaidPayGraph.orderId),
        )
        .take(5),
      task: await ctx.db.get("tasks", unpaidPayGraph.taskId),
    }));
    expect(unpaidState.order?.status).toBe("CANCELLED");
    expect(unpaidState.task?.status).toBe("CANCELLED");
    expect(unpaidState.refunds).toHaveLength(0);
  });
});
