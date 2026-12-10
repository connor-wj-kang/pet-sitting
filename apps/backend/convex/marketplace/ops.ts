import { v } from "convex/values";

import { internalQuery } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import { pricingBreakdownValidator } from "../lib/validators";
import {
  disputeViewValidator,
  getDisputeDetailQuery,
  getStudentEarningsQuery,
  listDisputesForUserQuery,
  listSitterWithdrawalsQuery,
  openDisputeTx,
  previewPricingQuery,
  releaseEligibleSettlementsTx,
  requestWithdrawalTx,
  studentEarningsViewValidator,
  withdrawalRecordViewValidator,
} from "./model";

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
    now: v.optional(v.number()),
    orderId: v.string(),
  },
  handler: async (ctx, args) => {
    return await openDisputeTx(ctx, {
      actorId: args.actorId,
      category: args.category,
      description: args.description,
      evidencePhotos: args.evidencePhotos,
      now: args.now ?? Date.now(),
      orderId: args.orderId,
    });
  },
  returns: disputeViewValidator,
});

export const listDisputes = internalQuery({
  args: {
    limit: v.optional(v.number()),
    orderId: v.optional(v.string()),
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await listDisputesForUserQuery(ctx, {
      limit: args.limit ?? 20,
      orderId: args.orderId,
      userId: args.userId,
    });
  },
  returns: v.array(disputeViewValidator),
});

export const getDispute = internalQuery({
  args: {
    disputeId: v.string(),
    viewerId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await getDisputeDetailQuery(ctx, args);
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
    now: v.optional(v.number()),
    sitterId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await requestWithdrawalTx(ctx, {
      note: args.note,
      now: args.now ?? Date.now(),
      sitterId: args.sitterId,
    });
  },
  returns: withdrawalRecordViewValidator,
});

export const listSitterWithdrawals = internalQuery({
  args: {
    limit: v.optional(v.number()),
    sitterId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await listSitterWithdrawalsQuery(ctx, {
      limit: args.limit ?? 20,
      sitterId: args.sitterId,
    });
  },
  returns: v.array(withdrawalRecordViewValidator),
});

export const releaseEligibleSettlements = internalMutation({
  args: {
    batchSize: v.optional(v.number()),
    now: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    return await releaseEligibleSettlementsTx(ctx, {
      batchSize: args.batchSize ?? 50,
      now: args.now ?? Date.now(),
    });
  },
  returns: v.object({
    checked: v.number(),
    held: v.number(),
    released: v.number(),
  }),
});
