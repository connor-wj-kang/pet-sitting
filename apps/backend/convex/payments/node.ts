"use node";

import { v } from "convex/values";

import type { ActionCtx } from "../_generated/server";
import type {
  PaymentAttempt,
  PaymentChallenge,
  PaymentParams,
  PaymentSyncOrderView,
  RefundView,
} from "./model";
import type {
  WeChatPayClient,
  WeChatPaymentEvent,
  WeChatPaymentNotice,
  WeChatRefundEvent,
  WeChatRefundNotice,
} from "./node/types";

import { internal } from "../_generated/api";
import { internalAction } from "../_generated/server";
import { createAppError } from "../lib/errors";
import {
  paymentChallengeValidator,
  paymentSyncOrderViewValidator,
  refundViewValidator,
} from "./model";
import {
  createWeChatPayClient,
  getOptionalWeChatClient,
  requireConfiguredWeChatClient,
  resolveWeChatPayConfigFromEnv,
  wrapWeChatError,
} from "./node/client.node";
import {
  decryptWeChatResource,
  formatShanghaiRfc3339,
  parseWeChatPayPrivateKey,
  parseWeChatPayPublicKey,
  parseWeChatTime,
} from "./node/crypto.node";
import {
  isWeChatOrderNotExistError,
  isWeChatOrderPaidError,
  isWeChatRefundNotExistError,
  WeChatPayApiError,
  wechatWebhookHeadersValidator,
} from "./node/types";

const WECHAT_TRADE_FAILED_STATES = new Set(["CLOSED", "PAYERROR", "REVOKED"]);

export {
  createWeChatPayClient,
  decryptWeChatResource,
  formatShanghaiRfc3339,
  isWeChatOrderNotExistError,
  isWeChatOrderPaidError,
  isWeChatRefundNotExistError,
  parseWeChatPayPrivateKey,
  parseWeChatPayPublicKey,
  parseWeChatTime,
  resolveWeChatPayConfigFromEnv,
  WeChatPayApiError,
  wechatWebhookHeadersValidator,
};

export const createChallenge = internalAction({
  args: {
    orderId: v.string(),
    ownerId: v.id("users"),
  },
  handler: async (ctx, args): Promise<PaymentChallenge> => {
    const client = requireConfiguredWeChatClient();
    const now = Date.now();
    const attempt: PaymentAttempt = await ctx.runMutation(
      internal.payments.ops.preparePayment,
      {
        now,
        orderId: args.orderId,
        ownerId: args.ownerId,
      },
    );

    let params: PaymentParams;

    try {
      params = await client.createJsapi(attempt);
    } catch (error) {
      await ctx.runMutation(internal.payments.ops.markPaymentFailed, {
        message: "微信支付预下单失败",
        now: Date.now(),
        paymentId: attempt.paymentId,
      });

      return wrapWeChatError(error, "createChallenge");
    }

    const prepayId = params.package.startsWith("prepay_id=")
      ? params.package.slice("prepay_id=".length)
      : params.package;

    await ctx.runMutation(internal.payments.ops.markPaymentPrepared, {
      now: Date.now(),
      paymentId: attempt.paymentId,
      prepayId,
    });

    return {
      orderId: attempt.orderId,
      outTradeNo: attempt.outTradeNo,
      params,
      paymentId: attempt.paymentId,
    };
  },
  returns: paymentChallengeValidator,
});

export const syncPayment = internalAction({
  args: {
    orderId: v.string(),
    ownerId: v.id("users"),
    paymentId: v.string(),
  },
  handler: async (ctx, args): Promise<PaymentSyncOrderView> => {
    const client = requireConfiguredWeChatClient();
    const ref = await ctx.runQuery(internal.payments.ops.getPaymentForOwner, {
      orderId: args.orderId,
      ownerId: args.ownerId,
      paymentId: args.paymentId,
    });

    if (
      ref.status !== "PAID" &&
      ref.status !== "PAID_LATE" &&
      ref.status !== "CLOSED"
    ) {
      let notice: WeChatPaymentNotice;

      try {
        notice = await client.queryPayment(ref.outTradeNo);
      } catch (error) {
        return wrapWeChatError(error, "syncPayment");
      }

      if (notice.tradeState === "SUCCESS") {
        await ctx.runMutation(internal.payments.ops.applyPaymentNotice, {
          amountFen: notice.amountFen,
          now: Date.now(),
          outTradeNo: notice.outTradeNo,
          successAt: notice.successAt,
          tradeState: notice.tradeState,
          transactionId: notice.transactionId,
        });
      } else if (WECHAT_TRADE_FAILED_STATES.has(notice.tradeState)) {
        await ctx.runMutation(internal.payments.ops.markPaymentFailed, {
          allowPrepared: true,
          message: `微信支付状态：${notice.tradeState}`,
          now: Date.now(),
          paymentId: ref.paymentId,
        });
      }
    }

    return await ctx.runQuery(internal.payments.ops.getPaymentSyncView, {
      orderId: ref.orderId,
      ownerId: args.ownerId,
      paymentId: ref.paymentId,
    });
  },
  returns: paymentSyncOrderViewValidator,
});

export const approveRefund = internalAction({
  args: {
    refundId: v.id("refunds"),
    reviewer: v.string(),
  },
  handler: async (ctx, args): Promise<RefundView> => {
    const client = requireConfiguredWeChatClient();
    const started = await ctx.runMutation(internal.payments.ops.startRefund, {
      actor: args.reviewer,
      id: args.refundId,
    });

    let notice: WeChatRefundNotice;

    try {
      notice = await client.createRefund({
        outRefundNo: started.refund.outRefundNo,
        outTradeNo: started.outTradeNo,
        reason: started.refund.reason,
        refundFen: started.refund.amountFen,
        totalFen: started.refund.totalFen,
      });
    } catch (error) {
      if (
        error instanceof WeChatPayApiError &&
        error.statusCode >= 400 &&
        error.statusCode < 500
      ) {
        await ctx.runMutation(internal.payments.ops.failRefund, {
          errorMessage: error.message,
          id: args.refundId,
        });
      } else {
        console.error("wechat refund result is uncertain:", error);
      }

      return wrapWeChatError(error, "approveRefund");
    }

    const amountFen =
      notice.amountFen > 0 ? notice.amountFen : started.refund.amountFen;
    const status = notice.status.trim().toUpperCase() || "PROCESSING";

    return await ctx.runMutation(internal.payments.ops.applyRefundResult, {
      amountFen,
      now: Date.now(),
      refundId: args.refundId,
      status,
      successAt: notice.successAt,
      wechatRefundId: notice.wechatRefundId,
    });
  },
  returns: refundViewValidator,
});

export const handlePaymentNotification = internalAction({
  args: {
    headers: wechatWebhookHeadersValidator,
    rawBody: v.string(),
  },
  handler: async (ctx, args): Promise<{ handled: boolean; late: boolean }> => {
    const client = requireConfiguredWeChatClient();
    let event: WeChatPaymentEvent;

    try {
      event = client.parsePaymentNotification(args.headers, args.rawBody);
    } catch {
      throw createAppError("INVALID_NOTIFICATION", "微信支付回调验签失败");
    }

    if (
      event.eventType !== "TRANSACTION.SUCCESS" ||
      event.notice.tradeState !== "SUCCESS"
    ) {
      return { handled: false, late: false };
    }

    try {
      const applied = await ctx.runMutation(
        internal.payments.ops.applyPaymentNotice,
        {
          amountFen: event.notice.amountFen,
          now: Date.now(),
          outTradeNo: event.notice.outTradeNo,
          successAt: event.notice.successAt,
          tradeState: event.notice.tradeState,
          transactionId: event.notice.transactionId,
        },
      );

      if (applied.late) {
        console.warn(
          "late wechat payment converted to refund:",
          event.notice.outTradeNo,
        );
      }

      return { handled: true, late: applied.late };
    } catch (error) {
      console.error("handle wechat payment notification failed:", error);
      throw createAppError("NOTIFICATION_FAILED", "回调处理失败");
    }
  },
  returns: v.object({
    handled: v.boolean(),
    late: v.boolean(),
  }),
});

export const handleRefundNotification = internalAction({
  args: {
    headers: wechatWebhookHeadersValidator,
    rawBody: v.string(),
  },
  handler: async (ctx, args): Promise<{ handled: boolean }> => {
    const client = requireConfiguredWeChatClient();
    let event: WeChatRefundEvent;

    try {
      event = client.parseRefundNotification(args.headers, args.rawBody);
    } catch {
      throw createAppError("INVALID_NOTIFICATION", "微信支付回调验签失败");
    }

    if (
      !event.eventType.startsWith("REFUND.") ||
      event.notice.outRefundNo.trim().length === 0
    ) {
      return { handled: false };
    }

    const normalizedStatus = event.notice.status.trim().toUpperCase();

    if (normalizedStatus.length === 0) {
      return { handled: false };
    }

    try {
      const refund = await ctx.runQuery(
        internal.payments.ops.getRefundByOutRefundNo,
        {
          outRefundNo: event.notice.outRefundNo,
        },
      );

      if (refund === null) {
        throw new Error(`refund not found: ${event.notice.outRefundNo}`);
      }

      await ctx.runMutation(internal.payments.ops.applyRefundResult, {
        amountFen: event.notice.amountFen,
        now: Date.now(),
        refundId: refund.id,
        status: normalizedStatus,
        successAt: event.notice.successAt,
        wechatRefundId: event.notice.wechatRefundId,
      });

      return { handled: true };
    } catch (error) {
      console.error("handle wechat refund notification failed:", error);
      throw createAppError("NOTIFICATION_FAILED", "回调处理失败");
    }
  },
  returns: v.object({
    handled: v.boolean(),
  }),
});

const closePaymentOnWeChat = async (
  ctx: ActionCtx,
  client: WeChatPayClient,
  outTradeNo: string,
): Promise<{ closed: boolean; latePaymentApplied: boolean }> => {
  try {
    await client.closePayment(outTradeNo);

    return { closed: true, latePaymentApplied: false };
  } catch (closeError) {
    if (isWeChatOrderPaidError(closeError)) {
      try {
        const notice = await client.queryPayment(outTradeNo);

        if (notice.tradeState === "SUCCESS") {
          await ctx.runMutation(internal.payments.ops.applyPaymentNotice, {
            amountFen: notice.amountFen,
            now: Date.now(),
            outTradeNo: notice.outTradeNo,
            successAt: notice.successAt,
            tradeState: notice.tradeState,
            transactionId: notice.transactionId,
          });

          return { closed: false, latePaymentApplied: true };
        }
      } catch (applyError) {
        console.error(
          "apply payment discovered while closing order:",
          outTradeNo,
          applyError,
        );
      }
    }

    console.warn("close wechat payment order failed:", outTradeNo, closeError);

    return { closed: false, latePaymentApplied: false };
  }
};

export const closeOrderPayment = internalAction({
  args: {
    orderId: v.id("orders"),
    outTradeNo: v.optional(v.string()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ closed: boolean; latePaymentApplied: boolean }> => {
    const client = getOptionalWeChatClient();

    if (client === null) {
      return { closed: false, latePaymentApplied: false };
    }

    const outTradeNo =
      (args.outTradeNo ?? "").trim() ||
      ((await ctx.runQuery(internal.payments.ops.getPaymentOutTradeNoForOrder, {
        orderId: args.orderId,
      })) ??
        "");

    if (outTradeNo.length === 0) {
      return { closed: false, latePaymentApplied: false };
    }

    return await closePaymentOnWeChat(ctx, client, outTradeNo);
  },
  returns: v.object({
    closed: v.boolean(),
    latePaymentApplied: v.boolean(),
  }),
});

export const runMaintenance = internalAction({
  args: {
    batchSize: v.optional(v.number()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    expiredCount: number;
    latePaymentsApplied: number;
    reconciledRefunds: number;
  }> => {
    const client = getOptionalWeChatClient();
    const limit = args.batchSize ?? 50;
    const now = Date.now();
    let expiredCount = 0;
    let latePaymentsApplied = 0;
    let reconciledRefunds = 0;

    const expiredCandidates = await ctx.runQuery(
      internal.payments.ops.listExpiredPendingPayments,
      {
        limit,
        now,
      },
    );

    for (const candidate of expiredCandidates) {
      let shouldExpire = true;

      if (client !== null && candidate.outTradeNo.length > 0) {
        try {
          await client.closePayment(candidate.outTradeNo);
        } catch (closeError) {
          let notice: null | WeChatPaymentNotice = null;
          let queryFailed = false;

          try {
            notice = await client.queryPayment(candidate.outTradeNo);
          } catch {
            queryFailed = true;
          }

          if (notice !== null && notice.tradeState === "SUCCESS") {
            shouldExpire = false;

            try {
              await ctx.runMutation(internal.payments.ops.applyPaymentNotice, {
                amountFen: notice.amountFen,
                now: Date.now(),
                outTradeNo: notice.outTradeNo,
                successAt: notice.successAt,
                tradeState: notice.tradeState,
                transactionId: notice.transactionId,
              });
              latePaymentsApplied += 1;
            } catch (applyError) {
              console.error(
                "apply late payment during expiry failed:",
                candidate.orderId,
                applyError,
              );
            }
          } else if (queryFailed && !isWeChatOrderNotExistError(closeError)) {
            console.warn(
              "skip expiring payment because close result is uncertain:",
              candidate.orderId,
              closeError,
            );
            shouldExpire = false;
          }
        }
      }

      if (shouldExpire) {
        try {
          const expired = await ctx.runMutation(
            internal.payments.ops.expirePendingPayment,
            {
              now: Date.now(),
              orderId: candidate.orderId,
            },
          );

          if (expired) {
            expiredCount += 1;
          }
        } catch (expireError) {
          console.error(
            "expire pending payment failed:",
            candidate.orderId,
            expireError,
          );
        }
      }
    }

    if (client !== null) {
      const processingRefunds = await ctx.runQuery(
        internal.payments.ops.listProcessingRefunds,
        {
          limit,
        },
      );

      for (const refund of processingRefunds) {
        let notice: null | WeChatRefundNotice = null;

        try {
          notice = await client.queryRefund(refund.outRefundNo);
        } catch (queryError) {
          if (isWeChatRefundNotExistError(queryError)) {
            try {
              notice = await client.createRefund({
                outRefundNo: refund.outRefundNo,
                outTradeNo: refund.outTradeNo,
                reason: refund.reason,
                refundFen: refund.amountFen,
                totalFen: refund.totalFen,
              });
            } catch (createError) {
              console.warn(
                "re-create missing processing refund failed:",
                refund.refundId,
                createError,
              );
            }
          } else {
            console.warn(
              "query processing refund failed:",
              refund.refundId,
              queryError,
            );
          }
        }

        if (notice !== null && notice.status.trim().length > 0) {
          const amountFen =
            notice.amountFen > 0 ? notice.amountFen : refund.amountFen;

          try {
            await ctx.runMutation(internal.payments.ops.applyRefundResult, {
              amountFen,
              now: Date.now(),
              refundId: refund.refundId,
              status: notice.status,
              successAt: notice.successAt,
              wechatRefundId: notice.wechatRefundId,
            });
            reconciledRefunds += 1;
          } catch (applyError) {
            console.error(
              "apply queried refund failed:",
              refund.refundId,
              notice.status,
              applyError,
            );
          }
        }
      }
    }

    return {
      expiredCount,
      latePaymentsApplied,
      reconciledRefunds,
    };
  },
  returns: v.object({
    expiredCount: v.number(),
    latePaymentsApplied: v.number(),
    reconciledRefunds: v.number(),
  }),
});
