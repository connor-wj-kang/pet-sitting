import { v } from "convex/values";

import { internal } from "../_generated/api";
import { internalQuery } from "../_generated/server";
import { clampInt } from "../lib/db";
import { createAppError } from "../lib/errors";
import { internalMutation } from "../lib/functions";
import { pricingBreakdownValidator } from "../lib/validators";
import { dispatchSubscribeNotification } from "../notifications/dispatch";
import { buildAuditResultPayload } from "../notifications/model";
import {
  adminWithdrawalItemValidator,
  applyWithdrawalTransferResultTx,
  approveWithdrawalInTestModeTx,
  disputeViewValidator,
  formatWithdrawalRecordView,
  getStudentEarningsQuery,
  getWithdrawalForSitterSyncQuery,
  hydrateWithdrawal,
  markWithdrawalCancelRequestedTx,
  openDisputeTx,
  previewPricingQuery,
  releaseEligibleSettlementsTx,
  requestWithdrawalTx,
  rollbackWithdrawalCancelRequestTx,
  sitterWithdrawalSyncRefValidator,
  startWithdrawalTransferTx,
  studentEarningsViewValidator,
  withdrawalRecordViewValidator,
  withdrawalTransferAttemptValidator,
} from "./model";

const MAX_RELEASE_CONTINUATION_PAGES = 100;

export const previewPricing = internalQuery({
  args: {
    baseAmountFen: v.number(),
    currentUserId: v.id("users"),
    ownerId: v.optional(v.string()),
    serviceCategory: v.optional(v.string()),
    sitterId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    return await previewPricingQuery(ctx, args);
  },
  returns: pricingBreakdownValidator,
});

export const openDispute = internalMutation({
  args: {
    actorId: v.id("users"),
    category: v.optional(v.string()),
    description: v.string(),
    evidencePhotos: v.optional(v.array(v.string())),
    now: v.number(),
    orderId: v.string(),
  },
  handler: async (ctx, args) => {
    return await openDisputeTx(ctx, {
      actorId: args.actorId,
      category: args.category,
      description: args.description,
      evidencePhotos: args.evidencePhotos,
      now: args.now,
      orderId: args.orderId,
    });
  },
  returns: disputeViewValidator,
});

export const getStudentEarnings = internalQuery({
  args: {
    now: v.number(),
    studentId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await getStudentEarningsQuery(ctx, args);
  },
  returns: studentEarningsViewValidator,
});

export const requestWithdrawal = internalMutation({
  args: {
    note: v.optional(v.string()),
    now: v.number(),
    sitterId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await requestWithdrawalTx(ctx, {
      note: args.note,
      now: args.now,
      sitterId: args.sitterId,
    });
  },
  returns: withdrawalRecordViewValidator,
});

export const startWithdrawalTransfer = internalMutation({
  args: {
    actor: v.string(),
    note: v.optional(v.string()),
    now: v.number(),
    withdrawalId: v.id("withdrawalRequests"),
  },
  handler: async (ctx, args) => {
    return await startWithdrawalTransferTx(ctx, {
      actor: args.actor,
      note: args.note,
      now: args.now,
      withdrawalId: args.withdrawalId,
    });
  },
  returns: withdrawalTransferAttemptValidator,
});

export const applyWithdrawalTransferResult = internalMutation({
  args: {
    amountFen: v.optional(v.number()),
    cancelAudit: v.optional(
      v.object({
        actor: v.string(),
        detail: v.string(),
      }),
    ),
    failReason: v.optional(v.string()),
    notFoundGracePeriodMs: v.optional(v.number()),
    now: v.number(),
    openId: v.optional(v.string()),
    outBillNo: v.optional(v.string()),
    packageInfo: v.optional(v.string()),
    state: v.string(),
    transferBillNo: v.optional(v.string()),
    withdrawalId: v.optional(v.id("withdrawalRequests")),
  },
  handler: async (ctx, args) => {
    const result = await applyWithdrawalTransferResultTx(ctx, {
      amountFen: args.amountFen,
      cancelAudit: args.cancelAudit,
      failReason: args.failReason,
      notFoundGracePeriodMs: args.notFoundGracePeriodMs,
      now: args.now,
      openId: args.openId,
      outBillNo: args.outBillNo,
      packageInfo: args.packageInfo,
      state: args.state,
      transferBillNo: args.transferBillNo,
      withdrawalId: args.withdrawalId,
    });

    if (result.notifyEvent !== null) {
      const yuanText = (result.withdrawal.netAmountFen / 100).toFixed(2);
      const notificationContent =
        result.notifyEvent === "WITHDRAWAL_PAID"
          ? {
              note: `提现¥${yuanText}已到账微信零钱，请注意查收`,
              result: "打款成功",
            }
          : result.notifyEvent === "WITHDRAWAL_READY_TO_CLAIM"
            ? {
                note: `提现¥${yuanText}审核通过，请24小时内打开收益页确认收款`,
                result: "待确认收款",
              }
            : result.notifyEvent === "WITHDRAWAL_CANCELLED"
              ? {
                  note:
                    result.withdrawal.transferFailReason ||
                    "转账已撤销或超时，金额已退回可提现余额",
                  result: "转账已撤销",
                }
              : {
                  note:
                    result.withdrawal.transferFailReason ||
                    "微信转账失败，金额已退回可提现余额",
                  result: "打款失败",
                };

      await dispatchSubscribeNotification(ctx, {
        eventType: result.notifyEvent,
        now: args.now,
        page: "pages/student/earnings/index",
        payload: buildAuditResultPayload({
          auditItem: "余额提现申请",
          note: notificationContent.note,
          now: args.now,
          result: notificationContent.result,
        }),
        templateKey: "AUDIT_RESULT",
        userId: result.withdrawal.sitterId,
      });
    }

    return formatWithdrawalRecordView(result.withdrawal);
  },
  returns: withdrawalRecordViewValidator,
});

export const markWithdrawalCancelRequested = internalMutation({
  args: {
    actor: v.string(),
    now: v.number(),
    reason: v.optional(v.string()),
    withdrawalId: v.id("withdrawalRequests"),
  },
  handler: async (ctx, args) => {
    return await markWithdrawalCancelRequestedTx(ctx, {
      actor: args.actor,
      now: args.now,
      reason: args.reason,
      withdrawalId: args.withdrawalId,
    });
  },
  returns: v.object({
    outBillNo: v.string(),
    previousNote: v.string(),
    previousTransferState: v.string(),
    withdrawalId: v.id("withdrawalRequests"),
  }),
});

export const rollbackWithdrawalCancelRequest = internalMutation({
  args: {
    now: v.number(),
    previousNote: v.string(),
    previousTransferState: v.string(),
    withdrawalId: v.id("withdrawalRequests"),
  },
  handler: async (ctx, args) => {
    return await rollbackWithdrawalCancelRequestTx(ctx, {
      now: args.now,
      previousNote: args.previousNote,
      previousTransferState: args.previousTransferState,
      withdrawalId: args.withdrawalId,
    });
  },
  returns: v.boolean(),
});

export const approveWithdrawalInTestMode = internalMutation({
  args: {
    actor: v.string(),
    note: v.optional(v.string()),
    now: v.number(),
    withdrawalId: v.id("withdrawalRequests"),
  },
  handler: async (ctx, args) => {
    const updated = await approveWithdrawalInTestModeTx(ctx, {
      actor: args.actor,
      note: args.note,
      now: args.now,
      withdrawalId: args.withdrawalId,
    });
    const yuanText = (updated.netAmountFen / 100).toFixed(2);

    await dispatchSubscribeNotification(ctx, {
      eventType: "WITHDRAWAL_PAID",
      now: args.now,
      page: "pages/student/earnings/index",
      payload: buildAuditResultPayload({
        auditItem: "余额提现申请",
        note: `提现¥${yuanText}已打款，请注意查收`,
        now: args.now,
        result: "打款成功",
      }),
      templateKey: "AUDIT_RESULT",
      userId: updated.sitterId,
    });

    return await hydrateWithdrawal(ctx, updated);
  },
  returns: adminWithdrawalItemValidator,
});

export const getAdminWithdrawal = internalQuery({
  args: {
    id: v.id("withdrawalRequests"),
  },
  handler: async (ctx, args) => {
    const withdrawal = await ctx.db.get("withdrawalRequests", args.id);

    if (!withdrawal) {
      throw createAppError("NOT_FOUND", "提现申请不存在");
    }

    return await hydrateWithdrawal(ctx, withdrawal);
  },
  returns: adminWithdrawalItemValidator,
});

export const getWithdrawalRecordView = internalQuery({
  args: {
    id: v.id("withdrawalRequests"),
  },
  handler: async (ctx, args) => {
    const withdrawal = await ctx.db.get("withdrawalRequests", args.id);

    if (!withdrawal) {
      throw createAppError("NOT_FOUND", "提现申请不存在");
    }

    return formatWithdrawalRecordView(withdrawal);
  },
  returns: withdrawalRecordViewValidator,
});

export const getWithdrawalForSitterSync = internalQuery({
  args: {
    sitterId: v.id("users"),
    withdrawalId: v.string(),
  },
  handler: async (ctx, args) => {
    return await getWithdrawalForSitterSyncQuery(ctx, args);
  },
  returns: sitterWithdrawalSyncRefValidator,
});

export const releaseEligibleSettlements = internalMutation({
  args: {
    batchSize: v.optional(v.number()),
    cursor: v.optional(v.string()),
    remainingPages: v.optional(v.number()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    checked: number;
    hasMore: boolean;
    held: number;
    released: number;
  }> => {
    const batchSize = args.batchSize ?? 50;
    const remainingPages = clampInt(args.remainingPages, {
      defaultValue: MAX_RELEASE_CONTINUATION_PAGES,
      max: MAX_RELEASE_CONTINUATION_PAGES,
      min: 0,
    });
    const result = await releaseEligibleSettlementsTx(ctx, {
      batchSize,
      cursor: args.cursor ?? null,
      now: Date.now(),
    });
    const hasMore = !result.isDone;

    if (hasMore && remainingPages > 0) {
      await ctx.scheduler.runAfter(
        0,
        internal.marketplace.ops.releaseEligibleSettlements,
        {
          batchSize,
          cursor: result.continueCursor,
          remainingPages: remainingPages - 1,
        },
      );
    }

    return {
      checked: result.checked,
      hasMore,
      held: result.held,
      released: result.released,
    };
  },
  returns: v.object({
    checked: v.number(),
    hasMore: v.boolean(),
    held: v.number(),
    released: v.number(),
  }),
});
