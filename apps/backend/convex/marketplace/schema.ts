import { defineTable } from "convex/server";
import { v } from "convex/values";

import { serviceCategoryValidator } from "../lib/validators";

export const disputeOpenedRoleValidator = v.union(
  v.literal("OWNER"),
  v.literal("SITTER"),
);

export const disputeStatusValidator = v.union(
  v.literal("CLOSED"),
  v.literal("OPEN"),
  v.literal("RESOLVED_REFUND"),
  v.literal("RESOLVED_RELEASE"),
  v.literal("UNDER_REVIEW"),
);

export const settlementStatusValidator = v.union(
  v.literal("CANCELLED"),
  v.literal("ELIGIBLE"),
  v.literal("FAILED"),
  v.literal("NOT_READY"),
  v.literal("ON_HOLD"),
  v.literal("PROCESSING"),
  v.literal("SETTLED"),
);

export const withdrawalChannelValidator = v.literal("WECHAT_CHANGE");

export const withdrawalStatusValidator = v.union(
  v.literal("CANCELLED"),
  v.literal("FAILED"),
  v.literal("PAID"),
  v.literal("PENDING"),
  v.literal("PROCESSING"),
  v.literal("REJECTED"),
  v.literal("WAIT_USER_CONFIRM"),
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
  resolvedAt: v.union(v.number(), v.null()),
  resolvedBy: v.string(),
  status: disputeStatusValidator,
  studentId: v.optional(v.id("users")),
  taskId: v.id("tasks"),
})
  .index("by_status", ["status"])
  .index("by_order_id", ["orderId"])
  .index("by_owner_id", ["ownerId"])
  .index("by_student_id", ["studentId"]);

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
  outBillNo: v.optional(v.string()),
  packageInfo: v.optional(v.string()),
  processedAt: v.union(v.number(), v.null()),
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
  .index("by_sitter_id", ["sitterId"])
  .index("by_out_bill_no", ["outBillNo"]);
