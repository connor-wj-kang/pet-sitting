"use node";

import { v } from "convex/values";

import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import type {
  InFlightWithdrawalTransfer,
  SitterWithdrawalSyncRef,
  WithdrawalRecordView,
  WithdrawalTransferAttempt,
} from "../marketplace/model";
import type {
  ExpiredPendingPayment,
  PaymentAttempt,
  PaymentChallenge,
  PaymentParams,
  PaymentSyncResult,
  ProcessingRefundCandidate,
  RefundView,
} from "./model";
import type {
  WeChatPayClient,
  WeChatPaymentEvent,
  WeChatPaymentNotice,
  WeChatRefundEvent,
  WeChatRefundNotice,
  WeChatTransferEvent,
  WeChatTransferNotice,
} from "./node/types";

import { internal } from "../_generated/api";
import { internalAction } from "../_generated/server";
import { createAppError } from "../lib/errors";
import {
  inFlightWithdrawalTransferValidator,
  withdrawalRecordViewValidator,
} from "../marketplace/model";
import {
  expiredPendingPaymentValidator,
  paymentChallengeValidator,
  paymentSyncResultValidator,
  processingRefundCandidateValidator,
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
  isWeChatTransferNotExistError,
  WeChatPayApiError,
  wechatWebhookHeadersValidator,
} from "./node/types";

const MISSING_TRANSFER_FAIL_GRACE_PERIOD_MS = 10 * 60 * 1000;
const MISSING_WECHAT_TRANSFER_FAIL_REASON =
  "微信侧未查到该笔转账单，金额已退回可提现余额";
const WECHAT_TRADE_FAILED_STATES = new Set(["CLOSED", "PAYERROR", "REVOKED"]);

export {
  createWeChatPayClient,
  decryptWeChatResource,
  formatShanghaiRfc3339,
  isWeChatOrderNotExistError,
  isWeChatOrderPaidError,
  isWeChatRefundNotExistError,
  isWeChatTransferNotExistError,
  parseWeChatPayPrivateKey,
  parseWeChatPayPublicKey,
  parseWeChatTime,
  resolveWeChatPayConfigFromEnv,
  WeChatPayApiError,
  wechatWebhookHeadersValidator,
};

const buildTransferResultArgs = (
  notice: WeChatTransferNotice,
  options: {
    fallbackFailReason?: string;
    fallbackOutBillNo?: string;
    now: number;
    state: string;
    strictVerify?: boolean;
    withdrawalId?: Id<"withdrawalRequests">;
  },
) => {
  const failReason =
    notice.failReason.trim() || (options.fallbackFailReason ?? "").trim();
  const outBillNo = notice.outBillNo || (options.fallbackOutBillNo ?? "");
  const openId = notice.openId.trim();
  const includeAmount =
    options.strictVerify === true ||
    options.state === "SUCCESS" ||
    notice.amountFen !== 0;
  const includeOpenId = options.strictVerify === true || openId.length > 0;

  return {
    ...(includeAmount ? { amountFen: notice.amountFen } : {}),
    ...(failReason.length > 0 ? { failReason } : {}),
    now: options.now,
    ...(includeOpenId ? { openId } : {}),
    ...(outBillNo.length > 0 ? { outBillNo } : {}),
    ...(notice.packageInfo.length > 0
      ? { packageInfo: notice.packageInfo }
      : {}),
    state: options.state,
    ...(notice.transferBillNo.length > 0
      ? { transferBillNo: notice.transferBillNo }
      : {}),
    ...(options.withdrawalId !== undefined
      ? { withdrawalId: options.withdrawalId }
      : {}),
  };
};

const reconcileTransfer = async (
  ctx: ActionCtx,
  client: WeChatPayClient,
  params: {
    allowFailOnNotFound: boolean;
    operationLabel?: string;
    outBillNo: string;
    status: string;
    throwOnError: boolean;
    withdrawalId: Id<"withdrawalRequests">;
  },
): Promise<null | WithdrawalRecordView> => {
  let notice: WeChatTransferNotice;

  try {
    notice = await client.queryTransfer(params.outBillNo);
  } catch (error) {
    if (
      isWeChatTransferNotExistError(error) &&
      params.status === "PROCESSING"
    ) {
      if (!params.allowFailOnNotFound) {
        return null;
      }

      try {
        const result = await ctx.runMutation(
          internal.marketplace.ops.applyWithdrawalTransferResult,
          {
            failReason: MISSING_WECHAT_TRANSFER_FAIL_REASON,
            notFoundGracePeriodMs: MISSING_TRANSFER_FAIL_GRACE_PERIOD_MS,
            now: Date.now(),
            outBillNo: params.outBillNo,
            state: "FAIL",
            withdrawalId: params.withdrawalId,
          },
        );

        return result.status === params.status ? null : result;
      } catch (failError) {
        if (params.throwOnError) {
          throw failError;
        }

        console.error(
          "fail missing withdrawal transfer failed:",
          params.withdrawalId,
          failError,
        );

        return null;
      }
    }

    if (params.throwOnError) {
      return wrapWeChatError(error, params.operationLabel ?? "syncWithdrawal");
    }

    console.warn(
      "query in-flight withdrawal transfer failed:",
      params.withdrawalId,
      error,
    );

    return null;
  }

  const state = notice.state.trim().toUpperCase();

  if (state.length === 0) {
    return null;
  }

  try {
    return await ctx.runMutation(
      internal.marketplace.ops.applyWithdrawalTransferResult,
      buildTransferResultArgs(notice, {
        fallbackOutBillNo: params.outBillNo,
        now: Date.now(),
        state,
        withdrawalId: params.withdrawalId,
      }),
    );
  } catch (applyError) {
    if (params.throwOnError) {
      throw applyError;
    }

    console.error(
      "apply queried withdrawal transfer failed:",
      params.withdrawalId,
      state,
      applyError,
    );

    return null;
  }
};

const closePaymentOnWeChat = async (
  ctx: ActionCtx,
  client: WeChatPayClient,
  outTradeNo: string,
  options: { queryOnCloseError?: "always" | "order_paid" } = {},
): Promise<{
  closed: boolean;
  latePaymentApplied: boolean;
  safeToExpire: boolean;
}> => {
  try {
    await client.closePayment(outTradeNo);

    return { closed: true, latePaymentApplied: false, safeToExpire: true };
  } catch (closeError) {
    const shouldQuery =
      options.queryOnCloseError === "always" ||
      isWeChatOrderPaidError(closeError);

    if (shouldQuery) {
      let notice: null | WeChatPaymentNotice = null;

      try {
        notice = await client.queryPayment(outTradeNo);
      } catch (queryError) {
        if (options.queryOnCloseError !== "always") {
          console.error(
            "apply payment discovered while closing order:",
            outTradeNo,
            queryError,
          );
        }
      }

      if (notice !== null && notice.tradeState === "SUCCESS") {
        try {
          await ctx.runMutation(internal.payments.ops.applyPaymentNotice, {
            amountFen: notice.amountFen,
            now: Date.now(),
            outTradeNo: notice.outTradeNo,
            successAt: notice.successAt,
            tradeState: notice.tradeState,
            transactionId: notice.transactionId,
          });

          return {
            closed: false,
            latePaymentApplied: true,
            safeToExpire: false,
          };
        } catch (applyError) {
          console.error(
            "apply payment discovered while closing order:",
            outTradeNo,
            applyError,
          );

          return {
            closed: false,
            latePaymentApplied: false,
            safeToExpire: false,
          };
        }
      }

      if (notice !== null) {
        if (WECHAT_TRADE_FAILED_STATES.has(notice.tradeState)) {
          return {
            closed: false,
            latePaymentApplied: false,
            safeToExpire: true,
          };
        }

        console.warn(
          "wechat payment still open after close failure:",
          outTradeNo,
          notice.tradeState,
          closeError,
        );

        return {
          closed: false,
          latePaymentApplied: false,
          safeToExpire: false,
        };
      }

      const closeConfirmsClosedOrMissing =
        isWeChatOrderNotExistError(closeError) ||
        (closeError instanceof WeChatPayApiError &&
          closeError.isCode("ORDERCLOSED"));

      if (closeConfirmsClosedOrMissing) {
        return {
          closed: false,
          latePaymentApplied: false,
          safeToExpire: true,
        };
      }

      console.warn(
        "close wechat payment order failed:",
        outTradeNo,
        closeError,
      );

      return {
        closed: false,
        latePaymentApplied: false,
        safeToExpire: false,
      };
    }

    console.warn("close wechat payment order failed:", outTradeNo, closeError);

    return { closed: false, latePaymentApplied: false, safeToExpire: false };
  }
};

const reconcileExpiredPaymentItem = async (
  ctx: ActionCtx,
  client: null | WeChatPayClient,
  candidate: ExpiredPendingPayment,
): Promise<{ expired: boolean; latePaymentApplied: boolean }> => {
  let shouldExpire = true;
  let latePaymentApplied = false;

  if (client !== null && candidate.outTradeNo.length > 0) {
    const closeResult = await closePaymentOnWeChat(
      ctx,
      client,
      candidate.outTradeNo,
      { queryOnCloseError: "always" },
    );

    shouldExpire = closeResult.safeToExpire;
    latePaymentApplied = closeResult.latePaymentApplied;
  }

  if (!shouldExpire) {
    return { expired: false, latePaymentApplied };
  }

  try {
    const expired = await ctx.runMutation(
      internal.payments.ops.expirePendingPayment,
      {
        now: Date.now(),
        orderId: candidate.orderId,
      },
    );

    return { expired, latePaymentApplied };
  } catch (expireError) {
    console.error(
      "expire pending payment failed:",
      candidate.orderId,
      expireError,
    );

    return { expired: false, latePaymentApplied };
  }
};

const isDeterministicWeChatClientError = (
  error: unknown,
): error is WeChatPayApiError => {
  return (
    error instanceof WeChatPayApiError &&
    error.statusCode >= 400 &&
    error.statusCode < 500 &&
    error.statusCode !== 409 &&
    error.statusCode !== 429 &&
    !error.isCode(
      "ALREADY_EXISTS",
      "FREQUENCY_LIMITED",
      "REQUEST_BLOCKED",
      "SYSTEM_ERROR",
    )
  );
};

const reconcileProcessingRefundItem = async (
  ctx: ActionCtx,
  client: null | WeChatPayClient,
  refund: ProcessingRefundCandidate,
): Promise<{ reconciled: boolean }> => {
  if (client === null) {
    return { reconciled: false };
  }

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

  if (notice === null || notice.status.trim().length === 0) {
    return { reconciled: false };
  }

  try {
    await ctx.runMutation(internal.payments.ops.applyRefundResult, {
      amountFen: notice.amountFen,
      now: Date.now(),
      refundId: refund.refundId,
      status: notice.status,
      successAt: notice.successAt,
      wechatRefundId: notice.wechatRefundId,
    });

    return { reconciled: true };
  } catch (applyError) {
    console.error(
      "apply queried refund failed:",
      refund.refundId,
      notice.status,
      applyError,
    );

    return { reconciled: false };
  }
};

const reconcileInFlightTransferItem = async (
  ctx: ActionCtx,
  client: null | WeChatPayClient,
  transfer: InFlightWithdrawalTransfer,
): Promise<{ reconciled: boolean }> => {
  if (client === null) {
    return { reconciled: false };
  }

  const updated = await reconcileTransfer(ctx, client, {
    allowFailOnNotFound: true,
    outBillNo: transfer.outBillNo,
    status: transfer.status,
    throwOnError: false,
    withdrawalId: transfer.withdrawalId,
  });

  return { reconciled: updated !== null };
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

    const prepared = await ctx.runMutation(
      internal.payments.ops.markPaymentPrepared,
      {
        now: Date.now(),
        paymentId: attempt.paymentId,
        prepayId,
      },
    );

    if (!prepared) {
      throw createAppError("CONFLICT", "支付单状态已变化，请刷新订单后重试");
    }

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
  handler: async (ctx, args): Promise<PaymentSyncResult> => {
    const client = requireConfiguredWeChatClient();
    const ref = await ctx.runQuery(internal.payments.ops.getPaymentForOwner, {
      orderId: args.orderId,
      ownerId: args.ownerId,
      paymentId: args.paymentId,
    });
    let status = ref.status;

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
        const applied = await ctx.runMutation(
          internal.payments.ops.applyPaymentNotice,
          {
            amountFen: notice.amountFen,
            now: Date.now(),
            outTradeNo: notice.outTradeNo,
            successAt: notice.successAt,
            tradeState: notice.tradeState,
            transactionId: notice.transactionId,
          },
        );

        status = applied.late ? "PAID_LATE" : "PAID";
      } else if (WECHAT_TRADE_FAILED_STATES.has(notice.tradeState)) {
        const markedFailed = await ctx.runMutation(
          internal.payments.ops.markPaymentFailed,
          {
            allowPrepared: true,
            message: `微信支付状态：${notice.tradeState}`,
            now: Date.now(),
            paymentId: ref.paymentId,
          },
        );

        if (markedFailed) {
          status = "FAILED";
        }
      }
    }

    return {
      orderId: ref.orderId,
      paymentId: ref.paymentId,
      status,
    };
  },
  returns: paymentSyncResultValidator,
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
      if (isDeterministicWeChatClientError(error)) {
        await ctx.runMutation(internal.payments.ops.failRefund, {
          errorMessage: error.message,
          id: args.refundId,
        });
      } else {
        console.error("wechat refund result is uncertain:", error);
      }

      return wrapWeChatError(error, "approveRefund");
    }

    const status = notice.status.trim().toUpperCase() || "PROCESSING";

    return await ctx.runMutation(internal.payments.ops.applyRefundResult, {
      amountFen: notice.amountFen,
      now: Date.now(),
      refundId: args.refundId,
      status,
      successAt: notice.successAt,
      wechatRefundId: notice.wechatRefundId,
    });
  },
  returns: refundViewValidator,
});

export const approveWithdrawal = internalAction({
  args: {
    actor: v.string(),
    note: v.optional(v.string()),
    withdrawalId: v.id("withdrawalRequests"),
  },
  handler: async (ctx, args): Promise<WithdrawalRecordView> => {
    const client = requireConfiguredWeChatClient();
    const attempt: WithdrawalTransferAttempt = await ctx.runMutation(
      internal.marketplace.ops.startWithdrawalTransfer,
      {
        actor: args.actor,
        note: args.note,
        now: Date.now(),
        withdrawalId: args.withdrawalId,
      },
    );

    let notice: WeChatTransferNotice;

    try {
      notice = await client.createTransfer({
        amountFen: attempt.amountFen,
        openId: attempt.openId,
        outBillNo: attempt.outBillNo,
        remark: attempt.remark,
        ...(attempt.userName !== undefined
          ? { userName: attempt.userName }
          : {}),
      });
    } catch (error) {
      if (isDeterministicWeChatClientError(error)) {
        await ctx.runMutation(
          internal.marketplace.ops.applyWithdrawalTransferResult,
          {
            failReason: error.message,
            now: Date.now(),
            outBillNo: attempt.outBillNo,
            state: "FAIL",
            withdrawalId: args.withdrawalId,
          },
        );
      } else {
        console.error("wechat transfer result is uncertain:", error);
      }

      return wrapWeChatError(error, "approveWithdrawal");
    }

    const state = notice.state.trim().toUpperCase() || "ACCEPTED";

    return await ctx.runMutation(
      internal.marketplace.ops.applyWithdrawalTransferResult,
      buildTransferResultArgs(notice, {
        fallbackOutBillNo: attempt.outBillNo,
        now: Date.now(),
        state,
        withdrawalId: args.withdrawalId,
      }),
    );
  },
  returns: withdrawalRecordViewValidator,
});

export const cancelWithdrawal = internalAction({
  args: {
    actor: v.string(),
    reason: v.optional(v.string()),
    withdrawalId: v.id("withdrawalRequests"),
  },
  handler: async (ctx, args): Promise<WithdrawalRecordView> => {
    const client = requireConfiguredWeChatClient();
    const trimmedReason = (args.reason ?? "").trim();
    const ref: {
      outBillNo: string;
      previousNote: string;
      previousTransferState: string;
      withdrawalId: typeof args.withdrawalId;
    } = await ctx.runMutation(
      internal.marketplace.ops.markWithdrawalCancelRequested,
      {
        actor: args.actor,
        now: Date.now(),
        reason: args.reason,
        withdrawalId: args.withdrawalId,
      },
    );

    let notice: WeChatTransferNotice;

    try {
      notice = await client.cancelTransfer(ref.outBillNo);
    } catch (error) {
      if (isDeterministicWeChatClientError(error)) {
        await ctx.runMutation(
          internal.marketplace.ops.rollbackWithdrawalCancelRequest,
          {
            now: Date.now(),
            previousNote: ref.previousNote,
            previousTransferState: ref.previousTransferState,
            withdrawalId: args.withdrawalId,
          },
        );
      }

      return wrapWeChatError(error, "cancelWithdrawal");
    }

    const state = notice.state.trim().toUpperCase() || "CANCELING";

    return await ctx.runMutation(
      internal.marketplace.ops.applyWithdrawalTransferResult,
      {
        ...buildTransferResultArgs(notice, {
          fallbackFailReason: args.reason,
          fallbackOutBillNo: ref.outBillNo,
          now: Date.now(),
          state,
          withdrawalId: args.withdrawalId,
        }),
        cancelAudit: {
          actor: args.actor,
          detail: trimmedReason || `撤销微信商家转账（单号 ${ref.outBillNo}）`,
        },
      },
    );
  },
  returns: withdrawalRecordViewValidator,
});

export const syncWithdrawal = internalAction({
  args: {
    withdrawalId: v.id("withdrawalRequests"),
  },
  handler: async (ctx, args): Promise<WithdrawalRecordView> => {
    const current: WithdrawalRecordView = await ctx.runQuery(
      internal.marketplace.ops.getWithdrawalRecordView,
      {
        id: args.withdrawalId,
      },
    );

    if (
      (current.status !== "PROCESSING" &&
        current.status !== "WAIT_USER_CONFIRM") ||
      !current.outBillNo
    ) {
      return current;
    }

    const client = requireConfiguredWeChatClient();
    const updated = await reconcileTransfer(ctx, client, {
      allowFailOnNotFound: true,
      operationLabel: "syncWithdrawal",
      outBillNo: current.outBillNo,
      status: current.status,
      throwOnError: true,
      withdrawalId: args.withdrawalId,
    });

    return updated ?? current;
  },
  returns: withdrawalRecordViewValidator,
});

export const syncWithdrawalForSitter = internalAction({
  args: {
    sitterId: v.id("users"),
    withdrawalId: v.string(),
  },
  handler: async (ctx, args): Promise<WithdrawalRecordView> => {
    const ref: SitterWithdrawalSyncRef = await ctx.runQuery(
      internal.marketplace.ops.getWithdrawalForSitterSync,
      {
        sitterId: args.sitterId,
        withdrawalId: args.withdrawalId,
      },
    );

    if (
      (ref.status === "PROCESSING" || ref.status === "WAIT_USER_CONFIRM") &&
      ref.outBillNo.length > 0
    ) {
      const client = getOptionalWeChatClient();

      if (client !== null) {
        const updated = await reconcileTransfer(ctx, client, {
          allowFailOnNotFound: false,
          operationLabel: "syncWithdrawalForSitter",
          outBillNo: ref.outBillNo,
          status: ref.status,
          throwOnError: true,
          withdrawalId: ref.withdrawalId,
        });

        if (updated !== null) {
          return updated;
        }
      }
    }

    return await ctx.runQuery(
      internal.marketplace.ops.getWithdrawalRecordView,
      {
        id: ref.withdrawalId,
      },
    );
  },
  returns: withdrawalRecordViewValidator,
});

export const handleTransferNotification = internalAction({
  args: {
    headers: wechatWebhookHeadersValidator,
    rawBody: v.string(),
  },
  handler: async (ctx, args): Promise<{ handled: boolean }> => {
    const client = requireConfiguredWeChatClient();
    let event: WeChatTransferEvent;

    try {
      event = client.parseTransferNotification(args.headers, args.rawBody);
    } catch {
      throw createAppError("INVALID_NOTIFICATION", "微信支付回调验签失败");
    }

    const normalizedState = event.notice.state.trim().toUpperCase();

    if (
      !event.eventType.startsWith("MCHTRANSFER.") ||
      event.notice.outBillNo.trim().length === 0 ||
      normalizedState.length === 0
    ) {
      return { handled: false };
    }

    try {
      await ctx.runMutation(
        internal.marketplace.ops.applyWithdrawalTransferResult,
        buildTransferResultArgs(event.notice, {
          now: Date.now(),
          state: normalizedState,
          strictVerify: true,
        }),
      );

      return { handled: true };
    } catch (error) {
      console.error("handle wechat transfer notification failed:", error);
      throw createAppError("NOTIFICATION_FAILED", "回调处理失败");
    }
  },
  returns: v.object({
    handled: v.boolean(),
  }),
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
      await ctx.runMutation(internal.payments.ops.applyRefundResult, {
        amountFen: event.notice.amountFen,
        now: Date.now(),
        outRefundNo: event.notice.outRefundNo,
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

    const result = await closePaymentOnWeChat(ctx, client, outTradeNo);

    return {
      closed: result.closed,
      latePaymentApplied: result.latePaymentApplied,
    };
  },
  returns: v.object({
    closed: v.boolean(),
    latePaymentApplied: v.boolean(),
  }),
});

export const reconcileExpiredPendingPayment = internalAction({
  args: expiredPendingPaymentValidator,
  handler: async (
    ctx,
    args,
  ): Promise<{ expired: boolean; latePaymentApplied: boolean }> => {
    const client = getOptionalWeChatClient();

    return await reconcileExpiredPaymentItem(ctx, client, args);
  },
  returns: v.object({
    expired: v.boolean(),
    latePaymentApplied: v.boolean(),
  }),
});

export const reconcileProcessingRefund = internalAction({
  args: processingRefundCandidateValidator,
  handler: async (ctx, args): Promise<{ reconciled: boolean }> => {
    const client = getOptionalWeChatClient();

    return await reconcileProcessingRefundItem(ctx, client, args);
  },
  returns: v.object({
    reconciled: v.boolean(),
  }),
});

export const reconcileInFlightTransfer = internalAction({
  args: inFlightWithdrawalTransferValidator,
  handler: async (ctx, args): Promise<{ reconciled: boolean }> => {
    const client = getOptionalWeChatClient();

    return await reconcileInFlightTransferItem(ctx, client, args);
  },
  returns: v.object({
    reconciled: v.boolean(),
  }),
});
