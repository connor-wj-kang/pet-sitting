import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";

import type { AdminWithdrawalItem } from "./model";

import { internal } from "../_generated/api";
import { env } from "../_generated/server";
import { createAppError } from "../lib/errors";
import { adminAction, adminMutation, adminQuery } from "../lib/functions";
import { serviceCategoryValidator } from "../lib/validators";
import { dispatchSubscribeNotification } from "../notifications/dispatch";
import { buildAuditResultPayload } from "../notifications/model";
import { isWeChatPayEnvConfigured } from "../payments/model";
import {
  adminDisputeItemValidator,
  adminSettlementItemValidator,
  adminWithdrawalItemValidator,
  disputeResolutionActionValidator,
  ensureDefaultFeeRulesTx,
  feeRuleDocValidator,
  hydrateDispute,
  hydrateSettlement,
  hydrateWithdrawal,
  listFeeRulesSorted,
  rejectWithdrawalTx,
  resolveDisputeTx,
  settleRecordTx,
  upsertFeeRuleTx,
} from "./model";
import {
  disputeStatusValidator,
  settlementStatusValidator,
  withdrawalStatusValidator,
} from "./schema";

export const listFeeRules = adminQuery({
  args: {},
  handler: async (ctx) => {
    return await listFeeRulesSorted(ctx);
  },
  returns: v.array(feeRuleDocValidator),
});

export const ensureDefaultFeeRules = adminMutation({
  args: {},
  handler: async (ctx) => {
    return await ensureDefaultFeeRulesTx(ctx, Date.now());
  },
  returns: v.array(feeRuleDocValidator),
});

export const upsertFeeRule = adminMutation({
  args: {
    active: v.optional(v.boolean()),
    earlyBirdQuota: v.number(),
    ownerFeeBps: v.number(),
    ownerFeeCapFen: v.number(),
    ownerFeeMinFen: v.number(),
    repeatTier2MinOrders: v.number(),
    repeatTier2OwnerFeeBps: v.number(),
    repeatTier2SitterFeeBps: v.number(),
    repeatTier3MinOrders: v.number(),
    repeatTier3OwnerFeeBps: v.number(),
    repeatTier3OwnerFeeCapFen: v.number(),
    repeatTier3SitterFeeBps: v.number(),
    serviceCategory: serviceCategoryValidator,
    sitterFeeBps: v.number(),
  },
  handler: async (ctx, args) => {
    return await upsertFeeRuleTx(ctx, {
      actor: ctx.admin.actor,
      input: args,
      now: Date.now(),
    });
  },
  returns: feeRuleDocValidator,
});

export const listDisputes = adminQuery({
  args: {
    paginationOpts: paginationOptsValidator,
    status: v.optional(disputeStatusValidator),
  },
  handler: async (ctx, args) => {
    const { status } = args;
    const result = await (
      status !== undefined
        ? ctx.db
            .query("disputes")
            .withIndex("by_status", (q) => q.eq("status", status))
            .order("desc")
        : ctx.db.query("disputes").order("desc")
    ).paginate(args.paginationOpts);

    return {
      ...result,
      page: await Promise.all(
        result.page.map(async (dispute) => await hydrateDispute(ctx, dispute)),
      ),
    };
  },
  returns: paginationResultValidator(adminDisputeItemValidator),
});

export const resolveDispute = adminMutation({
  args: {
    action: disputeResolutionActionValidator,
    id: v.id("disputes"),
    resolution: v.string(),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const resolved = await resolveDisputeTx(ctx, {
      action: args.action,
      actor: ctx.admin.actor,
      disputeId: args.id,
      now,
      resolution: args.resolution,
    });

    const disputePayload = buildAuditResultPayload({
      auditItem: "订单争议处理",
      note: resolved.dispute.resolution,
      now,
      result: "处理完成",
    });

    await dispatchSubscribeNotification(ctx, {
      eventType: "DISPUTE_RESOLVED",
      now,
      page: `pages/owner/order/index?id=${resolved.order._id}`,
      payload: disputePayload,
      templateKey: "AUDIT_RESULT",
      userId: resolved.order.ownerId,
    });
    await dispatchSubscribeNotification(ctx, {
      eventType: "DISPUTE_RESOLVED",
      now,
      page: `pages/student/fulfill/index?id=${resolved.order._id}`,
      payload: disputePayload,
      templateKey: "AUDIT_RESULT",
      userId: resolved.order.studentId,
    });

    return await hydrateDispute(ctx, resolved.dispute, resolved.order);
  },
  returns: adminDisputeItemValidator,
});

export const listSettlements = adminQuery({
  args: {
    paginationOpts: paginationOptsValidator,
    status: v.optional(settlementStatusValidator),
  },
  handler: async (ctx, args) => {
    const { status } = args;
    const result = await (
      status !== undefined
        ? ctx.db
            .query("settlementRecords")
            .withIndex("by_status", (q) => q.eq("status", status))
            .order("desc")
        : ctx.db.query("settlementRecords").order("desc")
    ).paginate(args.paginationOpts);

    return {
      ...result,
      page: await Promise.all(
        result.page.map(async (record) => await hydrateSettlement(ctx, record)),
      ),
    };
  },
  returns: paginationResultValidator(adminSettlementItemValidator),
});

export const settleRecord = adminMutation({
  args: {
    channelOrderId: v.optional(v.string()),
    id: v.id("settlementRecords"),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const settled = await settleRecordTx(ctx, {
      actor: ctx.admin.actor,
      channelOrderId: args.channelOrderId,
      note: args.note,
      now: Date.now(),
      settlementId: args.id,
    });

    return await hydrateSettlement(ctx, settled.record, {
      hasOpenDispute: settled.alreadySettled ? undefined : false,
      order: settled.order,
    });
  },
  returns: adminSettlementItemValidator,
});

export const listWithdrawals = adminQuery({
  args: {
    paginationOpts: paginationOptsValidator,
    status: v.optional(withdrawalStatusValidator),
  },
  handler: async (ctx, args) => {
    const { status } = args;
    const result = await (
      status !== undefined
        ? ctx.db
            .query("withdrawalRequests")
            .withIndex("by_status", (q) => q.eq("status", status))
            .order("desc")
        : ctx.db.query("withdrawalRequests").order("desc")
    ).paginate(args.paginationOpts);

    return {
      ...result,
      page: await Promise.all(
        result.page.map(
          async (withdrawal) => await hydrateWithdrawal(ctx, withdrawal),
        ),
      ),
    };
  },
  returns: paginationResultValidator(adminWithdrawalItemValidator),
});

export const approveWithdrawal = adminAction({
  args: {
    id: v.id("withdrawalRequests"),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<AdminWithdrawalItem> => {
    if (isWeChatPayEnvConfigured()) {
      await ctx.runAction(internal.payments.node.approveWithdrawal, {
        actor: ctx.admin.actor,
        note: args.note,
        withdrawalId: args.id,
      });

      return await ctx.runQuery(internal.marketplace.ops.getAdminWithdrawal, {
        id: args.id,
      });
    }

    if (env.IS_TEST === "true") {
      return await ctx.runMutation(
        internal.marketplace.ops.approveWithdrawalInTestMode,
        {
          actor: ctx.admin.actor,
          note: args.note,
          now: Date.now(),
          withdrawalId: args.id,
        },
      );
    }

    throw createAppError(
      "PAYMENT_NOT_CONFIGURED",
      "微信支付尚未配置，无法发起商家转账",
    );
  },
  returns: adminWithdrawalItemValidator,
});

export const rejectWithdrawal = adminMutation({
  args: {
    id: v.id("withdrawalRequests"),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const updated = await rejectWithdrawalTx(ctx, {
      actor: ctx.admin.actor,
      note: args.note,
      now,
      withdrawalId: args.id,
    });

    await dispatchSubscribeNotification(ctx, {
      eventType: "WITHDRAWAL_REJECTED",
      now,
      page: "pages/student/earnings/index",
      payload: buildAuditResultPayload({
        auditItem: "余额提现申请",
        note: updated.note || "提现申请未通过，点击查看详情",
        now,
        result: "审核驳回",
      }),
      templateKey: "AUDIT_RESULT",
      userId: updated.sitterId,
    });

    return await hydrateWithdrawal(ctx, updated);
  },
  returns: adminWithdrawalItemValidator,
});

export const cancelWithdrawal = adminAction({
  args: {
    id: v.id("withdrawalRequests"),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<AdminWithdrawalItem> => {
    await ctx.runAction(internal.payments.node.cancelWithdrawal, {
      actor: ctx.admin.actor,
      reason: args.reason,
      withdrawalId: args.id,
    });

    return await ctx.runQuery(internal.marketplace.ops.getAdminWithdrawal, {
      id: args.id,
    });
  },
  returns: adminWithdrawalItemValidator,
});

export const syncWithdrawal = adminAction({
  args: {
    id: v.id("withdrawalRequests"),
  },
  handler: async (ctx, args): Promise<AdminWithdrawalItem> => {
    await ctx.runAction(internal.payments.node.syncWithdrawal, {
      withdrawalId: args.id,
    });

    return await ctx.runQuery(internal.marketplace.ops.getAdminWithdrawal, {
      id: args.id,
    });
  },
  returns: adminWithdrawalItemValidator,
});
