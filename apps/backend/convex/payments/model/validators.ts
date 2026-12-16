import type { Infer } from "convex/values";

import { v } from "convex/values";

import type { Doc } from "../../_generated/dataModel";

import { orderStatusValidator } from "../../lib/validators";
import schema from "../../schema";
import { paymentStatusValidator, refundStatusValidator } from "../schema";

export const ACTIVE_REFUND_STATUSES = new Set<Doc<"refunds">["status"]>([
  "PROCESSING",
  "REQUESTED",
  "SUCCESS",
]);

export const CANCELLABLE_SETTLEMENT_STATUSES = new Set<
  Doc<"settlementRecords">["status"]
>(["ELIGIBLE", "FAILED", "NOT_READY", "ON_HOLD"]);

export const CLOSABLE_PAYMENT_STATUSES = new Set<Doc<"payments">["status"]>([
  "FAILED",
  "PREPARED",
  "PREPARING",
]);

export const MAX_PAYMENT_ERROR_CHARS = 500;

export const paymentAttemptValidator = v.object({
  amountFen: v.number(),
  description: v.string(),
  expireAt: v.number(),
  orderId: v.id("orders"),
  outTradeNo: v.string(),
  payerOpenId: v.string(),
  paymentId: v.id("payments"),
});

export const paymentParamsValidator = v.object({
  nonceStr: v.string(),
  package: v.string(),
  paySign: v.string(),
  signType: v.literal("RSA"),
  timeStamp: v.string(),
});

export const paymentChallengeValidator = v.object({
  orderId: v.id("orders"),
  outTradeNo: v.string(),
  params: paymentParamsValidator,
  paymentId: v.id("payments"),
});

export const paymentRefValidator = v.object({
  orderId: v.id("orders"),
  outTradeNo: v.string(),
  paymentId: v.id("payments"),
  status: paymentStatusValidator,
});

export const paymentSyncResultValidator = v.object({
  orderId: v.id("orders"),
  paymentId: v.id("payments"),
  status: paymentStatusValidator,
});

export const refundViewValidator = v.object({
  amountFen: v.number(),
  createdAt: v.string(),
  id: v.id("refunds"),
  orderId: v.id("orders"),
  outRefundNo: v.string(),
  paymentId: v.id("payments"),
  reason: v.string(),
  status: refundStatusValidator,
  succeededAt: v.optional(v.string()),
  totalFen: v.number(),
  wechatRefundId: v.optional(v.string()),
});

export const adminRefundItemValidator = schema
  .doc("refunds")
  .omit("nextReconcileAt", "wechatRefundId")
  .extend({
    orderStatus: v.nullable(orderStatusValidator),
    paymentStatus: v.nullable(paymentStatusValidator),
    requesterName: v.string(),
  });

export const expiredPendingPaymentValidator = v.object({
  orderId: v.id("orders"),
  outTradeNo: v.string(),
  taskId: v.id("tasks"),
});

export const processingRefundCandidateValidator = v.object({
  amountFen: v.number(),
  outRefundNo: v.string(),
  outTradeNo: v.string(),
  reason: v.string(),
  refundId: v.id("refunds"),
  totalFen: v.number(),
});

export type AdminRefundItem = Infer<typeof adminRefundItemValidator>;
export type ExpiredPendingPayment = Infer<
  typeof expiredPendingPaymentValidator
>;
export type ExpiredPendingPaymentEntry = {
  candidate: ExpiredPendingPayment;
  paymentId: Doc<"payments">["_id"] | null;
};
export type PaymentAttempt = Infer<typeof paymentAttemptValidator>;
export type PaymentChallenge = Infer<typeof paymentChallengeValidator>;
export type PaymentParams = Infer<typeof paymentParamsValidator>;
export type PaymentRef = Infer<typeof paymentRefValidator>;
export type PaymentSyncResult = Infer<typeof paymentSyncResultValidator>;
export type PreloadedRefundRelations = {
  order?: Doc<"orders"> | null;
  payment?: Doc<"payments"> | null;
};
export type ProcessingRefundCandidate = Infer<
  typeof processingRefundCandidateValidator
>;
export type RefundBundle = {
  order: Doc<"orders">;
  payment: Doc<"payments">;
  refund: Doc<"refunds">;
  task: Doc<"tasks"> | null;
};
export type RefundView = Infer<typeof refundViewValidator>;
