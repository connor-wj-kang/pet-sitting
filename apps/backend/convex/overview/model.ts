import { v } from "convex/values";

import type { QueryCtx } from "../_generated/server";

import { getLeadStats, leadStatsValidator } from "../leads/model";
import {
  communityPostsAggregate,
  disputesAggregate,
  identityVerificationsAggregate,
  ordersByCreationTimeAggregate,
  ordersByStatusAggregate,
  ordersRevenueAggregate,
  refundsAggregate,
  settlementsAggregate,
  studentVerificationsAggregate,
  usersAggregate,
  withdrawalsAggregate,
} from "../lib/triggers";

export const adminOverviewValidator = v.object({
  activeOrders: v.number(),
  completedOrders: v.number(),
  disabledUsers: v.number(),
  eligibleSettlements: v.number(),
  frozenSettlementFen: v.number(),
  grossPaidFen: v.number(),
  leads: leadStatsValidator,
  openDisputes: v.number(),
  pendingCommunity: v.number(),
  pendingIdentities: v.number(),
  pendingRefunds: v.number(),
  pendingVerifications: v.number(),
  pendingWithdrawalFen: v.number(),
  pendingWithdrawals: v.number(),
  platformRevenueFen: v.number(),
  todayOrders: v.number(),
  users: v.number(),
  verifiedStudents: v.number(),
});

const sumNumbers = (values: readonly number[]): number => {
  let total = 0;

  for (const value of values) {
    total += value;
  }

  return total;
};

export const getAdminOverview = async (ctx: QueryCtx, dayStartMs: number) => {
  const [
    userCounts,
    pendingIdentities,
    pendingVerifications,
    pendingRefunds,
    pendingCommunity,
    openDisputeCounts,
    eligibleSettlements,
    frozenSettlementSums,
    activeOrderCounts,
    completedOrderCounts,
    todayOrders,
    grossPaidSums,
    platformRevenueSums,
    pendingWithdrawals,
    pendingWithdrawalFen,
    leads,
  ] = await Promise.all([
    usersAggregate.countBatch(ctx, [
      { namespace: "ACTIVE:VERIFIED" },
      { namespace: "ACTIVE:OTHER" },
      { namespace: "DISABLED:VERIFIED" },
      { namespace: "DISABLED:OTHER" },
    ]),
    identityVerificationsAggregate.count(ctx, { namespace: "PENDING" }),
    studentVerificationsAggregate.count(ctx, { namespace: "PENDING" }),
    refundsAggregate.count(ctx, { namespace: "REQUESTED" }),
    communityPostsAggregate.count(ctx, { namespace: "PENDING" }),
    disputesAggregate.countBatch(ctx, [
      { namespace: "OPEN" },
      { namespace: "UNDER_REVIEW" },
    ]),
    settlementsAggregate.count(ctx, { namespace: "ELIGIBLE" }),
    settlementsAggregate.sumBatch(ctx, [
      { namespace: "NOT_READY" },
      { namespace: "ELIGIBLE" },
      { namespace: "ON_HOLD" },
      { namespace: "PROCESSING" },
    ]),
    ordersByStatusAggregate.countBatch(ctx, [
      { namespace: "UNPAID" },
      { namespace: "PAID" },
      { namespace: "IN_SERVICE" },
      { namespace: "PENDING_CONFIRM" },
      { namespace: "DISPUTED" },
    ]),
    ordersByStatusAggregate.countBatch(ctx, [
      { namespace: "COMPLETED" },
      { namespace: "SETTLED" },
    ]),
    ordersByCreationTimeAggregate.count(ctx, {
      bounds: {
        lower: {
          inclusive: true,
          key: dayStartMs,
        },
      },
    }),
    ordersByStatusAggregate.sumBatch(ctx, [
      { namespace: "PAID" },
      { namespace: "IN_SERVICE" },
      { namespace: "PENDING_CONFIRM" },
      { namespace: "COMPLETED" },
      { namespace: "SETTLED" },
      { namespace: "DISPUTED" },
    ]),
    ordersRevenueAggregate.sumBatch(ctx, [
      { namespace: "COMPLETED" },
      { namespace: "SETTLED" },
    ]),
    withdrawalsAggregate.count(ctx, { namespace: "PENDING" }),
    withdrawalsAggregate.sum(ctx, { namespace: "PENDING" }),
    getLeadStats(ctx),
  ]);

  const activeVerified = Number(userCounts[0]);
  const activeOther = Number(userCounts[1]);
  const disabledVerified = Number(userCounts[2]);
  const disabledOther = Number(userCounts[3]);

  return {
    activeOrders: sumNumbers(activeOrderCounts),
    completedOrders: sumNumbers(completedOrderCounts),
    disabledUsers: disabledVerified + disabledOther,
    eligibleSettlements,
    frozenSettlementFen: sumNumbers(frozenSettlementSums),
    grossPaidFen: sumNumbers(grossPaidSums),
    leads,
    openDisputes: sumNumbers(openDisputeCounts),
    pendingCommunity,
    pendingIdentities,
    pendingRefunds,
    pendingVerifications,
    pendingWithdrawalFen,
    pendingWithdrawals,
    platformRevenueFen: sumNumbers(platformRevenueSums),
    todayOrders,
    users: activeVerified + activeOther + disabledVerified + disabledOther,
    verifiedStudents: activeVerified + disabledVerified,
  };
};
