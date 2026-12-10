import { defineTable } from "convex/server";
import { v } from "convex/values";

import {
  agreementAcceptanceSnapshotValidator,
  agreementRoleValidator,
  bidStatusValidator,
  orderStatusValidator,
  paymentStatusValidator,
  petSnapshotValidator,
  pricingBreakdownValidator,
  refundStatusValidator,
  serviceCategoryValidator,
  taskModeValidator,
  taskStatusValidator,
  taskVisitStatusValidator,
} from "../lib/validators";

export const tasksTable = defineTable({
  addressDetail: v.optional(v.string()),
  addressMasked: v.string(),
  bidDeadlineAt: v.number(),
  budgetFen: v.number(),
  checklist: v.optional(v.array(v.string())),
  community: v.string(),
  dogWeightKg: v.union(v.number(), v.null()),
  latitude: v.union(v.number(), v.null()),
  locationName: v.optional(v.string()),
  longitude: v.union(v.number(), v.null()),
  mode: taskModeValidator,
  note: v.string(),
  orderId: v.union(v.id("orders"), v.null()),
  ownerId: v.id("users"),
  payDeadlineAt: v.optional(v.union(v.number(), v.null())),
  petId: v.union(v.id("pets"), v.null()),
  petIds: v.optional(v.array(v.id("pets"))),
  petSnapshot: v.string(),
  petSnapshotObj: v.optional(petSnapshotValidator),
  petsSnapshot: v.optional(v.array(petSnapshotValidator)),
  photoStorageIds: v.optional(v.array(v.id("_storage"))),
  photoUrls: v.optional(v.array(v.string())),
  priceFen: v.number(),
  rated: v.optional(v.boolean()),
  serviceCategory: serviceCategoryValidator,
  serviceDate: v.string(),
  serviceDateText: v.optional(v.string()),
  services: v.optional(v.array(v.string())),
  startAt: v.number(),
  status: taskStatusValidator,
  targetSitterId: v.optional(v.union(v.id("users"), v.null())),
  timeWindow: v.string(),
  version: v.optional(v.number()),
  visitDays: v.number(),
  walkDurationMin: v.union(v.number(), v.null()),
  winnerBidId: v.optional(v.union(v.id("bids"), v.null())),
})
  .index("by_status_and_start_at", ["status", "startAt"])
  .index("by_status_and_bid_deadline_at", ["status", "bidDeadlineAt"])
  .index("by_status_and_pay_deadline_at", ["status", "payDeadlineAt"])
  .index("by_status_and_owner_id", ["status", "ownerId"])
  .index("by_owner_id", ["ownerId"])
  .index("by_order_id", ["orderId"]);

export const bidsTable = defineTable({
  message: v.string(),
  priceFen: v.number(),
  revision: v.number(),
  status: bidStatusValidator,
  studentId: v.id("users"),
  taskId: v.id("tasks"),
  updatedAt: v.number(),
})
  .index("by_task_id_and_price_fen", ["taskId", "priceFen"])
  .index("by_task_id_and_status", ["taskId", "status"])
  .index("by_task_id_and_student_id", ["taskId", "studentId"])
  .index("by_student_id", ["studentId"]);

export const taskVisitsTable = defineTable({
  arriveDistanceM: v.number(),
  arrivePhotoStorageId: v.union(v.id("_storage"), v.null()),
  arrivePhotoUrl: v.string(),
  checkInAt: v.union(v.number(), v.null()),
  checkInLat: v.number(),
  checkInLng: v.number(),
  checklistDone: v.array(v.string()),
  completedAt: v.union(v.number(), v.null()),
  dayIndex: v.number(),
  durationSeconds: v.number(),
  leaveDistanceM: v.number(),
  leaveLat: v.number(),
  leaveLng: v.number(),
  leavePhotoStorageId: v.union(v.id("_storage"), v.null()),
  leavePhotoUrl: v.string(),
  notes: v.string(),
  orderId: v.union(v.id("orders"), v.null()),
  photoStorageIds: v.array(v.id("_storage")),
  photoUrls: v.array(v.string()),
  status: taskVisitStatusValidator,
  taskId: v.id("tasks"),
  timeWindow: v.string(),
  visitDate: v.string(),
})
  .index("by_task_id_and_day_index", ["taskId", "dayIndex"])
  .index("by_order_id_and_day_index", ["orderId", "dayIndex"]);

export const ordersTable = defineTable({
  amountFen: v.number(),
  autoConfirmAt: v.optional(v.union(v.number(), v.null())),
  baseAmountFen: v.number(),
  bidId: v.optional(v.id("bids")),
  checkInAt: v.union(v.number(), v.null()),
  community: v.string(),
  completedAt: v.union(v.number(), v.null()),
  confirmedAt: v.union(v.number(), v.null()),
  feeFen: v.number(),
  ownerFeeFen: v.number(),
  ownerId: v.id("users"),
  paidAt: v.union(v.number(), v.null()),
  paymentKey: v.optional(v.string()),
  petId: v.union(v.id("pets"), v.null()),
  pricingSnapshot: v.optional(pricingBreakdownValidator),
  ratingStars: v.union(v.number(), v.null()),
  serviceCategory: serviceCategoryValidator,
  serviceDate: v.string(),
  sitterFeeFen: v.number(),
  status: orderStatusValidator,
  studentFen: v.number(),
  studentId: v.id("users"),
  taskId: v.id("tasks"),
  timeWindow: v.string(),
  version: v.optional(v.number()),
})
  .index("by_status", ["status"])
  .index("by_auto_confirm_at", ["autoConfirmAt"])
  .index("by_owner_id_and_status", ["ownerId", "status"])
  .index("by_student_id_and_status", ["studentId", "status"])
  .index("by_owner_and_student_and_status", ["ownerId", "studentId", "status"])
  .index("by_task_id", ["taskId"])
  .index("by_payment_key", ["paymentKey"]);

export const agreementAcceptancesTable = defineTable({
  acceptedAt: v.number(),
  agreementVersion: v.string(),
  bidId: v.union(v.id("bids"), v.null()),
  clientIp: v.string(),
  contentHash: v.string(),
  orderId: v.union(v.id("orders"), v.null()),
  requiredItems: v.array(v.string()),
  role: agreementRoleValidator,
  taskId: v.id("tasks"),
  userAgent: v.string(),
  userId: v.id("users"),
})
  .index("by_task_id_and_role_and_user_id", ["taskId", "role", "userId"])
  .index("by_order_id", ["orderId"]);

export const orderAgreementSnapshotsTable = defineTable({
  agreementVersion: v.string(),
  content: v.string(),
  contentHash: v.string(),
  orderId: v.id("orders"),
  ownerAcceptance: agreementAcceptanceSnapshotValidator,
  sitterAcceptance: agreementAcceptanceSnapshotValidator,
  title: v.string(),
}).index("by_order_id", ["orderId"]);

export const reviewsTable = defineTable({
  comment: v.string(),
  dimensions: v.record(v.string(), v.number()),
  orderId: v.id("orders"),
  revieweeId: v.id("users"),
  reviewerId: v.id("users"),
  role: agreementRoleValidator,
  stars: v.number(),
  taskId: v.id("tasks"),
})
  .index("by_order_id_and_role", ["orderId", "role"])
  .index("by_reviewee_id_and_role", ["revieweeId", "role"]);

export const orderMessagesTable = defineTable({
  content: v.string(),
  imageStorageId: v.union(v.id("_storage"), v.null()),
  imageUrl: v.string(),
  orderId: v.id("orders"),
  senderId: v.id("users"),
  senderRole: agreementRoleValidator,
  taskId: v.id("tasks"),
}).index("by_order_id", ["orderId"]);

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

export const studentSlotsTable = defineTable({
  orderId: v.id("orders"),
  slotAt: v.number(),
  studentId: v.id("users"),
})
  .index("by_order_id", ["orderId"])
  .index("by_student_id_and_slot_at", ["studentId", "slotAt"]);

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
