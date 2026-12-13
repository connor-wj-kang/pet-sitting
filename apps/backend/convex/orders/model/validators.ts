import type { Infer } from "convex/values";

import { v } from "convex/values";

import {
  agreementRoleValidator,
  orderStatusValidator,
  pricingBreakdownValidator,
  serviceCategoryValidator,
  taskStatusValidator,
} from "../../lib/validators";
import { disputeViewValidator } from "../../marketplace/model";
import { settlementStatusValidator } from "../../marketplace/schema";
import { refundViewValidator } from "../../payments/model";
import { paymentStatusValidator } from "../../payments/schema";
import {
  bidStatusValidator,
  taskModeValidator,
  taskVisitStatusValidator,
} from "../schema";

export const adminOrderItemValidator = v.object({
  _creationTime: v.number(),
  _id: v.id("orders"),
  amountFen: v.number(),
  baseAmountFen: v.number(),
  community: v.string(),
  completedAt: v.union(v.number(), v.null()),
  confirmedAt: v.union(v.number(), v.null()),
  feeFen: v.number(),
  ownerFeeFen: v.number(),
  ownerId: v.id("users"),
  ownerName: v.string(),
  paidAt: v.union(v.number(), v.null()),
  paymentStatus: v.union(paymentStatusValidator, v.null()),
  petName: v.string(),
  serviceCategory: serviceCategoryValidator,
  serviceDate: v.string(),
  sitterFeeFen: v.number(),
  status: orderStatusValidator,
  studentFen: v.number(),
  studentId: v.id("users"),
  studentName: v.string(),
  taskId: v.id("tasks"),
  taskStatus: v.union(taskStatusValidator, v.null()),
  timeWindow: v.string(),
});

export const adminOrderVisitValidator = v.object({
  arriveDistanceM: v.number(),
  arrivePhotoUrl: v.string(),
  checkInAt: v.union(v.number(), v.null()),
  checklistDone: v.array(v.string()),
  completedAt: v.union(v.number(), v.null()),
  dayIndex: v.number(),
  durationSeconds: v.number(),
  id: v.id("taskVisits"),
  leaveDistanceM: v.number(),
  leavePhotoUrl: v.string(),
  photoUrls: v.array(v.string()),
  status: taskVisitStatusValidator,
  timeWindow: v.string(),
  visitDate: v.string(),
});

export const adminOrderDetailValidator = adminOrderItemValidator.extend({
  addressMasked: v.string(),
  dispute: v.union(disputeViewValidator, v.null()),
  messages: v.array(
    v.object({
      content: v.string(),
      createdAt: v.number(),
      id: v.id("orderMessages"),
      imageUrl: v.string(),
      senderId: v.id("users"),
      senderName: v.string(),
      senderRole: agreementRoleValidator,
    }),
  ),
  note: v.string(),
  refund: v.union(refundViewValidator, v.null()),
  settlement: v.union(
    v.object({
      channel: v.string(),
      channelOrderId: v.string(),
      holdReason: v.string(),
      id: v.id("settlementRecords"),
      status: settlementStatusValidator,
    }),
    v.null(),
  ),
  visitDays: v.number(),
  visits: v.array(adminOrderVisitValidator),
});

export const metaValidator = v.object({
  budgetMaxFen: v.number(),
  budgetMinFen: v.number(),
  communities: v.array(v.string()),
  days: v.array(
    v.object({
      label: v.string(),
      value: v.string(),
    }),
  ),
  deadlines: v.array(
    v.object({
      label: v.string(),
      minutes: v.number(),
    }),
  ),
  feeRateBasisPoints: v.number(),
  paymentTimeoutMinutes: v.number(),
  serviceTypes: v.array(v.string()),
  timeWindows: v.array(v.string()),
});

export const petSnapshotViewValidator = v.object({
  age: v.string(),
  breed: v.string(),
  flags: v.array(v.string()),
  id: v.string(),
  image: v.string(),
  name: v.string(),
  note: v.string(),
  species: v.string(),
});

export const studentViewValidator = v.object({
  acceptedCategories: v.optional(v.array(serviceCategoryValidator)),
  avatar: v.string(),
  badges: v.optional(v.array(v.string())),
  distanceKm: v.number(),
  doneCount: v.number(),
  earlyBird: v.boolean(),
  earlyBirdRemaining: v.optional(v.number()),
  id: v.id("users"),
  intro: v.string(),
  locationEnabled: v.boolean(),
  maxDogWeightKg: v.optional(v.number()),
  name: v.string(),
  rating: v.number(),
  school: v.string(),
  serviceRadiusKm: v.number(),
  verification: v.string(),
  verificationExpiresAt: v.optional(v.string()),
  verificationNote: v.optional(v.string()),
  verificationStatus: v.string(),
  verified: v.boolean(),
});

export const bidViewValidator = v.object({
  createdAt: v.string(),
  id: v.id("bids"),
  message: v.string(),
  priceFen: v.number(),
  pricing: v.optional(pricingBreakdownValidator),
  revision: v.number(),
  status: bidStatusValidator,
  student: studentViewValidator,
  taskId: v.id("tasks"),
});

export const orderViewValidator = v.object({
  amountFen: v.number(),
  baseAmountFen: v.number(),
  bidId: v.string(),
  checkInAt: v.optional(v.string()),
  completedAt: v.optional(v.string()),
  confirmedAt: v.optional(v.string()),
  createdAt: v.string(),
  feeFen: v.number(),
  feeRuleSnapshot: v.optional(v.string()),
  id: v.id("orders"),
  outTradeNo: v.optional(v.string()),
  ownerFeeFen: v.number(),
  ownerId: v.id("users"),
  paidAt: v.optional(v.string()),
  paymentKey: v.optional(v.string()),
  paymentStatus: v.optional(v.string()),
  ratingStars: v.optional(v.number()),
  serviceCategory: serviceCategoryValidator,
  sitterFeeFen: v.number(),
  status: orderStatusValidator,
  studentFen: v.number(),
  studentId: v.id("users"),
  taskId: v.id("tasks"),
  version: v.number(),
});

export const settlementViewValidator = v.object({
  baseAmountFen: v.number(),
  channel: v.string(),
  channelOrderId: v.optional(v.string()),
  createdAt: v.string(),
  eligibleAt: v.optional(v.string()),
  holdReason: v.optional(v.string()),
  id: v.id("settlementRecords"),
  lastError: v.optional(v.string()),
  orderId: v.id("orders"),
  outOrderNo: v.string(),
  ownerFeeFen: v.number(),
  ownerPayFen: v.number(),
  platformRevenueFen: v.number(),
  settledAt: v.optional(v.string()),
  sitterFeeFen: v.number(),
  sitterId: v.id("users"),
  sitterPayoutFen: v.number(),
  status: settlementStatusValidator,
  taskId: v.id("tasks"),
  updatedAt: v.string(),
  version: v.number(),
});

export const taskVisitViewValidator = v.object({
  arriveDistanceM: v.optional(v.number()),
  arrivePhoto: v.optional(v.string()),
  checkInAt: v.optional(v.string()),
  checkInLat: v.optional(v.number()),
  checkInLng: v.optional(v.number()),
  checklistDone: v.optional(v.array(v.string())),
  completedAt: v.optional(v.string()),
  dayIndex: v.number(),
  durationSeconds: v.optional(v.number()),
  id: v.id("taskVisits"),
  leaveDistanceM: v.optional(v.number()),
  leavePhoto: v.optional(v.string()),
  notes: v.optional(v.string()),
  orderId: v.optional(v.string()),
  photos: v.optional(v.array(v.string())),
  status: taskVisitStatusValidator,
  taskId: v.id("tasks"),
  timeWindow: v.string(),
  visitDate: v.string(),
});

export const fulfillmentProofViewValidator = v.object({
  arrivedAt: v.optional(v.string()),
  arriveDistanceM: v.number(),
  arrivePhoto: v.optional(v.string()),
  checklistDone: v.array(v.string()),
  durationSeconds: v.number(),
  leaveDistanceM: v.number(),
  leavePhoto: v.optional(v.string()),
  leftAt: v.optional(v.string()),
  minDurationSeconds: v.number(),
  processPhotos: v.array(v.string()),
  strictVerified: v.boolean(),
});

export const taskViewValidator = v.object({
  addressDetail: v.optional(v.string()),
  addressMasked: v.string(),
  bidCount: v.number(),
  bidDeadlineAt: v.string(),
  bids: v.optional(v.array(bidViewValidator)),
  budgetFen: v.number(),
  checklist: v.array(v.string()),
  community: v.string(),
  createdAt: v.string(),
  dispute: v.optional(disputeViewValidator),
  distanceKm: v.number(),
  dogWeightKg: v.optional(v.number()),
  fulfillment: v.optional(fulfillmentProofViewValidator),
  id: v.id("tasks"),
  locationName: v.optional(v.string()),
  mode: taskModeValidator,
  myBid: v.optional(bidViewValidator),
  note: v.string(),
  order: v.optional(orderViewValidator),
  orderId: v.optional(v.string()),
  ownerId: v.id("users"),
  payDeadlineAt: v.optional(v.string()),
  payRemainingSec: v.number(),
  pet: petSnapshotViewValidator,
  pets: v.optional(v.array(petSnapshotViewValidator)),
  photos: v.array(v.string()),
  priceFen: v.number(),
  pricing: v.optional(pricingBreakdownValidator),
  rated: v.boolean(),
  refund: v.optional(refundViewValidator),
  remainingSec: v.number(),
  serviceCategory: serviceCategoryValidator,
  serviceDate: v.string(),
  serviceDateText: v.string(),
  services: v.array(v.string()),
  settlement: v.optional(settlementViewValidator),
  startAt: v.string(),
  status: taskStatusValidator,
  targetSitter: v.optional(studentViewValidator),
  targetSitterId: v.optional(v.string()),
  timeWindow: v.string(),
  version: v.number(),
  visitDays: v.number(),
  visits: v.optional(v.array(taskVisitViewValidator)),
  walkDurationMinutes: v.optional(v.number()),
  winner: v.optional(studentViewValidator),
  winnerBidId: v.optional(v.string()),
});

export const orderMessageViewValidator = v.object({
  content: v.string(),
  createdAt: v.string(),
  id: v.id("orderMessages"),
  image: v.optional(v.string()),
  orderId: v.id("orders"),
  senderId: v.id("users"),
  senderName: v.string(),
  senderRole: agreementRoleValidator,
  taskId: v.id("tasks"),
});

export const agreementAcceptanceViewValidator = v.object({
  acceptedAt: v.string(),
  clientIp: v.optional(v.string()),
  contentHash: v.string(),
  id: v.string(),
  requiredItems: v.array(v.string()),
  role: agreementRoleValidator,
  userAgent: v.optional(v.string()),
  userId: v.id("users"),
});

export const orderAgreementSnapshotViewValidator = v.object({
  content: v.string(),
  contentHash: v.string(),
  owner: agreementAcceptanceViewValidator,
  sitter: agreementAcceptanceViewValidator,
  title: v.string(),
  version: v.string(),
});

export type AdminOrderDetail = Infer<typeof adminOrderDetailValidator>;
export type AdminOrderItem = Infer<typeof adminOrderItemValidator>;
export type AdminOrderVisit = Infer<typeof adminOrderVisitValidator>;
export type BidView = Infer<typeof bidViewValidator>;
export type FulfillmentProofView = Infer<typeof fulfillmentProofViewValidator>;
export type MetaView = Infer<typeof metaValidator>;
export type OrderAgreementSnapshotView = Infer<
  typeof orderAgreementSnapshotViewValidator
>;
export type OrderMessageView = Infer<typeof orderMessageViewValidator>;
export type OrderView = Infer<typeof orderViewValidator>;
export type PetSnapshotView = Infer<typeof petSnapshotViewValidator>;
export type SettlementView = Infer<typeof settlementViewValidator>;
export type StudentView = Infer<typeof studentViewValidator>;
export type TaskView = Infer<typeof taskViewValidator>;
export type TaskVisitView = Infer<typeof taskVisitViewValidator>;
