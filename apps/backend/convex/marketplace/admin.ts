import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";

import { query } from "../_generated/server";
import { requireAdmin } from "../lib/auth";
import { mutation } from "../lib/functions";
import {
  disputeStatusValidator,
  serviceCategoryValidator,
  settlementStatusValidator,
  withdrawalStatusValidator,
} from "../lib/validators";
import { dispatchSubscribeNotification } from "../notifications/dispatch";
import { buildAuditResultPayload } from "../notifications/model";
import {
  adminDisputeItemValidator,
  adminSettlementItemValidator,
  adminWithdrawalItemValidator,
  buildDisputesStream,
  buildSettlementsStream,
  buildWithdrawalsStream,
  disputeResolutionActionValidator,
  ensureDefaultFeeRulesTx,
  feeRuleDocValidator,
  hydrateDispute,
  hydrateSettlement,
  hydrateWithdrawal,
  listFeeRulesSorted,
  processWithdrawalTx,
  resolveDisputeTx,
  settleRecordTx,
  upsertFeeRuleTx,
  withdrawalActionValidator,
} from "./model";

export const listFeeRules = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);

    return await listFeeRulesSorted(ctx);
  },
  returns: v.array(feeRuleDocValidator),
});

export const ensureDefaultFeeRules = mutation({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);

    return await ensureDefaultFeeRulesTx(ctx, Date.now());
  },
  returns: v.array(feeRuleDocValidator),
});

export const upsertFeeRule = mutation({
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
    const admin = await requireAdmin(ctx);

    return await upsertFeeRuleTx(ctx, {
      actor: admin.actor,
      input: args,
      now: Date.now(),
    });
  },
  returns: feeRuleDocValidator,
});

export const listDisputes = query({
  args: {
    paginationOpts: paginationOptsValidator,
    status: v.optional(disputeStatusValidator),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    const result = await buildDisputesStream(ctx, {
      status: args.status,
    }).paginate(args.paginationOpts);

    return {
      ...result,
      page: await Promise.all(
        result.page.map(async (dispute) => await hydrateDispute(ctx, dispute)),
      ),
    };
  },
  returns: paginationResultValidator(adminDisputeItemValidator),
});

export const resolveDispute = mutation({
  args: {
    action: disputeResolutionActionValidator,
    id: v.id("disputes"),
    resolution: v.string(),
  },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    const now = Date.now();
    const resolved = await resolveDisputeTx(ctx, {
      action: args.action,
      actor: admin.actor,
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

export const listSettlements = query({
  args: {
    paginationOpts: paginationOptsValidator,
    status: v.optional(settlementStatusValidator),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    const result = await buildSettlementsStream(ctx, {
      status: args.status,
    }).paginate(args.paginationOpts);

    return {
      ...result,
      page: await Promise.all(
        result.page.map(async (record) => await hydrateSettlement(ctx, record)),
      ),
    };
  },
  returns: paginationResultValidator(adminSettlementItemValidator),
});

export const settleRecord = mutation({
  args: {
    channelOrderId: v.optional(v.string()),
    id: v.id("settlementRecords"),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    const settled = await settleRecordTx(ctx, {
      actor: admin.actor,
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

export const listWithdrawals = query({
  args: {
    paginationOpts: paginationOptsValidator,
    status: v.optional(withdrawalStatusValidator),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    const result = await buildWithdrawalsStream(ctx, {
      status: args.status,
    }).paginate(args.paginationOpts);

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

export const processWithdrawal = mutation({
  args: {
    action: withdrawalActionValidator,
    channelOrderId: v.optional(v.string()),
    id: v.id("withdrawalRequests"),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    const now = Date.now();
    const updated = await processWithdrawalTx(ctx, {
      action: args.action,
      actor: admin.actor,
      channelOrderId: args.channelOrderId,
      note: args.note,
      now,
      withdrawalId: args.id,
    });

    const isPaid = updated.status === "PAID";
    const yuanText = (updated.netAmountFen / 100).toFixed(2);

    await dispatchSubscribeNotification(ctx, {
      eventType: isPaid ? "WITHDRAWAL_PAID" : "WITHDRAWAL_REJECTED",
      now,
      page: "pages/student/earnings/index",
      payload: buildAuditResultPayload({
        auditItem: "余额提现申请",
        note: isPaid
          ? `提现¥${yuanText}已打款，请注意查收`
          : updated.note || "提现申请未通过，点击查看详情",
        now,
        result: isPaid ? "打款成功" : "审核驳回",
      }),
      templateKey: "AUDIT_RESULT",
      userId: updated.sitterId,
    });

    return await hydrateWithdrawal(ctx, updated);
  },
  returns: adminWithdrawalItemValidator,
});
