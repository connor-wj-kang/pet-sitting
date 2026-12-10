import { defineTable } from "convex/server";
import { v } from "convex/values";

import {
  orderStatusValidator,
  paymentStatusValidator,
  refundStatusValidator,
  serviceCategoryValidator,
  taskModeValidator,
  taskStatusValidator,
} from "../lib/validators";

export const tasksTable = defineTable({
  addressMasked: v.string(),
  bidDeadlineAt: v.number(),
  budgetFen: v.number(),
  community: v.string(),
  dogWeightKg: v.union(v.number(), v.null()),
  latitude: v.union(v.number(), v.null()),
  longitude: v.union(v.number(), v.null()),
  mode: taskModeValidator,
  note: v.string(),
  orderId: v.union(v.id("orders"), v.null()),
  ownerId: v.id("users"),
  petId: v.union(v.id("pets"), v.null()),
  petSnapshot: v.string(),
  priceFen: v.number(),
  serviceCategory: serviceCategoryValidator,
  serviceDate: v.string(),
  startAt: v.number(),
  status: taskStatusValidator,
  timeWindow: v.string(),
  visitDays: v.number(),
  walkDurationMin: v.union(v.number(), v.null()),
})
  .index("by_status_and_start_at", ["status", "startAt"])
  .index("by_owner_id", ["ownerId"])
  .index("by_order_id", ["orderId"]);

export const ordersTable = defineTable({
  amountFen: v.number(),
  baseAmountFen: v.number(),
  checkInAt: v.union(v.number(), v.null()),
  community: v.string(),
  completedAt: v.union(v.number(), v.null()),
  confirmedAt: v.union(v.number(), v.null()),
  feeFen: v.number(),
  ownerFeeFen: v.number(),
  ownerId: v.id("users"),
  paidAt: v.union(v.number(), v.null()),
  petId: v.union(v.id("pets"), v.null()),
  ratingStars: v.union(v.number(), v.null()),
  serviceCategory: serviceCategoryValidator,
  serviceDate: v.string(),
  sitterFeeFen: v.number(),
  status: orderStatusValidator,
  studentFen: v.number(),
  studentId: v.id("users"),
  taskId: v.id("tasks"),
  timeWindow: v.string(),
})
  .index("by_status", ["status"])
  .index("by_owner_id_and_status", ["ownerId", "status"])
  .index("by_student_id_and_status", ["studentId", "status"])
  .index("by_task_id", ["taskId"]);

export const paymentsTable = defineTable({
  amountFen: v.number(),
  lastError: v.string(),
  orderId: v.id("orders"),
  outTradeNo: v.string(),
  paidAt: v.union(v.number(), v.null()),
  status: paymentStatusValidator,
  updatedAt: v.number(),
  wechatTransactionId: v.string(),
}).index("by_order_id", ["orderId"]);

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
})
  .index("by_status", ["status"])
  .index("by_order_id", ["orderId"]);
