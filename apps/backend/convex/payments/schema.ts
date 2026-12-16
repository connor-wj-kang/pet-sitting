import { literals } from "convex-helpers/validators";
import { defineTable } from "convex/server";
import { v } from "convex/values";

export const paymentStatusValidator = literals(
  "CLOSED",
  "FAILED",
  "PAID",
  "PAID_LATE",
  "PREPARED",
  "PREPARING",
);

export const refundStatusValidator = literals(
  "FAILED",
  "PROCESSING",
  "REJECTED",
  "REQUESTED",
  "SUCCESS",
);

export const paymentsTable = defineTable({
  amountFen: v.number(),
  lastError: v.string(),
  orderId: v.id("orders"),
  outTradeNo: v.string(),
  paidAt: v.nullable(v.number()),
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
  succeededAt: v.nullable(v.number()),
  totalFen: v.number(),
  updatedAt: v.number(),
  wechatRefundId: v.optional(v.string()),
})
  .index("by_status", ["status"])
  .index("by_order_id", ["orderId"])
  .index("by_out_refund_no", ["outRefundNo"]);
