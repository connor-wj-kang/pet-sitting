import type { Infer } from "convex/values";

import { v } from "convex/values";

import type { Doc } from "../../_generated/dataModel";

import {
  orderStatusValidator,
  serviceCategoryValidator,
  taskStatusValidator,
} from "../../lib/validators";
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
  profitSharing: v.boolean(),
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

export const adminRefundItemValidator = v.object({
  _creationTime: v.number(),
  _id: v.id("refunds"),
  amountFen: v.number(),
  lastError: v.string(),
  orderId: v.id("orders"),
  orderStatus: v.union(orderStatusValidator, v.null()),
  outRefundNo: v.string(),
  paymentId: v.id("payments"),
  paymentStatus: v.union(paymentStatusValidator, v.null()),
  reason: v.string(),
  requestedBy: v.id("users"),
  requesterName: v.string(),
  reviewedBy: v.string(),
  status: refundStatusValidator,
  succeededAt: v.union(v.number(), v.null()),
  totalFen: v.number(),
  updatedAt: v.number(),
});

export const paymentSyncOrderViewValidator = v.object({
  id: v.id("tasks"),
  order: v.object({
    amountFen: v.number(),
    baseAmountFen: v.number(),
    completedAt: v.optional(v.string()),
    confirmedAt: v.optional(v.string()),
    createdAt: v.string(),
    feeFen: v.number(),
    id: v.id("orders"),
    outTradeNo: v.optional(v.string()),
    ownerFeeFen: v.number(),
    ownerId: v.id("users"),
    paidAt: v.optional(v.string()),
    paymentStatus: v.optional(paymentStatusValidator),
    serviceCategory: serviceCategoryValidator,
    sitterFeeFen: v.number(),
    status: orderStatusValidator,
    studentFen: v.number(),
    studentId: v.id("users"),
    taskId: v.id("tasks"),
  }),
  orderId: v.id("orders"),
  paymentId: v.id("payments"),
  paymentStatus: paymentStatusValidator,
  refund: v.optional(refundViewValidator),
  status: taskStatusValidator,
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
export type PaymentAttempt = Infer<typeof paymentAttemptValidator>;
export type PaymentChallenge = Infer<typeof paymentChallengeValidator>;
export type PaymentParams = Infer<typeof paymentParamsValidator>;
export type PaymentRef = Infer<typeof paymentRefValidator>;
export type PaymentSyncOrderView = Infer<typeof paymentSyncOrderViewValidator>;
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
export type RefundListFilters = {
  status?: Doc<"refunds">["status"];
};
export type RefundView = Infer<typeof refundViewValidator>;
