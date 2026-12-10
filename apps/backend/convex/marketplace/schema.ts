import { defineTable } from "convex/server";
import { v } from "convex/values";

import {
  disputeOpenedRoleValidator,
  disputeStatusValidator,
  serviceCategoryValidator,
  settlementStatusValidator,
  withdrawalChannelValidator,
  withdrawalStatusValidator,
} from "../lib/validators";

export const feeRulesTable = defineTable({
  active: v.boolean(),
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
  updatedAt: v.number(),
}).index("by_service_category", ["serviceCategory"]);

export const disputesTable = defineTable({
  category: v.string(),
  description: v.string(),
  evidenceStorageIds: v.array(v.id("_storage")),
  evidenceUrls: v.array(v.string()),
  openedBy: v.id("users"),
  openedRole: disputeOpenedRoleValidator,
  orderId: v.id("orders"),
  resolution: v.string(),
  resolvedAt: v.union(v.number(), v.null()),
  resolvedBy: v.string(),
  status: disputeStatusValidator,
  taskId: v.id("tasks"),
})
  .index("by_status", ["status"])
  .index("by_order_id", ["orderId"]);

export const settlementRecordsTable = defineTable({
  baseAmountFen: v.number(),
  channel: v.string(),
  channelOrderId: v.string(),
  earlyBirdApplied: v.boolean(),
  eligibleAt: v.union(v.number(), v.null()),
  holdReason: v.string(),
  lastError: v.string(),
  orderId: v.id("orders"),
  outOrderNo: v.string(),
  ownerFeeFen: v.number(),
  ownerPayFen: v.number(),
  platformRevenueFen: v.number(),
  settledAt: v.union(v.number(), v.null()),
  sitterFeeFen: v.number(),
  sitterId: v.id("users"),
  sitterPayoutFen: v.number(),
  status: settlementStatusValidator,
  taskId: v.id("tasks"),
  updatedAt: v.number(),
  version: v.optional(v.number()),
  withdrawalId: v.union(v.id("withdrawalRequests"), v.null()),
})
  .index("by_status", ["status"])
  .index("by_order_id", ["orderId"])
  .index("by_withdrawal_id", ["withdrawalId"])
  .index("by_sitter_id_and_status_and_eligible_at", [
    "sitterId",
    "status",
    "eligibleAt",
  ]);

export const withdrawalRequestsTable = defineTable({
  amountFen: v.number(),
  channel: withdrawalChannelValidator,
  channelOrderId: v.string(),
  feeFen: v.number(),
  netAmountFen: v.number(),
  note: v.string(),
  processedAt: v.union(v.number(), v.null()),
  settlementIds: v.array(v.id("settlementRecords")),
  sitterId: v.id("users"),
  status: withdrawalStatusValidator,
  updatedAt: v.number(),
})
  .index("by_status", ["status"])
  .index("by_sitter_id", ["sitterId"]);
