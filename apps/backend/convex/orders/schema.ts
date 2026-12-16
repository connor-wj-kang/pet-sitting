import { literals } from "convex-helpers/validators";
import { defineTable } from "convex/server";
import { v } from "convex/values";

import {
  agreementRoleValidator,
  orderStatusValidator,
  pricingBreakdownValidator,
  serviceCategoryValidator,
  taskStatusValidator,
} from "../lib/validators";

export const BID_DEADLINE_OPTIONS = [
  { label: "15分钟", minutes: 15 },
  { label: "30分钟", minutes: 30 },
  { label: "60分钟", minutes: 60 },
  { label: "2小时", minutes: 120 },
  { label: "12小时", minutes: 720 },
] as const;
export const BUDGET_MAX_FEN = 200_000;
export const BUDGET_MIN_FEN = 3000;
export const FEEDING_SERVICE_TYPES = [
  "喂食",
  "换水",
  "清理猫砂",
  "清理生活区",
  "拍照反馈",
] as const;
export const PAYMENT_TIMEOUT_MINUTES = 10;
export const TIME_WINDOWS = [
  "09:00-10:00",
  "12:00-13:00",
  "15:00-16:00",
  "18:00-19:00",
  "20:00-21:00",
] as const;
export const WALKING_SERVICE_TYPES = [
  "牵绳遛狗",
  "饮水补给",
  "排便清理",
  "拍照反馈",
] as const;

export const taskModeValidator = literals("bid", "direct", "fixed");

export const bidStatusValidator = literals(
  "ACTIVE",
  "EXPIRED",
  "INVALIDATED",
  "LOST",
  "WITHDRAWN",
  "WON",
);

export const taskVisitStatusValidator = literals(
  "COMPLETED",
  "IN_SERVICE",
  "PENDING",
);

const agreementAcceptanceSnapshotValidator = v.object({
  acceptedAt: v.number(),
  clientIp: v.string(),
  contentHash: v.string(),
  id: v.string(),
  requiredItems: v.array(v.string()),
  role: agreementRoleValidator,
  userAgent: v.string(),
  userId: v.id("users"),
});

const petSnapshotValidator = v.object({
  age: v.string(),
  breed: v.string(),
  flags: v.array(v.string()),
  id: v.id("pets"),
  imageStorageId: v.nullable(v.id("_storage")),
  imageUrl: v.string(),
  name: v.string(),
  note: v.string(),
  species: v.string(),
});

export const tasksTable = defineTable({
  addressDetail: v.optional(v.string()),
  addressMasked: v.string(),
  bidDeadlineAt: v.number(),
  budgetFen: v.number(),
  checklist: v.optional(v.array(v.string())),
  community: v.string(),
  dogWeightKg: v.nullable(v.number()),
  geohash4: v.optional(v.string()),
  geohash5: v.optional(v.string()),
  latitude: v.nullable(v.number()),
  locationName: v.optional(v.string()),
  longitude: v.nullable(v.number()),
  mode: taskModeValidator,
  note: v.string(),
  orderId: v.nullable(v.id("orders")),
  ownerId: v.id("users"),
  payDeadlineAt: v.optional(v.nullable(v.number())),
  petId: v.nullable(v.id("pets")),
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
  targetSitterId: v.optional(v.nullable(v.id("users"))),
  timeWindow: v.string(),
  visitDays: v.number(),
  walkDurationMin: v.nullable(v.number()),
  winnerBidId: v.optional(v.nullable(v.id("bids"))),
})
  .index("by_status_and_start_at", ["status", "startAt"])
  .index("by_status_and_bid_deadline_at", ["status", "bidDeadlineAt"])
  .index("by_status_and_geohash5_and_bid_deadline_at", [
    "status",
    "geohash5",
    "bidDeadlineAt",
  ])
  .index("by_status_and_geohash4_and_bid_deadline_at", [
    "status",
    "geohash4",
    "bidDeadlineAt",
  ])
  .index("by_status_and_pay_deadline_at", ["status", "payDeadlineAt"])
  .index("by_status_and_owner_id", ["status", "ownerId"])
  .index("by_target_sitter_id_and_status", ["targetSitterId", "status"])
  .index("by_owner_id", ["ownerId"]);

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
  arrivePhotoStorageId: v.nullable(v.id("_storage")),
  arrivePhotoUrl: v.string(),
  checkInAt: v.nullable(v.number()),
  checkInLat: v.number(),
  checkInLng: v.number(),
  checklistDone: v.array(v.string()),
  completedAt: v.nullable(v.number()),
  dayIndex: v.number(),
  durationSeconds: v.number(),
  leaveDistanceM: v.number(),
  leaveLat: v.number(),
  leaveLng: v.number(),
  leavePhotoStorageId: v.nullable(v.id("_storage")),
  leavePhotoUrl: v.string(),
  notes: v.string(),
  orderId: v.nullable(v.id("orders")),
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
  autoConfirmAt: v.optional(v.nullable(v.number())),
  baseAmountFen: v.number(),
  bidId: v.optional(v.id("bids")),
  checkInAt: v.nullable(v.number()),
  community: v.string(),
  completedAt: v.nullable(v.number()),
  confirmedAt: v.nullable(v.number()),
  feeFen: v.number(),
  ownerFeeFen: v.number(),
  ownerId: v.id("users"),
  ownerName: v.optional(v.string()),
  paidAt: v.nullable(v.number()),
  paymentKey: v.optional(v.string()),
  petId: v.nullable(v.id("pets")),
  petName: v.optional(v.string()),
  pricingSnapshot: v.optional(pricingBreakdownValidator),
  ratingStars: v.nullable(v.number()),
  serviceCategory: serviceCategoryValidator,
  serviceDate: v.string(),
  sitterFeeFen: v.number(),
  status: orderStatusValidator,
  studentFen: v.number(),
  studentId: v.id("users"),
  studentName: v.optional(v.string()),
  taskId: v.id("tasks"),
  timeWindow: v.string(),
})
  .index("by_status", ["status"])
  .index("by_auto_confirm_at", ["autoConfirmAt"])
  .index("by_owner_id_and_status", ["ownerId", "status"])
  .index("by_student_id_and_status", ["studentId", "status"])
  .index("by_owner_and_student_and_status", ["ownerId", "studentId", "status"])
  .index("by_task_id", ["taskId"]);

export const agreementAcceptancesTable = defineTable({
  acceptedAt: v.number(),
  agreementVersion: v.string(),
  bidId: v.nullable(v.id("bids")),
  clientIp: v.string(),
  contentHash: v.string(),
  orderId: v.nullable(v.id("orders")),
  requiredItems: v.array(v.string()),
  role: agreementRoleValidator,
  taskId: v.id("tasks"),
  userAgent: v.string(),
  userId: v.id("users"),
}).index("by_task_id_and_role_and_user_id", ["taskId", "role", "userId"]);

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
  imageStorageId: v.nullable(v.id("_storage")),
  imageUrl: v.string(),
  orderId: v.id("orders"),
  senderId: v.id("users"),
  senderRole: agreementRoleValidator,
  taskId: v.id("tasks"),
}).index("by_order_id", ["orderId"]);

export const studentSlotsTable = defineTable({
  orderId: v.id("orders"),
  slotAt: v.number(),
  studentId: v.id("users"),
})
  .index("by_order_id", ["orderId"])
  .index("by_student_id_and_slot_at", ["studentId", "slotAt"]);
