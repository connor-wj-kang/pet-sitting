import { v } from "convex/values";

import { internal } from "../_generated/api";
import { internalQuery } from "../_generated/server";
import { recordAuditLog } from "../lib/audit";
import { createAppError } from "../lib/errors";
import { internalMutation } from "../lib/functions";
import { paymentWorkpool } from "../lib/workpool";
import { dispatchSubscribeNotification } from "../notifications/dispatch";
import {
  buildOrderStatusPayload,
  formatServiceLabel,
} from "../notifications/model";
import {
  adminRefundItemValidator,
  applyPaymentNoticeTx,
  applyRefundResultTx,
  buildPaymentSyncOrderViewQuery,
  completeRefundTx,
  expiredPendingPaymentValidator,
  expireOverduePendingPaymentsBatchTx,
  expirePendingPaymentTx,
  failRefundTx,
  formatRefundView,
  getPaymentForOwnerQuery,
  getPaymentOutTradeNoForOrderQuery,
  getRefundByOutRefundNoQuery,
  hydrateAdminRefund,
  isWeChatPayEnvConfigured,
  listExpiredPendingPaymentsQuery,
  listProcessingRefundsQuery,
  markPaymentFailedTx,
  markPaymentPreparedTx,
  paymentAttemptValidator,
  paymentRefValidator,
  paymentSyncOrderViewValidator,
  preparePaymentTx,
  processingRefundCandidateValidator,
  refundViewValidator,
  requestRefundTx,
  startRefundTx,
  validateRefundFailError,
} from "./model";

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
    successAt: v.union(v.number(), v.null()),
    tradeState: v.string(),
    transactionId: v.string(),
  },
  handler: async (ctx, args) => {
    const existingPayment = await ctx.db
      .query("payments")
      .withIndex("by_out_trade_no", (q) =>
        q.eq("outTradeNo", args.outTradeNo.trim()),
      )
      .first();
    const wasAlreadyPaid =
      existingPayment?.status === "PAID" ||
      existingPayment?.status === "PAID_LATE";

    const result = await applyPaymentNoticeTx(ctx, {
      amountFen: args.amountFen,
      now: args.now,
      outTradeNo: args.outTradeNo,
      successAt: args.successAt,
      tradeState: args.tradeState,
      transactionId: args.transactionId,
    });

    if (!wasAlreadyPaid && !result.late) {
      const order = await ctx.db.get("orders", result.orderId);

      if (order !== null) {
        await dispatchSubscribeNotification(ctx, {
          eventType: "ORDER_PAID",
          now: args.now,
          page: `pages/student/fulfill/index?id=${order._id}`,
          payload: buildOrderStatusPayload({
            hint: `${order.serviceDate} ${order.timeWindow}待上门`,
            now: args.now,
            serviceName: formatServiceLabel(
              order.serviceCategory,
              order.community,
            ),
            status: "新订单已支付",
          }),
          templateKey: "ORDER_STATUS",
          userId: order.studentId,
        });
      }
    }

    return result;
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
      await dispatchSubscribeNotification(ctx, {
        eventType: "REFUND_COMPLETED",
        now,
        page: `pages/owner/order/index?id=${finalResult.order._id}`,
        payload: buildOrderStatusPayload({
          hint: "退款已原路退回，请注意查收",
          now,
          serviceName: formatServiceLabel(
            finalResult.order.serviceCategory,
            finalResult.order.community,
          ),
          status: "退款已完成",
        }),
        templateKey: "ORDER_STATUS",
        userId: finalResult.order.ownerId,
      });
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

export const completeRefund = internalMutation({
  args: {
    id: v.id("refunds"),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const result = await completeRefundTx(ctx, {
      now,
      refundId: args.id,
    });

    if (!result.alreadyCompleted) {
      await dispatchSubscribeNotification(ctx, {
        eventType: "REFUND_COMPLETED",
        now,
        page: `pages/owner/order/index?id=${result.order._id}`,
        payload: buildOrderStatusPayload({
          hint: "退款已原路退回，请注意查收",
          now,
          serviceName: formatServiceLabel(
            result.order.serviceCategory,
            result.order.community,
          ),
          status: "退款已完成",
        }),
        templateKey: "ORDER_STATUS",
        userId: result.order.ownerId,
      });
    }

    return await hydrateAdminRefund(ctx, result.refund, {
      order: result.order,
      payment: result.payment,
    });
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
    refundId: v.id("refunds"),
    status: v.string(),
    successAt: v.union(v.number(), v.null()),
    wechatRefundId: v.string(),
  },
  handler: async (ctx, args) => {
    const existingRefund = await ctx.db.get("refunds", args.refundId);
    const wasAlreadySuccess = existingRefund?.status === "SUCCESS";

    const result = await applyRefundResultTx(ctx, {
      amountFen: args.amountFen,
      now: args.now,
      refundId: args.refundId,
      status: args.status,
      successAt: args.successAt,
      wechatRefundId: args.wechatRefundId,
    });

    if (
      !wasAlreadySuccess &&
      result.status === "SUCCESS" &&
      existingRefund !== null
    ) {
      const order = await ctx.db.get("orders", existingRefund.orderId);

      if (order !== null) {
        await dispatchSubscribeNotification(ctx, {
          eventType: "REFUND_COMPLETED",
          now: args.now,
          page: `pages/owner/order/index?id=${order._id}`,
          payload: buildOrderStatusPayload({
            hint: "退款已原路退回，请注意查收",
            now: args.now,
            serviceName: formatServiceLabel(
              order.serviceCategory,
              order.community,
            ),
            status: "退款已完成",
          }),
          templateKey: "ORDER_STATUS",
          userId: order.ownerId,
        });
      }
    }

    return result;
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
  returns: v.union(refundViewValidator, v.null()),
});

export const getPaymentOutTradeNoForOrder = internalQuery({
  args: {
    orderId: v.id("orders"),
  },
  handler: async (ctx, args) => {
    return await getPaymentOutTradeNoForOrderQuery(ctx, args.orderId);
  },
  returns: v.union(v.string(), v.null()),
});

export const listExpiredPendingPayments = internalQuery({
  args: {
    limit: v.optional(v.number()),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    return await listExpiredPendingPaymentsQuery(ctx, {
      limit: args.limit ?? 50,
      now: args.now,
    });
  },
  returns: v.array(expiredPendingPaymentValidator),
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

export const expireOverduePendingPayments = internalMutation({
  args: {
    batchSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const result = await expireOverduePendingPaymentsBatchTx(
      ctx,
      Date.now(),
      args.batchSize,
    );

    if (result.hasMore) {
      await ctx.scheduler.runAfter(
        0,
        internal.payments.ops.expireOverduePendingPayments,
        {
          batchSize: args.batchSize,
        },
      );
    }

    return result;
  },
  returns: v.object({
    expired: v.number(),
    hasMore: v.boolean(),
    outTradeNos: v.array(v.string()),
  }),
});

export const listProcessingRefunds = internalQuery({
  args: {
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    return await listProcessingRefundsQuery(ctx, {
      limit: args.limit ?? 50,
    });
  },
  returns: v.array(processingRefundCandidateValidator),
});

export const getPaymentSyncView = internalQuery({
  args: {
    orderId: v.id("orders"),
    ownerId: v.id("users"),
    paymentId: v.id("payments"),
  },
  handler: async (ctx, args) => {
    return await buildPaymentSyncOrderViewQuery(ctx, args);
  },
  returns: paymentSyncOrderViewValidator,
});

export const enqueueCloseOrderPayment = internalMutation({
  args: {
    orderId: v.id("orders"),
    outTradeNo: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ workId: string }> => {
    const workId: string = await paymentWorkpool.enqueueAction(
      ctx,
      internal.payments.node.closeOrderPayment,
      {
        orderId: args.orderId,
        ...(args.outTradeNo !== undefined
          ? { outTradeNo: args.outTradeNo }
          : {}),
      },
    );

    return { workId };
  },
  returns: v.object({
    workId: v.string(),
  }),
});

export const enqueueReconcileMaintenance = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ workId: string }> => {
    const workId: string = await paymentWorkpool.enqueueAction(
      ctx,
      internal.payments.node.runMaintenance,
      {},
    );

    return { workId };
  },
  returns: v.object({
    workId: v.string(),
  }),
});
