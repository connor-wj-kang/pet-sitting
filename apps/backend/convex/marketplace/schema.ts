import { literals } from "convex-helpers/validators";
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { serviceCategoryValidator } from "../lib/validators";

export const disputeOpenedRoleValidator = literals("OWNER", "SITTER");

export const disputeStatusValidator = literals(
  "CLOSED",
  "OPEN",
  "RESOLVED_REFUND",
  "RESOLVED_RELEASE",
  "UNDER_REVIEW",
);

export const settlementStatusValidator = literals(
  "CANCELLED",
  "ELIGIBLE",
  "FAILED",
  "NOT_READY",
  "ON_HOLD",
  "PROCESSING",
  "SETTLED",
);

export const withdrawalChannelValidator = v.literal("WECHAT_CHANGE");

export const withdrawalStatusValidator = literals(
  "CANCELLED",
  "FAILED",
  "PAID",
  "PENDING",
  "PROCESSING",
  "REJECTED",
  "WAIT_USER_CONFIRM",
);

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
  ownerId: v.optional(v.id("users")),
  resolution: v.string(),
  resolvedAt: v.nullable(v.number()),
  resolvedBy: v.string(),
  status: disputeStatusValidator,
  studentId: v.optional(v.id("users")),
  taskId: v.id("tasks"),
})
  .index("by_status", ["status"])
  .index("by_order_id", ["orderId"]);

export const settlementRecordsTable = defineTable({
  baseAmountFen: v.number(),
  channel: v.string(),
  channelOrderId: v.string(),
  earlyBirdApplied: v.boolean(),
  eligibleAt: v.nullable(v.number()),
  holdReason: v.string(),
  lastError: v.string(),
  orderId: v.id("orders"),
  outOrderNo: v.string(),
  ownerFeeFen: v.number(),
  ownerPayFen: v.number(),
  platformRevenueFen: v.number(),
  settledAt: v.nullable(v.number()),
  sitterFeeFen: v.number(),
  sitterId: v.id("users"),
  sitterPayoutFen: v.number(),
  status: settlementStatusValidator,
  taskId: v.id("tasks"),
  updatedAt: v.number(),
  withdrawalId: v.nullable(v.id("withdrawalRequests")),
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
  nextReconcileAt: v.optional(v.number()),
  note: v.string(),
  outBillNo: v.optional(v.string()),
  packageInfo: v.optional(v.string()),
  processedAt: v.nullable(v.number()),
  reconciliationAnomaly: v.optional(v.string()),
  reviewedBy: v.optional(v.string()),
  settlementIds: v.array(v.id("settlementRecords")),
  sitterId: v.id("users"),
  status: withdrawalStatusValidator,
  transferFailReason: v.optional(v.string()),
  transferState: v.optional(v.string()),
  updatedAt: v.number(),
  wechatTransferBillNo: v.optional(v.string()),
})
  .index("by_status", ["status"])
  .index("by_next_reconcile_at", ["nextReconcileAt"])
  .index("by_sitter_id", ["sitterId"])
  .index("by_out_bill_no", ["outBillNo"]);
