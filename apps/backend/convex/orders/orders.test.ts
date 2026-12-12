import { ConvexError } from "convex/values";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { Id } from "../_generated/dataModel";
import type { TestConvexInstance } from "../test.setup";

import { api, internal } from "../_generated/api";
import { createTestConvex, signUpTestAdmin } from "../test.setup";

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

const insertUser = async (
  t: TestConvexInstance,
  overrides: {
    name: string;
    openId: string;
  },
): Promise<Id<"users">> => {
  return await t.run(async (ctx) => {
    return await ctx.db.insert("users", {
      acceptedCategories: ["FEEDING"],
      accountStatus: "ACTIVE",
      avatarStorageId: null,
      avatarUrl: "",
      disabledAt: null,
      disabledReason: "",
      doneCount: 0,
      earlyBird: false,
      earlyBirdQuota: 10,
      earlyBirdUsed: 0,
      intro: "",
      locationUpdatedAt: null,
      maxDogWeightKg: 10,
      name: overrides.name,
      openId: overrides.openId,
      ownerVerified: true,
      phoneMask: "138****8000",
      rating: 5,
      school: "北京大学",
      serviceLatitude: null,
      serviceLongitude: null,
      serviceRadiusKm: 5,
      studentStatus: "VERIFIED",
      studentVerified: true,
      updatedAt: Date.now(),
      verificationExpiresAt: null,
    });
  });
};

type SeedRefundFixtureOptions = {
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
  paymentStatus?:
    "CLOSED" | "FAILED" | "PAID" | "PAID_LATE" | "PREPARED" | "PREPARING";
  refundStatus?: "FAILED" | "PROCESSING" | "REJECTED" | "REQUESTED" | "SUCCESS";
  startAtOffsetMs?: number;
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
  withPet?: boolean;
};

const seedRefundScenario = async (
  t: TestConvexInstance,
  options: SeedRefundFixtureOptions = {},
) => {
  const now = Date.now();
  const ownerId = await insertUser(t, {
    name: "张女士",
    openId: `owner_${now}_${Math.random()}`,
  });
  const studentId = await insertUser(t, {
    name: "李同学",
    openId: `student_${now}_${Math.random()}`,
  });

  return await t.run(async (ctx) => {
    const petId =
      options.withPet === false
        ? null
        : await ctx.db.insert("pets", {
            age: "2岁",
            breed: "布偶猫",
            name: "咪咪",
            note: "温和",
            ownerId,
            species: "猫",
            updatedAt: now,
          });

    const taskId = await ctx.db.insert("tasks", {
      addressMasked: "朗润园 3 号楼",
      bidDeadlineAt: now + 3_600_000,
      budgetFen: 8000,
      community: "朗润园",
      dogWeightKg: null,
      latitude: 39.99,
      longitude: 116.31,
      mode: "bid",
      note: "每日换水",
      orderId: null,
      ownerId,
      petId,
      petSnapshot: "快照橘猫",
      priceFen: 8000,
      serviceCategory: "FEEDING",
      serviceDate: "2026-12-20",
      startAt: now + (options.startAtOffsetMs ?? 86_400_000),
      status: options.taskStatus ?? "BOOKED",
      timeWindow: "09:00-11:00",
      visitDays: 1,
      walkDurationMin: null,
    });

    const orderId = await ctx.db.insert("orders", {
      amountFen: 8500,
      baseAmountFen: 8000,
      checkInAt: null,
      community: "朗润园",
      completedAt: null,
      confirmedAt: null,
      feeFen: 900,
      ownerFeeFen: 500,
      ownerId,
      paidAt: now,
      petId,
      ratingStars: null,
      serviceCategory: "FEEDING",
      serviceDate: "2026-12-20",
      sitterFeeFen: 400,
      status: options.orderStatus ?? "PAID",
      studentFen: 7600,
      studentId,
      taskId,
      timeWindow: "09:00-11:00",
    });

    await ctx.db.patch("tasks", taskId, { orderId });

    const paymentId = await ctx.db.insert("payments", {
      amountFen: 8500,
      lastError: "",
      orderId,
      outTradeNo: `trade_${orderId}`,
      paidAt: now,
      status: options.paymentStatus ?? "PAID",
      updatedAt: now,
      wechatTransactionId: `wx_${orderId}`,
    });

    const refundId = await ctx.db.insert("refunds", {
      amountFen: 8500,
      lastError: "",
      orderId,
      outRefundNo: `refund_${orderId}`,
      paymentId,
      reason: "行程临时取消",
      requestedBy: ownerId,
      reviewedBy: "",
      status: options.refundStatus ?? "REQUESTED",
      succeededAt: null,
      totalFen: 8500,
      updatedAt: now,
    });

    const slotId1 = await ctx.db.insert("studentSlots", {
      orderId,
      slotAt: now + 86_400_000,
      studentId,
    });
    const slotId2 = await ctx.db.insert("studentSlots", {
      orderId,
      slotAt: now + 90_000_000,
      studentId,
    });

    return {
      orderId,
      ownerId,
      paymentId,
      petId,
      refundId,
      slotIds: [slotId1, slotId2],
      studentId,
      taskId,
    };
  });
};

describe("orders and refunds admin", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("rejects unauthenticated requests across all order and refund admin endpoints", async () => {
    const t = createTestConvex();
    const seeded = await seedRefundScenario(t);

    await expectConvexError(
      t.query(api.orders.admin.listOrders, {
        paginationOpts: { cursor: null, numItems: 10 },
      }),
      { code: "UNAUTHORIZED", message: "请先登录管理后台" },
    );
    await expectConvexError(
      t.query(api.orders.admin.getOrder, { id: seeded.orderId }),
      { code: "UNAUTHORIZED", message: "请先登录管理后台" },
    );
    await expectConvexError(
      t.query(api.orders.admin.listRefunds, {
        paginationOpts: { cursor: null, numItems: 10 },
      }),
      { code: "UNAUTHORIZED", message: "请先登录管理后台" },
    );
    await expectConvexError(
      t.mutation(api.orders.admin.approveRefund, { id: seeded.refundId }),
      { code: "UNAUTHORIZED", message: "请先登录管理后台" },
    );
    await expectConvexError(
      t.mutation(api.orders.admin.completeRefund, { id: seeded.refundId }),
      { code: "UNAUTHORIZED", message: "请先登录管理后台" },
    );
    await expectConvexError(
      t.mutation(api.orders.admin.failRefund, {
        errorMessage: "失败原因",
        id: seeded.refundId,
      }),
      { code: "UNAUTHORIZED", message: "请先登录管理后台" },
    );
    await expectConvexError(
      t.mutation(api.orders.admin.rejectRefund, { id: seeded.refundId }),
      { code: "UNAUTHORIZED", message: "请先登录管理后台" },
    );
  });

  test("lists, filters, paginates, and hydrates orders with fallbacks", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T00:00:01.000Z"));
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);

    const first = await seedRefundScenario(t, {
      orderStatus: "PAID",
      withPet: true,
    });

    vi.setSystemTime(new Date("2026-12-01T00:00:02.000Z"));
    const second = await seedRefundScenario(t, {
      orderStatus: "UNPAID",
      withPet: false,
    });

    await t.run(async (ctx) => {
      await ctx.db.delete("payments", second.paymentId);
    });

    const all = await asAdmin.query(api.orders.admin.listOrders, {
      paginationOpts: { cursor: null, numItems: 10 },
    });
    expect(all.isDone).toBe(true);
    expect(all.page.map((item) => item._id)).toEqual([
      second.orderId,
      first.orderId,
    ]);
    expect(all.page[0]).toMatchObject({
      ownerName: "张女士",
      paymentStatus: null,
      petName: "快照橘猫",
      status: "UNPAID",
      studentName: "李同学",
      taskStatus: "BOOKED",
    });
    expect(all.page[1]).toMatchObject({
      ownerName: "张女士",
      paymentStatus: "PAID",
      petName: "咪咪",
      status: "PAID",
      studentName: "李同学",
      taskStatus: "BOOKED",
    });

    const paidOnly = await asAdmin.query(api.orders.admin.listOrders, {
      paginationOpts: { cursor: null, numItems: 10 },
      status: "PAID",
    });
    expect(paidOnly.page.map((item) => item._id)).toEqual([first.orderId]);

    const page1 = await asAdmin.query(api.orders.admin.listOrders, {
      paginationOpts: { cursor: null, numItems: 1 },
    });
    expect(page1.isDone).toBe(false);
    expect(page1.page.map((item) => item._id)).toEqual([second.orderId]);

    const page2 = await asAdmin.query(api.orders.admin.listOrders, {
      paginationOpts: { cursor: page1.continueCursor, numItems: 1 },
    });
    expect(page2.page.map((item) => item._id)).toEqual([first.orderId]);

    const page3 = await asAdmin.query(api.orders.admin.listOrders, {
      paginationOpts: { cursor: page2.continueCursor, numItems: 1 },
    });
    expect(page3.isDone).toBe(true);
    expect(page3.page).toEqual([]);

    const fetched = await asAdmin.query(api.orders.admin.getOrder, {
      id: first.orderId,
    });
    expect(fetched?._id).toBe(first.orderId);
    expect(fetched?.petName).toBe("咪咪");

    await t.run(async (ctx) => {
      await ctx.db.delete("users", second.ownerId);
      await ctx.db.delete("users", second.studentId);
      await ctx.db.delete("tasks", second.taskId);
    });

    const orphaned = await asAdmin.query(api.orders.admin.getOrder, {
      id: second.orderId,
    });
    expect(orphaned).toMatchObject({
      ownerName: "",
      paymentStatus: null,
      petName: "",
      studentName: "",
      taskStatus: null,
    });

    await t.run(async (ctx) => {
      await ctx.db.delete("orders", second.orderId);
    });
    const missing = await asAdmin.query(api.orders.admin.getOrder, {
      id: second.orderId,
    });
    expect(missing).toBeNull();
  });

  test("lists refunds in FIFO ascending order with status filter and hydration fallbacks", async () => {
    vi.useFakeTimers();
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);

    vi.setSystemTime(new Date("2026-12-01T00:00:01.000Z"));
    const first = await seedRefundScenario(t, { refundStatus: "REQUESTED" });

    vi.setSystemTime(new Date("2026-12-01T00:00:02.000Z"));
    const second = await seedRefundScenario(t, { refundStatus: "FAILED" });

    vi.setSystemTime(new Date("2026-12-01T00:00:03.000Z"));
    const third = await seedRefundScenario(t, { refundStatus: "REQUESTED" });

    const all = await asAdmin.query(api.orders.admin.listRefunds, {
      paginationOpts: { cursor: null, numItems: 10 },
    });
    expect(all.page.map((item) => item._id)).toEqual([
      first.refundId,
      second.refundId,
      third.refundId,
    ]);
    expect(all.page[0]).toMatchObject({
      orderStatus: "PAID",
      paymentStatus: "PAID",
      requesterName: "张女士",
      status: "REQUESTED",
    });

    const requestedOnly = await asAdmin.query(api.orders.admin.listRefunds, {
      paginationOpts: { cursor: null, numItems: 10 },
      status: "REQUESTED",
    });
    expect(requestedOnly.page.map((item) => item._id)).toEqual([
      first.refundId,
      third.refundId,
    ]);

    await t.run(async (ctx) => {
      await ctx.db.delete("users", third.ownerId);
      await ctx.db.delete("orders", third.orderId);
      await ctx.db.delete("payments", third.paymentId);
    });

    const withOrphan = await asAdmin.query(api.orders.admin.listRefunds, {
      paginationOpts: { cursor: null, numItems: 10 },
      status: "REQUESTED",
    });
    expect(withOrphan.page[1]).toMatchObject({
      orderStatus: null,
      paymentStatus: null,
      requesterName: "",
    });
  });

  test("approves refund immediately, releases slots, cancels eligible settlements, and writes audit", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T08:00:00.000Z"));
    const t = createTestConvex();
    const { asAdmin, username } = await signUpTestAdmin(t);

    const target = await seedRefundScenario(t);
    const untouched = await seedRefundScenario(t);

    const settlements = await t.run(async (ctx) => {
      const now = Date.now();
      const createSettlement = async (
        status:
          | "CANCELLED"
          | "ELIGIBLE"
          | "FAILED"
          | "NOT_READY"
          | "ON_HOLD"
          | "PROCESSING"
          | "SETTLED",
      ) => {
        return await ctx.db.insert("settlementRecords", {
          baseAmountFen: 8000,
          channel: "WECHAT_CHANGE",
          channelOrderId: "",
          earlyBirdApplied: false,
          eligibleAt: null,
          holdReason: "",
          lastError: "",
          orderId: target.orderId,
          outOrderNo: `settle_${status}`,
          ownerFeeFen: 500,
          ownerPayFen: 8500,
          platformRevenueFen: 900,
          settledAt: null,
          sitterFeeFen: 400,
          sitterId: target.studentId,
          sitterPayoutFen: 7600,
          status,
          taskId: target.taskId,
          updatedAt: now,
          withdrawalId: null,
        });
      };

      return {
        eligible: await createSettlement("ELIGIBLE"),
        failed: await createSettlement("FAILED"),
        notReady: await createSettlement("NOT_READY"),
        onHold: await createSettlement("ON_HOLD"),
        settled: await createSettlement("SETTLED"),
      };
    });

    const approved = await asAdmin.mutation(api.orders.admin.approveRefund, {
      id: target.refundId,
    });

    expect(approved).toMatchObject({
      _id: target.refundId,
      lastError: "",
      orderStatus: "REFUNDED",
      paymentStatus: "PAID",
      reviewedBy: username,
      status: "SUCCESS",
    });
    expect(approved.succeededAt).not.toBeNull();
    expect(approved.succeededAt).toBeGreaterThanOrEqual(Date.now());

    const postState = await t.run(async (ctx) => {
      const order = await ctx.db.get("orders", target.orderId);
      const task = await ctx.db.get("tasks", target.taskId);
      const targetSlots = await ctx.db
        .query("studentSlots")
        .withIndex("by_order_id", (q) => q.eq("orderId", target.orderId))
        .take(20);
      const untouchedSlots = await ctx.db
        .query("studentSlots")
        .withIndex("by_order_id", (q) => q.eq("orderId", untouched.orderId))
        .take(20);
      const settlementDocs = {
        eligible: await ctx.db.get("settlementRecords", settlements.eligible),
        failed: await ctx.db.get("settlementRecords", settlements.failed),
        notReady: await ctx.db.get("settlementRecords", settlements.notReady),
        onHold: await ctx.db.get("settlementRecords", settlements.onHold),
        settled: await ctx.db.get("settlementRecords", settlements.settled),
      };
      const audits = await ctx.db.query("adminAuditLogs").take(20);

      return {
        audits,
        order,
        settlementDocs,
        targetSlots,
        task,
        untouchedSlots,
      };
    });

    expect(postState.order?.status).toBe("REFUNDED");
    expect(postState.task?.status).toBe("CANCELLED");
    expect(postState.targetSlots).toHaveLength(0);
    expect(postState.untouchedSlots).toHaveLength(2);
    expect(postState.settlementDocs.notReady).toMatchObject({
      holdReason: "订单已退款关闭结算",
      status: "CANCELLED",
    });
    expect(postState.settlementDocs.eligible?.status).toBe("CANCELLED");
    expect(postState.settlementDocs.onHold?.status).toBe("CANCELLED");
    expect(postState.settlementDocs.failed?.status).toBe("CANCELLED");
    expect(postState.settlementDocs.settled?.status).toBe("SETTLED");
    expect(postState.audits).toHaveLength(1);
    expect(postState.audits[0]).toMatchObject({
      action: "REFUND_APPROVED",
      actor: username,
      detail: "人工台账审核通过并完成退款",
      resourceId: target.refundId,
      resourceType: "refund",
    });
  });

  test("supports two-step start, complete, idempotent complete, fail rollback, and retry", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T08:00:00.000Z"));
    const t = createTestConvex();
    const { asAdmin, username } = await signUpTestAdmin(t);

    const scenarioA = await seedRefundScenario(t);

    await expectConvexError(
      asAdmin.mutation(api.orders.admin.completeRefund, {
        id: scenarioA.refundId,
      }),
      { code: "CONFLICT", message: "退款申请尚未进入处理阶段" },
    );
    await expectConvexError(
      asAdmin.mutation(api.orders.admin.failRefund, {
        errorMessage: "未开始",
        id: scenarioA.refundId,
      }),
      { code: "CONFLICT", message: "退款申请尚未进入处理阶段" },
    );

    const started = await asAdmin.mutation(api.orders.admin.approveRefund, {
      completeImmediately: false,
      id: scenarioA.refundId,
    });
    expect(started).toMatchObject({
      orderStatus: "REFUNDING",
      reviewedBy: username,
      status: "PROCESSING",
      succeededAt: null,
    });

    await expectConvexError(
      asAdmin.mutation(api.orders.admin.approveRefund, {
        id: scenarioA.refundId,
      }),
      { code: "CONFLICT", message: "退款申请当前状态不能审核" },
    );

    await expectConvexError(
      asAdmin.mutation(api.orders.admin.failRefund, {
        errorMessage: "   ",
        id: scenarioA.refundId,
      }),
      { code: "VALIDATION_ERROR", message: "请填写退款失败原因（500字以内）" },
    );
    await expectConvexError(
      asAdmin.mutation(api.orders.admin.failRefund, {
        errorMessage: "错".repeat(501),
        id: scenarioA.refundId,
      }),
      { code: "VALIDATION_ERROR", message: "请填写退款失败原因（500字以内）" },
    );

    const failed = await asAdmin.mutation(api.orders.admin.failRefund, {
      errorMessage: "  微信支付通道超时  ",
      id: scenarioA.refundId,
    });
    expect(failed).toMatchObject({
      lastError: "微信支付通道超时",
      orderStatus: "PAID",
      status: "FAILED",
    });

    const taskAfterFail = await t.run(async (ctx) => {
      return await ctx.db.get("tasks", scenarioA.taskId);
    });
    expect(taskAfterFail?.status).toBe("BOOKED");

    const duplicateFail = await asAdmin.mutation(api.orders.admin.failRefund, {
      errorMessage: "重复失败通知",
      id: scenarioA.refundId,
    });
    expect(duplicateFail.status).toBe("FAILED");
    expect(duplicateFail.lastError).toBe("微信支付通道超时");

    const retriedComplete = await asAdmin.mutation(
      api.orders.admin.completeRefund,
      {
        id: scenarioA.refundId,
      },
    );
    expect(retriedComplete).toMatchObject({
      lastError: "",
      orderStatus: "REFUNDED",
      status: "SUCCESS",
    });

    const duplicateComplete = await asAdmin.mutation(
      api.orders.admin.completeRefund,
      {
        id: scenarioA.refundId,
      },
    );
    expect(duplicateComplete.status).toBe("SUCCESS");

    const auditActions = await t.run(async (ctx) => {
      const logs = await ctx.db.query("adminAuditLogs").take(20);
      return logs.map((log) => log.action);
    });
    expect(auditActions).toEqual([
      "REFUND_APPROVED",
      "REFUND_FAILED",
      "REFUND_COMPLETED",
    ]);

    await expectConvexError(
      asAdmin.mutation(api.orders.admin.failRefund, {
        errorMessage: "终态不能失败",
        id: scenarioA.refundId,
      }),
      { code: "CONFLICT", message: "退款已终结，无法标记失败" },
    );
  });

  test("enforces service-started, order/task mismatch, and missing record guards", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T08:00:00.000Z"));
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);

    const startedService = await seedRefundScenario(t, {
      startAtOffsetMs: -1_000,
    });
    await t.run(async (ctx) => {
      await ctx.db.insert("disputes", {
        category: "NO_SHOW",
        description: "仍在处理中",
        evidenceStorageIds: [],
        evidenceUrls: [],
        openedBy: startedService.ownerId,
        openedRole: "OWNER",
        orderId: startedService.orderId,
        resolution: "",
        resolvedAt: null,
        resolvedBy: "",
        status: "OPEN",
        taskId: startedService.taskId,
      });
    });
    await expectConvexError(
      asAdmin.mutation(api.orders.admin.approveRefund, {
        id: startedService.refundId,
      }),
      { code: "CONFLICT", message: "服务已开始，无法直接退款" },
    );

    await t.run(async (ctx) => {
      await ctx.db.insert("disputes", {
        category: "NO_SHOW",
        description: "已裁决退款",
        evidenceStorageIds: [],
        evidenceUrls: [],
        openedBy: startedService.ownerId,
        openedRole: "OWNER",
        orderId: startedService.orderId,
        resolution: "核实未上门，裁决退款",
        resolvedAt: Date.now(),
        resolvedBy: "admin",
        status: "RESOLVED_REFUND",
        taskId: startedService.taskId,
      });
    });
    const approvedAfterDispute = await asAdmin.mutation(
      api.orders.admin.approveRefund,
      {
        id: startedService.refundId,
      },
    );
    expect(approvedAfterDispute).toMatchObject({
      orderStatus: "REFUNDED",
      status: "SUCCESS",
    });

    const wrongOrderStatus = await seedRefundScenario(t, {
      orderStatus: "IN_SERVICE",
    });
    await expectConvexError(
      asAdmin.mutation(api.orders.admin.approveRefund, {
        id: wrongOrderStatus.refundId,
      }),
      { code: "CONFLICT", message: "订单状态不允许发起退款" },
    );

    const reboundTask = await seedRefundScenario(t);
    const otherOrder = await seedRefundScenario(t);
    await t.run(async (ctx) => {
      await ctx.db.patch("tasks", reboundTask.taskId, {
        orderId: otherOrder.orderId,
      });
    });
    await expectConvexError(
      asAdmin.mutation(api.orders.admin.approveRefund, {
        id: reboundTask.refundId,
      }),
      { code: "CONFLICT", message: "订单状态不允许发起退款" },
    );

    await t.run(async (ctx) => {
      await ctx.db.delete("payments", otherOrder.paymentId);
    });
    await expectConvexError(
      asAdmin.mutation(api.orders.admin.approveRefund, {
        id: otherOrder.refundId,
      }),
      { code: "NOT_FOUND", message: "退款关联订单或支付记录不存在" },
    );

    await t.run(async (ctx) => {
      await ctx.db.delete("refunds", otherOrder.refundId);
    });
    await expectConvexError(
      asAdmin.mutation(api.orders.admin.approveRefund, {
        id: otherOrder.refundId,
      }),
      { code: "NOT_FOUND", message: "退款申请不存在" },
    );
  });

  test("handles PAID_LATE refunds without hijacking superseded live bookings and blocks reject", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T08:00:00.000Z"));
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);

    const lateScenario = await seedRefundScenario(t, {
      orderStatus: "REFUNDING",
      paymentStatus: "PAID_LATE",
      startAtOffsetMs: -3_600_000,
      taskStatus: "BOOKED",
    });

    const liveOrderId = await t.run(async (ctx) => {
      const now = Date.now();
      const orderId = await ctx.db.insert("orders", {
        amountFen: 8500,
        baseAmountFen: 8000,
        checkInAt: null,
        community: "朗润园",
        completedAt: null,
        confirmedAt: null,
        feeFen: 900,
        ownerFeeFen: 500,
        ownerId: lateScenario.ownerId,
        paidAt: now,
        petId: lateScenario.petId,
        ratingStars: null,
        serviceCategory: "FEEDING",
        serviceDate: "2026-12-20",
        sitterFeeFen: 400,
        status: "PAID",
        studentFen: 7600,
        studentId: lateScenario.studentId,
        taskId: lateScenario.taskId,
        timeWindow: "09:00-11:00",
      });
      await ctx.db.patch("tasks", lateScenario.taskId, {
        orderId,
        status: "BOOKED",
      });
      await ctx.db.insert("studentSlots", {
        orderId,
        slotAt: now + 86_400_000,
        studentId: lateScenario.studentId,
      });
      return orderId;
    });

    await expectConvexError(
      asAdmin.mutation(api.orders.admin.rejectRefund, {
        id: lateScenario.refundId,
        reason: "尝试驳回超时支付",
      }),
      { code: "CONFLICT", message: "超时支付必须原路退款，不能驳回" },
    );

    const startedLate = await asAdmin.mutation(api.orders.admin.approveRefund, {
      completeImmediately: false,
      id: lateScenario.refundId,
    });
    expect(startedLate.status).toBe("PROCESSING");

    const failedLate = await asAdmin.mutation(api.orders.admin.failRefund, {
      errorMessage: "微信接口瞬时错误",
      id: lateScenario.refundId,
    });
    expect(failedLate.status).toBe("FAILED");
    expect(failedLate.orderStatus).toBe("REFUNDING");

    const completedLate = await asAdmin.mutation(
      api.orders.admin.approveRefund,
      {
        id: lateScenario.refundId,
      },
    );
    expect(completedLate).toMatchObject({
      orderStatus: "REFUNDED",
      paymentStatus: "PAID_LATE",
      status: "SUCCESS",
    });

    const state = await t.run(async (ctx) => {
      const task = await ctx.db.get("tasks", lateScenario.taskId);
      const liveOrder = await ctx.db.get("orders", liveOrderId);
      const liveSlots = await ctx.db
        .query("studentSlots")
        .withIndex("by_order_id", (q) => q.eq("orderId", liveOrderId))
        .take(20);
      const oldSlots = await ctx.db
        .query("studentSlots")
        .withIndex("by_order_id", (q) => q.eq("orderId", lateScenario.orderId))
        .take(20);

      return { liveOrder, liveSlots, oldSlots, task };
    });

    expect(state.task).toMatchObject({
      orderId: liveOrderId,
      status: "BOOKED",
    });
    expect(state.liveOrder?.status).toBe("PAID");
    expect(state.liveSlots).toHaveLength(1);
    expect(state.oldSlots).toHaveLength(0);

    const currentOrderLate = await seedRefundScenario(t, {
      orderStatus: "REFUNDING",
      paymentStatus: "PAID_LATE",
      startAtOffsetMs: -3_600_000,
      taskStatus: "REFUNDING",
    });
    const completedCurrentLate = await asAdmin.mutation(
      api.orders.admin.approveRefund,
      {
        id: currentOrderLate.refundId,
      },
    );
    expect(completedCurrentLate.status).toBe("SUCCESS");

    const cancelledTask = await t.run(async (ctx) => {
      return await ctx.db.get("tasks", currentOrderLate.taskId);
    });
    expect(cancelledTask?.status).toBe("CANCELLED");

    const liveOrderDuplicateLate = await seedRefundScenario(t, {
      orderStatus: "PAID",
      paymentStatus: "PAID_LATE",
      startAtOffsetMs: 3_600_000,
      taskStatus: "BOOKED",
    });
    const completedDuplicateLate = await asAdmin.mutation(
      api.orders.admin.approveRefund,
      {
        id: liveOrderDuplicateLate.refundId,
      },
    );
    expect(completedDuplicateLate).toMatchObject({
      orderStatus: "PAID",
      paymentStatus: "PAID_LATE",
      status: "SUCCESS",
    });

    const liveOrderDuplicateState = await t.run(async (ctx) => {
      const order = await ctx.db.get("orders", liveOrderDuplicateLate.orderId);
      const task = await ctx.db.get("tasks", liveOrderDuplicateLate.taskId);
      const slots = await ctx.db
        .query("studentSlots")
        .withIndex("by_order_id", (q) =>
          q.eq("orderId", liveOrderDuplicateLate.orderId),
        )
        .take(20);
      return { order, slots, task };
    });
    expect(liveOrderDuplicateState.order?.status).toBe("PAID");
    expect(liveOrderDuplicateState.task?.status).toBe("BOOKED");
    expect(liveOrderDuplicateState.slots).toHaveLength(2);
  });

  test("rejects normal refunds with validation, audit logs, and terminal guards", async () => {
    const t = createTestConvex();
    const { asAdmin, username } = await signUpTestAdmin(t);

    const first = await seedRefundScenario(t);

    await expectConvexError(
      asAdmin.mutation(api.orders.admin.rejectRefund, {
        id: first.refundId,
        reason: "驳".repeat(301),
      }),
      { code: "VALIDATION_ERROR", message: "驳回原因不能超过 300 字" },
    );

    const rejectedWithReason = await asAdmin.mutation(
      api.orders.admin.rejectRefund,
      {
        id: first.refundId,
        reason: "  经核实双方协商继续履约  ",
      },
    );
    expect(rejectedWithReason).toMatchObject({
      lastError: "经核实双方协商继续履约",
      reviewedBy: username,
      status: "REJECTED",
    });

    await expectConvexError(
      asAdmin.mutation(api.orders.admin.rejectRefund, {
        id: first.refundId,
      }),
      { code: "CONFLICT", message: "退款申请当前状态不能驳回" },
    );
    await expectConvexError(
      asAdmin.mutation(api.orders.admin.failRefund, {
        errorMessage: "已驳回不能失败",
        id: first.refundId,
      }),
      { code: "CONFLICT", message: "退款已终结，无法标记失败" },
    );

    const second = await seedRefundScenario(t, { refundStatus: "FAILED" });
    const rejectedWithoutReason = await asAdmin.mutation(
      api.orders.admin.rejectRefund,
      {
        id: second.refundId,
      },
    );
    expect(rejectedWithoutReason).toMatchObject({
      lastError: "",
      status: "REJECTED",
    });

    const audits = await t.run(async (ctx) => {
      return await ctx.db.query("adminAuditLogs").take(20);
    });
    expect(audits).toHaveLength(2);
    expect(audits[0]).toMatchObject({
      action: "REFUND_REJECTED",
      detail: "经核实双方协商继续履约",
    });
    expect(audits[1]).toMatchObject({
      action: "REFUND_REJECTED",
      detail: "驳回退款申请",
    });
  });

  test("executes internal payments.ops refund lifecycle entrypoints cleanly", async () => {
    const t = createTestConvex();
    const seeded = await seedRefundScenario(t);

    const started = await t.mutation(internal.payments.ops.startRefund, {
      actor: "   ",
      id: seeded.refundId,
    });
    expect(started.outTradeNo).toBe(`trade_${seeded.orderId}`);
    expect(started.refund).toMatchObject({
      orderStatus: "REFUNDING",
      reviewedBy: "system",
      status: "PROCESSING",
    });

    const failed = await t.mutation(internal.payments.ops.failRefund, {
      errorMessage: "微信回调失败",
      id: seeded.refundId,
    });
    expect(failed).toMatchObject({
      lastError: "微信回调失败",
      orderStatus: "PAID",
      status: "FAILED",
    });

    const restarted = await t.mutation(internal.payments.ops.startRefund, {
      actor: "wechat-worker",
      id: seeded.refundId,
    });
    expect(restarted.refund.reviewedBy).toBe("wechat-worker");

    const completed = await t.mutation(internal.payments.ops.completeRefund, {
      id: seeded.refundId,
    });
    expect(completed).toMatchObject({
      orderStatus: "REFUNDED",
      status: "SUCCESS",
    });
  });
});
