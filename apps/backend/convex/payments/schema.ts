import { defineTable } from "convex/server";
import { v } from "convex/values";

export const paymentStatusValidator = v.union(
  v.literal("CLOSED"),
  v.literal("FAILED"),
  v.literal("PAID"),
  v.literal("PAID_LATE"),
  v.literal("PREPARED"),
  v.literal("PREPARING"),
);

export const refundStatusValidator = v.union(
  v.literal("FAILED"),
  v.literal("PROCESSING"),
  v.literal("REJECTED"),
  v.literal("REQUESTED"),
  v.literal("SUCCESS"),
);

export const paymentsTable = defineTable({
  amountFen: v.number(),
  lastError: v.string(),
  orderId: v.id("orders"),
  outTradeNo: v.string(),
  paidAt: v.union(v.number(), v.null()),
  prepayId: v.optional(v.string()),
  status: paymentStatusValidator,
  updatedAt: v.number(),
  wechatTransactionId: v.string(),
})
  .index("by_order_id", ["orderId"])
  .index("by_out_trade_no", ["outTradeNo"])
  .index("by_wechat_transaction_id", ["wechatTransactionId"]);

export const refundsTable = defineTable({
  amountFen: v.number(),
  lastError: v.string(),
  orderId: v.id("orders"),
  outRefundNo: v.string(),
  paymentId: v.id("payments"),
  reason: v.string(),
  requestedBy: v.id("users"),
  reviewedBy: v.string(),
  status: refundStatusValidator,
  succeededAt: v.union(v.number(), v.null()),
  totalFen: v.number(),
  updatedAt: v.number(),
  wechatRefundId: v.optional(v.string()),
})
  .index("by_status", ["status"])
  .index("by_order_id", ["orderId"])
  .index("by_out_refund_no", ["outRefundNo"]);
