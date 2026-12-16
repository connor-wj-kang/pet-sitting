import { v } from "convex/values";

import { internal } from "../_generated/api";
import { internalQuery } from "../_generated/server";
import { recordAuditLog } from "../lib/audit";
import { createAppError } from "../lib/errors";
import { internalMutation } from "../lib/functions";
import { paymentWorkpool } from "../lib/workpool";
import { listInFlightWithdrawalTransfersQuery } from "../marketplace/model";
import { dispatchSubscribeNotification } from "../notifications/dispatch";
import {
  buildOrderStatusPayload,
  formatServiceLabel,
} from "../notifications/model";
import {
  adminRefundItemValidator,
  applyPaymentNoticeTx,
  applyRefundResultTx,
  buildRefundCompletedNotificationArgs,
  completeRefundTx,
  expirePendingPaymentTx,
  failRefundTx,
  formatRefundView,
  getPaymentForOwnerQuery,
  getPaymentOutTradeNoForOrderQuery,
  getRefundByOutRefundNoQuery,
  hydrateAdminRefund,
  isWeChatPayEnvConfigured,
  listExpiredPendingPaymentsForReconcileQuery,
  listProcessingRefundsQuery,
  markPaymentFailedTx,
  markPaymentPreparedTx,
  paymentAttemptValidator,
  paymentRefValidator,
  preparePaymentTx,
  refundViewValidator,
  requestRefundTx,
  startRefundTx,
  validateRefundFailError,
} from "./model";

const RECONCILE_LEASE_MS = 5 * 60 * 1000;

export const preparePayment = internalMutation({
  args: {
    now: v.number(),
    orderId: v.string(),
    ownerId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await preparePaymentTx(ctx, {
      now: args.now,
      orderId: args.orderId,
      ownerId: args.ownerId,
    });
  },
  returns: paymentAttemptValidator,
});

export const markPaymentPrepared = internalMutation({
  args: {
    now: v.number(),
    paymentId: v.id("payments"),
    prepayId: v.string(),
  },
  handler: async (ctx, args) => {
    return await markPaymentPreparedTx(ctx, {
      now: args.now,
      paymentId: args.paymentId,
      prepayId: args.prepayId,
    });
  },
  returns: v.boolean(),
});

export const markPaymentFailed = internalMutation({
  args: {
    allowPrepared: v.optional(v.boolean()),
    message: v.string(),
    now: v.number(),
    paymentId: v.id("payments"),
  },
  handler: async (ctx, args) => {
    return await markPaymentFailedTx(ctx, {
      allowPrepared: args.allowPrepared,
      message: args.message,
      now: args.now,
      paymentId: args.paymentId,
    });
  },
  returns: v.boolean(),
});

export const getPaymentForOwner = internalQuery({
  args: {
    orderId: v.string(),
    ownerId: v.id("users"),
    paymentId: v.string(),
  },
  handler: async (ctx, args) => {
    return await getPaymentForOwnerQuery(ctx, args);
  },
  returns: paymentRefValidator,
});

export const applyPaymentNotice = internalMutation({
  args: {
    amountFen: v.number(),
    now: v.number(),
    outTradeNo: v.string(),
    successAt: v.nullable(v.number()),
    tradeState: v.string(),
    transactionId: v.string(),
  },
  handler: async (ctx, args) => {
    const result = await applyPaymentNoticeTx(ctx, {
      amountFen: args.amountFen,
      now: args.now,
      outTradeNo: args.outTradeNo,
      successAt: args.successAt,
      tradeState: args.tradeState,
      transactionId: args.transactionId,
    });

    if (!result.alreadyPaid && !result.late) {
      await dispatchSubscribeNotification(ctx, {
        eventType: "ORDER_PAID",
        now: args.now,
        page: `pages/student/fulfill/index?id=${result.order._id}`,
        payload: buildOrderStatusPayload({
          hint: `${result.order.serviceDate} ${result.order.timeWindow}待上门`,
          now: args.now,
          serviceName: formatServiceLabel(
            result.order.serviceCategory,
            result.order.community,
          ),
          status: "新订单已支付",
        }),
        templateKey: "ORDER_STATUS",
        userId: result.order.studentId,
      });
    }

    return {
      late: result.late,
      orderId: result.orderId,
      paymentId: result.paymentId,
    };
  },
  returns: v.object({
    late: v.boolean(),
    orderId: v.id("orders"),
    paymentId: v.id("payments"),
  }),
});

export const requestRefund = internalMutation({
  args: {
    now: v.number(),
    orderId: v.string(),
    ownerId: v.id("users"),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    if (!isWeChatPayEnvConfigured()) {
      throw createAppError(
        "PAYMENT_NOT_CONFIGURED",
        "微信支付尚未配置，请联系平台管理员",
      );
    }

    return await requestRefundTx(ctx, {
      now: args.now,
      orderId: args.orderId,
      ownerId: args.ownerId,
      reason: args.reason,
    });
  },
  returns: refundViewValidator,
});

export const startRefund = internalMutation({
  args: {
    actor: v.string(),
    id: v.id("refunds"),
  },
  handler: async (ctx, args) => {
    const actor = args.actor.trim() || "system";
    const result = await startRefundTx(ctx, {
      actor,
      now: Date.now(),
      refundId: args.id,
    });

    await recordAuditLog(ctx, {
      action: "REFUND_APPROVED",
      actor,
      detail: "已审核通过并向微信支付发起原路退款",
      resourceId: args.id,
      resourceType: "refund",
    });

    return {
      outTradeNo: result.payment.outTradeNo,
      refund: await hydrateAdminRefund(ctx, result.refund, {
        order: result.order,
        payment: result.payment,
      }),
    };
  },
  returns: v.object({
    outTradeNo: v.string(),
    refund: adminRefundItemValidator,
  }),
});

export const approveRefundInTestMode = internalMutation({
  args: {
    actor: v.string(),
    completeImmediately: v.optional(v.boolean()),
    id: v.id("refunds"),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const actor = args.actor.trim() || "admin";
    const shouldComplete = args.completeImmediately !== false;
    const started = await startRefundTx(ctx, {
      actor,
      now,
      refundId: args.id,
    });
    const finalResult = shouldComplete
      ? await completeRefundTx(ctx, {
          now,
          refundId: args.id,
        })
      : started;

    await recordAuditLog(ctx, {
      action: "REFUND_APPROVED",
      actor,
      detail: shouldComplete
        ? "测试模式审核通过并完成退款"
        : "测试模式退款已进入处理中",
      resourceId: args.id,
      resourceType: "refund",
    });

    if (shouldComplete) {
      await dispatchSubscribeNotification(
        ctx,
        buildRefundCompletedNotificationArgs(finalResult.order, now),
      );
    }

    return await hydrateAdminRefund(ctx, finalResult.refund, {
      order: finalResult.order,
      payment: finalResult.payment,
    });
  },
  returns: adminRefundItemValidator,
});

export const getAdminRefund = internalQuery({
  args: {
    id: v.id("refunds"),
  },
  handler: async (ctx, args) => {
    const refund = await ctx.db.get("refunds", args.id);

    if (refund === null) {
      throw createAppError("NOT_FOUND", "退款申请不存在");
    }

    return await hydrateAdminRefund(ctx, refund);
  },
  returns: adminRefundItemValidator,
});

export const failRefund = internalMutation({
  args: {
    errorMessage: v.string(),
    id: v.id("refunds"),
  },
  handler: async (ctx, args) => {
    const errorMessage = validateRefundFailError(args.errorMessage);
    const result = await failRefundTx(ctx, {
      errorMessage,
      now: Date.now(),
      refundId: args.id,
    });

    return await hydrateAdminRefund(ctx, result.refund, {
      order: result.order,
      payment: result.payment,
    });
  },
  returns: adminRefundItemValidator,
});

export const applyRefundResult = internalMutation({
  args: {
    amountFen: v.number(),
    now: v.number(),
    outRefundNo: v.optional(v.string()),
    refundId: v.optional(v.id("refunds")),
    status: v.string(),
    successAt: v.nullable(v.number()),
    wechatRefundId: v.string(),
  },
  handler: async (ctx, args) => {
    const result = await applyRefundResultTx(ctx, {
      amountFen: args.amountFen,
      now: args.now,
      outRefundNo: args.outRefundNo,
      refundId: args.refundId,
      status: args.status,
      successAt: args.successAt,
      wechatRefundId: args.wechatRefundId,
    });

    if (result.justCompleted) {
      await dispatchSubscribeNotification(
        ctx,
        buildRefundCompletedNotificationArgs(result.order, args.now),
      );
    }

    return result.refund;
  },
  returns: refundViewValidator,
});

export const getRefundByOutRefundNo = internalQuery({
  args: {
    outRefundNo: v.string(),
  },
  handler: async (ctx, args) => {
    const refund = await getRefundByOutRefundNoQuery(ctx, args.outRefundNo);

    if (refund === null) {
      return null;
    }

    return formatRefundView(refund);
  },
  returns: v.nullable(refundViewValidator),
});

export const getPaymentOutTradeNoForOrder = internalQuery({
  args: {
    orderId: v.id("orders"),
  },
  handler: async (ctx, args) => {
    return await getPaymentOutTradeNoForOrderQuery(ctx, args.orderId);
  },
  returns: v.nullable(v.string()),
});

export const expirePendingPayment = internalMutation({
  args: {
    now: v.number(),
    orderId: v.id("orders"),
  },
  handler: async (ctx, args) => {
    return await expirePendingPaymentTx(ctx, {
      now: args.now,
      orderId: args.orderId,
    });
  },
  returns: v.boolean(),
});

export const enqueueReconcileMaintenance = internalMutation({
  args: {
    batchSize: v.optional(v.number()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    enqueuedExpiredPayments: number;
    enqueuedRefunds: number;
    enqueuedTransfers: number;
  }> => {
    const now = Date.now();
    const limit = args.batchSize ?? 50;
    const leaseUntil = now + RECONCILE_LEASE_MS;
    const wechatConfigured = isWeChatPayEnvConfigured();
    const [expiredPaymentEntries, processingRefunds, inFlightTransfers] =
      await Promise.all([
        listExpiredPendingPaymentsForReconcileQuery(ctx, { limit, now }),
        wechatConfigured
          ? listProcessingRefundsQuery(ctx, { limit, now })
          : Promise.resolve([]),
        wechatConfigured
          ? listInFlightWithdrawalTransfersQuery(ctx, { limit, now })
          : Promise.resolve([]),
      ]);

    await Promise.all([
      ...expiredPaymentEntries.flatMap(({ paymentId }) =>
        paymentId !== null
          ? [
              ctx.db.patch("payments", paymentId, {
                nextReconcileAt: leaseUntil,
              }),
            ]
          : [],
      ),
      ...processingRefunds.map((refund) =>
        ctx.db.patch("refunds", refund.refundId, {
          nextReconcileAt: leaseUntil,
        }),
      ),
      ...inFlightTransfers.map((transfer) =>
        ctx.db.patch("withdrawalRequests", transfer.withdrawalId, {
          nextReconcileAt: leaseUntil,
        }),
      ),
    ]);

    const expiredPayments = expiredPaymentEntries.map(
      (entry) => entry.candidate,
    );

    const [expiredWorkIds, refundWorkIds, transferWorkIds]: [
      string[],
      string[],
      string[],
    ] = await Promise.all([
      expiredPayments.length > 0
        ? paymentWorkpool.enqueueActionBatch(
            ctx,
            internal.payments.node.reconcileExpiredPendingPayment,
            expiredPayments,
          )
        : Promise.resolve([]),
      processingRefunds.length > 0
        ? paymentWorkpool.enqueueActionBatch(
            ctx,
            internal.payments.node.reconcileProcessingRefund,
            processingRefunds,
          )
        : Promise.resolve([]),
      inFlightTransfers.length > 0
        ? paymentWorkpool.enqueueActionBatch(
            ctx,
            internal.payments.node.reconcileInFlightTransfer,
            inFlightTransfers,
          )
        : Promise.resolve([]),
    ]);

    return {
      enqueuedExpiredPayments: expiredWorkIds.length,
      enqueuedRefunds: refundWorkIds.length,
      enqueuedTransfers: transferWorkIds.length,
    };
  },
  returns: v.object({
    enqueuedExpiredPayments: v.number(),
    enqueuedRefunds: v.number(),
    enqueuedTransfers: v.number(),
  }),
});
