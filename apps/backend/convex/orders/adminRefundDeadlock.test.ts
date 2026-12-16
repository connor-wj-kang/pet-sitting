import { afterEach, describe, expect, test, vi } from "vitest";

import type { Id } from "../_generated/dataModel";
import type { TestConvexInstance } from "../test.setup";

import { api, internal } from "../_generated/api";
import { cancelAllWorkpools, paymentWorkpool } from "../lib/workpool";
import {
  createTestConvex,
  expectConvexError,
  makeOrderDoc,
  makeSettlementDoc,
  makeTaskDoc,
  seedUser,
  signUpTestAdmin,
} from "../test.setup";

const seedAdminCancelScenario = async (
  t: TestConvexInstance,
  options: {
    orderStatus?:
      "DISPUTED" | "IN_SERVICE" | "PAID" | "PENDING_CONFIRM" | "UNPAID";
    paymentStatus?: "PAID" | "PREPARED";
    settlementStatus?:
      "ELIGIBLE" | "NOT_READY" | "ON_HOLD" | "PROCESSING" | "SETTLED";
    startAtOffsetMs?: number;
    taskStatus?:
      | "BOOKED"
      | "DISPUTED"
      | "IN_SERVICE"
      | "PENDING_CONFIRM"
      | "PENDING_PAYMENT";
    withOpenDisputes?: boolean;
    withPayment?: boolean;
  } = {},
) => {
  const now = Date.now();
  const ownerId = await seedUser(
    t,
    { name: "取消宠主", ownerVerified: true },
    { useTriggers: false },
  );
  const studentId = await seedUser(
    t,
    { name: "取消宠护师", ownerVerified: true, studentVerified: true },
    { useTriggers: false },
  );

  return await t.run(async (ctx) => {
    const taskId = await ctx.db.insert(
      "tasks",
      makeTaskDoc(ownerId, {
        bidDeadlineAt: now + 3_600_000,
        budgetFen: 8000,
        community: "朗润园",
        mode: "bid",
        priceFen: 8000,
        startAt: now + (options.startAtOffsetMs ?? 86_400_000),
        status: options.taskStatus ?? "BOOKED",
        timeWindow: "09:00-11:00",
      }),
    );

    const orderId = await ctx.db.insert(
      "orders",
      makeOrderDoc(taskId, ownerId, studentId, {
        amountFen: 8500,
        baseAmountFen: 8000,
        feeFen: 900,
        ownerFeeFen: 500,
        paidAt: options.orderStatus === "UNPAID" ? null : now,
        sitterFeeFen: 400,
        status: options.orderStatus ?? "PAID",
        studentFen: 7600,
        timeWindow: "09:00-11:00",
      }),
    );

    await ctx.db.patch("tasks", taskId, { orderId });

    let paymentId: Id<"payments"> | null = null;

    if (options.withPayment !== false) {
      paymentId = await ctx.db.insert("payments", {
        amountFen: 8500,
        lastError: "",
        orderId,
        outTradeNo: `zoo_admin_cancel_${orderId}`,
        paidAt: options.paymentStatus === "PREPARED" ? null : now,
        status: options.paymentStatus ?? "PAID",
        updatedAt: now,
        wechatTransactionId:
          options.paymentStatus === "PREPARED" ? "" : `wx_tx_${orderId}`,
      });
    }

    let settlementId: Id<"settlementRecords"> | null = null;

    if (options.settlementStatus !== undefined) {
      settlementId = await ctx.db.insert(
        "settlementRecords",
        makeSettlementDoc(orderId, studentId, {
          baseAmountFen: 8000,
          ownerFeeFen: 500,
          ownerPayFen: 8500,
          platformRevenueFen: 900,
          sitterFeeFen: 400,
          sitterPayoutFen: 7600,
          status: options.settlementStatus,
          taskId,
          updatedAt: now,
        }),
      );
    }

    const disputeIds: Id<"disputes">[] = [];

    if (options.withOpenDisputes === true) {
      for (const status of ["OPEN", "UNDER_REVIEW"] as const) {
        const disputeId = await ctx.db.insert("disputes", {
          category: "SERVICE_ISSUE",
          description: `争议-${status}`,
          evidenceStorageIds: [],
          evidenceUrls: [],
          openedBy: ownerId,
          openedRole: "OWNER",
          orderId,
          resolution: "",
          resolvedAt: null,
          resolvedBy: "",
          status,
          taskId,
        });

        disputeIds.push(disputeId);
      }
    }

    await ctx.db.insert("studentSlots", {
      orderId,
      slotAt: now + 3_600_000,
      studentId,
    });

    return {
      disputeIds,
      now,
      orderId,
      ownerId,
      paymentId,
      settlementId,
      studentId,
      taskId,
    };
  });
};

describe("admin cancel refund deadlock, safety guards, and visit scoping", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  test("unblocks admin-cancel -> approveRefund end-to-end even after service start, preserves REFUNDING on fail, closes open disputes, and handles existing/legacy refunds", async () => {
    vi.stubEnv("IS_TEST", "true");
    const t = createTestConvex();
    const { asAdmin, username } = await signUpTestAdmin(t);

    const startedDisputed = await seedAdminCancelScenario(t, {
      orderStatus: "DISPUTED",
      settlementStatus: "ON_HOLD",
      startAtOffsetMs: -2 * 3_600_000,
      taskStatus: "DISPUTED",
      withOpenDisputes: true,
    });

    const cancelled = await asAdmin.mutation(api.orders.admin.cancelOrder, {
      id: startedDisputed.orderId,
      reason: "双方协商中途终止服务并退款",
    });

    expect(cancelled.status).toBe("REFUNDING");
    expect(cancelled.refund?.status).toBe("REQUESTED");

    const postCancelState = await t.run(async (ctx) => {
      const refund = await ctx.db
        .query("refunds")
        .withIndex("by_order_id", (q) =>
          q.eq("orderId", startedDisputed.orderId),
        )
        .first();
      const settlement =
        startedDisputed.settlementId !== null
          ? await ctx.db.get("settlementRecords", startedDisputed.settlementId)
          : null;
      const disputes = await Promise.all(
        startedDisputed.disputeIds.map((id) => ctx.db.get("disputes", id)),
      );
      const task = await ctx.db.get("tasks", startedDisputed.taskId);

      return { disputes, refund, settlement, task };
    });

    expect(postCancelState.refund?.source).toBe("ADMIN_CANCEL");
    expect(postCancelState.task?.status).toBe("REFUNDING");
    expect(postCancelState.settlement?.status).toBe("CANCELLED");
    expect(postCancelState.disputes).toHaveLength(2);

    for (const dispute of postCancelState.disputes) {
      expect(dispute?.status).toBe("CLOSED");
      expect(dispute?.resolvedBy).toBe(username);
      expect(dispute?.resolvedAt).not.toBeNull();
      expect(dispute?.resolution).toContain("运营取消订单并关闭争议");
    }

    const refundId = postCancelState.refund?._id;
    expect(refundId).toBeDefined();

    if (refundId === undefined) {
      return;
    }

    await expectConvexError(
      asAdmin.mutation(api.orders.admin.rejectRefund, {
        id: refundId,
        reason: "尝试驳回运营取消退款",
      }),
      { code: "CONFLICT", message: "运营取消订单必须原路退款，不能驳回" },
    );

    const started = await asAdmin.action(api.orders.admin.approveRefund, {
      completeImmediately: false,
      id: refundId,
    });
    expect(started).toMatchObject({
      _id: refundId,
      orderStatus: "REFUNDING",
      source: "ADMIN_CANCEL",
      status: "PROCESSING",
    });

    const failed = await asAdmin.mutation(api.orders.admin.failRefund, {
      errorMessage: "微信通道瞬时抖动",
      id: refundId,
    });
    expect(failed).toMatchObject({
      _id: refundId,
      orderStatus: "REFUNDING",
      status: "FAILED",
    });

    await expectConvexError(
      asAdmin.mutation(api.orders.admin.rejectRefund, {
        id: refundId,
        reason: "尝试驳回失败的运营取消退款",
      }),
      { code: "CONFLICT", message: "运营取消订单必须原路退款，不能驳回" },
    );

    const taskAfterFail = await t.run(
      async (ctx) => await ctx.db.get("tasks", startedDisputed.taskId),
    );
    expect(taskAfterFail?.status).toBe("REFUNDING");

    const retriedSuccess = await asAdmin.action(
      api.orders.admin.approveRefund,
      {
        id: refundId,
      },
    );
    expect(retriedSuccess).toMatchObject({
      _id: refundId,
      orderStatus: "REFUNDED",
      status: "SUCCESS",
    });

    const taskAfterRefund = await t.run(
      async (ctx) => await ctx.db.get("tasks", startedDisputed.taskId),
    );
    expect(taskAfterRefund?.status).toBe("CANCELLED");

    const preRequested = await seedAdminCancelScenario(t, {
      orderStatus: "IN_SERVICE",
      startAtOffsetMs: -3_600_000,
      taskStatus: "IN_SERVICE",
    });
    const existingUserRefundId = await t.run(async (ctx) => {
      if (preRequested.paymentId === null) {
        throw new Error("expected paymentId");
      }

      return await ctx.db.insert("refunds", {
        amountFen: 8500,
        lastError: "",
        orderId: preRequested.orderId,
        outRefundNo: `zooR_existing_user_${preRequested.orderId}`,
        paymentId: preRequested.paymentId,
        reason: "用户先申请退款",
        requestedBy: preRequested.ownerId,
        reviewedBy: "",
        source: "USER_REQUEST",
        status: "REQUESTED",
        succeededAt: null,
        totalFen: 8500,
        updatedAt: preRequested.now,
      });
    });

    await asAdmin.mutation(api.orders.admin.cancelOrder, {
      id: preRequested.orderId,
      reason: "运营接管取消",
    });
    const promotedApproved = await asAdmin.action(
      api.orders.admin.approveRefund,
      {
        id: existingUserRefundId,
      },
    );
    expect(promotedApproved).toMatchObject({
      _id: existingUserRefundId,
      orderStatus: "REFUNDED",
      source: "ADMIN_CANCEL",
      status: "SUCCESS",
    });

    const legacyStuck = await seedAdminCancelScenario(t, {
      orderStatus: "PAID",
      startAtOffsetMs: -3_600_000,
      taskStatus: "BOOKED",
    });
    const legacyRefundId = await t.run(async (ctx) => {
      if (legacyStuck.paymentId === null) {
        throw new Error("expected paymentId");
      }

      await ctx.db.patch("orders", legacyStuck.orderId, {
        status: "REFUNDING",
      });
      await ctx.db.patch("tasks", legacyStuck.taskId, {
        status: "REFUNDING",
      });

      return await ctx.db.insert("refunds", {
        amountFen: 8500,
        lastError: "",
        orderId: legacyStuck.orderId,
        outRefundNo: `zooR_legacy_admin_${legacyStuck.orderId}`,
        paymentId: legacyStuck.paymentId,
        reason: "运营取消订单：历史卡死单",
        requestedBy: legacyStuck.ownerId,
        reviewedBy: "",
        status: "REQUESTED",
        succeededAt: null,
        totalFen: 8500,
        updatedAt: legacyStuck.now,
      });
    });

    await expectConvexError(
      asAdmin.mutation(api.orders.admin.rejectRefund, {
        id: legacyRefundId,
        reason: "尝试驳回历史运营取消退款",
      }),
      { code: "CONFLICT", message: "运营取消订单必须原路退款，不能驳回" },
    );

    const legacyStarted = await asAdmin.action(api.orders.admin.approveRefund, {
      completeImmediately: false,
      id: legacyRefundId,
    });
    expect(legacyStarted).toMatchObject({
      _id: legacyRefundId,
      source: "ADMIN_CANCEL",
      status: "PROCESSING",
    });

    const legacyFailed = await asAdmin.mutation(api.orders.admin.failRefund, {
      errorMessage: "重试验证",
      id: legacyRefundId,
    });
    expect(legacyFailed.orderStatus).toBe("REFUNDING");

    const invalidAdminCancelOrder = await seedAdminCancelScenario(t, {
      orderStatus: "PAID",
      taskStatus: "BOOKED",
    });
    const invalidRefundId = await t.run(async (ctx) => {
      if (invalidAdminCancelOrder.paymentId === null) {
        throw new Error("expected paymentId");
      }

      return await ctx.db.insert("refunds", {
        amountFen: 8500,
        lastError: "",
        orderId: invalidAdminCancelOrder.orderId,
        outRefundNo: `zooR_invalid_admin_${invalidAdminCancelOrder.orderId}`,
        paymentId: invalidAdminCancelOrder.paymentId,
        reason: "状态不匹配",
        requestedBy: invalidAdminCancelOrder.ownerId,
        reviewedBy: "",
        source: "ADMIN_CANCEL",
        status: "REQUESTED",
        succeededAt: null,
        totalFen: 8500,
        updatedAt: invalidAdminCancelOrder.now,
      });
    });

    await expectConvexError(
      t.mutation(internal.payments.ops.startRefund, {
        actor: "admin",
        id: invalidRefundId,
      }),
      { code: "CONFLICT", message: "订单状态不允许发起退款" },
    );
  });

  test("rejects admin cancel on locked settlements, guards rebound tasks, and enqueues closeOrderPayment on unpaid cancel", async () => {
    vi.stubEnv("IS_TEST", "true");
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);

    const processingSettlementOrder = await seedAdminCancelScenario(t, {
      orderStatus: "PENDING_CONFIRM",
      settlementStatus: "PROCESSING",
      taskStatus: "PENDING_CONFIRM",
    });
    await expectConvexError(
      asAdmin.mutation(api.orders.admin.cancelOrder, {
        id: processingSettlementOrder.orderId,
        reason: "结算中不能取消",
      }),
      {
        code: "CONFLICT",
        message: "订单结算已进入打款或已完成，无法取消订单",
      },
    );

    const settledOrder = await seedAdminCancelScenario(t, {
      orderStatus: "DISPUTED",
      settlementStatus: "SETTLED",
      taskStatus: "DISPUTED",
    });
    await expectConvexError(
      asAdmin.mutation(api.orders.admin.cancelOrder, {
        id: settledOrder.orderId,
        reason: "已结算不能取消",
      }),
      {
        code: "CONFLICT",
        message: "订单结算已进入打款或已完成，无法取消订单",
      },
    );

    const reboundUnpaid = await seedAdminCancelScenario(t, {
      orderStatus: "UNPAID",
      paymentStatus: "PREPARED",
      taskStatus: "BOOKED",
    });
    const reboundPaid = await seedAdminCancelScenario(t, {
      orderStatus: "PAID",
      taskStatus: "BOOKED",
    });
    const liveIds = await t.run(async (ctx) => {
      const liveForUnpaid = await ctx.db.insert(
        "orders",
        makeOrderDoc(
          reboundUnpaid.taskId,
          reboundUnpaid.ownerId,
          reboundUnpaid.studentId,
          { status: "PAID" },
        ),
      );
      await ctx.db.patch("tasks", reboundUnpaid.taskId, {
        orderId: liveForUnpaid,
        status: "BOOKED",
      });
      const liveBidId = await ctx.db.insert("bids", {
        message: "新单报价",
        priceFen: 8000,
        revision: 0,
        status: "WON",
        studentId: reboundUnpaid.studentId,
        taskId: reboundUnpaid.taskId,
        updatedAt: reboundUnpaid.now,
      });

      const liveForPaid = await ctx.db.insert(
        "orders",
        makeOrderDoc(
          reboundPaid.taskId,
          reboundPaid.ownerId,
          reboundPaid.studentId,
          { status: "IN_SERVICE" },
        ),
      );
      await ctx.db.patch("tasks", reboundPaid.taskId, {
        orderId: liveForPaid,
        status: "IN_SERVICE",
      });

      return { liveBidId, liveForPaid, liveForUnpaid };
    });

    const cancelledReboundUnpaid = await asAdmin.mutation(
      api.orders.admin.cancelOrder,
      {
        id: reboundUnpaid.orderId,
        reason: "取消历史未支付订单",
      },
    );
    expect(cancelledReboundUnpaid.status).toBe("CANCELLED");

    const reboundUnpaidCheck = await t.run(async (ctx) => ({
      bid: await ctx.db.get("bids", liveIds.liveBidId),
      payment:
        reboundUnpaid.paymentId !== null
          ? await ctx.db.get("payments", reboundUnpaid.paymentId)
          : null,
      task: await ctx.db.get("tasks", reboundUnpaid.taskId),
    }));
    expect(reboundUnpaidCheck.task?.status).toBe("BOOKED");
    expect(reboundUnpaidCheck.task?.orderId).toBe(liveIds.liveForUnpaid);
    expect(reboundUnpaidCheck.bid?.status).toBe("WON");
    expect(reboundUnpaidCheck.payment?.status).toBe("CLOSED");

    const cancelledReboundPaid = await asAdmin.mutation(
      api.orders.admin.cancelOrder,
      {
        id: reboundPaid.orderId,
        reason: "取消历史已支付订单",
      },
    );
    expect(cancelledReboundPaid.status).toBe("REFUNDING");
    expect(cancelledReboundPaid.refund?.status).toBe("REQUESTED");

    const reboundPaidRefund = await t.run(async (ctx) => ({
      refund: await ctx.db
        .query("refunds")
        .withIndex("by_order_id", (q) => q.eq("orderId", reboundPaid.orderId))
        .first(),
      task: await ctx.db.get("tasks", reboundPaid.taskId),
    }));
    expect(reboundPaidRefund.task?.status).toBe("IN_SERVICE");
    expect(reboundPaidRefund.task?.orderId).toBe(liveIds.liveForPaid);

    if (reboundPaidRefund.refund !== null) {
      const refundedHistorical = await asAdmin.action(
        api.orders.admin.approveRefund,
        {
          id: reboundPaidRefund.refund._id,
        },
      );
      expect(refundedHistorical.orderStatus).toBe("REFUNDED");
    }

    const taskStillLive = await t.run(
      async (ctx) => await ctx.db.get("tasks", reboundPaid.taskId),
    );
    expect(taskStillLive?.status).toBe("IN_SERVICE");

    const enqueueSpy = vi.spyOn(paymentWorkpool, "enqueueAction");

    const unpaidWithPayment = await seedAdminCancelScenario(t, {
      orderStatus: "UNPAID",
      paymentStatus: "PREPARED",
      taskStatus: "PENDING_PAYMENT",
    });
    const unpaidNoPayment = await seedAdminCancelScenario(t, {
      orderStatus: "UNPAID",
      taskStatus: "PENDING_PAYMENT",
      withPayment: false,
    });

    const cancelledWithPayment = await asAdmin.mutation(
      api.orders.admin.cancelOrder,
      {
        id: unpaidWithPayment.orderId,
        reason: "关闭微信未支付单",
      },
    );
    expect(cancelledWithPayment.status).toBe("CANCELLED");

    const cancelledNoPayment = await asAdmin.mutation(
      api.orders.admin.cancelOrder,
      {
        id: unpaidNoPayment.orderId,
        reason: "无支付单取消",
      },
    );
    expect(cancelledNoPayment.status).toBe("CANCELLED");

    expect(enqueueSpy).toHaveBeenCalledTimes(2);
    expect(enqueueSpy).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      internal.payments.node.closeOrderPayment,
      {
        orderId: unpaidWithPayment.orderId,
        outTradeNo: `zoo_admin_cancel_${unpaidWithPayment.orderId}`,
      },
    );
    expect(enqueueSpy).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      internal.payments.node.closeOrderPayment,
      {
        orderId: unpaidNoPayment.orderId,
      },
    );

    await t.run(async (ctx) => {
      await cancelAllWorkpools(ctx);
    });
  });

  test("scopes hydrateAdminOrderDetail taskVisits strictly to order._id via by_order_id_and_day_index", async () => {
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);
    const firstOrder = await seedAdminCancelScenario(t, {
      orderStatus: "PAID",
      taskStatus: "BOOKED",
    });

    const secondOrderId = await t.run(async (ctx) => {
      await ctx.db.patch("orders", firstOrder.orderId, {
        status: "CANCELLED",
      });

      const nextOrderId = await ctx.db.insert(
        "orders",
        makeOrderDoc(
          firstOrder.taskId,
          firstOrder.ownerId,
          firstOrder.studentId,
          { status: "IN_SERVICE" },
        ),
      );
      await ctx.db.patch("tasks", firstOrder.taskId, {
        orderId: nextOrderId,
        status: "IN_SERVICE",
      });

      await ctx.db.insert("taskVisits", {
        arriveDistanceM: 12,
        arrivePhotoStorageId: null,
        arrivePhotoUrl: "https://example.com/order2-arrive.jpg",
        checkInAt: firstOrder.now,
        checkInLat: 39.99,
        checkInLng: 116.31,
        checklistDone: ["换水"],
        completedAt: null,
        dayIndex: 1,
        durationSeconds: 900,
        leaveDistanceM: 0,
        leaveLat: 0,
        leaveLng: 0,
        leavePhotoStorageId: null,
        leavePhotoUrl: "",
        notes: "",
        orderId: nextOrderId,
        photoStorageIds: [],
        photoUrls: ["https://example.com/order2-inhome.jpg"],
        status: "IN_SERVICE",
        taskId: firstOrder.taskId,
        timeWindow: "09:00-11:00",
        visitDate: "2026-12-20",
      });

      return nextOrderId;
    });

    const cancelledDetail = await asAdmin.query(api.orders.admin.getOrder, {
      id: firstOrder.orderId,
    });
    expect(cancelledDetail?.visits).toEqual([]);

    const activeDetail = await asAdmin.query(api.orders.admin.getOrder, {
      id: secondOrderId,
    });
    expect(activeDetail?.visits).toHaveLength(1);
    expect(activeDetail?.visits[0]?.arrivePhotoUrl).toBe(
      "https://example.com/order2-arrive.jpg",
    );

    await expectConvexError(
      asAdmin.mutation(api.orders.admin.cancelOrder, {
        id: secondOrderId,
        reason: "   ",
      }),
      { code: "VALIDATION_ERROR", message: "请填写 300 字以内的取消原因" },
    );

    const deletedOrderScenario = await seedAdminCancelScenario(t, {
      orderStatus: "PAID",
      taskStatus: "BOOKED",
    });
    await t.run(async (ctx) => {
      await ctx.db.delete("orders", deletedOrderScenario.orderId);
    });
    await expectConvexError(
      asAdmin.mutation(api.orders.admin.cancelOrder, {
        id: deletedOrderScenario.orderId,
        reason: "已删除订单",
      }),
      { code: "NOT_FOUND", message: "订单不存在" },
    );

    const noPayWithActiveRefund = await seedAdminCancelScenario(t, {
      orderStatus: "PAID",
      taskStatus: "BOOKED",
      withPayment: false,
    });
    await t.run(async (ctx) => {
      const dummyPayId = await ctx.db.insert("payments", {
        amountFen: 8500,
        lastError: "",
        orderId: noPayWithActiveRefund.orderId,
        outTradeNo: `zoo_failed_${noPayWithActiveRefund.orderId}`,
        paidAt: null,
        status: "FAILED",
        updatedAt: noPayWithActiveRefund.now,
        wechatTransactionId: "",
      });
      await ctx.db.insert("refunds", {
        amountFen: 8500,
        lastError: "",
        orderId: noPayWithActiveRefund.orderId,
        outRefundNo: `zooR_nopay_${noPayWithActiveRefund.orderId}`,
        paymentId: dummyPayId,
        reason: "人工挂单退款",
        requestedBy: noPayWithActiveRefund.ownerId,
        reviewedBy: "",
        status: "REQUESTED",
        succeededAt: null,
        totalFen: 8500,
        updatedAt: noPayWithActiveRefund.now,
      });
      await ctx.db.insert("disputes", {
        category: "OTHER",
        description: "已结案争议",
        evidenceStorageIds: [],
        evidenceUrls: [],
        openedBy: noPayWithActiveRefund.ownerId,
        openedRole: "OWNER",
        orderId: noPayWithActiveRefund.orderId,
        resolution: "此前已解决",
        resolvedAt: noPayWithActiveRefund.now,
        resolvedBy: "admin",
        status: "RESOLVED_RELEASE",
        taskId: noPayWithActiveRefund.taskId,
      });
    });
    const cancelledNoPayWithRefund = await asAdmin.mutation(
      api.orders.admin.cancelOrder,
      {
        id: noPayWithActiveRefund.orderId,
        reason: "已有退款单无成功支付记录",
      },
    );
    expect(cancelledNoPayWithRefund.status).toBe("REFUNDING");
    expect(cancelledNoPayWithRefund.dispute?.status).toBe("RESOLVED_RELEASE");

    const noPayNoRefund = await seedAdminCancelScenario(t, {
      orderStatus: "PAID",
      taskStatus: "BOOKED",
      withPayment: false,
    });
    const cancelledNoPayNoRefund = await asAdmin.mutation(
      api.orders.admin.cancelOrder,
      {
        id: noPayNoRefund.orderId,
        reason: "无支付无退款直接关闭",
      },
    );
    expect(cancelledNoPayNoRefund.status).toBe("CANCELLED");

    const searchByOwner = await asAdmin.query(api.orders.admin.listOrders, {
      paginationOpts: { cursor: null, numItems: 20 },
      search: "取消宠主",
    });
    expect(searchByOwner.page.length).toBeGreaterThanOrEqual(1);

    const searchMiss = await asAdmin.query(api.orders.admin.listOrders, {
      paginationOpts: { cursor: null, numItems: 20 },
      search: "绝对不存在的关键字XYZ",
    });
    expect(searchMiss.page).toEqual([]);
  });
});
