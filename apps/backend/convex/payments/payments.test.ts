import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { Id } from "../_generated/dataModel";
import type { TestConvexInstance } from "../test.setup";

import { internal } from "../_generated/api";
import { createApiRouter } from "../lib/http";
import { cancelAllWorkpools } from "../lib/workpool";
import {
  createDomainRouterClient,
  createTestConvex,
  createTestUserSession,
  expectConvexError,
  makeOrderDoc,
  makeSettlementDoc,
  makeTaskDoc,
} from "../test.setup";
import { paymentsHttp } from "./http";
import {
  completeRefundTx,
  failRefundTx,
  formatPaymentDescription,
  isWeChatPayEnvConfigured,
  listExpiredPendingPaymentsForReconcileQuery,
  listProcessingRefundsQuery,
  makeOutRefundNo,
  makeOutTradeNo,
  rejectRefundTx,
  startRefundTx,
  validateRefundFailError,
  validateRefundRejectReason,
} from "./model";

const stubWeChatPayEnv = (): void => {
  vi.stubEnv("CONVEX_SITE_URL", "https://example.convex.site");
  vi.stubEnv("WECHAT_APP_ID", "wx_app_test");
  vi.stubEnv("WECHAT_MCH_ID", "1900000001");
  vi.stubEnv("WECHAT_PAY_SERIAL_NO", "MERCHANT_SERIAL");
  vi.stubEnv("WECHAT_PAY_API_V3_KEY", "01234567890123456789012345678901");
  vi.stubEnv("WECHAT_PAY_PRIVATE_KEY_PEM", "DUMMY_PRIV_PEM");
  vi.stubEnv("WECHAT_PAY_PLATFORM_PUBLIC_KEY_PEM", "DUMMY_PUB_PEM");
  vi.stubEnv("WECHAT_PAY_PLATFORM_SERIAL_NO", "PLATFORM_SERIAL");
};

const seedPaymentOrder = async (
  t: TestConvexInstance,
  options: {
    amountFen?: number;
    now?: number;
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
    ownerOpenId?: string;
    payDeadlineOffsetMs?: null | number;
    petSnapshot?: string;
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
    withBids?: boolean;
    withSlots?: number;
  } = {},
) => {
  const now = options.now ?? Date.now();
  const owner = await createTestUserSession(t, {
    now,
    user: {
      name: "支付主人",
      ...(options.ownerOpenId !== undefined
        ? { openId: options.ownerOpenId }
        : {}),
      ownerVerified: true,
    },
  });
  const sitter = await createTestUserSession(t, {
    now,
    user: {
      name: "支付宠护师",
      ownerVerified: true,
    },
  });
  const baseAmountFen = 5000;
  const ownerFeeFen = 300;
  const sitterFeeFen = 750;
  const amountFen = options.amountFen ?? baseAmountFen + ownerFeeFen;
  const feeFen = ownerFeeFen + sitterFeeFen;
  const studentFen = baseAmountFen - sitterFeeFen;
  const payDeadlineAt =
    options.payDeadlineOffsetMs === null
      ? null
      : now + (options.payDeadlineOffsetMs ?? 10 * 60 * 1000);
  const startAt = now + (options.startAtOffsetMs ?? 4 * 60 * 60 * 1000);

  const seeded = await t.run(async (ctx) => {
    const taskId = await ctx.db.insert(
      "tasks",
      makeTaskDoc(owner.userId, {
        bidDeadlineAt: now + 60 * 60 * 1000,
        budgetFen: baseAmountFen,
        community: "朗润园",
        mode: "bid",
        payDeadlineAt,
        petSnapshot: options.petSnapshot ?? JSON.stringify({ name: "糯米" }),
        priceFen: baseAmountFen,
        startAt,
        status: options.taskStatus ?? "PENDING_PAYMENT",
        timeWindow: "09:00-10:00",
        winnerBidId: null,
      }),
    );

    let winnerBidId: Id<"bids"> | null = null;
    let otherBidId: Id<"bids"> | null = null;

    if (options.withBids === true) {
      winnerBidId = await ctx.db.insert("bids", {
        message: "准时到达",
        priceFen: baseAmountFen,
        revision: 0,
        status: "WON",
        studentId: sitter.userId,
        taskId,
        updatedAt: now,
      });
      otherBidId = await ctx.db.insert("bids", {
        message: "备选报价",
        priceFen: baseAmountFen + 500,
        revision: 0,
        status: "INVALIDATED",
        studentId: owner.userId,
        taskId,
        updatedAt: now,
      });
    }

    const orderId = await ctx.db.insert(
      "orders",
      makeOrderDoc(taskId, owner.userId, sitter.userId, {
        amountFen,
        baseAmountFen,
        ...(winnerBidId !== null ? { bidId: winnerBidId } : {}),
        community: "朗润园",
        feeFen,
        ownerFeeFen,
        paidAt: options.orderStatus === "PAID" ? now : null,
        sitterFeeFen,
        status: options.orderStatus ?? "UNPAID",
        studentFen,
        timeWindow: "09:00-10:00",
      }),
    );

    await ctx.db.patch("tasks", taskId, {
      orderId,
      winnerBidId,
    });

    for (let index = 0; index < (options.withSlots ?? 0); index += 1) {
      await ctx.db.insert("studentSlots", {
        orderId,
        slotAt: startAt + index * 30 * 60 * 1000,
        studentId: sitter.userId,
      });
    }

    return { orderId, otherBidId, taskId, winnerBidId };
  });

  return {
    amountFen,
    now,
    orderId: seeded.orderId,
    otherBidId: seeded.otherBidId,
    owner,
    sitter,
    taskId: seeded.taskId,
    winnerBidId: seeded.winnerBidId,
  };
};

describe("payments domain", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  test("builds deterministic <=32-char outTradeNo, payment descriptions, and detects env config", async () => {
    const shortId = await makeOutTradeNo("ord_12345");
    expect(shortId).toBe("zoo_ord_12345");
    expect(shortId.length).toBeLessThanOrEqual(32);

    const convexLikeId = "jd7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c";
    const hashedA = await makeOutTradeNo(convexLikeId);
    const hashedB = await makeOutTradeNo(convexLikeId);

    expect(hashedA).toBe(hashedB);
    expect(hashedA).toMatch(/^zp[0-9a-f]{30}$/);
    expect(hashedA).toHaveLength(32);

    const specialId = await makeOutTradeNo("bad id/with spaces");
    expect(specialId).toMatch(/^zp[0-9a-f]{30}$/);

    const t = createTestConvex();
    const { taskId } = await seedPaymentOrder(t, {
      petSnapshot: JSON.stringify({ name: "布丁" }),
    });
    const taskDoc = await t.run(
      async (ctx) => await ctx.db.get("tasks", taskId),
    );

    expect(taskDoc).not.toBeNull();

    if (taskDoc !== null) {
      expect(formatPaymentDescription(taskDoc)).toBe("上门喂宠服务-布丁");
      expect(
        formatPaymentDescription({
          ...taskDoc,
          petSnapshot: "",
          petSnapshotObj: {
            age: "2岁",
            breed: "英短",
            flags: [],
            id: "pet_1" as Id<"pets">,
            imageStorageId: null,
            imageUrl: "",
            name: "年糕",
            note: "",
            species: "猫",
          },
        }),
      ).toBe("上门喂宠服务-年糕");
      expect(
        formatPaymentDescription({
          ...taskDoc,
          petSnapshot: "{not-json",
        }),
      ).toBe("上门喂宠服务-{not-json");
      expect(
        formatPaymentDescription({
          ...taskDoc,
          petSnapshot: "",
        }),
      ).toBe("上门喂宠服务");
    }

    expect(isWeChatPayEnvConfigured()).toBe(false);
    stubWeChatPayEnv();
    expect(isWeChatPayEnvConfigured()).toBe(true);

    vi.stubEnv("WECHAT_PAY_API_V3_KEY", "too-short-key");
    expect(isWeChatPayEnvConfigured()).toBe(false);

    vi.stubEnv("WECHAT_PAY_API_V3_KEY", "01234567890123456789012345678901");
    vi.stubEnv("CONVEX_SITE_URL", "");
    expect(isWeChatPayEnvConfigured()).toBe(false);

    vi.stubEnv("WECHAT_PAY_NOTIFY_URL", "https://pay.example/notify");
    expect(isWeChatPayEnvConfigured()).toBe(false);

    vi.stubEnv("WECHAT_REFUND_NOTIFY_URL", "https://pay.example/refund");
    expect(isWeChatPayEnvConfigured()).toBe(true);
  });

  test("prepares payments, validates guards, and transitions prepared/failed states", async () => {
    const t = createTestConvex();
    const seeded = await seedPaymentOrder(t);

    const attempt = await t.mutation(internal.payments.ops.preparePayment, {
      now: seeded.now,
      orderId: seeded.orderId,
      ownerId: seeded.owner.userId,
    });

    expect(attempt.orderId).toBe(seeded.orderId);
    expect(attempt.outTradeNo.length).toBeLessThanOrEqual(32);
    expect(attempt.amountFen).toBe(seeded.amountFen);
    expect(attempt.description).toBe("上门喂宠服务-糯米");

    const insertedPaymentDoc = await t.run(
      async (ctx) => await ctx.db.get("payments", attempt.paymentId),
    );
    expect(insertedPaymentDoc?.prepayId).toBeUndefined();
    expect(insertedPaymentDoc?.wechatTransactionId).toBeUndefined();

    expect(
      await t.mutation(internal.payments.ops.markPaymentFailed, {
        message: "网络超时",
        now: seeded.now + 1000,
        paymentId: attempt.paymentId,
      }),
    ).toBe(true);

    expect(
      await t.mutation(internal.payments.ops.markPaymentPrepared, {
        now: seeded.now + 2000,
        paymentId: attempt.paymentId,
        prepayId: "wx_prepay_001",
      }),
    ).toBe(true);

    expect(
      await t.mutation(internal.payments.ops.markPaymentFailed, {
        message: "不应覆盖已预下单",
        now: seeded.now + 3000,
        paymentId: attempt.paymentId,
      }),
    ).toBe(false);

    expect(
      await t.mutation(internal.payments.ops.markPaymentFailed, {
        allowPrepared: true,
        message: "微信支付状态：CLOSED",
        now: seeded.now + 4000,
        paymentId: attempt.paymentId,
      }),
    ).toBe(true);

    const reAttempt = await t.mutation(internal.payments.ops.preparePayment, {
      now: seeded.now + 5000,
      orderId: seeded.orderId,
      ownerId: seeded.owner.userId,
    });
    expect(reAttempt.paymentId).toBe(attempt.paymentId);
    expect(reAttempt.outTradeNo).not.toBe(attempt.outTradeNo);
    expect(reAttempt.outTradeNo.length).toBeLessThanOrEqual(32);

    const ref = await t.query(internal.payments.ops.getPaymentForOwner, {
      orderId: seeded.orderId,
      ownerId: seeded.owner.userId,
      paymentId: attempt.paymentId,
    });
    expect(ref.status).toBe("PREPARING");

    expect(
      await t.query(internal.payments.ops.getPaymentOutTradeNoForOrder, {
        orderId: seeded.orderId,
      }),
    ).toBe(reAttempt.outTradeNo);

    expect(
      await t.mutation(internal.payments.ops.markPaymentFailed, {
        message: "二次预下单失败（旧 prepayId 已清理）",
        now: seeded.now + 5500,
        paymentId: attempt.paymentId,
      }),
    ).toBe(true);

    await expectConvexError(
      t.query(internal.payments.ops.getPaymentForOwner, {
        orderId: seeded.orderId,
        ownerId: seeded.sitter.userId,
        paymentId: attempt.paymentId,
      }),
      { code: "NOT_FOUND" },
    );
    await expectConvexError(
      t.query(internal.payments.ops.getPaymentForOwner, {
        orderId: "bad",
        ownerId: seeded.owner.userId,
        paymentId: "bad",
      }),
      { code: "NOT_FOUND" },
    );

    await expectConvexError(
      t.mutation(internal.payments.ops.preparePayment, {
        now: seeded.now,
        orderId: "nonexistent",
        ownerId: seeded.owner.userId,
      }),
      { code: "NOT_FOUND" },
    );
    await expectConvexError(
      t.mutation(internal.payments.ops.preparePayment, {
        now: seeded.now,
        orderId: seeded.orderId,
        ownerId: seeded.sitter.userId,
      }),
      { code: "NOT_FOUND" },
    );

    const devSeeded = await seedPaymentOrder(t, { ownerOpenId: "dev:local1" });
    await expectConvexError(
      t.mutation(internal.payments.ops.preparePayment, {
        now: devSeeded.now,
        orderId: devSeeded.orderId,
        ownerId: devSeeded.owner.userId,
      }),
      { code: "CONFLICT", message: "当前登录不是可支付的微信账号" },
    );

    const expiredSeeded = await seedPaymentOrder(t, {
      payDeadlineOffsetMs: -1000,
    });
    await expectConvexError(
      t.mutation(internal.payments.ops.preparePayment, {
        now: expiredSeeded.now,
        orderId: expiredSeeded.orderId,
        ownerId: expiredSeeded.owner.userId,
      }),
      { code: "CONFLICT", message: "中选资格已超时，请重新选择" },
    );

    const paidOrderSeeded = await seedPaymentOrder(t, {
      orderStatus: "PAID",
      taskStatus: "BOOKED",
    });
    await expectConvexError(
      t.mutation(internal.payments.ops.preparePayment, {
        now: paidOrderSeeded.now,
        orderId: paidOrderSeeded.orderId,
        ownerId: paidOrderSeeded.owner.userId,
      }),
      { code: "CONFLICT", message: "订单当前状态不能发起支付" },
    );

    const badAmountSeeded = await seedPaymentOrder(t, { amountFen: 0 });
    await expectConvexError(
      t.mutation(internal.payments.ops.preparePayment, {
        now: badAmountSeeded.now,
        orderId: badAmountSeeded.orderId,
        ownerId: badAmountSeeded.owner.userId,
      }),
      { code: "CONFLICT", message: "订单金额无效" },
    );

    const wrongTaskStatus = await seedPaymentOrder(t, {
      taskStatus: "CANCELLED",
    });
    await expectConvexError(
      t.mutation(internal.payments.ops.preparePayment, {
        now: wrongTaskStatus.now,
        orderId: wrongTaskStatus.orderId,
        ownerId: wrongTaskStatus.owner.userId,
      }),
      { code: "CONFLICT", message: "任务状态已变化，不能支付" },
    );
  });

  test("applies on-time payment notice atomically, creates frozen settlement, and enforces idempotency", async () => {
    const t = createTestConvex();
    const seeded = await seedPaymentOrder(t);
    const attempt = await t.mutation(internal.payments.ops.preparePayment, {
      now: seeded.now,
      orderId: seeded.orderId,
      ownerId: seeded.owner.userId,
    });

    await expectConvexError(
      t.mutation(internal.payments.ops.applyPaymentNotice, {
        amountFen: seeded.amountFen,
        now: seeded.now,
        outTradeNo: attempt.outTradeNo,
        successAt: seeded.now,
        tradeState: "NOTPAY",
        transactionId: "wx_tx_1",
      }),
      { code: "CONFLICT" },
    );
    await expectConvexError(
      t.mutation(internal.payments.ops.applyPaymentNotice, {
        amountFen: seeded.amountFen,
        now: seeded.now,
        outTradeNo: attempt.outTradeNo,
        successAt: seeded.now,
        tradeState: "SUCCESS",
        transactionId: "   ",
      }),
      { code: "VALIDATION_ERROR" },
    );
    await expectConvexError(
      t.mutation(internal.payments.ops.applyPaymentNotice, {
        amountFen: seeded.amountFen + 1,
        now: seeded.now,
        outTradeNo: attempt.outTradeNo,
        successAt: seeded.now,
        tradeState: "SUCCESS",
        transactionId: "wx_tx_1",
      }),
      { code: "VALIDATION_ERROR" },
    );
    await expectConvexError(
      t.mutation(internal.payments.ops.applyPaymentNotice, {
        amountFen: seeded.amountFen,
        now: seeded.now,
        outTradeNo: "zoo_missing",
        successAt: seeded.now,
        tradeState: "SUCCESS",
        transactionId: "wx_tx_1",
      }),
      { code: "NOT_FOUND" },
    );

    const applied = await t.mutation(internal.payments.ops.applyPaymentNotice, {
      amountFen: seeded.amountFen,
      now: seeded.now + 5000,
      outTradeNo: attempt.outTradeNo,
      successAt: seeded.now + 4000,
      tradeState: "SUCCESS",
      transactionId: "wx_tx_success_1",
    });

    expect(applied).toEqual({
      late: false,
      orderId: seeded.orderId,
      paymentId: attempt.paymentId,
    });

    const dupApplied = await t.mutation(
      internal.payments.ops.applyPaymentNotice,
      {
        amountFen: seeded.amountFen,
        now: seeded.now + 6000,
        outTradeNo: attempt.outTradeNo,
        successAt: seeded.now + 4000,
        tradeState: "SUCCESS",
        transactionId: "wx_tx_success_1",
      },
    );
    expect(dupApplied.late).toBe(false);

    await expectConvexError(
      t.mutation(internal.payments.ops.applyPaymentNotice, {
        amountFen: seeded.amountFen,
        now: seeded.now + 7000,
        outTradeNo: attempt.outTradeNo,
        successAt: seeded.now + 4000,
        tradeState: "SUCCESS",
        transactionId: "wx_tx_different",
      }),
      { code: "CONFLICT", message: "支付交易号冲突" },
    );

    const state = await t.run(async (ctx) => {
      const order = await ctx.db.get("orders", seeded.orderId);
      const task = await ctx.db.get("tasks", seeded.taskId);
      const payment = await ctx.db.get("payments", attempt.paymentId);
      const settlement = await ctx.db
        .query("settlementRecords")
        .withIndex("by_order_id", (q) => q.eq("orderId", seeded.orderId))
        .first();

      return { order, payment, settlement, task };
    });

    expect(state.order?.status).toBe("PAID");
    expect(state.task?.status).toBe("BOOKED");
    expect(state.payment?.status).toBe("PAID");
    expect(state.settlement?.status).toBe("NOT_READY");
    expect(state.settlement?.ownerPayFen).toBe(seeded.amountFen);

    const second = await seedPaymentOrder(t, { now: seeded.now });
    const secondAttempt = await t.mutation(
      internal.payments.ops.preparePayment,
      {
        now: second.now,
        orderId: second.orderId,
        ownerId: second.owner.userId,
      },
    );
    await expectConvexError(
      t.mutation(internal.payments.ops.applyPaymentNotice, {
        amountFen: second.amountFen,
        now: second.now,
        outTradeNo: secondAttempt.outTradeNo,
        successAt: second.now,
        tradeState: "SUCCESS",
        transactionId: "wx_tx_success_1",
      }),
      { code: "CONFLICT", message: "微信支付交易号已被使用" },
    );
  });

  test("handles late payment, superseded & re-paid PAID_LATE refund guards, normal refund, expiry, and workpool fan-out", async () => {
    const t = createTestConvex();
    const seeded = await seedPaymentOrder(t, {
      withBids: true,
      withSlots: 2,
    });
    const oldAttempt = await t.mutation(internal.payments.ops.preparePayment, {
      now: seeded.now,
      orderId: seeded.orderId,
      ownerId: seeded.owner.userId,
    });

    const expireAt = seeded.now + 11 * 60 * 1000;
    const expiredList = await t.run(
      async (ctx) =>
        await listExpiredPendingPaymentsForReconcileQuery(ctx, {
          limit: 20,
          now: expireAt,
        }),
    );
    expect(expiredList).toHaveLength(1);
    expect(expiredList[0]?.candidate.orderId).toBe(seeded.orderId);

    const expiredOk = await t.mutation(
      internal.payments.ops.expirePendingPayment,
      { now: expireAt, orderId: seeded.orderId },
    );
    expect(expiredOk).toBe(true);
    expect(
      await t.mutation(internal.payments.ops.expirePendingPayment, {
        now: expireAt,
        orderId: seeded.orderId,
      }),
    ).toBe(false);

    const reopenedState = await t.run(async (ctx) => {
      const task = await ctx.db.get("tasks", seeded.taskId);
      const order = await ctx.db.get("orders", seeded.orderId);
      const payment = await ctx.db.get("payments", oldAttempt.paymentId);
      const bids = await ctx.db
        .query("bids")
        .withIndex("by_task_id_and_status", (q) =>
          q.eq("taskId", seeded.taskId).eq("status", "ACTIVE"),
        )
        .take(10);
      const slots = await ctx.db
        .query("studentSlots")
        .withIndex("by_order_id", (q) => q.eq("orderId", seeded.orderId))
        .take(10);

      return { bids, order, payment, slots, task };
    });

    expect(reopenedState.task?.status).toBe("BIDDING");
    expect(reopenedState.order?.status).toBe("CANCELLED");
    expect(reopenedState.payment?.status).toBe("CLOSED");
    expect(reopenedState.bids).toHaveLength(2);
    expect(reopenedState.slots).toHaveLength(0);

    const liveOrderId = await t.run(async (ctx) => {
      const oid = await ctx.db.insert(
        "orders",
        makeOrderDoc(seeded.taskId, seeded.owner.userId, seeded.sitter.userId, {
          amountFen: seeded.amountFen,
          baseAmountFen: 5000,
          community: "朗润园",
          feeFen: 1050,
          ownerFeeFen: 300,
          paidAt: expireAt + 5000,
          sitterFeeFen: 750,
          status: "PAID",
          studentFen: 4250,
          timeWindow: "09:00-10:00",
        }),
      );

      await ctx.db.patch("tasks", seeded.taskId, {
        orderId: oid,
        status: "BOOKED",
      });
      await ctx.db.insert("studentSlots", {
        orderId: oid,
        slotAt: seeded.now + 4 * 60 * 60 * 1000,
        studentId: seeded.sitter.userId,
      });

      return oid;
    });

    const lateResult = await t.mutation(
      internal.payments.ops.applyPaymentNotice,
      {
        amountFen: seeded.amountFen,
        now: expireAt + 10_000,
        outTradeNo: oldAttempt.outTradeNo,
        successAt: expireAt + 9000,
        tradeState: "SUCCESS",
        transactionId: "wx_tx_late_superseded",
      },
    );
    expect(lateResult.late).toBe(true);

    const lateRefund = await t.run(async (ctx) => {
      return await ctx.db
        .query("refunds")
        .withIndex("by_order_id", (q) => q.eq("orderId", seeded.orderId))
        .first();
    });
    expect(lateRefund?.status).toBe("REQUESTED");
    expect(lateRefund?.wechatRefundId).toBeUndefined();
    expect(lateRefund?.outRefundNo).toBe(
      await makeOutRefundNo(seeded.orderId, 1),
    );

    if (lateRefund !== null) {
      const fetchedByNo = await t.query(
        internal.payments.ops.getRefundByOutRefundNo,
        { outRefundNo: lateRefund.outRefundNo },
      );
      expect(fetchedByNo?.id).toBe(lateRefund._id);

      await t.mutation(internal.payments.ops.startRefund, {
        actor: "admin",
        id: lateRefund._id,
      });

      const processing = await t.run(
        async (ctx) =>
          await listProcessingRefundsQuery(ctx, {
            limit: 20,
            now: Date.now(),
          }),
      );
      expect(processing.some((item) => item.refundId === lateRefund._id)).toBe(
        true,
      );

      const closedRes = await t.mutation(
        internal.payments.ops.applyRefundResult,
        {
          amountFen: lateRefund.amountFen,
          now: expireAt + 20_000,
          refundId: lateRefund._id,
          status: "CLOSED",
          successAt: null,
          wechatRefundId: "wx_ref_closed",
        },
      );
      expect(closedRes.status).toBe("FAILED");

      const succeededRes = await t.mutation(
        internal.payments.ops.applyRefundResult,
        {
          amountFen: lateRefund.amountFen,
          now: expireAt + 30_000,
          refundId: lateRefund._id,
          status: "SUCCESS",
          successAt: expireAt + 29_000,
          wechatRefundId: "wx_ref_ok",
        },
      );
      expect(succeededRes.status).toBe("SUCCESS");

      const afterSuperseded = await t.run(async (ctx) => {
        const task = await ctx.db.get("tasks", seeded.taskId);
        const liveOrder = await ctx.db.get("orders", liveOrderId);
        const oldOrder = await ctx.db.get("orders", seeded.orderId);
        const liveSlots = await ctx.db
          .query("studentSlots")
          .withIndex("by_order_id", (q) => q.eq("orderId", liveOrderId))
          .take(5);

        return { liveOrder, liveSlots, oldOrder, task };
      });
      expect(afterSuperseded.task?.status).toBe("BOOKED");
      expect(afterSuperseded.task?.orderId).toBe(liveOrderId);
      expect(afterSuperseded.liveOrder?.status).toBe("PAID");
      expect(afterSuperseded.liveSlots).toHaveLength(1);
      expect(afterSuperseded.oldOrder?.status).toBe("REFUNDED");
    }

    const repaidSeeded = await seedPaymentOrder(t, {
      orderStatus: "PAID",
      taskStatus: "BOOKED",
      withSlots: 2,
    });
    const repaidLateRefundId = await t.run(async (ctx) => {
      await ctx.db.insert(
        "settlementRecords",
        makeSettlementDoc(repaidSeeded.orderId, repaidSeeded.sitter.userId, {
          baseAmountFen: 5000,
          ownerFeeFen: 300,
          ownerPayFen: repaidSeeded.amountFen,
          platformRevenueFen: 1050,
          sitterFeeFen: 750,
          sitterPayoutFen: 4250,
          status: "NOT_READY",
          taskId: repaidSeeded.taskId,
          updatedAt: repaidSeeded.now,
        }),
      );
      await ctx.db.insert("payments", {
        amountFen: repaidSeeded.amountFen,
        lastError: "",
        orderId: repaidSeeded.orderId,
        outTradeNo: "zoo_repaid_primary",
        paidAt: repaidSeeded.now,
        status: "PAID",
        updatedAt: repaidSeeded.now,
        wechatTransactionId: "wx_tx_repaid_primary",
      });
      const dupLatePaymentId = await ctx.db.insert("payments", {
        amountFen: repaidSeeded.amountFen,
        lastError: "",
        orderId: repaidSeeded.orderId,
        outTradeNo: "zoo_repaid_late_dup",
        paidAt: repaidSeeded.now + 1000,
        status: "PAID_LATE",
        updatedAt: repaidSeeded.now + 1000,
        wechatTransactionId: "wx_tx_repaid_late_dup",
      });

      return await ctx.db.insert("refunds", {
        amountFen: repaidSeeded.amountFen,
        lastError: "",
        orderId: repaidSeeded.orderId,
        outRefundNo: "zooR_repaid_late_dup",
        paymentId: dupLatePaymentId,
        reason: "重复超时支付原路退回",
        requestedBy: repaidSeeded.owner.userId,
        reviewedBy: "admin",
        status: "PROCESSING",
        succeededAt: null,
        totalFen: repaidSeeded.amountFen,
        updatedAt: repaidSeeded.now + 2000,
        wechatRefundId: "",
      });
    });

    const dupRefundResult = await t.mutation(
      internal.payments.ops.applyRefundResult,
      {
        amountFen: repaidSeeded.amountFen,
        now: repaidSeeded.now + 3000,
        refundId: repaidLateRefundId,
        status: "SUCCESS",
        successAt: repaidSeeded.now + 3000,
        wechatRefundId: "wx_ref_repaid_late_dup",
      },
    );
    expect(dupRefundResult.status).toBe("SUCCESS");

    const repaidAfterLateRefund = await t.run(async (ctx) => ({
      order: await ctx.db.get("orders", repaidSeeded.orderId),
      settlement: await ctx.db
        .query("settlementRecords")
        .withIndex("by_order_id", (q) => q.eq("orderId", repaidSeeded.orderId))
        .first(),
      slots: await ctx.db
        .query("studentSlots")
        .withIndex("by_order_id", (q) => q.eq("orderId", repaidSeeded.orderId))
        .take(5),
      task: await ctx.db.get("tasks", repaidSeeded.taskId),
    }));
    expect(repaidAfterLateRefund.order?.status).toBe("PAID");
    expect(repaidAfterLateRefund.task?.status).toBe("BOOKED");
    expect(repaidAfterLateRefund.slots).toHaveLength(2);
    expect(repaidAfterLateRefund.settlement?.status).toBe("NOT_READY");

    const nearStartSeeded = await seedPaymentOrder(t, {
      startAtOffsetMs: 30 * 60 * 1000,
      withBids: true,
    });
    const nearVisits = await t.run(async (ctx) => {
      await ctx.db.patch("orders", nearStartSeeded.orderId, {
        autoConfirmAt: nearStartSeeded.now + 24 * 60 * 60 * 1000,
      });
      const boundVisitId = await ctx.db.insert("taskVisits", {
        arriveDistanceM: 0,
        arrivePhotoStorageId: null,
        arrivePhotoUrl: "",
        checkInAt: null,
        checkInLat: 0,
        checkInLng: 0,
        checklistDone: [],
        completedAt: null,
        dayIndex: 1,
        durationSeconds: 0,
        leaveDistanceM: 0,
        leaveLat: 0,
        leaveLng: 0,
        leavePhotoStorageId: null,
        leavePhotoUrl: "",
        notes: "",
        orderId: nearStartSeeded.orderId,
        photoStorageIds: [],
        photoUrls: [],
        status: "PENDING",
        taskId: nearStartSeeded.taskId,
        timeWindow: "09:00-10:00",
        visitDate: "2026-12-12",
      });
      const unboundVisitId = await ctx.db.insert("taskVisits", {
        arriveDistanceM: 0,
        arrivePhotoStorageId: null,
        arrivePhotoUrl: "",
        checkInAt: null,
        checkInLat: 0,
        checkInLng: 0,
        checklistDone: [],
        completedAt: null,
        dayIndex: 2,
        durationSeconds: 0,
        leaveDistanceM: 0,
        leaveLat: 0,
        leaveLng: 0,
        leavePhotoStorageId: null,
        leavePhotoUrl: "",
        notes: "",
        orderId: null,
        photoStorageIds: [],
        photoUrls: [],
        status: "PENDING",
        taskId: nearStartSeeded.taskId,
        timeWindow: "09:00-10:00",
        visitDate: "2026-12-13",
      });

      return { boundVisitId, unboundVisitId };
    });
    const nearExpire = await t.mutation(
      internal.payments.ops.expirePendingPayment,
      {
        now: nearStartSeeded.now + 11 * 60 * 1000,
        orderId: nearStartSeeded.orderId,
      },
    );
    expect(nearExpire).toBe(true);
    const nearAfter = await t.run(async (ctx) => ({
      boundVisit: await ctx.db.get("taskVisits", nearVisits.boundVisitId),
      order: await ctx.db.get("orders", nearStartSeeded.orderId),
      task: await ctx.db.get("tasks", nearStartSeeded.taskId),
      unboundVisit: await ctx.db.get("taskVisits", nearVisits.unboundVisitId),
    }));
    expect(nearAfter.task?.status).toBe("EXPIRED");
    expect(nearAfter.order?.status).toBe("CANCELLED");
    expect(nearAfter.order?.autoConfirmAt).toBeNull();
    expect(nearAfter.boundVisit?.orderId).toBeNull();
    expect(nearAfter.unboundVisit?.orderId).toBeNull();

    stubWeChatPayEnv();
    const normalSeeded = await seedPaymentOrder(t, { withSlots: 1 });
    const normalAttempt = await t.mutation(
      internal.payments.ops.preparePayment,
      {
        now: normalSeeded.now,
        orderId: normalSeeded.orderId,
        ownerId: normalSeeded.owner.userId,
      },
    );
    await t.mutation(internal.payments.ops.applyPaymentNotice, {
      amountFen: normalSeeded.amountFen,
      now: normalSeeded.now + 1000,
      outTradeNo: normalAttempt.outTradeNo,
      successAt: normalSeeded.now + 1000,
      tradeState: "SUCCESS",
      transactionId: "wx_tx_normal_refund",
    });

    await expectConvexError(
      t.mutation(internal.payments.ops.requestRefund, {
        now: normalSeeded.now + 2000,
        orderId: normalSeeded.orderId,
        ownerId: normalSeeded.sitter.userId,
        reason: "非主人",
      }),
      { code: "FORBIDDEN" },
    );
    await expectConvexError(
      t.mutation(internal.payments.ops.requestRefund, {
        now: normalSeeded.now + 2000,
        orderId: normalSeeded.orderId,
        ownerId: normalSeeded.owner.userId,
        reason: "原".repeat(81),
      }),
      { code: "VALIDATION_ERROR" },
    );

    const requested = await t.mutation(internal.payments.ops.requestRefund, {
      now: normalSeeded.now + 2000,
      orderId: normalSeeded.orderId,
      ownerId: normalSeeded.owner.userId,
    });
    expect(requested.status).toBe("REQUESTED");
    expect(requested.reason).toBe("主人申请取消服务并退款");

    const requestedAgain = await t.mutation(
      internal.payments.ops.requestRefund,
      {
        now: normalSeeded.now + 3000,
        orderId: normalSeeded.orderId,
        ownerId: normalSeeded.owner.userId,
        reason: "重复申请",
      },
    );
    expect(requestedAgain.id).toBe(requested.id);

    await expectConvexError(
      t.mutation(internal.payments.ops.applyRefundResult, {
        amountFen: requested.amountFen,
        now: normalSeeded.now + 4000,
        refundId: requested.id,
        status: "SUCCESS",
        successAt: null,
        wechatRefundId: "wx_premature",
      }),
      { code: "CONFLICT" },
    );

    await t.mutation(internal.payments.ops.startRefund, {
      actor: "admin",
      id: requested.id,
    });

    const stillProcessing = await t.mutation(
      internal.payments.ops.applyRefundResult,
      {
        amountFen: requested.amountFen,
        now: normalSeeded.now + 5000,
        refundId: requested.id,
        status: "PROCESSING",
        successAt: null,
        wechatRefundId: "wx_ref_proc",
      },
    );
    expect(stillProcessing.status).toBe("PROCESSING");
    expect(stillProcessing.wechatRefundId).toBe("wx_ref_proc");

    const failedNormal = await t.mutation(
      internal.payments.ops.applyRefundResult,
      {
        amountFen: requested.amountFen,
        now: normalSeeded.now + 6000,
        refundId: requested.id,
        status: "ABNORMAL",
        successAt: null,
        wechatRefundId: "wx_ref_abn",
      },
    );
    expect(failedNormal.status).toBe("FAILED");
    const restoredNormal = await t.run(async (ctx) => ({
      order: await ctx.db.get("orders", normalSeeded.orderId),
      task: await ctx.db.get("tasks", normalSeeded.taskId),
    }));
    expect(restoredNormal.order?.status).toBe("PAID");
    expect(restoredNormal.task?.status).toBe("BOOKED");

    await expectConvexError(
      t.mutation(internal.payments.ops.applyRefundResult, {
        amountFen: requested.amountFen,
        now: normalSeeded.now + 7000,
        refundId: requested.id,
        status: "UNKNOWN",
        successAt: null,
        wechatRefundId: "wx_ref_u",
      }),
      { code: "VALIDATION_ERROR" },
    );
    await expectConvexError(
      t.mutation(internal.payments.ops.applyRefundResult, {
        amountFen: requested.amountFen - 1,
        now: normalSeeded.now + 7000,
        refundId: requested.id,
        status: "SUCCESS",
        successAt: null,
        wechatRefundId: "wx_ref_u",
      }),
      { code: "VALIDATION_ERROR" },
    );

    const finalRefund = await t.mutation(
      internal.payments.ops.applyRefundResult,
      {
        amountFen: requested.amountFen,
        now: normalSeeded.now + 8000,
        refundId: requested.id,
        status: "SUCCESS",
        successAt: null,
        wechatRefundId: "wx_ref_done",
      },
    );
    expect(finalRefund.status).toBe("SUCCESS");

    const idempotentRefund = await t.mutation(
      internal.payments.ops.applyRefundResult,
      {
        amountFen: requested.amountFen,
        now: normalSeeded.now + 9000,
        refundId: requested.id,
        status: "SUCCESS",
        successAt: null,
        wechatRefundId: "wx_ref_done",
      },
    );
    expect(idempotentRefund.status).toBe("SUCCESS");

    const afterNormalRefund = await t.run(async (ctx) => ({
      order: await ctx.db.get("orders", normalSeeded.orderId),
      settlement: await ctx.db
        .query("settlementRecords")
        .withIndex("by_order_id", (q) => q.eq("orderId", normalSeeded.orderId))
        .first(),
      slots: await ctx.db
        .query("studentSlots")
        .withIndex("by_order_id", (q) => q.eq("orderId", normalSeeded.orderId))
        .take(5),
      task: await ctx.db.get("tasks", normalSeeded.taskId),
    }));
    expect(afterNormalRefund.order?.status).toBe("REFUNDED");
    expect(afterNormalRefund.task?.status).toBe("CANCELLED");
    expect(afterNormalRefund.slots).toHaveLength(0);
    expect(afterNormalRefund.settlement?.status).toBe("CANCELLED");

    const idleMaint = await t.mutation(
      internal.payments.ops.enqueueReconcileMaintenance,
      {},
    );
    expect(idleMaint).toEqual({
      enqueuedExpiredPayments: 0,
      enqueuedRefunds: 0,
      enqueuedTransfers: 0,
    });

    const fanoutExpired = await seedPaymentOrder(t, {
      payDeadlineOffsetMs: -5000,
    });
    const fanoutRefundOrder = await seedPaymentOrder(t);
    const fanoutRefundAttempt = await t.mutation(
      internal.payments.ops.preparePayment,
      {
        now: fanoutRefundOrder.now,
        orderId: fanoutRefundOrder.orderId,
        ownerId: fanoutRefundOrder.owner.userId,
      },
    );
    await t.mutation(internal.payments.ops.applyPaymentNotice, {
      amountFen: fanoutRefundOrder.amountFen,
      now: fanoutRefundOrder.now + 500,
      outTradeNo: fanoutRefundAttempt.outTradeNo,
      successAt: fanoutRefundOrder.now + 500,
      tradeState: "SUCCESS",
      transactionId: "wx_tx_fanout_refund",
    });
    const fanoutRefund = await t.mutation(internal.payments.ops.requestRefund, {
      now: fanoutRefundOrder.now + 600,
      orderId: fanoutRefundOrder.orderId,
      ownerId: fanoutRefundOrder.owner.userId,
    });
    await t.mutation(internal.payments.ops.startRefund, {
      actor: "admin",
      id: fanoutRefund.id,
    });
    await t.run(async (ctx) => {
      await ctx.db.insert("withdrawalRequests", {
        amountFen: 6000,
        channel: "WECHAT_CHANGE",
        channelOrderId: "",
        feeFen: 0,
        netAmountFen: 6000,
        note: "",
        outBillNo: "W_fanout_1",
        processedAt: null,
        settlementIds: [],
        sitterId: fanoutExpired.sitter.userId,
        status: "PROCESSING",
        updatedAt: fanoutExpired.now,
      });
    });

    const fanoutMaint = await t.mutation(
      internal.payments.ops.enqueueReconcileMaintenance,
      { batchSize: 10 },
    );
    expect(fanoutMaint).toEqual({
      enqueuedExpiredPayments: 1,
      enqueuedRefunds: 1,
      enqueuedTransfers: 1,
    });

    await t.run(async (ctx) => {
      await cancelAllWorkpools(ctx);
    });
  });

  test("routes all 6 payments HTTP endpoints with Bearer auth, raw webhook envelopes, and validation", async () => {
    const t = createTestConvex();
    const seeded = await seedPaymentOrder(t, { withSlots: 1 });
    const attempt = await t.mutation(internal.payments.ops.preparePayment, {
      now: seeded.now,
      orderId: seeded.orderId,
      ownerId: seeded.owner.userId,
    });
    await t.mutation(internal.payments.ops.applyPaymentNotice, {
      amountFen: seeded.amountFen,
      now: seeded.now + 1000,
      outTradeNo: attempt.outTradeNo,
      successAt: seeded.now + 1000,
      tradeState: "SUCCESS",
      transactionId: "wx_tx_http_1",
    });

    const runAction = vi.fn(
      async (
        ref: Parameters<typeof getFunctionName>[0],
        args?: Record<string, unknown>,
      ): Promise<unknown> => {
        const fnName = getFunctionName(ref);

        if (fnName === "payments/node:createChallenge") {
          return {
            orderId: seeded.orderId,
            outTradeNo: attempt.outTradeNo,
            params: {
              nonceStr: "nonce123",
              package: "prepay_id=wx_prepay_http",
              paySign: "sig_abc",
              signType: "RSA",
              timeStamp: "1800000000",
            },
            paymentId: attempt.paymentId,
          };
        }

        if (fnName === "payments/node:syncPayment") {
          return {
            orderId: seeded.orderId,
            paymentId: attempt.paymentId,
            status: "PAID",
          };
        }

        if (
          fnName === "payments/node:handlePaymentNotification" ||
          fnName === "payments/node:handleRefundNotification" ||
          fnName === "payments/node:handleTransferNotification"
        ) {
          return { args, handled: true, late: false };
        }

        return null;
      },
    );
    const client = createDomainRouterClient(t, paymentsHttp, { runAction });

    const unauthPay = await client.post(
      `/v1/orders/${seeded.orderId}/payments`,
    );
    expect(unauthPay.status).toBe(401);

    const createPayResp = await client.post(
      `/v1/orders/${seeded.orderId}/payments`,
      { token: seeded.owner.token },
    );
    expect(createPayResp.status).toBe(201);
    expect(createPayResp.json).toMatchObject({
      data: { paymentId: attempt.paymentId },
    });

    const syncResp = await client.get(
      `/v1/orders/${seeded.orderId}/payments/${attempt.paymentId}`,
      { token: seeded.owner.token },
    );
    expect(syncResp.status).toBe(200);
    expect(syncResp.json).toMatchObject({
      data: {
        id: seeded.taskId,
        order: { id: seeded.orderId, status: "PAID" },
        pet: { name: expect.stringContaining("糯米") as string },
        status: "BOOKED",
      },
    });

    const postSyncResp = await client.post(
      `/v1/orders/${seeded.orderId}/payments/${attempt.paymentId}/sync`,
      { token: seeded.owner.token },
    );
    expect(postSyncResp.status).toBe(200);
    expect(postSyncResp.json).toMatchObject({
      data: {
        id: seeded.taskId,
        order: { id: seeded.orderId, status: "PAID" },
      },
    });

    const unconfiguredRefund = await client.post(
      `/v1/orders/${seeded.orderId}/refunds`,
      { body: { reason: "临时有事" }, token: seeded.owner.token },
    );
    expect(unconfiguredRefund.status).toBe(503);

    stubWeChatPayEnv();
    const rejectedOwnerIdRefund = await client.post(
      `/v1/orders/${seeded.orderId}/refunds`,
      {
        body: { ownerId: seeded.owner.userId, reason: "临时有事" },
        token: seeded.owner.token,
      },
    );
    expect(rejectedOwnerIdRefund.status).toBe(400);

    const refundResp = await client.post(
      `/v1/orders/${seeded.orderId}/refunds`,
      { body: { reason: "临时有事" }, token: seeded.owner.token },
    );
    expect(refundResp.status).toBe(201);
    expect(refundResp.json).toMatchObject({
      data: { reason: "临时有事", status: "REQUESTED" },
    });

    const emptyNotify = await client.post("/v1/payments/wechat/notify", {
      rawBody: "",
    });
    expect(emptyNotify.status).toBe(200);
    expect(runAction).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ rawBody: "" }),
    );

    const oversizedBody = "x".repeat(2 * 1024 * 1024 + 1);
    const oversizedPayNotify = await client.post("/v1/payments/wechat/notify", {
      rawBody: oversizedBody,
    });
    expect(oversizedPayNotify.status).toBe(400);
    expect(oversizedPayNotify.json).toEqual({
      code: "FAIL",
      message: "回调内容无效",
    });

    const oversizedRefundNotify = await client.post(
      "/v1/refunds/wechat/notify",
      { rawBody: oversizedBody },
    );
    expect(oversizedRefundNotify.status).toBe(400);
    expect(oversizedRefundNotify.json).toEqual({
      code: "FAIL",
      message: "回调内容无效",
    });

    const oversizedTransferNotify = await client.post(
      "/v1/transfers/wechat/notify",
      { rawBody: oversizedBody },
    );
    expect(oversizedTransferNotify.status).toBe(400);
    expect(oversizedTransferNotify.json).toEqual({
      code: "FAIL",
      message: "回调内容无效",
    });

    const unconfiguredClient = createDomainRouterClient(t, paymentsHttp, {
      runAction: vi.fn().mockRejectedValue(
        new ConvexError({
          code: "PAYMENT_NOT_CONFIGURED",
          message: "微信支付尚未配置，请联系平台管理员",
        }),
      ),
    });
    const unconfiguredEmptyNotify = await unconfiguredClient.post(
      "/v1/payments/wechat/notify",
      { rawBody: "" },
    );
    expect(unconfiguredEmptyNotify.status).toBe(503);
    expect(unconfiguredEmptyNotify.json).toEqual({
      code: "FAIL",
      message: "微信支付尚未配置，请联系平台管理员",
    });

    const badSigClient = createDomainRouterClient(t, paymentsHttp, {
      runAction: vi.fn().mockRejectedValue(
        new ConvexError({
          code: "INVALID_NOTIFICATION",
          message: "微信支付回调验签失败",
        }),
      ),
    });
    const badSigNotify = await badSigClient.post("/v1/payments/wechat/notify", {
      rawBody: "{}",
    });
    expect(badSigNotify.status).toBe(401);
    expect(badSigNotify.json).toEqual({
      code: "FAIL",
      message: "微信支付回调验签失败",
    });

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {
      return;
    });
    const crashWebhookClient = createDomainRouterClient(t, paymentsHttp, {
      runAction: vi.fn().mockRejectedValue(new Error("boom")),
    });
    const crashNotify = await crashWebhookClient.post(
      "/v1/payments/wechat/notify",
      { rawBody: "{}" },
    );
    expect(crashNotify.status).toBe(500);
    expect(crashNotify.json).toEqual({
      code: "FAIL",
      message: "回调处理失败",
    });
    expect(errorSpy).toHaveBeenCalled();

    const payNotify = await client.post("/v1/payments/wechat/notify", {
      headers: {
        "Wechatpay-Nonce": "n1",
        "Wechatpay-Serial": "s1",
        "Wechatpay-Signature": "sig1",
        "Wechatpay-Timestamp": "1800000000",
      },
      rawBody: JSON.stringify({ event_type: "TRANSACTION.SUCCESS" }),
    });
    expect(payNotify.status).toBe(200);
    expect(payNotify.json).toEqual({ code: "SUCCESS", message: "成功" });

    const refundNotify = await client.post("/v1/refunds/wechat/notify", {
      headers: {
        "Wechatpay-Nonce": "n2",
        "Wechatpay-Serial": "s2",
        "Wechatpay-Signature": "sig2",
        "Wechatpay-Timestamp": "1800000000",
      },
      rawBody: JSON.stringify({ event_type: "REFUND.SUCCESS" }),
    });
    expect(refundNotify.status).toBe(200);
    expect(refundNotify.json).toEqual({ code: "SUCCESS", message: "成功" });

    const transferNotify = await client.post("/v1/transfers/wechat/notify", {
      headers: {
        "Wechatpay-Nonce": "n3",
        "Wechatpay-Serial": "s3",
        "Wechatpay-Signature": "sig3",
        "Wechatpay-Timestamp": "1800000000",
      },
      rawBody: JSON.stringify({ event_type: "MCHTRANSFER.BILL.FINISHED" }),
    });
    expect(transferNotify.status).toBe(200);
    expect(transferNotify.json).toEqual({ code: "SUCCESS", message: "成功" });

    const missingHeaderNotify = await client.post(
      "/v1/payments/wechat/notify",
      {
        rawBody: JSON.stringify({ event_type: "TRANSACTION.SUCCESS" }),
      },
    );
    expect(missingHeaderNotify.status).toBe(200);
  });

  test("covers remaining payment edge cases, state guards, and query fallbacks", async () => {
    const t = createTestConvex();
    const seeded = await seedPaymentOrder(t);

    expect(
      await t.query(internal.payments.ops.getPaymentOutTradeNoForOrder, {
        orderId: seeded.orderId,
      }),
    ).toBeNull();
    expect(
      await t.query(internal.payments.ops.getRefundByOutRefundNo, {
        outRefundNo: "   ",
      }),
    ).toBeNull();
    expect(
      await t.query(internal.payments.ops.getRefundByOutRefundNo, {
        outRefundNo: "zooR_missing",
      }),
    ).toBeNull();

    const reboundSeeded = await seedPaymentOrder(t);
    await t.run(async (ctx) => {
      await ctx.db.patch("tasks", reboundSeeded.taskId, {
        orderId: seeded.orderId,
      });
    });
    await expectConvexError(
      t.mutation(internal.payments.ops.preparePayment, {
        now: reboundSeeded.now,
        orderId: reboundSeeded.orderId,
        ownerId: reboundSeeded.owner.userId,
      }),
      { code: "CONFLICT", message: "该订单已不是任务当前成交订单" },
    );

    const existingPaidSeeded = await seedPaymentOrder(t);
    const existingPayId = await t.run(async (ctx) => {
      return await ctx.db.insert("payments", {
        amountFen: existingPaidSeeded.amountFen,
        lastError: "",
        orderId: existingPaidSeeded.orderId,
        outTradeNo: "",
        paidAt: null,
        prepayId: "",
        status: "FAILED",
        updatedAt: existingPaidSeeded.now,
        wechatTransactionId: "",
      });
    });
    const rePreparedEmptyOutTrade = await t.mutation(
      internal.payments.ops.preparePayment,
      {
        now: existingPaidSeeded.now,
        orderId: existingPaidSeeded.orderId,
        ownerId: existingPaidSeeded.owner.userId,
      },
    );
    expect(rePreparedEmptyOutTrade.paymentId).toBe(existingPayId);
    expect(rePreparedEmptyOutTrade.outTradeNo.length).toBeLessThanOrEqual(32);

    await t.run(async (ctx) => {
      await ctx.db.patch("payments", existingPayId, { status: "PAID" });
    });
    await expectConvexError(
      t.mutation(internal.payments.ops.preparePayment, {
        now: existingPaidSeeded.now,
        orderId: existingPaidSeeded.orderId,
        ownerId: existingPaidSeeded.owner.userId,
      }),
      { code: "CONFLICT", message: "订单已经支付" },
    );

    expect(
      await t.mutation(internal.payments.ops.markPaymentPrepared, {
        now: existingPaidSeeded.now,
        paymentId: existingPayId,
        prepayId: "ignored",
      }),
    ).toBe(false);

    await expectConvexError(
      t.mutation(internal.payments.ops.applyPaymentNotice, {
        amountFen: existingPaidSeeded.amountFen,
        now: existingPaidSeeded.now,
        outTradeNo: rePreparedEmptyOutTrade.outTradeNo,
        successAt: null,
        tradeState: "SUCCESS",
        transactionId: "wx_conflict_paid_state",
      }),
      { code: "CONFLICT", message: "支付单状态已变化" },
    );

    const currentLateSeeded = await seedPaymentOrder(t, {
      payDeadlineOffsetMs: 1000,
    });
    const currentLateAttempt = await t.mutation(
      internal.payments.ops.preparePayment,
      {
        now: currentLateSeeded.now,
        orderId: currentLateSeeded.orderId,
        ownerId: currentLateSeeded.owner.userId,
      },
    );
    const lateApplied = await t.mutation(
      internal.payments.ops.applyPaymentNotice,
      {
        amountFen: currentLateSeeded.amountFen,
        now: currentLateSeeded.now + 5000,
        outTradeNo: currentLateAttempt.outTradeNo,
        successAt: null,
        tradeState: "SUCCESS",
        transactionId: "wx_tx_current_late",
      },
    );
    expect(lateApplied.late).toBe(true);

    const lateState = await t.run(async (ctx) => ({
      order: await ctx.db.get("orders", currentLateSeeded.orderId),
      payment: await ctx.db.get("payments", currentLateAttempt.paymentId),
      refund: await ctx.db
        .query("refunds")
        .withIndex("by_order_id", (q) =>
          q.eq("orderId", currentLateSeeded.orderId),
        )
        .first(),
      task: await ctx.db.get("tasks", currentLateSeeded.taskId),
    }));
    expect(lateState.task?.status).toBe("REFUNDING");
    expect(lateState.order?.status).toBe("REFUNDING");
    expect(lateState.payment?.status).toBe("PAID_LATE");
    expect(lateState.refund?.status).toBe("REQUESTED");

    stubWeChatPayEnv();
    await expectConvexError(
      t.mutation(internal.payments.ops.requestRefund, {
        now: seeded.now,
        orderId: "bad_id",
        ownerId: seeded.owner.userId,
      }),
      { code: "NOT_FOUND" },
    );
    await expectConvexError(
      t.mutation(internal.payments.ops.requestRefund, {
        now: seeded.now,
        orderId: seeded.orderId,
        ownerId: seeded.owner.userId,
      }),
      { code: "CONFLICT", message: "仅已支付且尚未开始服务的订单可申请退款" },
    );

    const startedPaidSeeded = await seedPaymentOrder(t, {
      orderStatus: "PAID",
      startAtOffsetMs: -60_000,
      taskStatus: "BOOKED",
    });
    await expectConvexError(
      t.mutation(internal.payments.ops.requestRefund, {
        now: startedPaidSeeded.now,
        orderId: startedPaidSeeded.orderId,
        ownerId: startedPaidSeeded.owner.userId,
      }),
      { code: "CONFLICT", message: "服务已开始，请通过客服处理退款" },
    );

    const noPayPaidSeeded = await seedPaymentOrder(t, {
      orderStatus: "PAID",
      taskStatus: "BOOKED",
    });
    await expectConvexError(
      t.mutation(internal.payments.ops.requestRefund, {
        now: noPayPaidSeeded.now,
        orderId: noPayPaidSeeded.orderId,
        ownerId: noPayPaidSeeded.owner.userId,
      }),
      { code: "CONFLICT", message: "未找到可退款的微信支付记录" },
    );

    await t.run(async (ctx) => {
      await ctx.db.insert("payments", {
        amountFen: noPayPaidSeeded.amountFen - 100,
        lastError: "",
        orderId: noPayPaidSeeded.orderId,
        outTradeNo: "zoo_mismatch",
        paidAt: noPayPaidSeeded.now,
        status: "PAID",
        updatedAt: noPayPaidSeeded.now,
        wechatTransactionId: "wx_mismatch",
      });
    });
    await expectConvexError(
      t.mutation(internal.payments.ops.requestRefund, {
        now: noPayPaidSeeded.now,
        orderId: noPayPaidSeeded.orderId,
        ownerId: noPayPaidSeeded.owner.userId,
      }),
      { code: "CONFLICT", message: "支付金额与订单金额不一致" },
    );

    const badOrderStateRefund = await seedPaymentOrder(t);
    const badRefundAttempt = await t.mutation(
      internal.payments.ops.preparePayment,
      {
        now: badOrderStateRefund.now,
        orderId: badOrderStateRefund.orderId,
        ownerId: badOrderStateRefund.owner.userId,
      },
    );
    await t.mutation(internal.payments.ops.applyPaymentNotice, {
      amountFen: badOrderStateRefund.amountFen,
      now: badOrderStateRefund.now + 1000,
      outTradeNo: badRefundAttempt.outTradeNo,
      successAt: badOrderStateRefund.now + 1000,
      tradeState: "SUCCESS",
      transactionId: "wx_tx_bad_order_refund",
    });
    const badRefund = await t.mutation(internal.payments.ops.requestRefund, {
      now: badOrderStateRefund.now + 2000,
      orderId: badOrderStateRefund.orderId,
      ownerId: badOrderStateRefund.owner.userId,
    });
    await t.mutation(internal.payments.ops.startRefund, {
      actor: "admin",
      id: badRefund.id,
    });
    await t.run(async (ctx) => {
      await ctx.db.patch("orders", badOrderStateRefund.orderId, {
        status: "COMPLETED",
      });
    });
    await expectConvexError(
      t.mutation(internal.payments.ops.applyRefundResult, {
        amountFen: badRefund.amountFen,
        now: badOrderStateRefund.now + 3000,
        refundId: badRefund.id,
        status: "SUCCESS",
        successAt: null,
        wechatRefundId: "wx_ref_conflict",
      }),
      { code: "CONFLICT", message: "订单状态已变化" },
    );

    const noOrderExpired = await seedPaymentOrder(t, {
      payDeadlineOffsetMs: -5000,
    });
    await t.run(async (ctx) => {
      await ctx.db.patch("tasks", noOrderExpired.taskId, { orderId: null });
    });
    const listSkippingNullOrder = await t.run(
      async (ctx) =>
        await listExpiredPendingPaymentsForReconcileQuery(ctx, {
          limit: 50,
          now: noOrderExpired.now + 1000,
        }),
    );
    expect(
      listSkippingNullOrder.some(
        (item) => item.candidate.taskId === noOrderExpired.taskId,
      ),
    ).toBe(false);

    const notYetDue = await seedPaymentOrder(t, {
      payDeadlineOffsetMs: 60_000,
    });
    expect(
      await t.mutation(internal.payments.ops.expirePendingPayment, {
        now: notYetDue.now,
        orderId: notYetDue.orderId,
      }),
    ).toBe(false);

    const emptyProcessing = await t.run(
      async (ctx) =>
        await listProcessingRefundsQuery(ctx, {
          limit: 50,
          now: notYetDue.now,
        }),
    );
    expect(Array.isArray(emptyProcessing)).toBe(true);

    const deletedPaymentId = existingPayId;
    await t.run(async (ctx) => {
      await ctx.db.delete("payments", deletedPaymentId);
    });
    expect(
      await t.mutation(internal.payments.ops.markPaymentFailed, {
        message: "missing",
        now: existingPaidSeeded.now,
        paymentId: deletedPaymentId,
      }),
    ).toBe(false);

    const legacySeeded = await seedPaymentOrder(t, {
      payDeadlineOffsetMs: 5000,
      petSnapshot: JSON.stringify({ name: "   " }),
    });
    await t.run(async (ctx) => {
      await ctx.db.patch("orders", legacySeeded.orderId, {
        completedAt: legacySeeded.now,
        confirmedAt: legacySeeded.now,
      });
    });
    const legacyAttempt = await t.mutation(
      internal.payments.ops.preparePayment,
      {
        now: legacySeeded.now,
        orderId: legacySeeded.orderId,
        ownerId: legacySeeded.owner.userId,
      },
    );
    expect(legacyAttempt.description).toBe('上门喂宠服务-{"name":"   "}');

    const lateWithExistingRefund = await seedPaymentOrder(t, {
      payDeadlineOffsetMs: 1000,
    });
    const lateExistAttempt = await t.mutation(
      internal.payments.ops.preparePayment,
      {
        now: lateWithExistingRefund.now,
        orderId: lateWithExistingRefund.orderId,
        ownerId: lateWithExistingRefund.owner.userId,
      },
    );
    await t.run(async (ctx) => {
      await ctx.db.insert("refunds", {
        amountFen: lateWithExistingRefund.amountFen,
        lastError: "",
        orderId: lateWithExistingRefund.orderId,
        outRefundNo: "zooR_preexisting_rejected",
        paymentId: lateExistAttempt.paymentId,
        reason: "rejected",
        requestedBy: lateWithExistingRefund.owner.userId,
        reviewedBy: "admin",
        status: "REJECTED",
        succeededAt: null,
        totalFen: lateWithExistingRefund.amountFen,
        updatedAt: lateWithExistingRefund.now,
      });
      await ctx.db.insert("refunds", {
        amountFen: lateWithExistingRefund.amountFen,
        lastError: "",
        orderId: lateWithExistingRefund.orderId,
        outRefundNo: "zooR_preexisting_active",
        paymentId: lateExistAttempt.paymentId,
        reason: "active",
        requestedBy: lateWithExistingRefund.owner.userId,
        reviewedBy: "",
        status: "REQUESTED",
        succeededAt: null,
        totalFen: lateWithExistingRefund.amountFen,
        updatedAt: lateWithExistingRefund.now,
      });
    });
    const lateWithExistRes = await t.mutation(
      internal.payments.ops.applyPaymentNotice,
      {
        amountFen: lateWithExistingRefund.amountFen,
        now: lateWithExistingRefund.now + 5000,
        outTradeNo: lateExistAttempt.outTradeNo,
        successAt: lateWithExistingRefund.now + 5000,
        tradeState: "SUCCESS",
        transactionId: "wx_tx_late_existing_ref",
      },
    );
    expect(lateWithExistRes.late).toBe(true);

    const noPayExpired = await seedPaymentOrder(t, {
      now: Date.now(),
      payDeadlineOffsetMs: -2000,
      startAtOffsetMs: 10 * 60 * 1000,
    });
    const expiredNoPayList = await t.run(
      async (ctx) =>
        await listExpiredPendingPaymentsForReconcileQuery(ctx, {
          limit: 50,
          now: noPayExpired.now,
        }),
    );
    expect(
      expiredNoPayList.some(
        (item) =>
          item.candidate.orderId === noPayExpired.orderId &&
          item.candidate.outTradeNo === "",
      ),
    ).toBe(true);
    expect(
      await t.mutation(internal.payments.ops.expirePendingPayment, {
        now: noPayExpired.now,
        orderId: noPayExpired.orderId,
      }),
    ).toBe(true);

    const paidExpiredTask = await seedPaymentOrder(t, {
      orderStatus: "PAID",
      payDeadlineOffsetMs: -2000,
      taskStatus: "PENDING_PAYMENT",
    });
    const skipPaidExpired = await t.run(
      async (ctx) =>
        await listExpiredPendingPaymentsForReconcileQuery(ctx, {
          limit: 50,
          now: paidExpiredTask.now,
        }),
    );
    expect(
      skipPaidExpired.some(
        (item) => item.candidate.orderId === paidExpiredTask.orderId,
      ),
    ).toBe(false);

    const closedPayOrder = await seedPaymentOrder(t, {
      payDeadlineOffsetMs: -2000,
    });
    await t.run(async (ctx) => {
      await ctx.db.insert("payments", {
        amountFen: closedPayOrder.amountFen,
        lastError: "",
        orderId: closedPayOrder.orderId,
        outTradeNo: "",
        paidAt: null,
        status: "CLOSED",
        updatedAt: closedPayOrder.now,
      });
    });
    expect(
      await t.mutation(internal.payments.ops.expirePendingPayment, {
        now: closedPayOrder.now,
        orderId: closedPayOrder.orderId,
      }),
    ).toBe(true);

    const emptyOutTradeProcessing = await t.run(async (ctx) => {
      const pid = await ctx.db.insert("payments", {
        amountFen: closedPayOrder.amountFen,
        lastError: "",
        orderId: closedPayOrder.orderId,
        outTradeNo: "",
        paidAt: null,
        status: "PAID",
        updatedAt: closedPayOrder.now,
      });
      const rid = await ctx.db.insert("refunds", {
        amountFen: closedPayOrder.amountFen,
        lastError: "",
        orderId: closedPayOrder.orderId,
        outRefundNo: "zooR_empty_trade",
        paymentId: pid,
        reason: "test",
        requestedBy: closedPayOrder.owner.userId,
        reviewedBy: "admin",
        status: "PROCESSING",
        succeededAt: null,
        totalFen: closedPayOrder.amountFen,
        updatedAt: closedPayOrder.now,
      });

      return rid;
    });
    const procFiltered = await t.run(
      async (ctx) =>
        await listProcessingRefundsQuery(ctx, {
          limit: 50,
          now: closedPayOrder.now,
        }),
    );
    expect(
      procFiltered.some((item) => item.refundId === emptyOutTradeProcessing),
    ).toBe(false);

    await t.run(async (ctx) => {
      await ctx.db.delete("refunds", emptyOutTradeProcessing);
    });
    await expectConvexError(
      t.mutation(internal.payments.ops.applyRefundResult, {
        amountFen: closedPayOrder.amountFen,
        now: closedPayOrder.now,
        refundId: emptyOutTradeProcessing,
        status: "SUCCESS",
        successAt: null,
        wechatRefundId: "wx_gone",
      }),
      { code: "NOT_FOUND" },
    );
  });

  test("rotates reconcile leases fairly across >50 expired payments, refunds, and withdrawals without duplicate snowballing", async () => {
    stubWeChatPayEnv();
    const baseNow = Date.now();
    vi.setSystemTime(baseNow);
    const t = createTestConvex();
    const owner = await createTestUserSession(t, { now: baseNow });
    const sitter = await createTestUserSession(t, { now: baseNow });

    await t.run(async (ctx) => {
      for (let idx = 0; idx < 55; idx += 1) {
        const expTaskId = await ctx.db.insert(
          "tasks",
          makeTaskDoc(owner.userId, {
            payDeadlineAt: baseNow - 60_000 + idx,
            startAt: baseNow + 4 * 3_600_000,
            status: "PENDING_PAYMENT",
          }),
        );
        const expOrderId = await ctx.db.insert(
          "orders",
          makeOrderDoc(expTaskId, owner.userId, sitter.userId, {
            amountFen: 5300,
            status: "UNPAID",
          }),
        );
        await ctx.db.patch("tasks", expTaskId, { orderId: expOrderId });
        await ctx.db.insert("payments", {
          amountFen: 5300,
          attemptCount: 1,
          lastError: "",
          orderId: expOrderId,
          outTradeNo: `zoo_exp_${String(idx)}`,
          paidAt: null,
          prepayId: `prepay_${String(idx)}`,
          status: "PREPARED",
          updatedAt: baseNow - 60_000,
          wechatTransactionId: "",
        });

        const refTaskId = await ctx.db.insert(
          "tasks",
          makeTaskDoc(owner.userId, {
            startAt: baseNow + 4 * 3_600_000,
            status: "REFUNDING",
          }),
        );
        const refOrderId = await ctx.db.insert(
          "orders",
          makeOrderDoc(refTaskId, owner.userId, sitter.userId, {
            amountFen: 5300,
            status: "REFUNDING",
          }),
        );
        await ctx.db.patch("tasks", refTaskId, { orderId: refOrderId });
        const refPaymentId = await ctx.db.insert("payments", {
          amountFen: 5300,
          attemptCount: 1,
          lastError: "",
          orderId: refOrderId,
          outTradeNo: `zoo_refpay_${String(idx)}`,
          paidAt: baseNow - 30_000,
          prepayId: `prepay_ref_${String(idx)}`,
          status: "PAID",
          updatedAt: baseNow - 30_000,
          wechatTransactionId: `wx_tx_ref_${String(idx)}`,
        });
        await ctx.db.insert("refunds", {
          amountFen: 5300,
          lastError: "",
          ...(idx < 52 ? { nextReconcileAt: 0 } : {}),
          orderId: refOrderId,
          outRefundNo: `zooR_rot_${String(idx)}`,
          paymentId: refPaymentId,
          reason: "测试轮转",
          requestedBy: owner.userId,
          reviewedBy: "admin",
          source: "USER_REQUEST",
          status: "PROCESSING",
          succeededAt: null,
          totalFen: 5300,
          updatedAt: baseNow - 20_000,
          wechatRefundId: "",
        });

        await ctx.db.insert("withdrawalRequests", {
          amountFen: 5000,
          channel: "WECHAT_CHANGE",
          channelOrderId: "",
          feeFen: 0,
          netAmountFen: 5000,
          ...(idx < 52 ? { nextReconcileAt: 0 } : {}),
          note: "",
          outBillNo: `W_rot_${String(idx)}`,
          processedAt: null,
          settlementIds: [],
          sitterId: sitter.userId,
          status: idx % 2 === 0 ? "PROCESSING" : "WAIT_USER_CONFIRM",
          updatedAt: baseNow - 10_000,
        });
      }
    });

    const tick1 = await t.mutation(
      internal.payments.ops.enqueueReconcileMaintenance,
      { batchSize: 50 },
    );
    expect(tick1).toEqual({
      enqueuedExpiredPayments: 50,
      enqueuedRefunds: 50,
      enqueuedTransfers: 50,
    });

    vi.setSystemTime(baseNow + 2 * 60_000);
    const tick2 = await t.mutation(
      internal.payments.ops.enqueueReconcileMaintenance,
      { batchSize: 50 },
    );
    expect(tick2).toEqual({
      enqueuedExpiredPayments: 5,
      enqueuedRefunds: 5,
      enqueuedTransfers: 5,
    });

    vi.setSystemTime(baseNow + 4 * 60_000);
    const tick3 = await t.mutation(
      internal.payments.ops.enqueueReconcileMaintenance,
      { batchSize: 50 },
    );
    expect(tick3).toEqual({
      enqueuedExpiredPayments: 0,
      enqueuedRefunds: 0,
      enqueuedTransfers: 0,
    });

    vi.setSystemTime(baseNow + 6 * 60_000);
    const tick4 = await t.mutation(
      internal.payments.ops.enqueueReconcileMaintenance,
      { batchSize: 50 },
    );
    expect(tick4).toEqual({
      enqueuedExpiredPayments: 50,
      enqueuedRefunds: 50,
      enqueuedTransfers: 50,
    });

    await t.run(async (ctx) => {
      await cancelAllWorkpools(ctx);
    });
  });

  test("covers makeOutTradeNo/makeOutRefundNo helpers, CLOSED retry, PAID_LATE slot release, DISPUTE_REFUND guards, atomic outRefundNo apply, and oversized webhook Content-Length", async () => {
    stubWeChatPayEnv();
    expect(await makeOutTradeNo("ord_123", 2)).toBe("zoo_ord_123_2");
    expect(await makeOutTradeNo("ord_123", 1)).toBe("zoo_ord_123");
    expect(await makeOutRefundNo("ord_123", 0)).toBe("zooR_ord_123_1");
    const hashedRefundNo = await makeOutRefundNo("x".repeat(70), 2);
    expect(hashedRefundNo).toMatch(/^zooR_[0-9a-f]{40}$/);

    const t = createTestConvex();
    const retrySeed = await seedPaymentOrder(t, { withSlots: 2 });
    const firstAttempt = await t.mutation(
      internal.payments.ops.preparePayment,
      {
        now: retrySeed.now,
        orderId: retrySeed.orderId,
        ownerId: retrySeed.owner.userId,
      },
    );
    await t.mutation(internal.payments.ops.markPaymentPrepared, {
      now: retrySeed.now + 100,
      paymentId: firstAttempt.paymentId,
      prepayId: "stale_prepay_1",
    });

    const stillPreparedRetry = await t.mutation(
      internal.payments.ops.preparePayment,
      {
        now: retrySeed.now + 200,
        orderId: retrySeed.orderId,
        ownerId: retrySeed.owner.userId,
      },
    );
    expect(stillPreparedRetry.outTradeNo).toBe(firstAttempt.outTradeNo);

    await t.run(async (ctx) => {
      await ctx.db.patch("payments", firstAttempt.paymentId, {
        outTradeNo: await makeOutTradeNo(retrySeed.orderId, 2),
        status: "CLOSED",
      });
    });
    const afterClosedRetry = await t.mutation(
      internal.payments.ops.preparePayment,
      {
        now: retrySeed.now + 300,
        orderId: retrySeed.orderId,
        ownerId: retrySeed.owner.userId,
      },
    );
    expect(afterClosedRetry.outTradeNo).not.toBe(
      await makeOutTradeNo(retrySeed.orderId, 2),
    );
    const retriedPaymentDoc = await t.run(
      async (ctx) => await ctx.db.get("payments", firstAttempt.paymentId),
    );
    expect(retriedPaymentDoc?.prepayId).toBeUndefined();
    expect(retriedPaymentDoc?.attemptCount).toBe(3);

    const lateSlotSeed = await seedPaymentOrder(t, {
      payDeadlineOffsetMs: -5000,
      withSlots: 2,
    });
    const lateSlotAttempt = await t.mutation(
      internal.payments.ops.preparePayment,
      {
        now: lateSlotSeed.now - 10_000,
        orderId: lateSlotSeed.orderId,
        ownerId: lateSlotSeed.owner.userId,
      },
    );
    const lateSlotNotice = await t.mutation(
      internal.payments.ops.applyPaymentNotice,
      {
        amountFen: lateSlotSeed.amountFen,
        now: lateSlotSeed.now,
        outTradeNo: lateSlotAttempt.outTradeNo,
        successAt: lateSlotSeed.now,
        tradeState: "SUCCESS",
        transactionId: "wx_tx_late_slot_release",
      },
    );
    expect(lateSlotNotice.late).toBe(true);
    const remainingLateSlots = await t.run(
      async (ctx) =>
        await ctx.db
          .query("studentSlots")
          .withIndex("by_order_id", (q) =>
            q.eq("orderId", lateSlotSeed.orderId),
          )
          .take(10),
    );
    expect(remainingLateSlots).toHaveLength(0);

    const disputeRefundSeed = await seedPaymentOrder(t, {
      orderStatus: "REFUNDING",
      startAtOffsetMs: -3_600_000,
      taskStatus: "REFUNDING",
    });
    const disputeRefundId = await t.run(async (ctx) => {
      const paymentId = await ctx.db.insert("payments", {
        amountFen: disputeRefundSeed.amountFen,
        attemptCount: 1,
        lastError: "",
        orderId: disputeRefundSeed.orderId,
        outTradeNo: `zoo_disp_${disputeRefundSeed.orderId}`,
        paidAt: disputeRefundSeed.now - 10_000,
        prepayId: "p_disp",
        status: "PAID",
        updatedAt: disputeRefundSeed.now - 10_000,
        wechatTransactionId: "wx_tx_disp_ref",
      });

      return await ctx.db.insert("refunds", {
        amountFen: disputeRefundSeed.amountFen,
        lastError: "",
        orderId: disputeRefundSeed.orderId,
        outRefundNo: `zooR_disp_${disputeRefundSeed.orderId}`,
        paymentId,
        reason: "争议裁决退款",
        requestedBy: disputeRefundSeed.owner.userId,
        reviewedBy: "",
        source: "DISPUTE_REFUND",
        status: "REQUESTED",
        succeededAt: null,
        totalFen: disputeRefundSeed.amountFen,
        updatedAt: disputeRefundSeed.now,
      });
    });

    await t.mutation(internal.payments.ops.startRefund, {
      actor: "admin",
      id: disputeRefundId,
    });
    const failedDisputeRefund = await t.mutation(
      internal.payments.ops.failRefund,
      {
        errorMessage: "通道抖动",
        id: disputeRefundId,
      },
    );
    expect(failedDisputeRefund.status).toBe("FAILED");
    expect(failedDisputeRefund.orderStatus).toBe("REFUNDING");

    await t.mutation(internal.payments.ops.startRefund, {
      actor: "admin",
      id: disputeRefundId,
    });
    const appliedByOutRefundNo = await t.mutation(
      internal.payments.ops.applyRefundResult,
      {
        amountFen: disputeRefundSeed.amountFen,
        now: disputeRefundSeed.now + 2000,
        outRefundNo: `zooR_disp_${disputeRefundSeed.orderId}`,
        status: "SUCCESS",
        successAt: disputeRefundSeed.now + 2000,
        wechatRefundId: "wx_ref_disp_ok",
      },
    );
    expect(appliedByOutRefundNo.status).toBe("SUCCESS");

    await expectConvexError(
      t.mutation(internal.payments.ops.applyRefundResult, {
        amountFen: 5300,
        now: disputeRefundSeed.now,
        status: "SUCCESS",
        successAt: null,
        wechatRefundId: "wx_missing_both",
      }),
      { code: "NOT_FOUND" },
    );

    const runActionSpy = vi.fn();
    const webhookApp = createApiRouter();
    webhookApp.route("/v1", paymentsHttp);
    const oversizedWebhook = await webhookApp.fetch(
      new Request("https://example.test/v1/payments/wechat/notify", {
        body: "{}",
        headers: {
          "Content-Length": String(2 * 1024 * 1024 + 1),
          "Content-Type": "application/json",
        },
        method: "POST",
      }),
      { runAction: runActionSpy },
    );
    expect(oversizedWebhook.status).toBe(400);
    expect(await oversizedWebhook.json()).toEqual({
      code: "FAIL",
      message: "回调内容无效",
    });
    expect(runActionSpy).not.toHaveBeenCalled();
  });

  test("enforces Wave 3 paymentCreate/paymentSync rate limits, DISABLED guards, and optional ID handling", async () => {
    stubWeChatPayEnv();
    const baseNow = Date.now();
    vi.setSystemTime(baseNow);
    const t = createTestConvex();

    const seeded = await seedPaymentOrder(t, { now: baseNow });
    const attempt = await t.mutation(internal.payments.ops.preparePayment, {
      now: baseNow,
      orderId: seeded.orderId,
      ownerId: seeded.owner.userId,
    });

    const runAction = vi.fn(async (action: unknown) => {
      const fnName = getFunctionName(
        action as Parameters<typeof getFunctionName>[0],
      );

      if (fnName === "payments/node:createChallenge") {
        return {
          orderId: seeded.orderId,
          outTradeNo: attempt.outTradeNo,
          params: {
            nonceStr: "nonce_rl",
            package: "prepay_id=wx_rl",
            paySign: "sig_rl",
            signType: "RSA" as const,
            timeStamp: "1800000000",
          },
          paymentId: attempt.paymentId,
        };
      }

      return {
        orderId: seeded.orderId,
        paymentId: attempt.paymentId,
        status: "PREPARED" as const,
      };
    });
    const httpClient = createDomainRouterClient(t, paymentsHttp, { runAction });

    for (let index = 0; index < 15; index += 1) {
      const res = await httpClient.post(
        `/v1/orders/${seeded.orderId}/payments`,
        {
          token: seeded.owner.token,
        },
      );
      expect(res.status).toBe(201);
    }

    const createLimited = await httpClient.post(
      `/v1/orders/${seeded.orderId}/payments`,
      { token: seeded.owner.token },
    );
    expect(createLimited.status).toBe(429);
    expect(createLimited.json).toMatchObject({
      error: { code: "RATE_LIMITED" },
    });

    for (let index = 0; index < 10; index += 1) {
      const getRes = await httpClient.get(
        `/v1/orders/${seeded.orderId}/payments/${attempt.paymentId}`,
        { token: seeded.owner.token },
      );
      expect(getRes.status).toBe(200);
      const postRes = await httpClient.post(
        `/v1/orders/${seeded.orderId}/payments/${attempt.paymentId}/sync`,
        { token: seeded.owner.token },
      );
      expect(postRes.status).toBe(200);
    }

    const syncLimited = await httpClient.post(
      `/v1/orders/${seeded.orderId}/payments/${attempt.paymentId}/sync`,
      { token: seeded.owner.token },
    );
    expect(syncLimited.status).toBe(429);
    expect(syncLimited.json).toMatchObject({
      error: { code: "RATE_LIMITED" },
    });

    const getSyncLimited = await httpClient.get(
      `/v1/orders/${seeded.orderId}/payments/${attempt.paymentId}`,
      { token: seeded.owner.token },
    );
    expect(getSyncLimited.status).toBe(429);

    const legacyEmptyTxSeed = await seedPaymentOrder(t, { now: baseNow });
    await t.run(async (ctx) => {
      await ctx.db.insert("payments", {
        amountFen: legacyEmptyTxSeed.amountFen,
        lastError: "",
        orderId: legacyEmptyTxSeed.orderId,
        outTradeNo: "zoo_legacy_empty_tx",
        paidAt: null,
        status: "PREPARED",
        updatedAt: baseNow,
        wechatTransactionId: "",
      });
    });
    const legacyPaid = await t.mutation(
      internal.payments.ops.applyPaymentNotice,
      {
        amountFen: legacyEmptyTxSeed.amountFen,
        now: baseNow + 1000,
        outTradeNo: "zoo_legacy_empty_tx",
        successAt: baseNow + 1000,
        tradeState: "SUCCESS",
        transactionId: "wx_tx_legacy_upgrade",
      },
    );
    expect(legacyPaid.late).toBe(false);

    const refundForEmptyId = await t.mutation(
      internal.payments.ops.requestRefund,
      {
        now: baseNow + 2000,
        orderId: legacyEmptyTxSeed.orderId,
        ownerId: legacyEmptyTxSeed.owner.userId,
        reason: "测试空微信退款单号",
      },
    );
    await t.mutation(internal.payments.ops.startRefund, {
      actor: "admin",
      id: refundForEmptyId.id,
    });
    const procNoWxId = await t.mutation(
      internal.payments.ops.applyRefundResult,
      {
        amountFen: legacyEmptyTxSeed.amountFen,
        now: baseNow + 3000,
        refundId: refundForEmptyId.id,
        status: "PROCESSING",
        successAt: null,
        wechatRefundId: "   ",
      },
    );
    expect(procNoWxId.wechatRefundId).toBeUndefined();
    const failedNoWxId = await t.mutation(
      internal.payments.ops.applyRefundResult,
      {
        amountFen: legacyEmptyTxSeed.amountFen,
        now: baseNow + 3500,
        refundId: refundForEmptyId.id,
        status: "FAILED",
        successAt: null,
        wechatRefundId: "",
      },
    );
    expect(failedNoWxId.status).toBe("FAILED");
    expect(failedNoWxId.wechatRefundId).toBeUndefined();
    const okNoWxId = await t.mutation(internal.payments.ops.applyRefundResult, {
      amountFen: legacyEmptyTxSeed.amountFen,
      now: baseNow + 4000,
      refundId: refundForEmptyId.id,
      status: "SUCCESS",
      successAt: baseNow + 4000,
      wechatRefundId: "",
    });
    expect(okNoWxId.status).toBe("SUCCESS");
    expect(okNoWxId.wechatRefundId).toBeUndefined();

    await t.run(async (ctx) => {
      await ctx.db.patch("users", seeded.owner.userId, {
        accountStatus: "DISABLED",
      });
    });

    await expectConvexError(
      t.mutation(internal.payments.ops.preparePayment, {
        now: baseNow + 5000,
        orderId: seeded.orderId,
        ownerId: seeded.owner.userId,
      }),
      { code: "FORBIDDEN", message: "账号已被停用，请联系平台客服" },
    );

    await expectConvexError(
      t.mutation(internal.payments.ops.requestRefund, {
        now: baseNow + 5000,
        orderId: seeded.orderId,
        ownerId: seeded.owner.userId,
      }),
      { code: "FORBIDDEN", message: "账号已被停用，请联系平台客服" },
    );
  });

  test("covers refund lifecycle validators, rejectRefundTx guards, and state idempotency", async () => {
    const baseNow = Date.now();
    vi.setSystemTime(baseNow);
    const t = createTestConvex();

    expect(() => validateRefundFailError("   ")).toThrow();
    expect(() => validateRefundFailError("x".repeat(501))).toThrow();
    expect(validateRefundFailError("  通道错误  ")).toBe("通道错误");
    expect(validateRefundRejectReason(undefined)).toBe("");
    expect(validateRefundRejectReason("  不符合退款条件  ")).toBe(
      "不符合退款条件",
    );
    expect(() => validateRefundRejectReason("x".repeat(301))).toThrow();

    const paidSeed = await seedPaymentOrder(t, { now: baseNow });
    const paidAttempt = await t.mutation(internal.payments.ops.preparePayment, {
      now: baseNow,
      orderId: paidSeed.orderId,
      ownerId: paidSeed.owner.userId,
    });
    await t.mutation(internal.payments.ops.applyPaymentNotice, {
      amountFen: paidSeed.amountFen,
      now: baseNow + 1000,
      outTradeNo: paidAttempt.outTradeNo,
      successAt: baseNow + 1000,
      tradeState: "SUCCESS",
      transactionId: "wx_tx_ref_reject_1",
    });

    stubWeChatPayEnv();
    const userRefund = await t.mutation(internal.payments.ops.requestRefund, {
      now: baseNow + 2000,
      orderId: paidSeed.orderId,
      ownerId: paidSeed.owner.userId,
      reason: "主人取消",
    });

    await t.run(async (ctx) => {
      await expectConvexError(
        completeRefundTx(ctx, { now: baseNow + 2100, refundId: userRefund.id }),
        { code: "CONFLICT" },
      );
      await expectConvexError(
        failRefundTx(ctx, {
          errorMessage: "not started",
          now: baseNow + 2100,
          refundId: userRefund.id,
        }),
        { code: "CONFLICT" },
      );

      const rejected = await rejectRefundTx(ctx, {
        actor: "admin",
        now: baseNow + 2200,
        reason: "服务已确认",
        refundId: userRefund.id,
      });
      expect(rejected.refund.status).toBe("REJECTED");

      await expectConvexError(
        rejectRefundTx(ctx, {
          actor: "admin",
          now: baseNow + 2300,
          refundId: userRefund.id,
        }),
        { code: "CONFLICT" },
      );
      await expectConvexError(
        failRefundTx(ctx, {
          errorMessage: "already rejected",
          now: baseNow + 2300,
          refundId: userRefund.id,
        }),
        { code: "CONFLICT" },
      );
      await expectConvexError(
        startRefundTx(ctx, {
          actor: "admin",
          now: baseNow + 2300,
          refundId: userRefund.id,
        }),
        { code: "CONFLICT" },
      );
    });

    const userRefund2 = await t.mutation(internal.payments.ops.requestRefund, {
      now: baseNow + 3000,
      orderId: paidSeed.orderId,
      ownerId: paidSeed.owner.userId,
      reason: "二次申请",
    });

    await t.run(async (ctx) => {
      await startRefundTx(ctx, {
        actor: "admin",
        now: baseNow + 3100,
        refundId: userRefund2.id,
      });
      const failed1 = await failRefundTx(ctx, {
        errorMessage: "银行维护",
        now: baseNow + 3200,
        refundId: userRefund2.id,
      });
      expect(failed1.alreadyFailed).toBe(false);
      const failed2 = await failRefundTx(ctx, {
        errorMessage: "银行维护",
        now: baseNow + 3250,
        refundId: userRefund2.id,
      });
      expect(failed2.alreadyFailed).toBe(true);

      const completed1 = await completeRefundTx(ctx, {
        now: baseNow + 3300,
        refundId: userRefund2.id,
      });
      expect(completed1.alreadyCompleted).toBe(false);
      const completed2 = await completeRefundTx(ctx, {
        now: baseNow + 3350,
        refundId: userRefund2.id,
      });
      expect(completed2.alreadyCompleted).toBe(true);
    });

    const protectedSeed = await seedPaymentOrder(t, {
      now: baseNow,
      orderStatus: "REFUNDING",
      startAtOffsetMs: -1000,
      taskStatus: "REFUNDING",
    });
    await t.run(async (ctx) => {
      const latePayId = await ctx.db.insert("payments", {
        amountFen: protectedSeed.amountFen,
        lastError: "",
        orderId: protectedSeed.orderId,
        outTradeNo: "zoo_prot_late",
        paidAt: baseNow,
        status: "PAID_LATE",
        updatedAt: baseNow,
      });
      const lateRefId = await ctx.db.insert("refunds", {
        amountFen: protectedSeed.amountFen,
        lastError: "",
        orderId: protectedSeed.orderId,
        outRefundNo: "zooR_prot_late",
        paymentId: latePayId,
        reason: "late",
        requestedBy: protectedSeed.owner.userId,
        reviewedBy: "",
        source: "LATE_PAYMENT",
        status: "REQUESTED",
        succeededAt: null,
        totalFen: protectedSeed.amountFen,
        updatedAt: baseNow,
      });
      await expectConvexError(
        rejectRefundTx(ctx, {
          actor: "admin",
          now: baseNow + 100,
          refundId: lateRefId,
        }),
        { code: "CONFLICT" },
      );

      const normalPayId = await ctx.db.insert("payments", {
        amountFen: protectedSeed.amountFen,
        lastError: "",
        orderId: protectedSeed.orderId,
        outTradeNo: "zoo_prot_normal",
        paidAt: baseNow,
        status: "PAID",
        updatedAt: baseNow,
      });
      const adminCancelRefId = await ctx.db.insert("refunds", {
        amountFen: protectedSeed.amountFen,
        lastError: "",
        orderId: protectedSeed.orderId,
        outRefundNo: "zooR_prot_admin",
        paymentId: normalPayId,
        reason: "admin cancel",
        requestedBy: protectedSeed.owner.userId,
        reviewedBy: "",
        source: "ADMIN_CANCEL",
        status: "REQUESTED",
        succeededAt: null,
        totalFen: protectedSeed.amountFen,
        updatedAt: baseNow,
      });
      await expectConvexError(
        rejectRefundTx(ctx, {
          actor: "admin",
          now: baseNow + 100,
          refundId: adminCancelRefId,
        }),
        { code: "CONFLICT" },
      );

      const disputeRefId = await ctx.db.insert("refunds", {
        amountFen: protectedSeed.amountFen,
        lastError: "",
        orderId: protectedSeed.orderId,
        outRefundNo: "zooR_prot_disp",
        paymentId: normalPayId,
        reason: "dispute",
        requestedBy: protectedSeed.owner.userId,
        reviewedBy: "",
        source: "DISPUTE_REFUND",
        status: "REQUESTED",
        succeededAt: null,
        totalFen: protectedSeed.amountFen,
        updatedAt: baseNow,
      });
      await expectConvexError(
        rejectRefundTx(ctx, {
          actor: "admin",
          now: baseNow + 100,
          refundId: disputeRefId,
        }),
        { code: "CONFLICT" },
      );

      await ctx.db.delete("refunds", disputeRefId);
      await expectConvexError(
        rejectRefundTx(ctx, {
          actor: "admin",
          now: baseNow + 100,
          refundId: disputeRefId,
        }),
        { code: "NOT_FOUND" },
      );
    });

    const startedSeed = await seedPaymentOrder(t, {
      now: baseNow,
      orderStatus: "PAID",
      startAtOffsetMs: -10_000,
      taskStatus: "BOOKED",
    });
    await t.run(async (ctx) => {
      const pid = await ctx.db.insert("payments", {
        amountFen: startedSeed.amountFen,
        lastError: "",
        orderId: startedSeed.orderId,
        outTradeNo: "zoo_started_ref",
        paidAt: baseNow - 20_000,
        status: "PAID",
        updatedAt: baseNow - 20_000,
      });
      const rid = await ctx.db.insert("refunds", {
        amountFen: startedSeed.amountFen,
        lastError: "",
        orderId: startedSeed.orderId,
        outRefundNo: "zooR_started_ref",
        paymentId: pid,
        reason: "started",
        requestedBy: startedSeed.owner.userId,
        reviewedBy: "",
        source: "USER_REQUEST",
        status: "REQUESTED",
        succeededAt: null,
        totalFen: startedSeed.amountFen,
        updatedAt: baseNow,
      });
      await expectConvexError(
        startRefundTx(ctx, {
          actor: "admin",
          now: baseNow,
          refundId: rid,
        }),
        { code: "CONFLICT" },
      );

      await ctx.db.insert("disputes", {
        category: "SERVICE_ISSUE",
        description: "resolved refund dispute",
        evidenceStorageIds: [],
        evidenceUrls: [],
        openedBy: startedSeed.owner.userId,
        openedRole: "OWNER",
        orderId: startedSeed.orderId,
        ownerId: startedSeed.owner.userId,
        resolution: "同意退款",
        resolvedAt: baseNow,
        resolvedBy: "admin",
        status: "RESOLVED_REFUND",
        studentId: startedSeed.sitter.userId,
        taskId: startedSeed.taskId,
      });
      const startedWithDispute = await startRefundTx(ctx, {
        actor: "admin",
        now: baseNow + 100,
        refundId: rid,
      });
      expect(startedWithDispute.refund.status).toBe("PROCESSING");
    });

    const edgeSeed = await seedPaymentOrder(t, {
      now: baseNow,
      orderStatus: "REFUNDING",
      taskStatus: "REFUNDING",
    });
    await t.run(async (ctx) => {
      const pid = await ctx.db.insert("payments", {
        amountFen: edgeSeed.amountFen,
        lastError: "",
        orderId: edgeSeed.orderId,
        outTradeNo: "zoo_legacy_admin_cancel",
        paidAt: baseNow - 5000,
        status: "PAID",
        updatedAt: baseNow - 5000,
      });
      const legacyAdminCancelId = await ctx.db.insert("refunds", {
        amountFen: edgeSeed.amountFen,
        lastError: "",
        orderId: edgeSeed.orderId,
        outRefundNo: "zooR_legacy_admin_cancel",
        paymentId: pid,
        reason: "legacy admin cancel",
        requestedBy: edgeSeed.owner.userId,
        reviewedBy: "",
        status: "REQUESTED",
        succeededAt: null,
        totalFen: edgeSeed.amountFen,
        updatedAt: baseNow,
      });
      const startedLegacyAdminCancel = await startRefundTx(ctx, {
        actor: "admin",
        now: baseNow + 100,
        refundId: legacyAdminCancelId,
      });
      expect(startedLegacyAdminCancel.refund.source).toBe("ADMIN_CANCEL");

      await ctx.db.patch("refunds", legacyAdminCancelId, {
        status: "REQUESTED",
      });
      await ctx.db.patch("tasks", edgeSeed.taskId, { status: "CANCELLED" });
      await expectConvexError(
        startRefundTx(ctx, {
          actor: "admin",
          now: baseNow + 150,
          refundId: legacyAdminCancelId,
        }),
        { code: "CONFLICT" },
      );

      const badNormalRefundId = await ctx.db.insert("refunds", {
        amountFen: edgeSeed.amountFen,
        lastError: "",
        orderId: edgeSeed.orderId,
        outRefundNo: "zooR_bad_normal_state",
        paymentId: pid,
        reason: "bad normal state",
        requestedBy: edgeSeed.owner.userId,
        reviewedBy: "",
        source: "USER_REQUEST",
        status: "REQUESTED",
        succeededAt: null,
        totalFen: edgeSeed.amountFen,
        updatedAt: baseNow,
      });
      await expectConvexError(
        startRefundTx(ctx, {
          actor: "admin",
          now: baseNow + 160,
          refundId: badNormalRefundId,
        }),
        { code: "CONFLICT" },
      );

      const legacyProc1 = await ctx.db.insert("refunds", {
        amountFen: edgeSeed.amountFen,
        lastError: "",
        orderId: edgeSeed.orderId,
        outRefundNo: "zooR_legacy_proc_1",
        paymentId: pid,
        reason: "legacy proc 1",
        requestedBy: edgeSeed.owner.userId,
        reviewedBy: "admin",
        status: "PROCESSING",
        succeededAt: null,
        totalFen: edgeSeed.amountFen,
        updatedAt: baseNow,
      });
      const legacyProc2 = await ctx.db.insert("refunds", {
        amountFen: edgeSeed.amountFen,
        lastError: "",
        orderId: edgeSeed.orderId,
        outRefundNo: "zooR_legacy_proc_2",
        paymentId: pid,
        reason: "legacy proc 2",
        requestedBy: edgeSeed.owner.userId,
        reviewedBy: "admin",
        status: "PROCESSING",
        succeededAt: null,
        totalFen: edgeSeed.amountFen,
        updatedAt: baseNow,
      });
      const cappedLegacy = await listProcessingRefundsQuery(ctx, {
        limit: 1,
        now: baseNow + 200,
      });
      expect(cappedLegacy).toHaveLength(1);
      expect(legacyProc1).toBeTruthy();
      expect(legacyProc2).toBeTruthy();

      await ctx.db.delete("tasks", edgeSeed.taskId);
    });

    await expectConvexError(
      t.mutation(internal.payments.ops.requestRefund, {
        now: baseNow + 300,
        orderId: edgeSeed.orderId,
        ownerId: edgeSeed.owner.userId,
      }),
      { code: "NOT_FOUND" },
    );

    await t.run(async (ctx) => {
      const badNormalRefund = await ctx.db
        .query("refunds")
        .withIndex("by_out_refund_no", (q) =>
          q.eq("outRefundNo", "zooR_bad_normal_state"),
        )
        .first();
      await ctx.db.delete("orders", edgeSeed.orderId);

      if (badNormalRefund !== null) {
        await expectConvexError(
          startRefundTx(ctx, {
            actor: "admin",
            now: baseNow + 400,
            refundId: badNormalRefund._id,
          }),
          { code: "NOT_FOUND" },
        );
      }
    });
  });
});
