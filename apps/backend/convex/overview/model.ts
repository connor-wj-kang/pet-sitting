import { v } from "convex/values";

import type { QueryCtx } from "../_generated/server";

import { getLeadStats, leadStatsValidator } from "../leads/model";
import { getShanghaiDateString } from "../lib/time";
import {
  disputesAggregate,
  identityVerificationsAggregate,
  ordersByShanghaiDateAggregate,
  ordersByStatusAggregate,
  ordersRevenueAggregate,
  publicCommunityPostsAggregate,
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
    pendingCommunityCounts,
    openDisputeCounts,
    eligibleSettlements,
    frozenSettlementSums,
    orderStatusCounts,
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
    publicCommunityPostsAggregate.countBatch(ctx, [
      { namespace: "PUBLIC:PENDING" },
      { namespace: "PRIVATE:PENDING" },
    ]),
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
      { namespace: "REFUNDING" },
      { namespace: "COMPLETED" },
      { namespace: "SETTLED" },
    ]),
    ordersByShanghaiDateAggregate.count(ctx, {
      namespace: getShanghaiDateString(dayStartMs),
    }),
    ordersByStatusAggregate.sumBatch(ctx, [
      { namespace: "PAID" },
      { namespace: "IN_SERVICE" },
      { namespace: "PENDING_CONFIRM" },
      { namespace: "COMPLETED" },
      { namespace: "SETTLED" },
      { namespace: "DISPUTED" },
      { namespace: "REFUNDING" },
    ]),
    ordersRevenueAggregate.sumBatch(ctx, [
      { namespace: "COMPLETED" },
      { namespace: "SETTLED" },
    ]),
    withdrawalsAggregate.count(ctx, { namespace: "PENDING" }),
    withdrawalsAggregate.sum(ctx, { namespace: "PENDING" }),
    getLeadStats(ctx),
  ]);

  const [
    activeVerified = 0,
    activeOther = 0,
    disabledVerified = 0,
    disabledOther = 0,
  ] = userCounts;
  const [
    unpaidOrders = 0,
    paidOrders = 0,
    inServiceOrders = 0,
    pendingConfirmOrders = 0,
    disputedOrders = 0,
    refundingOrders = 0,
    completedOnlyOrders = 0,
    settledOrders = 0,
  ] = orderStatusCounts;

  return {
    activeOrders:
      unpaidOrders +
      paidOrders +
      inServiceOrders +
      pendingConfirmOrders +
      disputedOrders +
      refundingOrders,
    completedOrders: completedOnlyOrders + settledOrders,
    disabledUsers: disabledVerified + disabledOther,
    eligibleSettlements,
    frozenSettlementFen: sumNumbers(frozenSettlementSums),
    grossPaidFen: sumNumbers(grossPaidSums),
    leads,
    openDisputes: sumNumbers(openDisputeCounts),
    pendingCommunity: sumNumbers(pendingCommunityCounts),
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
