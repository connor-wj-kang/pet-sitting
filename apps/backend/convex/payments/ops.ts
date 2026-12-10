import { v } from "convex/values";

import { internal } from "../_generated/api";
import { internalQuery } from "../_generated/server";
import { createAppError } from "../lib/errors";
import { internalMutation } from "../lib/functions";
import { paymentWorkpool } from "../lib/workpool";
import {
  applyPaymentNoticeTx,
  applyRefundResultTx,
  buildPaymentSyncOrderViewQuery,
  expiredPendingPaymentValidator,
  expirePendingPaymentTx,
  formatRefundView,
  getPaymentForOwnerQuery,
  getPaymentOutTradeNoForOrderQuery,
  getRefundByOutRefundNoQuery,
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
} from "./model";

export const preparePayment = internalMutation({
  args: {
    now: v.optional(v.number()),
    orderId: v.string(),
    ownerId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await preparePaymentTx(ctx, {
      now: args.now ?? Date.now(),
      orderId: args.orderId,
      ownerId: args.ownerId,
    });
  },
  returns: paymentAttemptValidator,
});

export const markPaymentPrepared = internalMutation({
  args: {
    now: v.optional(v.number()),
    paymentId: v.id("payments"),
    prepayId: v.string(),
  },
  handler: async (ctx, args) => {
    return await markPaymentPreparedTx(ctx, {
      now: args.now ?? Date.now(),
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
    now: v.optional(v.number()),
    paymentId: v.id("payments"),
  },
  handler: async (ctx, args) => {
    return await markPaymentFailedTx(ctx, {
      allowPrepared: args.allowPrepared,
      message: args.message,
      now: args.now ?? Date.now(),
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
    now: v.optional(v.number()),
    outTradeNo: v.string(),
    successAt: v.union(v.number(), v.null()),
    tradeState: v.string(),
    transactionId: v.string(),
  },
  handler: async (ctx, args) => {
    return await applyPaymentNoticeTx(ctx, {
      amountFen: args.amountFen,
      now: args.now ?? Date.now(),
      outTradeNo: args.outTradeNo,
      successAt: args.successAt,
      tradeState: args.tradeState,
      transactionId: args.transactionId,
    });
  },
  returns: v.object({
    late: v.boolean(),
    orderId: v.id("orders"),
    paymentId: v.id("payments"),
  }),
});

export const requestRefund = internalMutation({
  args: {
    now: v.optional(v.number()),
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
      now: args.now ?? Date.now(),
      orderId: args.orderId,
      ownerId: args.ownerId,
      reason: args.reason,
    });
  },
  returns: refundViewValidator,
});

export const applyRefundResult = internalMutation({
  args: {
    amountFen: v.number(),
    now: v.optional(v.number()),
    refundId: v.id("refunds"),
    status: v.string(),
    successAt: v.union(v.number(), v.null()),
    wechatRefundId: v.string(),
  },
  handler: async (ctx, args) => {
    return await applyRefundResultTx(ctx, {
      amountFen: args.amountFen,
      now: args.now ?? Date.now(),
      refundId: args.refundId,
      status: args.status,
      successAt: args.successAt,
      wechatRefundId: args.wechatRefundId,
    });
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
    now: v.optional(v.number()),
    orderId: v.id("orders"),
  },
  handler: async (ctx, args) => {
    return await expirePendingPaymentTx(ctx, {
      now: args.now ?? Date.now(),
      orderId: args.orderId,
    });
  },
  returns: v.boolean(),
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
