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
    const resolved = await resolveDisputeTx(ctx, {
      action: args.action,
      actor: admin.actor,
      disputeId: args.id,
      now: Date.now(),
      resolution: args.resolution,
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
    const updated = await processWithdrawalTx(ctx, {
      action: args.action,
      actor: admin.actor,
      channelOrderId: args.channelOrderId,
      note: args.note,
      now: Date.now(),
      withdrawalId: args.id,
    });

    return await hydrateWithdrawal(ctx, updated);
  },
  returns: adminWithdrawalItemValidator,
});
