import type { QueryStream } from "convex-helpers/server/stream";
import type { Infer } from "convex/values";

import { mergedStream, stream } from "convex-helpers/server/stream";
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { PiiKeySet } from "../lib/piiCrypto";

import { env } from "../_generated/server";
import {
  AGREEMENT_ROLE_OWNER,
  AGREEMENT_ROLE_SITTER,
  getCurrentAgreement,
  normalizeAgreementItems,
  validateAgreementAcceptance,
} from "../lib/agreement";
import { buildFallbackDailyPetTips } from "../lib/dailyTips";
import { createAppError } from "../lib/errors";
import {
  DEFAULT_DISPATCH_RADIUS_KM,
  haversineDistanceKm,
  isValidCoord,
  MAX_DISPATCH_RADIUS_KM,
  roundKm,
} from "../lib/geo";
import {
  decryptPii,
  encryptPii,
  getConfiguredPiiKeySet,
} from "../lib/piiCrypto";
import { charLength, normalizeTrimmed, truncateChars } from "../lib/text";
import {
  formatShanghaiDateOption,
  getShanghaiDateString,
  parseShanghaiDateStartMs,
  parseShanghaiDateTimeMs,
  toIsoString,
} from "../lib/time";
import {
  bidsByTaskAggregate,
  ownerTasksByStatusAggregate,
  publicCommunityPostsAggregate,
  reviewsByRevieweeAggregate,
} from "../lib/triggers";
import {
  agreementRoleValidator,
  bidStatusValidator,
  communityModerationStatusValidator,
  communityVisibilityValidator,
  disputeOpenedRoleValidator,
  disputeStatusValidator,
  orderStatusValidator,
  paymentStatusValidator,
  pricingBreakdownValidator,
  refundStatusValidator,
  serviceCategoryValidator,
  settlementStatusValidator,
  taskModeValidator,
  taskStatusValidator,
  taskVisitStatusValidator,
} from "../lib/validators";
import {
  computeOrderPricing,
  hasOpenDisputeForOrder,
  markSettlementEligibleTx,
} from "../marketplace/model";
import schema from "../schema";
import {
  resolveMediaUrl,
  resolveMediaUrls,
  resolveOwnedStorageId,
  resolveOwnedStorageIds,
} from "../uploads/model";

type OrderListFilters = {
  status?: OrderStatus;
};

type OrderStatus = Doc<"orders">["status"];

type PreloadedRefundRelations = {
  order?: Doc<"orders"> | null;
  payment?: Doc<"payments"> | null;
};

type RefundBundle = {
  order: Doc<"orders">;
  payment: Doc<"payments">;
  refund: Doc<"refunds">;
  task: Doc<"tasks"> | null;
};

type RefundListFilters = {
  status?: RefundStatus;
};

type RefundStatus = Doc<"refunds">["status"];

type ServiceCategory = Doc<"tasks">["serviceCategory"];

type TaskStatus = Doc<"tasks">["status"];

const ACTIVE_ORDER_STATUSES = new Set<OrderStatus>([
  "DISPUTED",
  "IN_SERVICE",
  "PAID",
  "PENDING_CONFIRM",
  "UNPAID",
]);
const ACTIVE_TASK_STATUSES: readonly TaskStatus[] = [
  "BIDDING",
  "BOOKED",
  "DISPUTED",
  "IN_SERVICE",
  "PENDING_CONFIRM",
  "PENDING_PAYMENT",
  "REFUNDING",
];
const ALLOWED_BID_DURATIONS = new Set<number>([15, 30, 60, 120, 720]);
const BIDDING_FILTER_STATUSES: readonly TaskStatus[] = [
  "BIDDING",
  "PENDING_PAYMENT",
];
const CANCELLABLE_SETTLEMENT_STATUSES = new Set<
  Doc<"settlementRecords">["status"]
>(["ELIGIBLE", "FAILED", "NOT_READY", "ON_HOLD"]);
const CLOSABLE_PAYMENT_STATUSES = new Set<Doc<"payments">["status"]>([
  "FAILED",
  "PREPARED",
  "PREPARING",
]);
const COMPLETED_FILTER_STATUSES: readonly TaskStatus[] = [
  "COMPLETED",
  "SETTLED",
];
const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_HOME_LAT = 39.9998;
const DEFAULT_HOME_LNG = 116.3269;
const DEFAULT_MIN_FEEDING_MINUTES = 20;
const FULFILLING_FILTER_STATUSES: readonly TaskStatus[] = [
  "BOOKED",
  "IN_SERVICE",
  "PENDING_CONFIRM",
];
const HIDDEN_ADDRESS_ORDER_STATUSES = new Set<OrderStatus>([
  "CANCELLED",
  "REFUNDED",
  "REFUNDING",
  "UNPAID",
]);
const HOUR_MS = 60 * 60 * 1000;
const MAX_ADDRESS_CHARS = 120;
const MAX_ADVANCE_DAYS = 14;
const MAX_BID_MESSAGE_CHARS = 200;
const MAX_BID_REVISIONS = 2;
const MAX_CHECKIN_DISTANCE_KM = 0.5;
const MAX_CLIENT_IP_CHARS = 64;
const MAX_MESSAGE_CHARS = 500;
const MAX_NOTE_CHARS = 300;
const MAX_ORDER_MESSAGES_LIMIT = 200;
const MAX_PETS_PER_TASK = 3;
const MAX_PHOTOS_PER_COMPLETE = 9;
const MAX_REFUND_ERROR_CHARS = 500;
const MAX_REFUND_REJECT_REASON_CHARS = 300;
const MAX_REVIEW_COMMENT_CHARS = 500;
const MAX_USER_AGENT_CHARS = 300;
const MAX_VISIT_DAYS = 7;
const MAX_WALK_DOG_WEIGHT_KG = 15;
const MIN_ADVANCE_HOURS = 6;
const MIN_PHOTOS_PER_COMPLETE = 2;
const MINUTE_MS = 60 * 1000;
const NON_REOPENABLE_ORDER_STATUSES = new Set<OrderStatus>([
  "COMPLETED",
  "DISPUTED",
  "IN_SERVICE",
  "PAID",
  "PENDING_CONFIRM",
  "REFUNDING",
  "SETTLED",
]);
const ORDER_TO_TASK_STATUS: Record<OrderStatus, TaskStatus> = {
  CANCELLED: "CANCELLED",
  COMPLETED: "COMPLETED",
  DISPUTED: "DISPUTED",
  IN_SERVICE: "IN_SERVICE",
  PAID: "BOOKED",
  PENDING_CONFIRM: "PENDING_CONFIRM",
  REFUNDED: "CANCELLED",
  REFUNDING: "REFUNDING",
  SETTLED: "SETTLED",
  UNPAID: "PENDING_PAYMENT",
};
const PII_SCOPE_ADDRESS_DETAIL = "owner_addresses.detail";
const PII_SCOPE_ADDRESS_NAME = "owner_addresses.location_name";
const PII_SCOPE_TASK_ADDRESS = "tasks.address_detail";
const PII_SCOPE_TASK_LOCATION = "tasks.location_name";
const REOPEN_BID_DURATION_MS = 30 * MINUTE_MS;
const SLOT_STEP_MS = 30 * MINUTE_MS;
const TIME_WINDOW_PATTERN = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/;

export const AUTO_CONFIRM_DELAY_MS = DAY_MS;
export const BUDGET_MAX_FEN = 200_000;
export const BUDGET_MIN_FEN = 3000;
export const DEFAULT_SERVICE_AREAS = [
  "马连洼·朗润园附近",
  "马连洼·农大南路附近",
  "马连洼·圆明园西路附近",
] as const;
export const FEE_RATE_BASIS_POINTS = 1500;
export const FEEDING_SERVICE_TYPES = [
  "喂食",
  "换水",
  "清理猫砂",
  "清理生活区",
  "拍照反馈",
] as const;
export const MIN_BID_FEN = 2000;
export const PAYMENT_TIMEOUT_MINUTES = 10;
export const PAYMENT_TIMEOUT_MS = PAYMENT_TIMEOUT_MINUTES * MINUTE_MS;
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

const DEFAULT_SERVICE_AREA_SET = new Set<string>(DEFAULT_SERVICE_AREAS);
const TIME_WINDOW_SET = new Set<string>(TIME_WINDOWS);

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

export const disputeViewValidator = v.object({
  category: v.string(),
  createdAt: v.string(),
  description: v.string(),
  evidencePhotos: v.array(v.string()),
  id: v.id("disputes"),
  openedBy: v.id("users"),
  openedRole: disputeOpenedRoleValidator,
  orderId: v.id("orders"),
  resolution: v.optional(v.string()),
  resolvedAt: v.optional(v.string()),
  resolvedBy: v.optional(v.string()),
  status: disputeStatusValidator,
  taskId: v.id("tasks"),
});

export const taskVisitViewValidator = v.object({
  checkInAt: v.optional(v.string()),
  checkInLat: v.optional(v.number()),
  checkInLng: v.optional(v.number()),
  checklistDone: v.optional(v.array(v.string())),
  completedAt: v.optional(v.string()),
  dayIndex: v.number(),
  id: v.id("taskVisits"),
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
  targetSitterId: v.optional(v.string()),
  timeWindow: v.string(),
  version: v.number(),
  visitDays: v.number(),
  visits: v.optional(v.array(taskVisitViewValidator)),
  walkDurationMinutes: v.optional(v.number()),
  winner: v.optional(studentViewValidator),
  winnerBidId: v.optional(v.string()),
});

export const profileViewValidator = v.object({
  avatar: v.string(),
  badges: v.optional(v.array(v.string())),
  completedOrders: v.number(),
  doneCount: v.number(),
  earlyBird: v.boolean(),
  earlyBirdQuota: v.optional(v.number()),
  earlyBirdUsed: v.optional(v.number()),
  id: v.id("users"),
  identityMasked: v.optional(v.string()),
  identityStatus: v.string(),
  intro: v.optional(v.string()),
  name: v.string(),
  phoneMask: v.string(),
  rating: v.number(),
  school: v.string(),
  serviceRadiusKm: v.number(),
  studentStatus: v.string(),
  studentVerified: v.boolean(),
  verified: v.boolean(),
});

export const petViewValidator = v.object({
  age: v.string(),
  breed: v.string(),
  flags: v.array(v.string()),
  id: v.id("pets"),
  image: v.string(),
  name: v.string(),
  note: v.string(),
  ownerId: v.id("users"),
  species: v.string(),
});

export const ownerAddressViewValidator = v.object({
  community: v.string(),
  detail: v.string(),
  latitude: v.optional(v.number()),
  locationName: v.optional(v.string()),
  longitude: v.optional(v.number()),
});

export const dailyPetTipViewValidator = v.object({
  date: v.string(),
  humidityPct: v.number(),
  petId: v.optional(v.string()),
  petName: v.optional(v.string()),
  species: v.string(),
  tags: v.array(v.string()),
  temperatureC: v.number(),
  tip: v.string(),
  title: v.string(),
  weather: v.string(),
});

export const activeServiceTrackViewValidator = v.object({
  categoryLabel: v.string(),
  checkedInAt: v.optional(v.string()),
  distanceKm: v.number(),
  homeLatitude: v.number(),
  homeLongitude: v.number(),
  orderId: v.string(),
  petImage: v.optional(v.string()),
  petName: v.string(),
  progressPercent: v.number(),
  progressStepText: v.string(),
  sitterAvatar: v.string(),
  sitterId: v.id("users"),
  sitterLatitude: v.number(),
  sitterLongitude: v.number(),
  sitterName: v.string(),
  status: taskStatusValidator,
  statusText: v.string(),
  taskId: v.id("tasks"),
});

export const communityPostViewValidator = v.object({
  author: v.object({
    avatar: v.string(),
    id: v.id("users"),
    name: v.string(),
    ownerVerified: v.boolean(),
    studentVerified: v.boolean(),
  }),
  content: v.string(),
  createdAt: v.string(),
  hugCount: v.number(),
  huggedByMe: v.boolean(),
  id: v.id("communityPosts"),
  images: v.array(v.string()),
  milestoneText: v.optional(v.string()),
  mine: v.boolean(),
  moderationStatus: communityModerationStatusValidator,
  mood: v.string(),
  petBreed: v.optional(v.string()),
  petId: v.optional(v.string()),
  petName: v.optional(v.string()),
  visibility: communityVisibilityValidator,
});

export const ownerHomeValidator = v.object({
  activeTrack: v.optional(activeServiceTrackViewValidator),
  address: v.optional(ownerAddressViewValidator),
  area: v.object({
    district: v.string(),
    enabled: v.boolean(),
    name: v.string(),
  }),
  community: v.object({
    latest: v.array(communityPostViewValidator),
    total: v.number(),
  }),
  dailyTip: v.optional(dailyPetTipViewValidator),
  dailyTips: v.optional(v.array(dailyPetTipViewValidator)),
  guarantees: v.array(
    v.object({
      description: v.string(),
      icon: v.string(),
      title: v.string(),
    }),
  ),
  pets: v.array(petViewValidator),
  profile: profileViewValidator,
  steps: v.array(
    v.object({
      description: v.string(),
      icon: v.string(),
      title: v.string(),
    }),
  ),
  tasks: v.array(taskViewValidator),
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

export const expiredPendingPaymentItemValidator = v.object({
  orderId: v.id("orders"),
  outTradeNo: v.string(),
  taskId: v.id("tasks"),
});

export type AdminOrderItem = Infer<typeof adminOrderItemValidator>;
export type AdminRefundItem = Infer<typeof adminRefundItemValidator>;
export type BidView = Infer<typeof bidViewValidator>;
export type CommunityPostView = Infer<typeof communityPostViewValidator>;
export type DailyPetTipView = Infer<typeof dailyPetTipViewValidator>;
export type DisputeView = Infer<typeof disputeViewValidator>;
export type FulfillmentProofView = Infer<typeof fulfillmentProofViewValidator>;
export type MetaView = Infer<typeof metaValidator>;
export type OrderAgreementSnapshotView = Infer<
  typeof orderAgreementSnapshotViewValidator
>;
export type OrderMessageView = Infer<typeof orderMessageViewValidator>;
export type OrderView = Infer<typeof orderViewValidator>;
export type OwnerAddressView = Infer<typeof ownerAddressViewValidator>;
export type OwnerHomeView = Infer<typeof ownerHomeValidator>;
export type PetSnapshotView = Infer<typeof petSnapshotViewValidator>;
export type PetView = Infer<typeof petViewValidator>;
export type ProfileView = Infer<typeof profileViewValidator>;
export type RefundView = Infer<typeof refundViewValidator>;
export type SettlementView = Infer<typeof settlementViewValidator>;
export type StudentView = Infer<typeof studentViewValidator>;
export type TaskView = Infer<typeof taskViewValidator>;
export type TaskVisitView = Infer<typeof taskVisitViewValidator>;

const setIfNonEmpty = <K extends string>(
  target: Partial<Record<K, string>>,
  key: K,
  value: string | undefined,
): void => {
  if (value !== undefined && value.length > 0) {
    target[key] = value;
  }
};

const setIfIso = <K extends string>(
  target: Partial<Record<K, string>>,
  key: K,
  timestampMs: null | number | undefined,
): void => {
  if (timestampMs !== null && timestampMs !== undefined) {
    target[key] = toIsoString(timestampMs);
  }
};

const setIfPositive = <K extends string>(
  target: Partial<Record<K, number>>,
  key: K,
  value: null | number | undefined,
): void => {
  if (value !== null && value !== undefined && value > 0) {
    target[key] = value;
  }
};

const setIfNonZero = <K extends string>(
  target: Partial<Record<K, number>>,
  key: K,
  value: null | number | undefined,
): void => {
  if (value !== null && value !== undefined && value !== 0) {
    target[key] = value;
  }
};

const setIfNonEmptyList = <Item, K extends string>(
  target: Partial<Record<K, Item[]>>,
  key: K,
  values: readonly Item[],
): void => {
  if (values.length > 0) {
    target[key] = [...values];
  }
};

const nonEmptyStrings = (values: readonly string[] | undefined): string[] => {
  if (values === undefined) {
    return [];
  }

  const result: string[] = [];

  for (const value of values) {
    const trimmed = value.trim();

    if (trimmed.length > 0) {
      result.push(trimmed);
    }
  }

  return result;
};

const normalizeServiceCategory = (raw: string | undefined): string => {
  const normalized = normalizeTrimmed(raw).toUpperCase();

  return normalized.length === 0 ? "FEEDING" : normalized;
};

const isServiceCategory = (value: string): value is ServiceCategory => {
  return value === "FEEDING" || value === "WALKING";
};

const isTaskMode = (value: string): value is Doc<"tasks">["mode"] => {
  return value === "bid" || value === "fixed" || value === "direct";
};

const effectiveAcceptedCategories = (
  user: Doc<"users">,
): readonly ServiceCategory[] => {
  return user.acceptedCategories.length > 0
    ? user.acceptedCategories
    : ["FEEDING", "WALKING"];
};

const effectiveMaxDogWeight = (user: Doc<"users">): number => {
  return user.maxDogWeightKg > 0 ? user.maxDogWeightKg : MAX_WALK_DOG_WEIGHT_KG;
};

const effectiveServiceRadiusKm = (user: Doc<"users">): number => {
  return user.serviceRadiusKm > 0 &&
    user.serviceRadiusKm <= MAX_DISPATCH_RADIUS_KM
    ? user.serviceRadiusKm
    : DEFAULT_DISPATCH_RADIUS_KM;
};

const getEffectiveStudentFields = (
  user: Doc<"users">,
  now: number,
): {
  studentStatus: Doc<"users">["studentStatus"];
  studentVerified: boolean;
} => {
  if (
    user.studentVerified &&
    user.verificationExpiresAt !== null &&
    user.verificationExpiresAt <= now
  ) {
    return {
      studentStatus: "EXPIRED",
      studentVerified: false,
    };
  }

  return {
    studentStatus: user.studentStatus,
    studentVerified: user.studentVerified,
  };
};

const isStudentVerificationActive = (
  user: Doc<"users">,
  now: number,
): boolean => {
  if (!user.studentVerified || user.studentStatus !== "VERIFIED") {
    return false;
  }

  if (user.verificationExpiresAt === null) {
    return true;
  }

  return user.verificationExpiresAt > now;
};

const computeSitterBadges = (user: Doc<"users">, now: number): string[] => {
  const badges: string[] = [];

  if (user.ownerVerified) {
    badges.push("IDENTITY_VERIFIED");
  }

  if (isStudentVerificationActive(user, now)) {
    badges.push("COLLEGE_VERIFIED");
  }

  if (user.earlyBird && user.earlyBirdUsed < user.earlyBirdQuota) {
    badges.push("EARLY_BIRD");
  }

  if (user.doneCount >= 20 && user.rating >= 4.8) {
    badges.push("GOLD_SITTER");
  }

  return badges;
};

const studentVerificationLabel = (user: Doc<"users">, now: number): string => {
  if (user.studentStatus === "PENDING") {
    return "高校徽章审核中";
  }

  if (user.studentStatus === "VERIFIED") {
    return isStudentVerificationActive(user, now)
      ? "实名+高校学籍徽章"
      : "实名核验（高校徽章已过期）";
  }

  if (user.studentStatus === "REJECTED" && user.ownerVerified) {
    return "实名核验（高校徽章未通过）";
  }

  if (user.studentStatus === "EXPIRED" && user.ownerVerified) {
    return "实名核验（高校徽章已过期）";
  }

  return user.ownerVerified ? "实名认证可接单" : "待实名认证";
};

export const isStrictFulfillment = (): boolean => {
  const raw = (env.STRICT_FULFILLMENT ?? "").trim();

  if (raw.length === 0) {
    return true;
  }

  const lowered = raw.toLowerCase();

  return lowered === "1" || lowered === "true" || lowered === "yes";
};

export const getMinServiceDurationSeconds = (
  serviceCategory: ServiceCategory,
  walkDurationMin: number,
): number => {
  const rawMinutes = (env.MIN_FEEDING_SERVICE_MINUTES ?? "").trim();
  const parsed =
    rawMinutes.length > 0 ? Number.parseInt(rawMinutes, 10) : Number.NaN;
  const feedingMinutes =
    Number.isFinite(parsed) && parsed > 0
      ? parsed
      : DEFAULT_MIN_FEEDING_MINUTES;
  let minSeconds = feedingMinutes * 60;

  if (serviceCategory === "WALKING" && walkDurationMin > 0) {
    const walkTarget = Math.floor(walkDurationMin * 60 * 0.8);

    if (walkTarget > minSeconds) {
      minSeconds = walkTarget;
    }
  }

  return minSeconds;
};

export const buildMeta = (now: number): MetaView => {
  const days: MetaView["days"] = [];

  for (let offset = 1; offset <= 5; offset += 1) {
    const option = formatShanghaiDateOption(now + offset * DAY_MS);

    days.push({
      label: `${option.label} ${option.weekday}`,
      value: option.date,
    });
  }

  return {
    budgetMaxFen: BUDGET_MAX_FEN,
    budgetMinFen: BUDGET_MIN_FEN,
    communities: [...DEFAULT_SERVICE_AREAS],
    days,
    deadlines: [
      { label: "15分钟", minutes: 15 },
      { label: "30分钟", minutes: 30 },
      { label: "60分钟", minutes: 60 },
      { label: "2小时", minutes: 120 },
    ],
    feeRateBasisPoints: FEE_RATE_BASIS_POINTS,
    paymentTimeoutMinutes: PAYMENT_TIMEOUT_MINUTES,
    serviceTypes: [...FEEDING_SERVICE_TYPES],
    timeWindows: [...TIME_WINDOWS],
  };
};

export const computeReservationSlots = (
  startAt: number,
  timeWindow: string,
  visitDays: number,
): number[] => {
  const match = TIME_WINDOW_PATTERN.exec(timeWindow.trim());

  if (!match) {
    throw createAppError("VALIDATION_ERROR", "服务时段格式不正确");
  }

  const startHour = Number(match[1]);
  const startMinute = Number(match[2]);
  const endHour = Number(match[3]);
  const endMinute = Number(match[4]);

  if (startHour > 23 || startMinute > 59 || endHour > 23 || endMinute > 59) {
    throw createAppError("VALIDATION_ERROR", "服务时段格式不正确");
  }

  const startDeltaMs = (startHour * 60 + startMinute) * MINUTE_MS;
  let endDeltaMs = (endHour * 60 + endMinute) * MINUTE_MS;

  if (endDeltaMs <= startDeltaMs) {
    endDeltaMs += DAY_MS;
  }

  const durationMs = endDeltaMs - startDeltaMs;
  const days = visitDays >= 1 ? visitDays : 1;
  const slots: number[] = [];

  for (let day = 0; day < days; day += 1) {
    const dayStart = startAt + day * DAY_MS;

    for (
      let slot = dayStart;
      slot < dayStart + durationMs;
      slot += SLOT_STEP_MS
    ) {
      slots.push(slot);
    }
  }

  return slots;
};

export const releaseStudentSlotsTx = async (
  ctx: MutationCtx,
  orderId: Id<"orders">,
): Promise<void> => {
  for await (const slot of ctx.db
    .query("studentSlots")
    .withIndex("by_order_id", (q) => q.eq("orderId", orderId))) {
    await ctx.db.delete("studentSlots", slot._id);
  }
};

export const sanitizeTaskViewForSitter = (view: TaskView): TaskView => {
  const sanitized: TaskView = {
    ...view,
    rated: false,
  };

  if (sanitized.order !== undefined) {
    sanitized.order = {
      ...sanitized.order,
      ratingStars: 0,
    };
  }

  if (sanitized.winner !== undefined) {
    sanitized.winner = {
      ...sanitized.winner,
      rating: 0,
    };
  }

  if (sanitized.myBid !== undefined) {
    sanitized.myBid = {
      ...sanitized.myBid,
      student: {
        ...sanitized.myBid.student,
        rating: 0,
      },
    };
  }

  return sanitized;
};

const getUserOrThrow = async (
  ctx: MutationCtx | QueryCtx,
  userId: Id<"users">,
): Promise<Doc<"users">> => {
  const user = await ctx.db.get("users", userId);

  if (user === null) {
    throw createAppError("NOT_FOUND", "用户不存在");
  }

  return user;
};

const getTaskByRawIdOrThrow = async (
  ctx: MutationCtx | QueryCtx,
  rawTaskId: string,
): Promise<Doc<"tasks">> => {
  const taskId = ctx.db.normalizeId("tasks", rawTaskId.trim());

  if (taskId === null) {
    throw createAppError("NOT_FOUND", "任务不存在");
  }

  const task = await ctx.db.get("tasks", taskId);

  if (task === null) {
    throw createAppError("NOT_FOUND", "任务不存在");
  }

  return task;
};

const getOrderByRawIdOrThrow = async (
  ctx: MutationCtx | QueryCtx,
  rawOrderId: string,
): Promise<Doc<"orders">> => {
  const orderId = ctx.db.normalizeId("orders", rawOrderId.trim());

  if (orderId === null) {
    throw createAppError("NOT_FOUND", "订单不存在");
  }

  const order = await ctx.db.get("orders", orderId);

  if (order === null) {
    throw createAppError("NOT_FOUND", "订单不存在");
  }

  return order;
};

const encryptField = async (
  scope: string,
  plaintext: string,
  piiKeys: null | PiiKeySet,
): Promise<string> => {
  if (piiKeys === null || plaintext.length === 0) {
    return plaintext;
  }

  return await encryptPii(scope, plaintext, piiKeys);
};

const loadDecryptedOwnerAddress = async (
  ctx: MutationCtx | QueryCtx,
  ownerId: Id<"users">,
  piiKeys: null | PiiKeySet,
): Promise<null | OwnerAddressView> => {
  const row = await ctx.db
    .query("ownerAddresses")
    .withIndex("by_owner_id", (q) => q.eq("ownerId", ownerId))
    .first();

  if (row === null) {
    return null;
  }

  const [detail, locationName] = await Promise.all([
    decryptPii(PII_SCOPE_ADDRESS_DETAIL, row.detail, piiKeys),
    decryptPii(PII_SCOPE_ADDRESS_NAME, row.locationName, piiKeys),
  ]);

  const address: OwnerAddressView = {
    community: row.community,
    detail,
  };

  setIfNonEmpty(address, "locationName", locationName);
  setIfNonZero(address, "latitude", row.latitude);
  setIfNonZero(address, "longitude", row.longitude);

  return address;
};

const buildStudentView = async (
  ctx: MutationCtx | QueryCtx,
  user: Doc<"users">,
  now: number,
  taskCoord?: { latitude: null | number; longitude: null | number },
): Promise<StudentView> => {
  const avatar = await resolveMediaUrl(
    ctx,
    user.avatarStorageId,
    user.avatarUrl,
  );
  let distanceKm = 0;

  if (
    taskCoord !== undefined &&
    taskCoord.latitude !== null &&
    taskCoord.longitude !== null &&
    user.serviceLatitude !== null &&
    user.serviceLongitude !== null &&
    isValidCoord(taskCoord.latitude, taskCoord.longitude) &&
    isValidCoord(user.serviceLatitude, user.serviceLongitude)
  ) {
    distanceKm = roundKm(
      haversineDistanceKm(
        taskCoord.latitude,
        taskCoord.longitude,
        user.serviceLatitude,
        user.serviceLongitude,
      ),
    );
  }

  const badges = computeSitterBadges(user, now);
  const effectiveStudent = getEffectiveStudentFields(user, now);
  const earlyBirdRemaining =
    user.earlyBird && user.earlyBirdQuota > user.earlyBirdUsed
      ? user.earlyBirdQuota - user.earlyBirdUsed
      : 0;
  const view: StudentView = {
    acceptedCategories: [...effectiveAcceptedCategories(user)],
    avatar,
    distanceKm,
    doneCount: user.doneCount,
    earlyBird: user.earlyBird,
    id: user._id,
    intro: user.intro,
    locationEnabled:
      user.serviceLatitude !== null &&
      user.serviceLongitude !== null &&
      isValidCoord(user.serviceLatitude, user.serviceLongitude),
    maxDogWeightKg: effectiveMaxDogWeight(user),
    name: user.name,
    rating: user.rating,
    school: user.school,
    serviceRadiusKm: user.serviceRadiusKm,
    verification: studentVerificationLabel(user, now),
    verificationStatus: effectiveStudent.studentStatus,
    verified: effectiveStudent.studentVerified,
  };

  setIfNonEmptyList(view, "badges", badges);
  setIfPositive(view, "earlyBirdRemaining", earlyBirdRemaining);
  setIfIso(view, "verificationExpiresAt", user.verificationExpiresAt);

  return view;
};

const buildBidView = async (
  ctx: MutationCtx | QueryCtx,
  bid: Doc<"bids">,
  task: Doc<"tasks">,
  now: number,
): Promise<BidView | null> => {
  const studentDoc = await ctx.db.get("users", bid.studentId);

  if (studentDoc === null) {
    return null;
  }

  const student = await buildStudentView(ctx, studentDoc, now, {
    latitude: task.latitude,
    longitude: task.longitude,
  });

  return {
    createdAt: toIsoString(bid._creationTime),
    id: bid._id,
    message: bid.message,
    priceFen: bid.priceFen,
    revision: bid.revision,
    status: bid.status,
    student,
    taskId: bid.taskId,
  };
};

const loadBidViewById = async (
  ctx: MutationCtx | QueryCtx,
  bidId: Id<"bids">,
  task: Doc<"tasks">,
  now: number,
): Promise<BidView | null> => {
  const bidDoc = await ctx.db.get("bids", bidId);

  return bidDoc !== null ? await buildBidView(ctx, bidDoc, task, now) : null;
};

const buildOrderView = async (
  ctx: MutationCtx | QueryCtx,
  order: Doc<"orders">,
): Promise<OrderView> => {
  const latestPayment = await ctx.db
    .query("payments")
    .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
    .order("desc")
    .first();

  const view: OrderView = {
    amountFen: order.amountFen,
    baseAmountFen: order.baseAmountFen,
    bidId: order.bidId ?? "",
    createdAt: toIsoString(order._creationTime),
    feeFen: order.feeFen,
    id: order._id,
    ownerFeeFen: order.ownerFeeFen,
    ownerId: order.ownerId,
    serviceCategory: order.serviceCategory,
    sitterFeeFen: order.sitterFeeFen,
    status: order.status,
    studentFen: order.studentFen,
    studentId: order.studentId,
    taskId: order.taskId,
    version: order.version ?? 1,
  };

  if (order.pricingSnapshot !== undefined) {
    view.feeRuleSnapshot = JSON.stringify(order.pricingSnapshot);
  }

  setIfNonEmpty(view, "paymentKey", order.paymentKey);

  if (latestPayment !== null) {
    view.paymentStatus = latestPayment.status;
    view.outTradeNo = latestPayment.outTradeNo;
  }

  setIfIso(view, "paidAt", order.paidAt);
  setIfIso(view, "checkInAt", order.checkInAt);
  setIfIso(view, "completedAt", order.completedAt);
  setIfIso(view, "confirmedAt", order.confirmedAt);
  setIfPositive(view, "ratingStars", order.ratingStars);

  return view;
};

const buildRefundView = (refund: Doc<"refunds">): RefundView => {
  const view: RefundView = {
    amountFen: refund.amountFen,
    createdAt: toIsoString(refund._creationTime),
    id: refund._id,
    orderId: refund.orderId,
    outRefundNo: refund.outRefundNo,
    paymentId: refund.paymentId,
    reason: refund.reason,
    status: refund.status,
    totalFen: refund.totalFen,
  };

  setIfNonEmpty(view, "wechatRefundId", refund.wechatRefundId);
  setIfIso(view, "succeededAt", refund.succeededAt);

  return view;
};

const buildSettlementView = (
  record: Doc<"settlementRecords">,
): SettlementView => {
  const view: SettlementView = {
    baseAmountFen: record.baseAmountFen,
    channel: record.channel,
    createdAt: toIsoString(record._creationTime),
    id: record._id,
    orderId: record.orderId,
    outOrderNo: record.outOrderNo,
    ownerFeeFen: record.ownerFeeFen,
    ownerPayFen: record.ownerPayFen,
    platformRevenueFen: record.platformRevenueFen,
    sitterFeeFen: record.sitterFeeFen,
    sitterId: record.sitterId,
    sitterPayoutFen: record.sitterPayoutFen,
    status: record.status,
    taskId: record.taskId,
    updatedAt: toIsoString(record.updatedAt),
    version: record.version ?? 1,
  };

  setIfNonEmpty(view, "channelOrderId", record.channelOrderId);
  setIfNonEmpty(view, "holdReason", record.holdReason);
  setIfNonEmpty(view, "lastError", record.lastError);
  setIfIso(view, "eligibleAt", record.eligibleAt);
  setIfIso(view, "settledAt", record.settledAt);

  return view;
};

const buildDisputeView = async (
  ctx: MutationCtx | QueryCtx,
  dispute: Doc<"disputes">,
): Promise<DisputeView> => {
  const evidencePhotos = await resolveMediaUrls(
    ctx,
    dispute.evidenceStorageIds,
    dispute.evidenceUrls,
  );
  const view: DisputeView = {
    category: dispute.category,
    createdAt: toIsoString(dispute._creationTime),
    description: dispute.description,
    evidencePhotos,
    id: dispute._id,
    openedBy: dispute.openedBy,
    openedRole: dispute.openedRole,
    orderId: dispute.orderId,
    status: dispute.status,
    taskId: dispute.taskId,
  };

  setIfNonEmpty(view, "resolution", dispute.resolution);
  setIfNonEmpty(view, "resolvedBy", dispute.resolvedBy);
  setIfIso(view, "resolvedAt", dispute.resolvedAt);

  return view;
};

const buildTaskVisitView = async (
  ctx: MutationCtx | QueryCtx,
  visit: Doc<"taskVisits">,
): Promise<TaskVisitView> => {
  const photos = await resolveMediaUrls(
    ctx,
    visit.photoStorageIds,
    visit.photoUrls,
  );
  const view: TaskVisitView = {
    dayIndex: visit.dayIndex,
    id: visit._id,
    status: visit.status,
    taskId: visit.taskId,
    timeWindow: visit.timeWindow,
    visitDate: visit.visitDate,
  };

  setIfNonEmpty(view, "orderId", visit.orderId ?? undefined);
  setIfIso(view, "checkInAt", visit.checkInAt);
  setIfNonZero(view, "checkInLat", visit.checkInLat);
  setIfNonZero(view, "checkInLng", visit.checkInLng);
  setIfIso(view, "completedAt", visit.completedAt);
  setIfNonEmptyList(view, "photos", photos);
  setIfNonEmptyList(view, "checklistDone", visit.checklistDone);
  setIfNonEmpty(view, "notes", visit.notes);

  return view;
};

const buildFulfillmentProofView = async (
  ctx: MutationCtx | QueryCtx,
  task: Doc<"tasks">,
  order: Doc<"orders"> | null,
  visitDay1: Doc<"taskVisits"> | null,
  taskPhotos: string[],
  now: number,
): Promise<FulfillmentProofView> => {
  const arrivedAtMs = visitDay1?.checkInAt ?? order?.checkInAt ?? null;
  const leftAtMs = visitDay1?.completedAt ?? order?.completedAt ?? null;
  let durationSeconds = visitDay1?.durationSeconds ?? 0;

  if (durationSeconds <= 0 && arrivedAtMs !== null) {
    if (leftAtMs !== null && leftAtMs > arrivedAtMs) {
      durationSeconds = Math.floor((leftAtMs - arrivedAtMs) / 1000);
    } else if (task.status === "IN_SERVICE" && now > arrivedAtMs) {
      durationSeconds = Math.floor((now - arrivedAtMs) / 1000);
    }
  }

  const [arrivePhoto, leavePhoto, visitPhotos] = await Promise.all([
    visitDay1 !== null
      ? resolveMediaUrl(
          ctx,
          visitDay1.arrivePhotoStorageId,
          visitDay1.arrivePhotoUrl,
        )
      : Promise.resolve(""),
    visitDay1 !== null
      ? resolveMediaUrl(
          ctx,
          visitDay1.leavePhotoStorageId,
          visitDay1.leavePhotoUrl,
        )
      : Promise.resolve(""),
    visitDay1 !== null
      ? resolveMediaUrls(ctx, visitDay1.photoStorageIds, visitDay1.photoUrls)
      : Promise.resolve([]),
  ]);

  const proof: FulfillmentProofView = {
    arriveDistanceM: visitDay1?.arriveDistanceM ?? 0,
    checklistDone: visitDay1?.checklistDone ?? [],
    durationSeconds,
    leaveDistanceM: visitDay1?.leaveDistanceM ?? 0,
    minDurationSeconds: getMinServiceDurationSeconds(
      task.serviceCategory,
      task.walkDurationMin ?? 0,
    ),
    processPhotos: visitPhotos.length > 0 ? visitPhotos : taskPhotos,
    strictVerified: isStrictFulfillment(),
  };

  setIfIso(proof, "arrivedAt", arrivedAtMs);
  setIfNonEmpty(proof, "arrivePhoto", arrivePhoto);
  setIfIso(proof, "leftAt", leftAtMs);
  setIfNonEmpty(proof, "leavePhoto", leavePhoto);

  return proof;
};

type StoredPetSnapshot = NonNullable<Doc<"tasks">["petSnapshotObj"]>;

const hydrateSinglePetSnapshot = async (
  ctx: MutationCtx | QueryCtx,
  snap: StoredPetSnapshot,
): Promise<PetSnapshotView> => {
  const image = await resolveMediaUrl(ctx, snap.imageStorageId, snap.imageUrl);

  return {
    age: snap.age,
    breed: snap.breed,
    flags: [...snap.flags],
    id: snap.id,
    image,
    name: snap.name,
    note: snap.note,
    species: snap.species,
  };
};

const hydratePetSnapshots = async (
  ctx: MutationCtx | QueryCtx,
  task: Doc<"tasks">,
): Promise<{ pet: PetSnapshotView; pets: PetSnapshotView[] }> => {
  const rawSnapshots =
    task.petsSnapshot !== undefined && task.petsSnapshot.length > 0
      ? task.petsSnapshot
      : task.petSnapshotObj !== undefined
        ? [task.petSnapshotObj]
        : [];
  const [firstRaw, ...restRaw] = rawSnapshots;

  if (firstRaw !== undefined) {
    const [pet, ...restPets] = await Promise.all([
      hydrateSinglePetSnapshot(ctx, firstRaw),
      ...restRaw.map(async (snap) => await hydrateSinglePetSnapshot(ctx, snap)),
    ]);

    return { pet, pets: [pet, ...restPets] };
  }

  const fallbackPet: PetSnapshotView = {
    age: "",
    breed: "",
    flags: [],
    id: task.petId ?? "",
    image: "",
    name: task.petSnapshot,
    note: "",
    species: "",
  };

  return { pet: fallbackPet, pets: [fallbackPet] };
};

export const buildTaskView = async (
  ctx: MutationCtx | QueryCtx,
  task: Doc<"tasks">,
  viewerId: Id<"users">,
  options: {
    detail: boolean;
    now: number;
    ownerView: boolean;
    piiKeys: null | PiiKeySet;
    viewOrderId?: Id<"orders"> | null;
  },
): Promise<TaskView> => {
  const { detail, now, ownerView, piiKeys } = options;
  const targetOrderId =
    options.viewOrderId !== undefined ? options.viewOrderId : task.orderId;

  const [petData, orderDoc, activeBidCount] = await Promise.all([
    hydratePetSnapshots(ctx, task),
    targetOrderId !== null
      ? ctx.db.get("orders", targetOrderId)
      : Promise.resolve(null),
    bidsByTaskAggregate.count(ctx, {
      namespace: `${task._id}:ACTIVE`,
    }),
  ]);

  const order =
    orderDoc !== null && orderDoc.taskId === task._id ? orderDoc : null;
  const participant =
    ownerView || (order !== null && order.studentId === viewerId);
  const serviceDateText =
    task.serviceDateText !== undefined && task.serviceDateText.length > 0
      ? task.serviceDateText
      : (() => {
          const option = formatShanghaiDateOption(task.startAt);

          return `${option.label} ${option.weekday}`;
        })();
  const services = task.services ?? [];
  const checklist = task.checklist ?? [...services];

  const view: TaskView = {
    addressMasked: task.addressMasked,
    bidCount: activeBidCount,
    bidDeadlineAt: toIsoString(task.bidDeadlineAt),
    budgetFen: task.budgetFen,
    checklist: [...checklist],
    community: task.community,
    createdAt: toIsoString(task._creationTime),
    distanceKm: 0,
    id: task._id,
    mode: task.mode,
    note: task.note,
    ownerId: task.ownerId,
    payRemainingSec:
      task.payDeadlineAt !== null &&
      task.payDeadlineAt !== undefined &&
      task.payDeadlineAt > now
        ? Math.floor((task.payDeadlineAt - now) / 1000)
        : 0,
    pet: petData.pet,
    pets: petData.pets,
    photos: [],
    priceFen: 0,
    rated: task.rated ?? false,
    remainingSec:
      task.bidDeadlineAt > now
        ? Math.floor((task.bidDeadlineAt - now) / 1000)
        : 0,
    serviceCategory: task.serviceCategory,
    serviceDate: task.serviceDate,
    serviceDateText,
    services: [...services],
    startAt: toIsoString(task.startAt),
    status: task.status,
    timeWindow: task.timeWindow,
    version: task.version ?? 1,
    visitDays: task.visitDays >= 1 ? task.visitDays : 1,
  };

  setIfPositive(view, "walkDurationMinutes", task.walkDurationMin);
  setIfPositive(view, "dogWeightKg", task.dogWeightKg);
  setIfNonEmpty(view, "targetSitterId", task.targetSitterId ?? undefined);
  setIfIso(view, "payDeadlineAt", task.payDeadlineAt);

  const canSeeAddress =
    ownerView ||
    (order !== null &&
      order.studentId === viewerId &&
      !HIDDEN_ADDRESS_ORDER_STATUSES.has(order.status));

  if (canSeeAddress) {
    const [addressDetail, locationName] = await Promise.all([
      decryptPii(PII_SCOPE_TASK_ADDRESS, task.addressDetail ?? "", piiKeys),
      decryptPii(PII_SCOPE_TASK_LOCATION, task.locationName ?? "", piiKeys),
    ]);

    setIfNonEmpty(view, "addressDetail", addressDetail);
    setIfNonEmpty(view, "locationName", locationName);
  }

  if (participant) {
    view.priceFen = task.priceFen;
    setIfNonEmpty(view, "winnerBidId", task.winnerBidId ?? undefined);
    setIfNonEmpty(view, "orderId", task.orderId ?? undefined);

    view.photos = await resolveMediaUrls(
      ctx,
      task.photoStorageIds ?? [],
      task.photoUrls ?? [],
    );

    if (detail) {
      const visitDocs = await ctx.db
        .query("taskVisits")
        .withIndex("by_task_id_and_day_index", (q) => q.eq("taskId", task._id))
        .order("asc")
        .take(MAX_VISIT_DAYS);

      view.visits = await Promise.all(
        visitDocs.map(async (visit) => await buildTaskVisitView(ctx, visit)),
      );

      const day1Visit = visitDocs.find((visit) => visit.dayIndex === 1) ?? null;

      view.fulfillment = await buildFulfillmentProofView(
        ctx,
        task,
        order,
        day1Visit,
        view.photos,
        now,
      );
    }
  }

  if (order !== null && participant) {
    const [orderView, latestRefund] = await Promise.all([
      buildOrderView(ctx, order),
      ctx.db
        .query("refunds")
        .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
        .order("desc")
        .first(),
    ]);

    view.order = orderView;

    if (latestRefund !== null) {
      view.refund = buildRefundView(latestRefund);
    }

    if (detail) {
      const [settlementDoc, latestDispute] = await Promise.all([
        ctx.db
          .query("settlementRecords")
          .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
          .first(),
        ctx.db
          .query("disputes")
          .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
          .order("desc")
          .first(),
      ]);

      if (settlementDoc !== null) {
        view.settlement = buildSettlementView(settlementDoc);
      }

      if (latestDispute !== null) {
        view.dispute = await buildDisputeView(ctx, latestDispute);
      }

      if (order.pricingSnapshot !== undefined) {
        view.pricing = order.pricingSnapshot;
      }
    }
  }

  let winnerStudent: StudentView | undefined;

  if (ownerView && detail) {
    const bidDocs = await ctx.db
      .query("bids")
      .withIndex("by_task_id_and_price_fen", (q) => q.eq("taskId", task._id))
      .order("asc")
      .take(100);
    const hydratedBids = await Promise.all(
      bidDocs.map(async (bid) => await buildBidView(ctx, bid, task, now)),
    );
    const bids = hydratedBids.filter((item): item is BidView => item !== null);

    view.bids = bids;

    if (task.winnerBidId !== null && task.winnerBidId !== undefined) {
      winnerStudent = bids.find(
        (item) => item.id === task.winnerBidId,
      )?.student;
    }
  } else if (!ownerView) {
    const myBidDoc = await ctx.db
      .query("bids")
      .withIndex("by_task_id_and_student_id", (q) =>
        q.eq("taskId", task._id).eq("studentId", viewerId),
      )
      .first();

    if (myBidDoc !== null) {
      const myBid = await buildBidView(ctx, myBidDoc, task, now);

      if (myBid !== null) {
        view.myBid = myBid;
      }
    }
  }

  if (
    participant &&
    winnerStudent === undefined &&
    task.winnerBidId !== null &&
    task.winnerBidId !== undefined
  ) {
    const winnerBid =
      view.myBid !== undefined && view.myBid.id === task.winnerBidId
        ? view.myBid
        : await loadBidViewById(ctx, task.winnerBidId, task, now);

    winnerStudent = winnerBid?.student;
  }

  if (winnerStudent !== undefined) {
    view.winner = { ...winnerStudent };
  }

  if (participant && order !== null && order._id !== task.orderId) {
    view.status = ORDER_TO_TASK_STATUS[order.status];
    view.priceFen = order.amountFen;
    view.orderId = order._id;
    setIfNonEmpty(view, "winnerBidId", order.bidId);
    view.payRemainingSec = 0;

    const studentDoc = await ctx.db.get("users", order.studentId);

    if (studentDoc !== null) {
      view.winner = await buildStudentView(ctx, studentDoc, now, {
        latitude: task.latitude,
        longitude: task.longitude,
      });
    }
  }

  return view;
};

const buildProfileView = async (
  ctx: MutationCtx | QueryCtx,
  user: Doc<"users">,
  now: number,
): Promise<ProfileView> => {
  const [completedCount, settledCount, latestIdentity, avatar] =
    await Promise.all([
      ownerTasksByStatusAggregate.count(ctx, {
        namespace: `${user._id}:COMPLETED`,
      }),
      ownerTasksByStatusAggregate.count(ctx, {
        namespace: `${user._id}:SETTLED`,
      }),
      ctx.db
        .query("identityVerifications")
        .withIndex("by_user_id", (q) => q.eq("userId", user._id))
        .order("desc")
        .first(),
      resolveMediaUrl(ctx, user.avatarStorageId, user.avatarUrl),
    ]);

  const badges = computeSitterBadges(user, now);
  const effectiveStudent = getEffectiveStudentFields(user, now);
  const profile: ProfileView = {
    avatar,
    completedOrders: completedCount + settledCount,
    doneCount: user.doneCount,
    earlyBird: user.earlyBird,
    id: user._id,
    identityStatus: latestIdentity?.status ?? "UNVERIFIED",
    name: user.name,
    phoneMask: user.phoneMask,
    rating: user.rating,
    school: user.school,
    serviceRadiusKm: user.serviceRadiusKm,
    studentStatus: effectiveStudent.studentStatus,
    studentVerified: effectiveStudent.studentVerified,
    verified: user.ownerVerified,
  };

  setIfNonEmpty(profile, "identityMasked", latestIdentity?.idNumberMask.trim());
  setIfNonEmpty(profile, "intro", user.intro);
  setIfPositive(profile, "earlyBirdQuota", user.earlyBirdQuota);
  setIfPositive(profile, "earlyBirdUsed", user.earlyBirdUsed);
  setIfNonEmptyList(profile, "badges", badges);

  return profile;
};

const buildCommunitySummary = async (
  ctx: QueryCtx,
  viewerId: Id<"users">,
): Promise<OwnerHomeView["community"]> => {
  const [total, latestDocs] = await Promise.all([
    publicCommunityPostsAggregate.count(ctx, {
      namespace: "PUBLIC:APPROVED",
    }),
    ctx.db
      .query("communityPosts")
      .withIndex("by_visibility_and_moderation_status", (q) =>
        q.eq("visibility", "PUBLIC").eq("moderationStatus", "APPROVED"),
      )
      .order("desc")
      .take(2),
  ]);

  const latest = await Promise.all(
    latestDocs.map(async (post): Promise<CommunityPostView> => {
      const [author, images, hug] = await Promise.all([
        ctx.db.get("users", post.authorId),
        resolveMediaUrls(ctx, post.imageStorageIds, post.imageUrls),
        ctx.db
          .query("communityPostHugs")
          .withIndex("by_post_id_and_user_id", (q) =>
            q.eq("postId", post._id).eq("userId", viewerId),
          )
          .first(),
      ]);
      const authorAvatar =
        author !== null
          ? await resolveMediaUrl(ctx, author.avatarStorageId, author.avatarUrl)
          : "";

      const item: CommunityPostView = {
        author: {
          avatar: authorAvatar,
          id: post.authorId,
          name: author?.name ?? "",
          ownerVerified: author?.ownerVerified ?? false,
          studentVerified: author?.studentVerified ?? false,
        },
        content: post.content,
        createdAt: toIsoString(post._creationTime),
        hugCount: post.hugCount,
        huggedByMe: hug !== null,
        id: post._id,
        images,
        mine: post.authorId === viewerId,
        moderationStatus: post.moderationStatus,
        mood: post.mood,
        visibility: post.visibility,
      };

      setIfNonEmpty(item, "petId", post.petId ?? undefined);
      setIfNonEmpty(item, "petName", post.petName);
      setIfNonEmpty(item, "petBreed", post.petBreed);
      setIfNonEmpty(item, "milestoneText", post.milestoneText);

      return item;
    }),
  );

  return { latest, total };
};

const buildActiveServiceTrack = async (
  ctx: QueryCtx,
  tasks: readonly TaskView[],
  address: null | OwnerAddressView,
): Promise<OwnerHomeView["activeTrack"]> => {
  for (const task of tasks) {
    if (
      (task.status !== "IN_SERVICE" && task.status !== "PENDING_CONFIRM") ||
      task.orderId === undefined ||
      task.winner === undefined
    ) {
      continue;
    }

    const orderId = ctx.db.normalizeId("orders", task.orderId);
    const [taskDoc, sitterDoc, orderDoc, visitDocs] = await Promise.all([
      ctx.db.get("tasks", task.id),
      ctx.db.get("users", task.winner.id),
      orderId !== null ? ctx.db.get("orders", orderId) : Promise.resolve(null),
      ctx.db
        .query("taskVisits")
        .withIndex("by_task_id_and_day_index", (q) => q.eq("taskId", task.id))
        .order("desc")
        .take(MAX_VISIT_DAYS),
    ]);

    let homeLat = address?.latitude ?? 0;
    let homeLng = address?.longitude ?? 0;

    if (
      taskDoc !== null &&
      taskDoc.latitude !== null &&
      taskDoc.longitude !== null &&
      taskDoc.latitude !== 0 &&
      taskDoc.longitude !== 0
    ) {
      homeLat = taskDoc.latitude;
      homeLng = taskDoc.longitude;
    }

    let sitterLat = sitterDoc?.serviceLatitude ?? 0;
    let sitterLng = sitterDoc?.serviceLongitude ?? 0;

    const visitWithCheckIn = visitDocs.find(
      (visit) => visit.checkInLat !== 0 && visit.checkInLng !== 0,
    );

    if (visitWithCheckIn !== undefined) {
      sitterLat = visitWithCheckIn.checkInLat;
      sitterLng = visitWithCheckIn.checkInLng;
    }

    if (homeLat === 0 || homeLng === 0) {
      homeLat = DEFAULT_HOME_LAT;
      homeLng = DEFAULT_HOME_LNG;
    }

    if (sitterLat === 0 || sitterLng === 0) {
      sitterLat = homeLat + 0.0018;
      sitterLng = homeLng + 0.0021;
    }

    const distanceKm = roundKm(
      haversineDistanceKm(homeLat, homeLng, sitterLat, sitterLng),
    );
    const isPendingConfirm = task.status === "PENDING_CONFIRM";
    const track: NonNullable<OwnerHomeView["activeTrack"]> = {
      categoryLabel:
        task.serviceCategory === "WALKING" ? "上门遛狗" : "上门喂养",
      distanceKm,
      homeLatitude: homeLat,
      homeLongitude: homeLng,
      orderId: task.orderId,
      petName: task.pet.name,
      progressPercent: isPendingConfirm ? 90 : 65,
      progressStepText: isPendingConfirm
        ? "已上传现场照片凭证，等待你确认验收"
        : "宠护师已到场签到，正在按清单照护毛孩子",
      sitterAvatar: task.winner.avatar,
      sitterId: task.winner.id,
      sitterLatitude: sitterLat,
      sitterLongitude: sitterLng,
      sitterName: task.winner.name,
      status: task.status,
      statusText: isPendingConfirm ? "待你验收" : "服务进行中",
      taskId: task.id,
    };

    setIfNonEmpty(track, "petImage", task.pet.image);
    setIfIso(track, "checkedInAt", orderDoc?.checkInAt);

    return track;
  }

  return undefined;
};

export const getOwnerHomeData = async (
  ctx: QueryCtx,
  ownerId: Id<"users">,
  now: number,
): Promise<OwnerHomeView> => {
  const [user, piiKeys] = await Promise.all([
    getUserOrThrow(ctx, ownerId),
    getConfiguredPiiKeySet(),
  ]);

  const db = stream(ctx.db, schema);
  const activeTaskStream = mergedStream(
    ACTIVE_TASK_STATUSES.map((status) =>
      db
        .query("tasks")
        .withIndex("by_status_and_owner_id", (q) =>
          q.eq("status", status).eq("ownerId", ownerId),
        )
        .order("desc"),
    ),
    ["_creationTime"],
  );

  const today = getShanghaiDateString(now);
  const [profile, address, petDocs, taskDocs, community, cachedTipDocs] =
    await Promise.all([
      buildProfileView(ctx, user, now),
      loadDecryptedOwnerAddress(ctx, ownerId, piiKeys),
      ctx.db
        .query("pets")
        .withIndex("by_owner_id", (q) => q.eq("ownerId", ownerId))
        .order("asc")
        .take(100),
      activeTaskStream.take(50),
      buildCommunitySummary(ctx, ownerId),
      ctx.db
        .query("petDailyTips")
        .withIndex("by_owner_id_and_tip_date", (q) =>
          q.eq("ownerId", ownerId).eq("tipDate", today),
        )
        .take(100),
    ]);

  const [pets, taskViews] = await Promise.all([
    Promise.all(
      petDocs.map(async (pet): Promise<PetView> => {
        const image = await resolveMediaUrl(
          ctx,
          pet.imageStorageId,
          pet.imageUrl,
        );

        return {
          age: pet.age,
          breed: pet.breed,
          flags: pet.flags ?? [],
          id: pet._id,
          image,
          name: pet.name,
          note: pet.note,
          ownerId: pet.ownerId,
          species: pet.species,
        };
      }),
    ),
    Promise.all(
      taskDocs.map(
        async (task) =>
          await buildTaskView(ctx, task, ownerId, {
            detail: false,
            now,
            ownerView: true,
            piiKeys,
          }),
      ),
    ),
  ]);

  const weatherCoord =
    address !== null &&
    address.latitude !== undefined &&
    address.longitude !== undefined
      ? { latitude: address.latitude, longitude: address.longitude }
      : null;
  const fallbackTips = buildFallbackDailyPetTips(
    weatherCoord,
    pets.map((pet) => ({
      id: pet.id,
      name: pet.name,
      species: pet.species,
    })),
    now,
  );
  const cachedByPetId = new Map<string, DailyPetTipView>();

  for (const row of cachedTipDocs) {
    cachedByPetId.set(row.petId, {
      date: row.tipDate,
      humidityPct: row.humidityPct,
      petId: row.petId,
      petName: row.petName,
      species: row.species,
      tags: [...row.tags],
      temperatureC: row.temperatureC,
      tip: row.tip,
      title: row.title,
      weather: row.weather,
    });
  }

  const dailyTips: DailyPetTipView[] = fallbackTips.tips.map((item) => {
    const cached = cachedByPetId.get(item.petId);

    if (cached !== undefined) {
      return cached;
    }

    const mapped: DailyPetTipView = {
      date: item.date,
      humidityPct: item.humidityPct,
      species: item.species,
      tags: [...item.tags],
      temperatureC: item.temperatureC,
      tip: item.tip,
      title: item.title,
      weather: item.weather,
    };

    setIfNonEmpty(mapped, "petId", item.petId);
    setIfNonEmpty(mapped, "petName", item.petName);

    return mapped;
  });

  const activeTrack = await buildActiveServiceTrack(ctx, taskViews, address);
  const home: OwnerHomeView = {
    area: {
      district: "",
      enabled: true,
      name: address !== null ? (address.locationName ?? address.community) : "",
    },
    community,
    dailyTip: dailyTips[0],
    dailyTips,
    guarantees: [
      {
        description: "每位宠护师均通过实名核验，真实评分与评价公开透明",
        icon: "shield",
        title: "18+ 实名与口碑核验",
      },
      {
        description: "匹配阶段仅算距离，确认预约后才短期展示门牌",
        icon: "eye",
        title: "成交前隐藏详细门牌",
      },
      {
        description: "服务验收后结算，遇异常可一键冻结并由客服介入",
        icon: "snow",
        title: "资金托管与异常冻结",
      },
    ],
    pets,
    profile,
    steps: [
      {
        description: "5km→10km 智能匹配",
        icon: "bid",
        title: "选择宠护师",
      },
      {
        description: "设时段与照护清单",
        icon: "edit",
        title: "预约下单",
      },
      {
        description: "微信托管保障",
        icon: "pay",
        title: "资金托管",
      },
      {
        description: "实时定位与照片",
        icon: "camera",
        title: "凭证验收",
      },
    ],
    tasks: taskViews,
  };

  if (address !== null) {
    home.address = address;
  }

  if (activeTrack !== undefined) {
    home.activeTrack = activeTrack;
  }

  return home;
};

export const listOwnerTasksData = async (
  ctx: QueryCtx,
  ownerId: Id<"users">,
  filter: string,
  now: number,
): Promise<TaskView[]> => {
  await getUserOrThrow(ctx, ownerId);

  const normalizedFilter = filter.trim();
  const db = stream(ctx.db, schema);
  let taskDocs: Doc<"tasks">[];

  if (normalizedFilter === "" || normalizedFilter === "all") {
    taskDocs = await ctx.db
      .query("tasks")
      .withIndex("by_owner_id", (q) => q.eq("ownerId", ownerId))
      .order("desc")
      .take(100);
  } else {
    let statuses: readonly TaskStatus[];

    if (normalizedFilter === "bidding") {
      statuses = BIDDING_FILTER_STATUSES;
    } else if (normalizedFilter === "fulfilling") {
      statuses = FULFILLING_FILTER_STATUSES;
    } else if (normalizedFilter === "completed") {
      statuses = COMPLETED_FILTER_STATUSES;
    } else {
      throw createAppError("VALIDATION_ERROR", "订单筛选条件无效");
    }

    taskDocs = await mergedStream(
      statuses.map((status) =>
        db
          .query("tasks")
          .withIndex("by_status_and_owner_id", (q) =>
            q.eq("status", status).eq("ownerId", ownerId),
          )
          .order("desc"),
      ),
      ["_creationTime"],
    ).take(100);
  }

  const piiKeys = await getConfiguredPiiKeySet();

  return await Promise.all(
    taskDocs.map(
      async (task) =>
        await buildTaskView(ctx, task, ownerId, {
          detail: false,
          now,
          ownerView: true,
          piiKeys,
        }),
    ),
  );
};

const canViewClosedTaskAsStudent = async (
  ctx: QueryCtx,
  task: Doc<"tasks">,
  viewerId: Id<"users">,
): Promise<boolean> => {
  if (task.ownerId === viewerId) {
    return true;
  }

  const existingBid = await ctx.db
    .query("bids")
    .withIndex("by_task_id_and_student_id", (q) =>
      q.eq("taskId", task._id).eq("studentId", viewerId),
    )
    .first();

  if (existingBid !== null) {
    return true;
  }

  if (task.orderId === null) {
    return false;
  }

  const order = await ctx.db.get("orders", task.orderId);

  return (
    order !== null && order.taskId === task._id && order.studentId === viewerId
  );
};

export const getTaskData = async (
  ctx: QueryCtx,
  rawTaskId: string,
  viewerId: Id<"users">,
  role: "owner" | "student",
  now: number,
): Promise<TaskView> => {
  const [task, piiKeys] = await Promise.all([
    getTaskByRawIdOrThrow(ctx, rawTaskId),
    getConfiguredPiiKeySet(),
  ]);

  if (role === "owner") {
    if (task.ownerId !== viewerId) {
      throw createAppError("FORBIDDEN", "无权查看该任务");
    }

    return await buildTaskView(ctx, task, viewerId, {
      detail: true,
      now,
      ownerView: true,
      piiKeys,
    });
  }

  const viewer = await getUserOrThrow(ctx, viewerId);

  if (task.status === "BIDDING") {
    const existingBid = await ctx.db
      .query("bids")
      .withIndex("by_task_id_and_student_id", (q) =>
        q.eq("taskId", task._id).eq("studentId", viewerId),
      )
      .first();
    const hasLiveBid =
      existingBid !== null &&
      (existingBid.status === "ACTIVE" || existingBid.status === "WON");

    if (!hasLiveBid) {
      const studentLat = viewer.serviceLatitude ?? 0;
      const studentLng = viewer.serviceLongitude ?? 0;

      if (!isValidCoord(studentLat, studentLng)) {
        throw createAppError(
          "LOCATION_REQUIRED",
          "请先开启定位，系统只会展示 5 公里内的任务",
        );
      }

      const taskLat = task.latitude ?? 0;
      const taskLng = task.longitude ?? 0;
      const radius = effectiveServiceRadiusKm(viewer);

      if (
        !isValidCoord(taskLat, taskLng) ||
        haversineDistanceKm(studentLat, studentLng, taskLat, taskLng) > radius
      ) {
        throw createAppError(
          "FORBIDDEN",
          "任务距离超过接单范围，仅可查看 5 公里内任务",
        );
      }
    }
  } else {
    const allowed = await canViewClosedTaskAsStudent(ctx, task, viewerId);

    if (!allowed) {
      throw createAppError("FORBIDDEN", "无权查看该任务");
    }
  }

  const view = await buildTaskView(ctx, task, viewerId, {
    detail: true,
    now,
    ownerView: false,
    piiKeys,
  });

  if (
    task.latitude !== null &&
    task.longitude !== null &&
    viewer.serviceLatitude !== null &&
    viewer.serviceLongitude !== null &&
    isValidCoord(task.latitude, task.longitude) &&
    isValidCoord(viewer.serviceLatitude, viewer.serviceLongitude)
  ) {
    view.distanceKm = roundKm(
      haversineDistanceKm(
        viewer.serviceLatitude,
        viewer.serviceLongitude,
        task.latitude,
        task.longitude,
      ),
    );
  }

  return sanitizeTaskViewForSitter(view);
};

export const getOrderData = async (
  ctx: QueryCtx,
  rawOrderId: string,
  viewerId: Id<"users">,
  role: "owner" | "student",
  now: number,
): Promise<TaskView> => {
  const [order, piiKeys] = await Promise.all([
    getOrderByRawIdOrThrow(ctx, rawOrderId),
    getConfiguredPiiKeySet(),
  ]);
  const task = await ctx.db.get("tasks", order.taskId);

  if (task === null) {
    throw createAppError("NOT_FOUND", "任务不存在");
  }

  if (role === "owner") {
    if (task.ownerId !== viewerId || order.ownerId !== viewerId) {
      throw createAppError("FORBIDDEN", "无权查看该订单");
    }

    return await buildTaskView(ctx, task, viewerId, {
      detail: true,
      now,
      ownerView: true,
      piiKeys,
      viewOrderId: order._id,
    });
  }

  if (order.studentId !== viewerId) {
    throw createAppError("FORBIDDEN", "无权查看该订单");
  }

  const view = await buildTaskView(ctx, task, viewerId, {
    detail: true,
    now,
    ownerView: false,
    piiKeys,
    viewOrderId: order._id,
  });

  return sanitizeTaskViewForSitter(view);
};

export const listAvailableTasksData = async (
  ctx: QueryCtx,
  studentId: Id<"users">,
  now: number,
): Promise<TaskView[]> => {
  const [student, piiKeys] = await Promise.all([
    getUserOrThrow(ctx, studentId),
    getConfiguredPiiKeySet(),
  ]);
  const studentLat = student.serviceLatitude ?? 0;
  const studentLng = student.serviceLongitude ?? 0;

  if (!isValidCoord(studentLat, studentLng)) {
    throw createAppError(
      "LOCATION_REQUIRED",
      "请先开启定位，系统只会展示 5 公里内的任务",
    );
  }

  const radius = effectiveServiceRadiusKm(student);
  const acceptedCategories = effectiveAcceptedCategories(student);
  const maxDogWeight = effectiveMaxDogWeight(student);
  const candidates = await ctx.db
    .query("tasks")
    .withIndex("by_status_and_bid_deadline_at", (q) =>
      q.eq("status", "BIDDING").gt("bidDeadlineAt", now),
    )
    .take(200);

  const matched: { distanceKm: number; task: Doc<"tasks"> }[] = [];

  for (const task of candidates) {
    if (task.ownerId === studentId) {
      continue;
    }

    if (
      task.mode === "direct" &&
      task.targetSitterId !== null &&
      task.targetSitterId !== undefined &&
      task.targetSitterId !== studentId
    ) {
      continue;
    }

    if (!acceptedCategories.includes(task.serviceCategory)) {
      continue;
    }

    if (
      task.serviceCategory === "WALKING" &&
      (task.dogWeightKg ?? 0) > maxDogWeight
    ) {
      continue;
    }

    const taskLat = task.latitude ?? 0;
    const taskLng = task.longitude ?? 0;

    if (!isValidCoord(taskLat, taskLng)) {
      continue;
    }

    const distance = haversineDistanceKm(
      studentLat,
      studentLng,
      taskLat,
      taskLng,
    );

    if (distance > radius) {
      continue;
    }

    matched.push({ distanceKm: roundKm(distance), task });
  }

  matched.sort((left, right) => {
    if (left.distanceKm !== right.distanceKm) {
      return left.distanceKm - right.distanceKm;
    }

    if (left.task.startAt !== right.task.startAt) {
      return left.task.startAt - right.task.startAt;
    }

    return right.task._creationTime - left.task._creationTime;
  });

  return await Promise.all(
    matched.map(async ({ distanceKm, task }) => {
      const view = await buildTaskView(ctx, task, studentId, {
        detail: false,
        now,
        ownerView: false,
        piiKeys,
      });

      view.distanceKm = distanceKm;

      return sanitizeTaskViewForSitter(view);
    }),
  );
};

export const listStudentTasksData = async (
  ctx: QueryCtx,
  studentId: Id<"users">,
  now: number,
): Promise<TaskView[]> => {
  await getUserOrThrow(ctx, studentId);

  const seenTaskIds = new Set<Id<"tasks">>();
  const taskIds: Id<"tasks">[] = [];

  for await (const bid of ctx.db
    .query("bids")
    .withIndex("by_student_id", (q) => q.eq("studentId", studentId))) {
    if (!seenTaskIds.has(bid.taskId)) {
      seenTaskIds.add(bid.taskId);
      taskIds.push(bid.taskId);
    }
  }

  const [loadedTasks, piiKeys] = await Promise.all([
    Promise.all(
      taskIds.map(async (taskId) => await ctx.db.get("tasks", taskId)),
    ),
    getConfiguredPiiKeySet(),
  ]);

  const tasks = loadedTasks
    .filter((task): task is Doc<"tasks"> => task !== null)
    .toSorted((left, right) => left.startAt - right.startAt);

  return await Promise.all(
    tasks.map(async (task) => {
      const view = await buildTaskView(ctx, task, studentId, {
        detail: true,
        now,
        ownerView: false,
        piiKeys,
      });

      return sanitizeTaskViewForSitter(view);
    }),
  );
};

export const listOrderMessagesData = async (
  ctx: QueryCtx,
  rawOrderId: string,
  viewerId: Id<"users">,
  limit: number,
): Promise<OrderMessageView[]> => {
  const effectiveLimit =
    limit <= 0 || limit > MAX_ORDER_MESSAGES_LIMIT ? 100 : limit;
  const order = await getOrderByRawIdOrThrow(ctx, rawOrderId);

  if (viewerId !== order.ownerId && viewerId !== order.studentId) {
    throw createAppError("FORBIDDEN", "无权查看该订单消息");
  }

  const [messages, owner, student] = await Promise.all([
    ctx.db
      .query("orderMessages")
      .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
      .order("asc")
      .take(effectiveLimit),
    ctx.db.get("users", order.ownerId),
    ctx.db.get("users", order.studentId),
  ]);

  const nameByUserId = new Map<Id<"users">, string>([
    [order.ownerId, owner?.name ?? ""],
    [order.studentId, student?.name ?? ""],
  ]);

  return await Promise.all(
    messages.map(async (msg): Promise<OrderMessageView> => {
      const image = await resolveMediaUrl(
        ctx,
        msg.imageStorageId,
        msg.imageUrl,
      );
      const item: OrderMessageView = {
        content: msg.content,
        createdAt: toIsoString(msg._creationTime),
        id: msg._id,
        orderId: msg.orderId,
        senderId: msg.senderId,
        senderName: nameByUserId.get(msg.senderId) ?? "",
        senderRole: msg.senderRole,
        taskId: msg.taskId,
      };

      setIfNonEmpty(item, "image", image);

      return item;
    }),
  );
};

export const getOrderAgreementData = async (
  ctx: QueryCtx,
  rawOrderId: string,
  viewerId: Id<"users">,
): Promise<OrderAgreementSnapshotView> => {
  const order = await getOrderByRawIdOrThrow(ctx, rawOrderId);

  if (viewerId !== order.ownerId && viewerId !== order.studentId) {
    throw createAppError("FORBIDDEN", "无权查看该订单协议");
  }

  const snapshot = await ctx.db
    .query("orderAgreementSnapshots")
    .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
    .first();

  if (snapshot === null) {
    throw createAppError("CONFLICT", "订单缺少协议签署快照");
  }

  const formatAcceptance = (
    acceptance: Doc<"orderAgreementSnapshots">["ownerAcceptance"],
  ) => {
    const view: Infer<typeof agreementAcceptanceViewValidator> = {
      acceptedAt: toIsoString(acceptance.acceptedAt),
      contentHash: acceptance.contentHash,
      id: acceptance.id,
      requiredItems: [...acceptance.requiredItems],
      role: acceptance.role,
      userId: acceptance.userId,
    };

    setIfNonEmpty(view, "clientIp", acceptance.clientIp);
    setIfNonEmpty(view, "userAgent", acceptance.userAgent);

    return view;
  };

  return {
    content: snapshot.content,
    contentHash: snapshot.contentHash,
    owner: formatAcceptance(snapshot.ownerAcceptance),
    sitter: formatAcceptance(snapshot.sitterAcceptance),
    title: snapshot.title,
    version: snapshot.agreementVersion,
  };
};

const upsertAgreementAcceptanceTx = async (
  ctx: MutationCtx,
  params: {
    accepted: readonly string[];
    bidId: Id<"bids"> | null;
    clientIp: string;
    now: number;
    role: "OWNER" | "SITTER";
    taskId: Id<"tasks">;
    userAgent: string;
    userId: Id<"users">;
    version: string;
  },
): Promise<void> => {
  validateAgreementAcceptance(params.role, params.version, params.accepted);

  const definition = await getCurrentAgreement(params.role);

  if (definition === null) {
    throw createAppError("VALIDATION_ERROR", "协议角色无效");
  }

  const requiredItems = normalizeAgreementItems(params.role, params.accepted);
  const existing = await ctx.db
    .query("agreementAcceptances")
    .withIndex("by_task_id_and_role_and_user_id", (q) =>
      q
        .eq("taskId", params.taskId)
        .eq("role", params.role)
        .eq("userId", params.userId),
    )
    .first();

  const recordFields = {
    acceptedAt: params.now,
    agreementVersion: definition.version,
    bidId: params.bidId,
    clientIp: truncateChars(params.clientIp.trim(), MAX_CLIENT_IP_CHARS),
    contentHash: definition.contentHash,
    requiredItems,
    userAgent: truncateChars(params.userAgent.trim(), MAX_USER_AGENT_CHARS),
  };

  if (existing !== null) {
    await ctx.db.patch("agreementAcceptances", existing._id, recordFields);

    return;
  }

  await ctx.db.insert("agreementAcceptances", {
    ...recordFields,
    orderId: null,
    role: params.role,
    taskId: params.taskId,
    userId: params.userId,
  });
};

export const publishTaskTx = async (
  ctx: MutationCtx,
  params: {
    addressDetail?: string;
    agreementAccepted: boolean;
    agreementItems: readonly string[];
    agreementVersion: string;
    bidDurationMinutes?: number;
    budgetFen: number;
    clientIp: string;
    community?: string;
    dogWeightKg?: number;
    latitude: number;
    locationName?: string;
    longitude: number;
    mode: string;
    note?: string;
    now: number;
    ownerId: Id<"users">;
    petId?: string;
    petIds?: readonly string[];
    safetyConfirmed: boolean;
    serviceCategory?: string;
    serviceDate: string;
    serviceDateText?: string;
    services: readonly string[];
    targetSitterId?: string;
    timeWindow: string;
    userAgent: string;
    visitDays?: number;
    walkDurationMinutes?: number;
  },
): Promise<TaskView> => {
  const owner = await getUserOrThrow(ctx, params.ownerId);

  if (!owner.ownerVerified) {
    throw createAppError("FORBIDDEN", "请先完成 18+ 实名认证后再发布任务");
  }

  const normalizedCategory = normalizeServiceCategory(params.serviceCategory);

  if (!isServiceCategory(normalizedCategory)) {
    throw createAppError(
      "VALIDATION_ERROR",
      `不支持的服务品类：${params.serviceCategory ?? ""}`,
    );
  }

  const rawPetIds = nonEmptyStrings(params.petIds);

  if (rawPetIds.length === 0) {
    const trimmedSingle = normalizeTrimmed(params.petId);

    if (trimmedSingle.length > 0) {
      rawPetIds.push(trimmedSingle);
    }
  }

  const uniqueRawPetIds = [...new Set(rawPetIds)];

  const [firstRawPetId, ...restRawPetIds] = uniqueRawPetIds;

  if (firstRawPetId === undefined) {
    throw createAppError("VALIDATION_ERROR", "请选择有效的宠物");
  }

  if (uniqueRawPetIds.length > MAX_PETS_PER_TASK) {
    throw createAppError(
      "VALIDATION_ERROR",
      "单次任务最多选择 3 只宠物，超出请联系客服",
    );
  }

  const loadOwnedPet = async (
    rawPetId: string,
  ): Promise<{ doc: Doc<"pets">; snapshot: StoredPetSnapshot }> => {
    const normalizedPetId = ctx.db.normalizeId("pets", rawPetId);

    if (normalizedPetId === null) {
      throw createAppError("VALIDATION_ERROR", "请选择有效的宠物");
    }

    const petDoc = await ctx.db.get("pets", normalizedPetId);

    if (petDoc === null || petDoc.ownerId !== params.ownerId) {
      throw createAppError("VALIDATION_ERROR", "请选择有效的宠物");
    }

    return {
      doc: petDoc,
      snapshot: {
        age: petDoc.age,
        breed: petDoc.breed,
        flags: [...(petDoc.flags ?? [])],
        id: petDoc._id,
        imageStorageId: petDoc.imageStorageId ?? null,
        imageUrl: petDoc.imageUrl ?? "",
        name: petDoc.name,
        note: petDoc.note,
        species: petDoc.species,
      },
    };
  };

  const firstPet = await loadOwnedPet(firstRawPetId);
  const restPets = await Promise.all(
    restRawPetIds.map(async (rawPetId) => await loadOwnedPet(rawPetId)),
  );
  const loadedPets = [firstPet, ...restPets];
  const petIds = loadedPets.map((item) => item.doc._id);
  const petSnapshots = loadedPets.map((item) => item.snapshot);
  const hasDog = loadedPets.some((item) => item.doc.species === "狗");
  const primaryPet = firstPet.snapshot;

  let dogWeightKg: null | number = null;
  let walkDurationMin: null | number = null;

  if (normalizedCategory === "WALKING") {
    if (!hasDog) {
      throw createAppError(
        "VALIDATION_ERROR",
        "上门遛狗服务需选择狗狗宠物档案",
      );
    }

    const weight = params.dogWeightKg ?? 0;

    if (weight < 0 || weight > MAX_WALK_DOG_WEIGHT_KG) {
      throw createAppError(
        "VALIDATION_ERROR",
        "首期上门遛狗仅支持 15kg 及以下温顺中小型犬",
      );
    }

    const duration =
      params.walkDurationMinutes === undefined ||
      params.walkDurationMinutes === 0
        ? 30
        : params.walkDurationMinutes;

    if (duration !== 30 && duration !== 45 && duration !== 60) {
      throw createAppError(
        "VALIDATION_ERROR",
        "遛狗时长仅支持 30 / 45 / 60 分钟",
      );
    }

    dogWeightKg = weight;
    walkDurationMin = duration;
  }

  const services = nonEmptyStrings(params.services);

  if (services.length === 0) {
    throw createAppError("VALIDATION_ERROR", "请至少选择一项服务");
  }

  const allowedServices: readonly string[] =
    normalizedCategory === "WALKING"
      ? WALKING_SERVICE_TYPES
      : FEEDING_SERVICE_TYPES;

  for (const service of services) {
    if (!allowedServices.includes(service)) {
      throw createAppError(
        "VALIDATION_ERROR",
        `包含不支持的服务项目：${service}`,
      );
    }
  }

  if (!TIME_WINDOW_SET.has(params.timeWindow)) {
    throw createAppError("VALIDATION_ERROR", "请选择有效的服务时段");
  }

  if (!isTaskMode(params.mode)) {
    throw createAppError(
      "VALIDATION_ERROR",
      "请选择竞价、一口价或指定直约模式",
    );
  }

  const visitDays =
    params.visitDays === undefined || params.visitDays === 0
      ? 1
      : params.visitDays;

  if (
    !Number.isInteger(visitDays) ||
    visitDays < 1 ||
    visitDays > MAX_VISIT_DAYS
  ) {
    throw createAppError("VALIDATION_ERROR", "连续预约天数需在 1–7 天之间");
  }

  let targetSitterId: Id<"users"> | null = null;
  const trimmedTargetSitter = normalizeTrimmed(params.targetSitterId);

  if (params.mode === "direct") {
    if (trimmedTargetSitter.length === 0) {
      throw createAppError("VALIDATION_ERROR", "指定直约模式必须选择宠护师");
    }

    if (trimmedTargetSitter === params.ownerId) {
      throw createAppError("VALIDATION_ERROR", "不能指定自己作为宠护师");
    }

    const normalizedTarget = ctx.db.normalizeId("users", trimmedTargetSitter);

    if (normalizedTarget === null) {
      throw createAppError("VALIDATION_ERROR", "指定的宠护师不存在");
    }

    const sitter = await ctx.db.get("users", normalizedTarget);

    if (sitter === null) {
      throw createAppError("VALIDATION_ERROR", "指定的宠护师不存在");
    }

    if (!sitter.ownerVerified) {
      throw createAppError("CONFLICT", "该宠护师尚未完成实名认证");
    }

    if (!effectiveAcceptedCategories(sitter).includes(normalizedCategory)) {
      throw createAppError("CONFLICT", "该宠护师暂未开启该服务品类");
    }

    targetSitterId = sitter._id;
  }

  if (
    !Number.isInteger(params.budgetFen) ||
    params.budgetFen < BUDGET_MIN_FEN ||
    params.budgetFen > BUDGET_MAX_FEN
  ) {
    throw createAppError(
      "VALIDATION_ERROR",
      `预算需在 ¥${String(BUDGET_MIN_FEN / 100)}–¥${String(BUDGET_MAX_FEN / 100)} 之间`,
    );
  }

  if (!params.safetyConfirmed || !params.agreementAccepted) {
    throw createAppError(
      "VALIDATION_ERROR",
      "请确认宠物安全情况并同意服务协议",
    );
  }

  validateAgreementAcceptance(
    AGREEMENT_ROLE_OWNER,
    params.agreementVersion,
    params.agreementItems,
  );

  const community =
    normalizeTrimmed(params.community) || DEFAULT_SERVICE_AREAS[0];

  if (!DEFAULT_SERVICE_AREA_SET.has(community)) {
    throw createAppError("VALIDATION_ERROR", "当前地址不在开放服务区");
  }

  if (!isValidCoord(params.latitude, params.longitude)) {
    throw createAppError("VALIDATION_ERROR", "请在地图中选择服务地址位置");
  }

  const locationName = normalizeTrimmed(params.locationName) || community;

  if (charLength(locationName) > MAX_ADDRESS_CHARS) {
    throw createAppError("VALIDATION_ERROR", "地址位置名称不能超过 120 字");
  }

  const piiKeys = await getConfiguredPiiKeySet();
  let addressDetail = normalizeTrimmed(params.addressDetail);

  if (addressDetail.length === 0) {
    const saved = await loadDecryptedOwnerAddress(ctx, params.ownerId, piiKeys);

    if (saved !== null) {
      addressDetail = saved.detail.trim();
    }
  }

  if (
    addressDetail.length === 0 ||
    charLength(addressDetail) > MAX_ADDRESS_CHARS
  ) {
    throw createAppError("VALIDATION_ERROR", "请填写有效门牌地址，最多 120 字");
  }

  const startDateMs = parseShanghaiDateStartMs(params.serviceDate);

  if (startDateMs === null) {
    throw createAppError("VALIDATION_ERROR", "服务日期格式不正确");
  }

  const startAt = parseShanghaiDateTimeMs(
    params.serviceDate,
    params.timeWindow,
  );

  if (startAt === null) {
    throw createAppError("VALIDATION_ERROR", "服务时段格式不正确");
  }

  if (
    startAt < params.now + MIN_ADVANCE_HOURS * HOUR_MS ||
    startAt > params.now + MAX_ADVANCE_DAYS * DAY_MS
  ) {
    throw createAppError(
      "VALIDATION_ERROR",
      "预约需至少提前 6 小时，且在 14 天内",
    );
  }

  const bidDurationMin =
    params.bidDurationMinutes === undefined || params.bidDurationMinutes === 0
      ? 60
      : params.bidDurationMinutes;

  if (!ALLOWED_BID_DURATIONS.has(bidDurationMin)) {
    throw createAppError("VALIDATION_ERROR", "竞价时长无效");
  }

  const bidDeadlineAt = params.now + bidDurationMin * MINUTE_MS;

  if (bidDeadlineAt >= startAt) {
    throw createAppError(
      "VALIDATION_ERROR",
      "竞价截止时间必须早于服务开始时间",
    );
  }

  const dateOption = formatShanghaiDateOption(startDateMs);
  const serviceDateText =
    normalizeTrimmed(params.serviceDateText) ||
    `${dateOption.label} ${dateOption.weekday}`;
  const note = normalizeTrimmed(params.note) || "请按清单完成照护并拍照反馈。";

  if (charLength(note) > MAX_NOTE_CHARS) {
    throw createAppError("VALIDATION_ERROR", "备注不能超过 300 字");
  }

  const [
    encryptedTaskLocation,
    encryptedTaskAddress,
    encryptedOwnerDetail,
    encryptedOwnerLocation,
  ] = await Promise.all([
    encryptField(PII_SCOPE_TASK_LOCATION, locationName, piiKeys),
    encryptField(PII_SCOPE_TASK_ADDRESS, addressDetail, piiKeys),
    encryptField(PII_SCOPE_ADDRESS_DETAIL, addressDetail, piiKeys),
    encryptField(PII_SCOPE_ADDRESS_NAME, locationName, piiKeys),
  ]);

  const taskId = await ctx.db.insert("tasks", {
    addressDetail: encryptedTaskAddress,
    addressMasked: `${community} · 门牌成交后可见`,
    bidDeadlineAt,
    budgetFen: params.budgetFen,
    checklist: [...services],
    community,
    dogWeightKg,
    latitude: params.latitude,
    locationName: encryptedTaskLocation,
    longitude: params.longitude,
    mode: params.mode,
    note,
    orderId: null,
    ownerId: params.ownerId,
    payDeadlineAt: null,
    petId: primaryPet.id,
    petIds,
    petSnapshot: primaryPet.name,
    petSnapshotObj: primaryPet,
    petsSnapshot: petSnapshots,
    photoStorageIds: [],
    photoUrls: [],
    priceFen: 0,
    rated: false,
    serviceCategory: normalizedCategory,
    serviceDate: params.serviceDate.trim(),
    serviceDateText,
    services,
    startAt,
    status: "BIDDING",
    targetSitterId,
    timeWindow: params.timeWindow,
    version: 1,
    visitDays,
    walkDurationMin,
    winnerBidId: null,
  });

  for (let day = 1; day <= visitDays; day += 1) {
    await ctx.db.insert("taskVisits", {
      arriveDistanceM: 0,
      arrivePhotoStorageId: null,
      arrivePhotoUrl: "",
      checkInAt: null,
      checkInLat: 0,
      checkInLng: 0,
      checklistDone: [],
      completedAt: null,
      dayIndex: day,
      durationSeconds: 0,
      leaveDistanceM: 0,
      leaveLat: 0,
      leaveLng: 0,
      leavePhotoStorageId: null,
      leavePhotoUrl: "",
      notes: "",
      orderId: null,
      photoStorageIds: [],
      photoUrls: [],
      status: "PENDING",
      taskId,
      timeWindow: params.timeWindow,
      visitDate: getShanghaiDateString(startDateMs + (day - 1) * DAY_MS),
    });
  }

  const existingAddress = await ctx.db
    .query("ownerAddresses")
    .withIndex("by_owner_id", (q) => q.eq("ownerId", params.ownerId))
    .first();

  if (existingAddress !== null) {
    await ctx.db.patch("ownerAddresses", existingAddress._id, {
      community,
      detail: encryptedOwnerDetail,
      latitude: params.latitude,
      locationName: encryptedOwnerLocation,
      longitude: params.longitude,
      updatedAt: params.now,
    });
  } else {
    await ctx.db.insert("ownerAddresses", {
      community,
      detail: encryptedOwnerDetail,
      latitude: params.latitude,
      locationName: encryptedOwnerLocation,
      longitude: params.longitude,
      ownerId: params.ownerId,
      updatedAt: params.now,
    });
  }

  await upsertAgreementAcceptanceTx(ctx, {
    accepted: params.agreementItems,
    bidId: null,
    clientIp: params.clientIp,
    now: params.now,
    role: AGREEMENT_ROLE_OWNER,
    taskId,
    userAgent: params.userAgent,
    userId: params.ownerId,
    version: params.agreementVersion,
  });

  const createdTask = await ctx.db.get("tasks", taskId);

  if (createdTask === null) {
    throw createAppError("INTERNAL_ERROR", "创建任务失败");
  }

  return await buildTaskView(ctx, createdTask, params.ownerId, {
    detail: true,
    now: params.now,
    ownerView: true,
    piiKeys,
  });
};

export const submitBidTx = async (
  ctx: MutationCtx,
  params: {
    agreementAccepted: boolean;
    agreementItems: readonly string[];
    agreementVersion: string;
    clientIp: string;
    message?: string;
    now: number;
    priceFen?: number;
    studentId: Id<"users">;
    taskId: string;
    userAgent: string;
  },
): Promise<TaskView> => {
  if (!params.agreementAccepted) {
    throw createAppError(
      "VALIDATION_ERROR",
      "请逐项阅读并同意当前版本的服务协议",
    );
  }

  validateAgreementAcceptance(
    AGREEMENT_ROLE_SITTER,
    params.agreementVersion,
    params.agreementItems,
  );

  const [student, task, piiKeys] = await Promise.all([
    getUserOrThrow(ctx, params.studentId),
    getTaskByRawIdOrThrow(ctx, params.taskId),
    getConfiguredPiiKeySet(),
  ]);

  if (!student.ownerVerified) {
    throw createAppError("FORBIDDEN", "请先完成 18+ 实名认证后再接单报价");
  }

  if (task.ownerId === params.studentId) {
    throw createAppError("FORBIDDEN", "不能给自己的任务报价");
  }

  if (task.status !== "BIDDING") {
    throw createAppError("CONFLICT", "任务已停止竞价");
  }

  if (params.now >= task.bidDeadlineAt) {
    throw createAppError("CONFLICT", "报价已截止");
  }

  if (
    task.mode === "direct" &&
    task.targetSitterId !== null &&
    task.targetSitterId !== undefined &&
    task.targetSitterId !== params.studentId
  ) {
    throw createAppError(
      "FORBIDDEN",
      "该任务为熟人指定直约单，仅被指定宠护师可响应",
    );
  }

  if (!effectiveAcceptedCategories(student).includes(task.serviceCategory)) {
    throw createAppError("FORBIDDEN", "你的服务偏好未开启该品类");
  }

  if (
    task.serviceCategory === "WALKING" &&
    (task.dogWeightKg ?? 0) > effectiveMaxDogWeight(student)
  ) {
    throw createAppError("FORBIDDEN", "狗狗体重超出你设置的可接上限");
  }

  const studentLat = student.serviceLatitude ?? 0;
  const studentLng = student.serviceLongitude ?? 0;

  if (!isValidCoord(studentLat, studentLng)) {
    throw createAppError("LOCATION_REQUIRED", "请先开启定位后再报价");
  }

  const taskLat = task.latitude ?? 0;
  const taskLng = task.longitude ?? 0;

  if (!isValidCoord(taskLat, taskLng)) {
    throw createAppError("CONFLICT", "该任务缺少有效服务位置，无法报价");
  }

  const radius = effectiveServiceRadiusKm(student);

  if (haversineDistanceKm(studentLat, studentLng, taskLat, taskLng) > radius) {
    throw createAppError(
      "FORBIDDEN",
      "任务距离超过接单范围，仅可承接 5 公里内任务",
    );
  }

  let priceFen = params.priceFen ?? 0;

  if (task.mode === "fixed") {
    if (priceFen === 0) {
      priceFen = task.budgetFen;
    }

    if (priceFen !== task.budgetFen) {
      throw createAppError("VALIDATION_ERROR", "一口价任务需按固定价格响应");
    }
  }

  if (!Number.isInteger(priceFen) || priceFen < MIN_BID_FEN) {
    throw createAppError("VALIDATION_ERROR", "报价不能低于 ¥20 底价");
  }

  if (priceFen > task.budgetFen) {
    throw createAppError("VALIDATION_ERROR", "报价不能超过主人预算");
  }

  const message = normalizeTrimmed(params.message);

  if (charLength(message) > MAX_BID_MESSAGE_CHARS) {
    throw createAppError("VALIDATION_ERROR", "报价说明不能超过 200 字");
  }

  const slots = computeReservationSlots(
    task.startAt,
    task.timeWindow,
    task.visitDays,
  );

  for (const slotAt of slots) {
    const conflict = await ctx.db
      .query("studentSlots")
      .withIndex("by_student_id_and_slot_at", (q) =>
        q.eq("studentId", params.studentId).eq("slotAt", slotAt),
      )
      .first();

    if (conflict !== null) {
      throw createAppError("CONFLICT", "预约时段内已有冲突订单，暂不能报价");
    }
  }

  const existingBid = await ctx.db
    .query("bids")
    .withIndex("by_task_id_and_student_id", (q) =>
      q.eq("taskId", task._id).eq("studentId", params.studentId),
    )
    .first();

  let bidId: Id<"bids">;

  if (existingBid !== null) {
    if (existingBid.status !== "ACTIVE") {
      throw createAppError("CONFLICT", "你已经提交过报价，请刷新后修改");
    }

    if (existingBid.revision >= MAX_BID_REVISIONS) {
      throw createAppError("CONFLICT", "报价最多修改 2 次");
    }

    bidId = existingBid._id;
    await ctx.db.patch("bids", existingBid._id, {
      message,
      priceFen,
      revision: existingBid.revision + 1,
      updatedAt: params.now,
    });
  } else {
    bidId = await ctx.db.insert("bids", {
      message,
      priceFen,
      revision: 0,
      status: "ACTIVE",
      studentId: params.studentId,
      taskId: task._id,
      updatedAt: params.now,
    });
  }

  const nextVersion = (task.version ?? 1) + 1;

  await ctx.db.patch("tasks", task._id, { version: nextVersion });

  await upsertAgreementAcceptanceTx(ctx, {
    accepted: params.agreementItems,
    bidId,
    clientIp: params.clientIp,
    now: params.now,
    role: AGREEMENT_ROLE_SITTER,
    taskId: task._id,
    userAgent: params.userAgent,
    userId: params.studentId,
    version: params.agreementVersion,
  });

  const view = await buildTaskView(
    ctx,
    { ...task, version: nextVersion },
    params.studentId,
    {
      detail: true,
      now: params.now,
      ownerView: false,
      piiKeys,
    },
  );

  return sanitizeTaskViewForSitter(view);
};

export const awardTaskTx = async (
  ctx: MutationCtx,
  params: {
    bidId: string;
    now: number;
    ownerId: Id<"users">;
    taskId: string;
  },
): Promise<TaskView> => {
  const [task, piiKeys] = await Promise.all([
    getTaskByRawIdOrThrow(ctx, params.taskId),
    getConfiguredPiiKeySet(),
  ]);

  if (task.ownerId !== params.ownerId) {
    throw createAppError("FORBIDDEN", "无权操作该任务");
  }

  if (task.status !== "BIDDING") {
    throw createAppError("CONFLICT", "任务已被选定或已停止竞价");
  }

  if (params.now >= task.bidDeadlineAt) {
    throw createAppError("CONFLICT", "报价已截止");
  }

  const normalizedBidId = ctx.db.normalizeId("bids", params.bidId.trim());

  if (normalizedBidId === null) {
    throw createAppError("CONFLICT", "报价已失效，请刷新后重试");
  }

  const bid = await ctx.db.get("bids", normalizedBidId);

  if (bid === null || bid.taskId !== task._id || bid.status !== "ACTIVE") {
    throw createAppError("CONFLICT", "报价已失效，请刷新后重试");
  }

  const sitter = await ctx.db.get("users", bid.studentId);

  if (
    sitter === null ||
    !sitter.ownerVerified ||
    sitter.accountStatus === "DISABLED"
  ) {
    throw createAppError("CONFLICT", "该宠护师实名或账号状态异常");
  }

  const [ownerDef, sitterDef, ownerAcceptance, sitterAcceptance] =
    await Promise.all([
      getCurrentAgreement(AGREEMENT_ROLE_OWNER),
      getCurrentAgreement(AGREEMENT_ROLE_SITTER),
      ctx.db
        .query("agreementAcceptances")
        .withIndex("by_task_id_and_role_and_user_id", (q) =>
          q
            .eq("taskId", task._id)
            .eq("role", AGREEMENT_ROLE_OWNER)
            .eq("userId", params.ownerId),
        )
        .first(),
      ctx.db
        .query("agreementAcceptances")
        .withIndex("by_task_id_and_role_and_user_id", (q) =>
          q
            .eq("taskId", task._id)
            .eq("role", AGREEMENT_ROLE_SITTER)
            .eq("userId", bid.studentId),
        )
        .first(),
    ]);

  if (
    ownerDef === null ||
    sitterDef === null ||
    ownerAcceptance === null ||
    sitterAcceptance === null ||
    ownerAcceptance.agreementVersion !== ownerDef.version ||
    ownerAcceptance.contentHash !== ownerDef.contentHash ||
    sitterAcceptance.agreementVersion !== sitterDef.version ||
    sitterAcceptance.contentHash !== sitterDef.contentHash
  ) {
    throw createAppError(
      "CONFLICT",
      "双方尚未确认当前版本的服务协议，不能成交",
    );
  }

  for await (const existingOrder of ctx.db
    .query("orders")
    .withIndex("by_task_id", (q) => q.eq("taskId", task._id))) {
    if (ACTIVE_ORDER_STATUSES.has(existingOrder.status)) {
      throw createAppError("CONFLICT", "任务已经成交，请刷新");
    }
  }

  const slots = computeReservationSlots(
    task.startAt,
    task.timeWindow,
    task.visitDays,
  );

  for (const slotAt of slots) {
    const slotConflict = await ctx.db
      .query("studentSlots")
      .withIndex("by_student_id_and_slot_at", (q) =>
        q.eq("studentId", bid.studentId).eq("slotAt", slotAt),
      )
      .first();

    if (slotConflict !== null) {
      throw createAppError("CONFLICT", "该宠护师在预约时段内已有其他有效订单");
    }
  }

  const pricing = await computeOrderPricing(ctx, {
    baseAmountFen: bid.priceFen,
    ownerId: params.ownerId,
    serviceCategory: task.serviceCategory,
    sitterId: bid.studentId,
  });

  const payDeadlineAt = params.now + PAYMENT_TIMEOUT_MS;
  const orderId = await ctx.db.insert("orders", {
    amountFen: pricing.ownerPayFen,
    autoConfirmAt: null,
    baseAmountFen: pricing.baseAmountFen,
    bidId: bid._id,
    checkInAt: null,
    community: task.community,
    completedAt: null,
    confirmedAt: null,
    feeFen: pricing.platformRevenueFen,
    ownerFeeFen: pricing.ownerFeeFen,
    ownerId: params.ownerId,
    paidAt: null,
    paymentKey: "",
    petId: task.petId,
    pricingSnapshot: pricing,
    ratingStars: null,
    serviceCategory: task.serviceCategory,
    serviceDate: task.serviceDate,
    sitterFeeFen: pricing.sitterFeeFen,
    status: "UNPAID",
    studentFen: pricing.sitterPayoutFen,
    studentId: bid.studentId,
    taskId: task._id,
    timeWindow: task.timeWindow,
    version: 1,
  });

  for (const slotAt of slots) {
    await ctx.db.insert("studentSlots", {
      orderId,
      slotAt,
      studentId: bid.studentId,
    });
  }

  const taskPatch = {
    orderId,
    payDeadlineAt,
    priceFen: pricing.ownerPayFen,
    status: "PENDING_PAYMENT" as const,
    version: (task.version ?? 1) + 1,
    winnerBidId: bid._id,
  };

  await ctx.db.patch("tasks", task._id, taskPatch);

  await ctx.db.patch("bids", bid._id, {
    status: "WON",
    updatedAt: params.now,
  });

  for await (const otherBid of ctx.db
    .query("bids")
    .withIndex("by_task_id_and_status", (q) =>
      q.eq("taskId", task._id).eq("status", "ACTIVE"),
    )) {
    if (otherBid._id !== bid._id) {
      await ctx.db.patch("bids", otherBid._id, {
        status: "INVALIDATED",
        updatedAt: params.now,
      });
    }
  }

  for await (const visit of ctx.db
    .query("taskVisits")
    .withIndex("by_task_id_and_day_index", (q) => q.eq("taskId", task._id))) {
    await ctx.db.patch("taskVisits", visit._id, { orderId });
  }

  await Promise.all([
    ctx.db.patch("agreementAcceptances", ownerAcceptance._id, { orderId }),
    ctx.db.patch("agreementAcceptances", sitterAcceptance._id, { orderId }),
    ctx.db.insert("orderAgreementSnapshots", {
      agreementVersion: ownerDef.version,
      content: ownerDef.content,
      contentHash: ownerDef.contentHash,
      orderId,
      ownerAcceptance: {
        acceptedAt: ownerAcceptance.acceptedAt,
        clientIp: ownerAcceptance.clientIp,
        contentHash: ownerAcceptance.contentHash,
        id: ownerAcceptance._id,
        requiredItems: [...ownerAcceptance.requiredItems],
        role: AGREEMENT_ROLE_OWNER,
        userAgent: ownerAcceptance.userAgent,
        userId: params.ownerId,
      },
      sitterAcceptance: {
        acceptedAt: sitterAcceptance.acceptedAt,
        clientIp: sitterAcceptance.clientIp,
        contentHash: sitterAcceptance.contentHash,
        id: sitterAcceptance._id,
        requiredItems: [...sitterAcceptance.requiredItems],
        role: AGREEMENT_ROLE_SITTER,
        userAgent: sitterAcceptance.userAgent,
        userId: bid.studentId,
      },
      title: ownerDef.title,
    }),
  ]);

  return await buildTaskView(ctx, { ...task, ...taskPatch }, params.ownerId, {
    detail: true,
    now: params.now,
    ownerView: true,
    piiKeys,
  });
};

const closePaymentsForOrderTx = async (
  ctx: MutationCtx,
  orderId: Id<"orders">,
  now: number,
): Promise<null | string> => {
  let closedOutTradeNo: null | string = null;

  for await (const payment of ctx.db
    .query("payments")
    .withIndex("by_order_id", (q) => q.eq("orderId", orderId))) {
    if (CLOSABLE_PAYMENT_STATUSES.has(payment.status)) {
      await ctx.db.patch("payments", payment._id, {
        status: "CLOSED",
        updatedAt: now,
      });

      if (payment.outTradeNo.length > 0) {
        closedOutTradeNo = payment.outTradeNo;
      }
    }
  }

  return closedOutTradeNo;
};

export const reopenTaskTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    ownerId: Id<"users">;
    taskId: string;
  },
): Promise<{
  closedOrderId: Id<"orders"> | null;
  closedOutTradeNo: null | string;
  task: TaskView;
}> => {
  const [task, piiKeys] = await Promise.all([
    getTaskByRawIdOrThrow(ctx, params.taskId),
    getConfiguredPiiKeySet(),
  ]);

  if (task.ownerId !== params.ownerId) {
    throw createAppError("FORBIDDEN", "无权操作该任务");
  }

  if (task.status !== "PENDING_PAYMENT") {
    throw createAppError("CONFLICT", "仅待付款任务可重新竞价");
  }

  const closedOrderId = task.orderId;
  let closedOutTradeNo: null | string = null;

  if (closedOrderId !== null) {
    const order = await ctx.db.get("orders", closedOrderId);

    if (order !== null) {
      if (NON_REOPENABLE_ORDER_STATUSES.has(order.status)) {
        throw createAppError("CONFLICT", "订单已支付，不能重新竞价");
      }

      await ctx.db.patch("orders", order._id, {
        autoConfirmAt: null,
        status: "CANCELLED",
        version: (order.version ?? 1) + 1,
      });
    }

    await releaseStudentSlotsTx(ctx, closedOrderId);
    closedOutTradeNo = await closePaymentsForOrderTx(
      ctx,
      closedOrderId,
      params.now,
    );
  }

  const taskPatch = {
    bidDeadlineAt: params.now + REOPEN_BID_DURATION_MS,
    orderId: null,
    payDeadlineAt: null,
    priceFen: 0,
    status: "BIDDING" as const,
    version: (task.version ?? 1) + 1,
    winnerBidId: null,
  };

  await ctx.db.patch("tasks", task._id, taskPatch);

  for await (const visit of ctx.db
    .query("taskVisits")
    .withIndex("by_task_id_and_day_index", (q) => q.eq("taskId", task._id))) {
    if (visit.orderId !== null) {
      await ctx.db.patch("taskVisits", visit._id, { orderId: null });
    }
  }

  for (const status of ["WON", "INVALIDATED"] as const) {
    for await (const bid of ctx.db
      .query("bids")
      .withIndex("by_task_id_and_status", (q) =>
        q.eq("taskId", task._id).eq("status", status),
      )) {
      await ctx.db.patch("bids", bid._id, {
        status: "ACTIVE",
        updatedAt: params.now,
      });
    }
  }

  const view = await buildTaskView(
    ctx,
    { ...task, ...taskPatch },
    params.ownerId,
    {
      detail: true,
      now: params.now,
      ownerView: true,
      piiKeys,
    },
  );

  return { closedOrderId, closedOutTradeNo, task: view };
};

export const cancelTaskTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    ownerId: Id<"users">;
    taskId: string;
  },
): Promise<{
  closedOrderId: Id<"orders"> | null;
  closedOutTradeNo: null | string;
  task: TaskView;
}> => {
  const [task, piiKeys] = await Promise.all([
    getTaskByRawIdOrThrow(ctx, params.taskId),
    getConfiguredPiiKeySet(),
  ]);

  if (task.ownerId !== params.ownerId) {
    throw createAppError("FORBIDDEN", "无权操作该任务");
  }

  if (task.status !== "BIDDING" && task.status !== "PENDING_PAYMENT") {
    throw createAppError("CONFLICT", "当前状态不能直接撤单");
  }

  const closedOrderId = task.orderId;
  let closedOutTradeNo: null | string = null;

  if (closedOrderId !== null) {
    const order = await ctx.db.get("orders", closedOrderId);

    if (order !== null) {
      if (NON_REOPENABLE_ORDER_STATUSES.has(order.status)) {
        throw createAppError("CONFLICT", "订单已支付，请走退款/客服流程");
      }

      await ctx.db.patch("orders", order._id, {
        autoConfirmAt: null,
        status: "CANCELLED",
        version: (order.version ?? 1) + 1,
      });
    }

    await releaseStudentSlotsTx(ctx, closedOrderId);
    closedOutTradeNo = await closePaymentsForOrderTx(
      ctx,
      closedOrderId,
      params.now,
    );
  }

  const taskPatch = {
    status: "CANCELLED" as const,
    version: (task.version ?? 1) + 1,
  };

  await ctx.db.patch("tasks", task._id, taskPatch);

  for (const status of ["ACTIVE", "WON"] as const) {
    for await (const bid of ctx.db
      .query("bids")
      .withIndex("by_task_id_and_status", (q) =>
        q.eq("taskId", task._id).eq("status", status),
      )) {
      await ctx.db.patch("bids", bid._id, {
        status: "INVALIDATED",
        updatedAt: params.now,
      });
    }
  }

  const view = await buildTaskView(
    ctx,
    { ...task, ...taskPatch },
    params.ownerId,
    {
      detail: true,
      now: params.now,
      ownerView: true,
      piiKeys,
    },
  );

  return { closedOrderId, closedOutTradeNo, task: view };
};

export const checkInOrderTx = async (
  ctx: MutationCtx,
  params: {
    arrivePhoto?: string;
    dayIndex?: number;
    latitude?: number;
    longitude?: number;
    now: number;
    orderId: string;
    studentId: Id<"users">;
  },
): Promise<TaskView> => {
  const [order, piiKeys] = await Promise.all([
    getOrderByRawIdOrThrow(ctx, params.orderId),
    getConfiguredPiiKeySet(),
  ]);

  if (order.studentId !== params.studentId) {
    throw createAppError("FORBIDDEN", "无权操作该订单");
  }

  const task = await ctx.db.get("tasks", order.taskId);

  if (task === null) {
    throw createAppError("NOT_FOUND", "任务不存在");
  }

  const strict = isStrictFulfillment();
  const latitude = params.latitude ?? 0;
  const longitude = params.longitude ?? 0;
  const hasCoords = latitude !== 0 || longitude !== 0;

  if (strict && !hasCoords) {
    throw createAppError(
      "VALIDATION_ERROR",
      "请先开启定位并在服务地址 500 米内签到",
    );
  }

  let arriveDistanceM = 0;

  if (hasCoords) {
    if (!isValidCoord(latitude, longitude)) {
      throw createAppError("VALIDATION_ERROR", "签到定位坐标无效");
    }

    if (
      task.latitude !== null &&
      task.longitude !== null &&
      isValidCoord(task.latitude, task.longitude)
    ) {
      const distKm = haversineDistanceKm(
        latitude,
        longitude,
        task.latitude,
        task.longitude,
      );

      if (distKm > MAX_CHECKIN_DISTANCE_KM) {
        throw createAppError(
          "FORBIDDEN",
          "当前位置距离服务地址超过 500 米，请到达现场后再签到",
        );
      }

      arriveDistanceM = Math.floor(distKm * 1000);
    }
  }

  const rawArrivePhoto = normalizeTrimmed(params.arrivePhoto);

  if (strict && rawArrivePhoto.length === 0) {
    throw createAppError("VALIDATION_ERROR", "到场签到需用相机现拍 1 张到门照");
  }

  const { storageId: arrivePhotoStorageId } = await resolveOwnedStorageId(
    ctx,
    rawArrivePhoto,
    params.studentId,
  );

  const requestedDayIndex = params.dayIndex ?? 0;

  if (
    order.status === "IN_SERVICE" ||
    order.status === "PENDING_CONFIRM" ||
    order.status === "COMPLETED" ||
    order.status === "SETTLED"
  ) {
    if (requestedDayIndex > 1 && order.status === "IN_SERVICE") {
      const visit = await ctx.db
        .query("taskVisits")
        .withIndex("by_task_id_and_day_index", (q) =>
          q.eq("taskId", task._id).eq("dayIndex", requestedDayIndex),
        )
        .first();

      if (visit !== null && visit.status === "PENDING") {
        await ctx.db.patch("taskVisits", visit._id, {
          arriveDistanceM:
            arriveDistanceM > 0 ? arriveDistanceM : visit.arriveDistanceM,
          arrivePhotoStorageId:
            arrivePhotoStorageId ?? visit.arrivePhotoStorageId,
          arrivePhotoUrl:
            arrivePhotoStorageId !== null ? "" : visit.arrivePhotoUrl,
          checkInAt: visit.checkInAt ?? params.now,
          checkInLat: latitude,
          checkInLng: longitude,
          status: "IN_SERVICE",
        });
      }
    }

    const idempotentView = await buildTaskView(ctx, task, params.studentId, {
      detail: true,
      now: params.now,
      ownerView: false,
      piiKeys,
    });

    return sanitizeTaskViewForSitter(idempotentView);
  }

  if (order.status !== "PAID") {
    throw createAppError("CONFLICT", "仅已支付订单可签到");
  }

  if (task.orderId !== order._id || task.status !== "BOOKED") {
    throw createAppError("CONFLICT", "订单状态已变化，请刷新后重试");
  }

  const dayIndex = requestedDayIndex > 0 ? requestedDayIndex : 1;

  await ctx.db.patch("orders", order._id, {
    checkInAt: params.now,
    status: "IN_SERVICE",
    version: (order.version ?? 1) + 1,
  });

  const taskPatch = {
    status: "IN_SERVICE" as const,
    version: (task.version ?? 1) + 1,
  };

  await ctx.db.patch("tasks", task._id, taskPatch);

  const visit = await ctx.db
    .query("taskVisits")
    .withIndex("by_task_id_and_day_index", (q) =>
      q.eq("taskId", task._id).eq("dayIndex", dayIndex),
    )
    .first();

  if (visit !== null) {
    await ctx.db.patch("taskVisits", visit._id, {
      arriveDistanceM,
      arrivePhotoStorageId,
      arrivePhotoUrl: "",
      checkInAt: params.now,
      checkInLat: latitude,
      checkInLng: longitude,
      status: "IN_SERVICE",
    });
  }

  const view = await buildTaskView(
    ctx,
    { ...task, ...taskPatch },
    params.studentId,
    {
      detail: true,
      now: params.now,
      ownerView: false,
      piiKeys,
    },
  );

  return sanitizeTaskViewForSitter(view);
};

export const updateVisitChecklistTx = async (
  ctx: MutationCtx,
  params: {
    checklistDone: readonly string[];
    dayIndex?: number;
    now: number;
    orderId: string;
    studentId: Id<"users">;
  },
): Promise<TaskView> => {
  const [order, piiKeys] = await Promise.all([
    getOrderByRawIdOrThrow(ctx, params.orderId),
    getConfiguredPiiKeySet(),
  ]);

  if (order.studentId !== params.studentId) {
    throw createAppError("FORBIDDEN", "无权操作该订单");
  }

  if (order.status !== "IN_SERVICE") {
    throw createAppError("CONFLICT", "仅服务进行中可勾选照护清单");
  }

  const task = await ctx.db.get("tasks", order.taskId);

  if (task === null) {
    throw createAppError("NOT_FOUND", "任务不存在");
  }

  const dayIndex =
    params.dayIndex !== undefined && params.dayIndex > 0 ? params.dayIndex : 1;
  const done = nonEmptyStrings(params.checklistDone);
  const visit = await ctx.db
    .query("taskVisits")
    .withIndex("by_task_id_and_day_index", (q) =>
      q.eq("taskId", task._id).eq("dayIndex", dayIndex),
    )
    .first();

  if (visit !== null) {
    await ctx.db.patch("taskVisits", visit._id, { checklistDone: done });
  }

  const view = await buildTaskView(ctx, task, params.studentId, {
    detail: true,
    now: params.now,
    ownerView: false,
    piiKeys,
  });

  return sanitizeTaskViewForSitter(view);
};

export const completeOrderTx = async (
  ctx: MutationCtx,
  params: {
    checklistDone?: readonly string[];
    leaveLatitude?: number;
    leaveLongitude?: number;
    leavePhoto?: string;
    now: number;
    orderId: string;
    photos: readonly string[];
    studentId: Id<"users">;
  },
): Promise<TaskView> => {
  const [order, piiKeys] = await Promise.all([
    getOrderByRawIdOrThrow(ctx, params.orderId),
    getConfiguredPiiKeySet(),
  ]);

  if (order.studentId !== params.studentId) {
    throw createAppError("FORBIDDEN", "无权操作该订单");
  }

  const task = await ctx.db.get("tasks", order.taskId);

  if (task === null) {
    throw createAppError("NOT_FOUND", "任务不存在");
  }

  if (
    order.status === "PENDING_CONFIRM" ||
    order.status === "COMPLETED" ||
    order.status === "SETTLED"
  ) {
    const idempotentView = await buildTaskView(ctx, task, params.studentId, {
      detail: true,
      now: params.now,
      ownerView: false,
      piiKeys,
    });

    return sanitizeTaskViewForSitter(idempotentView);
  }

  if (order.status !== "IN_SERVICE") {
    throw createAppError("CONFLICT", "请先到场签到");
  }

  if (task.orderId !== order._id || task.status !== "IN_SERVICE") {
    throw createAppError("CONFLICT", "订单状态已变化，请刷新后重试");
  }

  const strict = isStrictFulfillment();
  const durationSeconds =
    order.checkInAt !== null && params.now > order.checkInAt
      ? Math.floor((params.now - order.checkInAt) / 1000)
      : 0;
  const minSeconds = getMinServiceDurationSeconds(
    task.serviceCategory,
    task.walkDurationMin ?? 0,
  );

  if (strict && minSeconds > 0 && durationSeconds < minSeconds) {
    const remain = minSeconds - durationSeconds;

    throw createAppError(
      "VALIDATION_ERROR",
      `服务停留未满 ${String(Math.floor(minSeconds / 60))} 分钟（当前已服务 ${String(Math.floor(durationSeconds / 60))} 分 ${String(durationSeconds % 60)} 秒，还需 ${String(Math.floor(remain / 60))} 分 ${String(remain % 60)} 秒），请完成照护后再离场`,
    );
  }

  const leaveLatitude = params.leaveLatitude ?? 0;
  const leaveLongitude = params.leaveLongitude ?? 0;
  const hasLeaveCoords = leaveLatitude !== 0 || leaveLongitude !== 0;

  if (strict && !hasLeaveCoords) {
    throw createAppError(
      "VALIDATION_ERROR",
      "离场提交需获取当前定位以确认现场离场",
    );
  }

  let leaveDistanceM = 0;

  if (hasLeaveCoords) {
    if (!isValidCoord(leaveLatitude, leaveLongitude)) {
      throw createAppError("VALIDATION_ERROR", "离场定位坐标无效");
    }

    if (
      task.latitude !== null &&
      task.longitude !== null &&
      isValidCoord(task.latitude, task.longitude)
    ) {
      const distKm = haversineDistanceKm(
        leaveLatitude,
        leaveLongitude,
        task.latitude,
        task.longitude,
      );

      if (distKm > MAX_CHECKIN_DISTANCE_KM) {
        throw createAppError(
          "FORBIDDEN",
          "离场定位距离服务地址超过 500 米，请在现场关门确认后提交",
        );
      }

      leaveDistanceM = Math.floor(distKm * 1000);
    }
  }

  const rawLeavePhoto = normalizeTrimmed(params.leavePhoto);

  if (strict && rawLeavePhoto.length === 0) {
    throw createAppError(
      "VALIDATION_ERROR",
      "离场前需用相机现拍 1 张关门/反锁确认照",
    );
  }

  const { storageId: leavePhotoStorageId } = await resolveOwnedStorageId(
    ctx,
    rawLeavePhoto,
    params.studentId,
  );

  const { imageStorageIds: photoStorageIds } = await resolveOwnedStorageIds(
    ctx,
    nonEmptyStrings(params.photos),
    params.studentId,
  );

  if (photoStorageIds.length < MIN_PHOTOS_PER_COMPLETE) {
    throw createAppError("VALIDATION_ERROR", "完工需上传至少 2 张现场过程凭证");
  }

  if (photoStorageIds.length > MAX_PHOTOS_PER_COMPLETE) {
    throw createAppError("VALIDATION_ERROR", "服务凭证最多 9 张");
  }

  await ctx.db.patch("orders", order._id, {
    autoConfirmAt: params.now + AUTO_CONFIRM_DELAY_MS,
    completedAt: params.now,
    status: "PENDING_CONFIRM",
    version: (order.version ?? 1) + 1,
  });

  const taskPatch = {
    photoStorageIds,
    photoUrls: [],
    status: "PENDING_CONFIRM" as const,
    version: (task.version ?? 1) + 1,
  };

  await ctx.db.patch("tasks", task._id, taskPatch);

  const checklistDone = nonEmptyStrings(params.checklistDone);
  const visitDay1 = await ctx.db
    .query("taskVisits")
    .withIndex("by_task_id_and_day_index", (q) =>
      q.eq("taskId", task._id).eq("dayIndex", 1),
    )
    .first();

  if (visitDay1 !== null) {
    await ctx.db.patch("taskVisits", visitDay1._id, {
      checklistDone:
        checklistDone.length > 0 ? checklistDone : visitDay1.checklistDone,
      completedAt: params.now,
      durationSeconds,
      leaveDistanceM,
      leaveLat: leaveLatitude,
      leaveLng: leaveLongitude,
      leavePhotoStorageId,
      leavePhotoUrl: "",
      photoStorageIds,
      photoUrls: [],
      status: "COMPLETED",
    });
  }

  const view = await buildTaskView(
    ctx,
    { ...task, ...taskPatch },
    params.studentId,
    {
      detail: true,
      now: params.now,
      ownerView: false,
      piiKeys,
    },
  );

  return sanitizeTaskViewForSitter(view);
};

export const finalizeOrderCompletionTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    order: Doc<"orders">;
  },
): Promise<Doc<"tasks">> => {
  const { now, order } = params;
  const task = await ctx.db.get("tasks", order.taskId);

  if (
    order.status !== "PENDING_CONFIRM" ||
    task === null ||
    task.orderId !== order._id ||
    task.status !== "PENDING_CONFIRM"
  ) {
    throw createAppError("CONFLICT", "订单状态已变化，请刷新后重试");
  }

  await ctx.db.patch("orders", order._id, {
    autoConfirmAt: null,
    confirmedAt: now,
    status: "COMPLETED",
    version: (order.version ?? 1) + 1,
  });

  const taskPatch = {
    status: "COMPLETED" as const,
    version: (task.version ?? 1) + 1,
  };

  await ctx.db.patch("tasks", task._id, taskPatch);

  for await (const visit of ctx.db
    .query("taskVisits")
    .withIndex("by_task_id_and_day_index", (q) => q.eq("taskId", task._id))) {
    if (visit.status !== "COMPLETED") {
      await ctx.db.patch("taskVisits", visit._id, {
        completedAt: visit.completedAt ?? now,
        status: "COMPLETED",
      });
    }
  }

  const sitter = await ctx.db.get("users", order.studentId);

  if (sitter !== null) {
    await ctx.db.patch("users", sitter._id, {
      doneCount: sitter.doneCount + 1,
      updatedAt: now,
    });
  }

  await releaseStudentSlotsTx(ctx, order._id);
  await markSettlementEligibleTx(ctx, {
    now,
    orderId: order._id,
    sitterId: order.studentId,
  });

  return {
    ...task,
    ...taskPatch,
  };
};

export const confirmOrderTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    orderId: string;
    ownerId: Id<"users">;
  },
): Promise<TaskView> => {
  const [order, piiKeys] = await Promise.all([
    getOrderByRawIdOrThrow(ctx, params.orderId),
    getConfiguredPiiKeySet(),
  ]);

  if (order.ownerId !== params.ownerId) {
    throw createAppError("FORBIDDEN", "无权操作该订单");
  }

  if (order.status === "COMPLETED" || order.status === "SETTLED") {
    const task = await ctx.db.get("tasks", order.taskId);

    if (task === null) {
      throw createAppError("NOT_FOUND", "任务不存在");
    }

    return await buildTaskView(ctx, task, params.ownerId, {
      detail: true,
      now: params.now,
      ownerView: true,
      piiKeys,
    });
  }

  if (order.status !== "PENDING_CONFIRM") {
    throw createAppError("CONFLICT", "订单尚未提交验收");
  }

  if (await hasOpenDisputeForOrder(ctx, order._id)) {
    throw createAppError("CONFLICT", "订单处于争议处理中，已冻结结算");
  }

  const updatedTask = await finalizeOrderCompletionTx(ctx, {
    now: params.now,
    order,
  });

  return await buildTaskView(ctx, updatedTask, params.ownerId, {
    detail: true,
    now: params.now,
    ownerView: true,
    piiKeys,
  });
};

export const rateOrderTx = async (
  ctx: MutationCtx,
  params: {
    comment?: string;
    dimensions?: Record<string, number>;
    now: number;
    orderId: string;
    reviewerId: Id<"users">;
    role?: string;
    stars: number;
  },
): Promise<TaskView> => {
  if (!Number.isInteger(params.stars) || params.stars < 1 || params.stars > 5) {
    throw createAppError("VALIDATION_ERROR", "评分需为 1–5 星");
  }

  const comment = normalizeTrimmed(params.comment);

  if (charLength(comment) > MAX_REVIEW_COMMENT_CHARS) {
    throw createAppError("VALIDATION_ERROR", "评价内容不能超过 500 字");
  }

  const dimensions: Record<string, number> = {};

  if (params.dimensions !== undefined) {
    for (const [key, value] of Object.entries(params.dimensions)) {
      const trimmedKey = key.trim();

      if (
        trimmedKey.length === 0 ||
        !Number.isInteger(value) ||
        value < 1 ||
        value > 5
      ) {
        throw createAppError("VALIDATION_ERROR", "细分维度评分需为 1–5 星");
      }

      dimensions[trimmedKey] = value;
    }
  }

  const normalizedRole = normalizeTrimmed(params.role).toUpperCase() || "OWNER";

  if (normalizedRole !== "OWNER" && normalizedRole !== "SITTER") {
    throw createAppError("VALIDATION_ERROR", "评价角色无效");
  }

  const [order, piiKeys] = await Promise.all([
    getOrderByRawIdOrThrow(ctx, params.orderId),
    getConfiguredPiiKeySet(),
  ]);
  const task = await ctx.db.get("tasks", order.taskId);

  if (task === null) {
    throw createAppError("NOT_FOUND", "任务不存在");
  }

  let revieweeId: Id<"users">;

  if (normalizedRole === "OWNER") {
    if (order.ownerId !== params.reviewerId) {
      throw createAppError("FORBIDDEN", "无权评价该订单");
    }

    revieweeId = order.studentId;
  } else {
    if (order.studentId !== params.reviewerId) {
      throw createAppError("FORBIDDEN", "无权评价该订单");
    }

    revieweeId = order.ownerId;
  }

  if (order.status !== "COMPLETED" && order.status !== "SETTLED") {
    throw createAppError("CONFLICT", "仅已完成订单可评价");
  }

  const existingReview = await ctx.db
    .query("reviews")
    .withIndex("by_order_id_and_role", (q) =>
      q.eq("orderId", order._id).eq("role", normalizedRole),
    )
    .first();

  let inserted = false;

  if (existingReview === null) {
    await ctx.db.insert("reviews", {
      comment,
      dimensions,
      orderId: order._id,
      revieweeId,
      reviewerId: params.reviewerId,
      role: normalizedRole,
      stars: params.stars,
      taskId: task._id,
    });
    inserted = true;
  }

  let updatedTask = task;

  if (normalizedRole === "OWNER" && (!(task.rated ?? false) || inserted)) {
    await ctx.db.patch("tasks", task._id, { rated: true });
    await ctx.db.patch("orders", order._id, { ratingStars: params.stars });
    updatedTask = { ...task, rated: true };

    const reviewNamespace = `${order.studentId}:OWNER` as const;
    const [reviewCount, reviewSum] = await Promise.all([
      reviewsByRevieweeAggregate.count(ctx, { namespace: reviewNamespace }),
      reviewsByRevieweeAggregate.sum(ctx, { namespace: reviewNamespace }),
    ]);
    const avgRating =
      reviewCount > 0 ? Math.round((reviewSum / reviewCount) * 100) / 100 : 0;
    const sitter = await ctx.db.get("users", order.studentId);

    if (sitter !== null) {
      await ctx.db.patch("users", sitter._id, {
        rating: avgRating,
        updatedAt: params.now,
      });
    }
  }

  const view = await buildTaskView(ctx, updatedTask, params.reviewerId, {
    detail: true,
    now: params.now,
    ownerView: normalizedRole === "OWNER",
    piiKeys,
  });

  return normalizedRole === "SITTER" ? sanitizeTaskViewForSitter(view) : view;
};

export const sendOrderMessageTx = async (
  ctx: MutationCtx,
  params: {
    content?: string;
    image?: string;
    orderId: string;
    senderId: Id<"users">;
  },
): Promise<OrderMessageView> => {
  const content = normalizeTrimmed(params.content);
  const rawImage = normalizeTrimmed(params.image);

  if (content.length === 0 && rawImage.length === 0) {
    throw createAppError("VALIDATION_ERROR", "消息内容和图片不能同时为空");
  }

  if (charLength(content) > MAX_MESSAGE_CHARS) {
    throw createAppError("VALIDATION_ERROR", "消息不能超过 500 字");
  }

  const order = await getOrderByRawIdOrThrow(ctx, params.orderId);
  let senderRole: "OWNER" | "SITTER";

  if (params.senderId === order.ownerId) {
    senderRole = "OWNER";
  } else if (params.senderId === order.studentId) {
    senderRole = "SITTER";
  } else {
    throw createAppError("FORBIDDEN", "无权在该订单发送消息");
  }

  const { storageId: imageStorageId } = await resolveOwnedStorageId(
    ctx,
    rawImage,
    params.senderId,
  );
  const sender = await getUserOrThrow(ctx, params.senderId);
  const messageId = await ctx.db.insert("orderMessages", {
    content,
    imageStorageId,
    imageUrl: "",
    orderId: order._id,
    senderId: params.senderId,
    senderRole,
    taskId: order.taskId,
  });

  const [created, resolvedImage] = await Promise.all([
    ctx.db.get("orderMessages", messageId),
    resolveMediaUrl(ctx, imageStorageId, ""),
  ]);

  if (created === null) {
    throw createAppError("INTERNAL_ERROR", "发送消息失败");
  }

  const view: OrderMessageView = {
    content: created.content,
    createdAt: toIsoString(created._creationTime),
    id: created._id,
    orderId: created.orderId,
    senderId: created.senderId,
    senderName: sender.name,
    senderRole: created.senderRole,
    taskId: created.taskId,
  };

  setIfNonEmpty(view, "image", resolvedImage);

  return view;
};

export const expireBiddingTasksBatchTx = async (
  ctx: MutationCtx,
  now: number,
  batchSize = 50,
): Promise<{ expired: number; hasMore: boolean }> => {
  const candidates = await ctx.db
    .query("tasks")
    .withIndex("by_status_and_bid_deadline_at", (q) =>
      q.eq("status", "BIDDING").lte("bidDeadlineAt", now),
    )
    .take(batchSize + 1);

  const hasMore = candidates.length > batchSize;
  const batch = candidates.slice(0, batchSize);
  let expired = 0;

  for (const task of batch) {
    await ctx.db.patch("tasks", task._id, {
      status: "EXPIRED",
      version: (task.version ?? 1) + 1,
    });

    for await (const bid of ctx.db
      .query("bids")
      .withIndex("by_task_id_and_status", (q) =>
        q.eq("taskId", task._id).eq("status", "ACTIVE"),
      )) {
      await ctx.db.patch("bids", bid._id, {
        status: "EXPIRED",
        updatedAt: now,
      });
    }

    expired += 1;
  }

  return { expired, hasMore };
};

export const autoConfirmOrdersBatchTx = async (
  ctx: MutationCtx,
  now: number,
  batchSize = 25,
): Promise<{ confirmed: number; hasMore: boolean; skipped: number }> => {
  const candidates = await ctx.db
    .query("orders")
    .withIndex("by_auto_confirm_at", (q) =>
      q.gte("autoConfirmAt", 0).lte("autoConfirmAt", now),
    )
    .take(batchSize + 1);

  const hasMore = candidates.length > batchSize;
  const batch = candidates.slice(0, batchSize);
  let confirmed = 0;
  let skipped = 0;

  for (const order of batch) {
    if (order.status !== "PENDING_CONFIRM") {
      await ctx.db.patch("orders", order._id, { autoConfirmAt: null });
      skipped += 1;
      continue;
    }

    const task = await ctx.db.get("tasks", order.taskId);

    if (
      task === null ||
      task.orderId !== order._id ||
      task.status !== "PENDING_CONFIRM"
    ) {
      await ctx.db.patch("orders", order._id, { autoConfirmAt: null });
      skipped += 1;
      continue;
    }

    if (await hasOpenDisputeForOrder(ctx, order._id)) {
      await ctx.db.patch("orders", order._id, { autoConfirmAt: null });
      skipped += 1;
      continue;
    }

    await finalizeOrderCompletionTx(ctx, { now, order });
    confirmed += 1;
  }

  return { confirmed, hasMore, skipped };
};

export const listExpiredPendingPaymentsData = async (
  ctx: QueryCtx,
  now: number,
  limit = 50,
): Promise<Infer<typeof expiredPendingPaymentItemValidator>[]> => {
  const effectiveLimit = limit <= 0 || limit > 200 ? 50 : limit;
  const dueTasks = await ctx.db
    .query("tasks")
    .withIndex("by_status_and_pay_deadline_at", (q) =>
      q
        .eq("status", "PENDING_PAYMENT")
        .gt("payDeadlineAt", 0)
        .lte("payDeadlineAt", now),
    )
    .take(effectiveLimit);

  const results: Infer<typeof expiredPendingPaymentItemValidator>[] = [];

  for (const task of dueTasks) {
    if (task.orderId === null) {
      continue;
    }

    const order = await ctx.db.get("orders", task.orderId);

    if (order === null || order.status !== "UNPAID") {
      continue;
    }

    const latestPayment = await ctx.db
      .query("payments")
      .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
      .order("desc")
      .first();

    results.push({
      orderId: order._id,
      outTradeNo: latestPayment?.outTradeNo ?? "",
      taskId: task._id,
    });
  }

  return results;
};

export const expirePendingPaymentTx = async (
  ctx: MutationCtx,
  orderId: Id<"orders">,
  now: number,
): Promise<{
  expired: boolean;
  outTradeNo: null | string;
  reopened: boolean;
}> => {
  const order = await ctx.db.get("orders", orderId);

  if (order === null || order.status !== "UNPAID") {
    return { expired: false, outTradeNo: null, reopened: false };
  }

  const task = await ctx.db.get("tasks", order.taskId);

  if (
    task === null ||
    task.status !== "PENDING_PAYMENT" ||
    task.orderId !== order._id ||
    task.payDeadlineAt === null ||
    task.payDeadlineAt === undefined ||
    now < task.payDeadlineAt
  ) {
    return { expired: false, outTradeNo: null, reopened: false };
  }

  await ctx.db.patch("orders", order._id, {
    autoConfirmAt: null,
    status: "CANCELLED",
    version: (order.version ?? 1) + 1,
  });

  const closedOutTradeNo = await closePaymentsForOrderTx(ctx, order._id, now);

  await releaseStudentSlotsTx(ctx, order._id);

  for await (const visit of ctx.db
    .query("taskVisits")
    .withIndex("by_task_id_and_day_index", (q) => q.eq("taskId", task._id))) {
    if (visit.orderId !== null) {
      await ctx.db.patch("taskVisits", visit._id, { orderId: null });
    }
  }

  if (task.startAt > now + HOUR_MS) {
    await ctx.db.patch("tasks", task._id, {
      bidDeadlineAt: now + REOPEN_BID_DURATION_MS,
      orderId: null,
      payDeadlineAt: null,
      priceFen: 0,
      status: "BIDDING",
      version: (task.version ?? 1) + 1,
      winnerBidId: null,
    });

    for (const status of ["WON", "INVALIDATED"] as const) {
      for await (const bid of ctx.db
        .query("bids")
        .withIndex("by_task_id_and_status", (q) =>
          q.eq("taskId", task._id).eq("status", status),
        )) {
        await ctx.db.patch("bids", bid._id, {
          status: "ACTIVE",
          updatedAt: now,
        });
      }
    }

    return { expired: true, outTradeNo: closedOutTradeNo, reopened: true };
  }

  await ctx.db.patch("tasks", task._id, {
    orderId: null,
    payDeadlineAt: null,
    status: "EXPIRED",
    version: (task.version ?? 1) + 1,
    winnerBidId: null,
  });

  if (task.winnerBidId !== null && task.winnerBidId !== undefined) {
    const winningBid = await ctx.db.get("bids", task.winnerBidId);

    if (winningBid !== null && winningBid.status === "WON") {
      await ctx.db.patch("bids", winningBid._id, {
        status: "EXPIRED",
        updatedAt: now,
      });
    }
  }

  return { expired: true, outTradeNo: closedOutTradeNo, reopened: false };
};

export const expireOverduePendingPaymentsBatchTx = async (
  ctx: MutationCtx,
  now: number,
  batchSize = 50,
): Promise<{ expired: number; hasMore: boolean; outTradeNos: string[] }> => {
  const dueTasks = await ctx.db
    .query("tasks")
    .withIndex("by_status_and_pay_deadline_at", (q) =>
      q
        .eq("status", "PENDING_PAYMENT")
        .gt("payDeadlineAt", 0)
        .lte("payDeadlineAt", now),
    )
    .take(batchSize + 1);

  const hasMore = dueTasks.length > batchSize;
  const batch = dueTasks.slice(0, batchSize);
  let expired = 0;
  const outTradeNos: string[] = [];

  for (const task of batch) {
    if (task.orderId === null) {
      await ctx.db.patch("tasks", task._id, {
        payDeadlineAt: null,
        status: "EXPIRED",
        version: (task.version ?? 1) + 1,
      });
      continue;
    }

    const result = await expirePendingPaymentTx(ctx, task.orderId, now);

    if (result.expired) {
      expired += 1;

      if (result.outTradeNo !== null) {
        outTradeNos.push(result.outTradeNo);
      }
    } else {
      const linkedOrder = await ctx.db.get("orders", task.orderId);

      await ctx.db.patch("tasks", task._id, {
        payDeadlineAt: null,
        ...(linkedOrder === null
          ? { orderId: null, status: "EXPIRED" as const, winnerBidId: null }
          : {}),
        version: (task.version ?? 1) + 1,
      });
    }
  }

  return { expired, hasMore, outTradeNos };
};

export const validateRefundFailError = (errorMessage: string): string => {
  const trimmed = errorMessage.trim();

  if (trimmed.length === 0 || charLength(trimmed) > MAX_REFUND_ERROR_CHARS) {
    throw createAppError("VALIDATION_ERROR", "请填写退款失败原因（500字以内）");
  }

  return trimmed;
};

export const validateRefundRejectReason = (
  reason: string | undefined,
): string => {
  const trimmed = normalizeTrimmed(reason);

  if (charLength(trimmed) > MAX_REFUND_REJECT_REASON_CHARS) {
    throw createAppError("VALIDATION_ERROR", "驳回原因不能超过 300 字");
  }

  return trimmed;
};

export const hydrateAdminOrder = async (
  ctx: MutationCtx | QueryCtx,
  order: Doc<"orders">,
): Promise<AdminOrderItem> => {
  const [task, owner, student, payment] = await Promise.all([
    ctx.db.get("tasks", order.taskId),
    ctx.db.get("users", order.ownerId),
    ctx.db.get("users", order.studentId),
    ctx.db
      .query("payments")
      .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
      .order("desc")
      .first(),
  ]);

  const petId = order.petId ?? task?.petId ?? null;
  const pet = petId !== null ? await ctx.db.get("pets", petId) : null;

  return {
    _creationTime: order._creationTime,
    _id: order._id,
    amountFen: order.amountFen,
    baseAmountFen: order.baseAmountFen,
    community: order.community,
    completedAt: order.completedAt,
    confirmedAt: order.confirmedAt,
    feeFen: order.feeFen,
    ownerFeeFen: order.ownerFeeFen,
    ownerId: order.ownerId,
    ownerName: owner?.name ?? "",
    paidAt: order.paidAt,
    paymentStatus: payment?.status ?? null,
    petName: pet?.name ?? task?.petSnapshot ?? "",
    serviceCategory: order.serviceCategory,
    serviceDate: order.serviceDate,
    sitterFeeFen: order.sitterFeeFen,
    status: order.status,
    studentFen: order.studentFen,
    studentId: order.studentId,
    studentName: student?.name ?? "",
    taskId: order.taskId,
    taskStatus: task?.status ?? null,
    timeWindow: order.timeWindow,
  };
};

export const hydrateAdminRefund = async (
  ctx: MutationCtx | QueryCtx,
  refund: Doc<"refunds">,
  preloaded?: PreloadedRefundRelations,
): Promise<AdminRefundItem> => {
  const [order, payment, requester] = await Promise.all([
    preloaded?.order !== undefined
      ? Promise.resolve(preloaded.order)
      : ctx.db.get("orders", refund.orderId),
    preloaded?.payment !== undefined
      ? Promise.resolve(preloaded.payment)
      : ctx.db.get("payments", refund.paymentId),
    ctx.db.get("users", refund.requestedBy),
  ]);

  return {
    _creationTime: refund._creationTime,
    _id: refund._id,
    amountFen: refund.amountFen,
    lastError: refund.lastError,
    orderId: refund.orderId,
    orderStatus: order?.status ?? null,
    outRefundNo: refund.outRefundNo,
    paymentId: refund.paymentId,
    paymentStatus: payment?.status ?? null,
    reason: refund.reason,
    requestedBy: refund.requestedBy,
    requesterName: requester?.name ?? "",
    reviewedBy: refund.reviewedBy,
    status: refund.status,
    succeededAt: refund.succeededAt,
    totalFen: refund.totalFen,
    updatedAt: refund.updatedAt,
  };
};

export const buildOrdersStream = (
  ctx: QueryCtx,
  filters: OrderListFilters,
): QueryStream<Doc<"orders">> => {
  const db = stream(ctx.db, schema);
  const { status } = filters;

  if (status !== undefined) {
    return db
      .query("orders")
      .withIndex("by_status", (q) => q.eq("status", status))
      .order("desc");
  }

  return db.query("orders").order("desc");
};

export const buildRefundsStream = (
  ctx: QueryCtx,
  filters: RefundListFilters,
): QueryStream<Doc<"refunds">> => {
  const db = stream(ctx.db, schema);
  const { status } = filters;

  if (status !== undefined) {
    return db
      .query("refunds")
      .withIndex("by_status", (q) => q.eq("status", status))
      .order("asc");
  }

  return db.query("refunds").order("asc");
};

const loadRefundBundle = async (
  ctx: MutationCtx,
  refundId: Id<"refunds">,
): Promise<RefundBundle> => {
  const refund = await ctx.db.get("refunds", refundId);

  if (!refund) {
    throw createAppError("NOT_FOUND", "退款申请不存在");
  }

  const [order, payment] = await Promise.all([
    ctx.db.get("orders", refund.orderId),
    ctx.db.get("payments", refund.paymentId),
  ]);

  if (!order || !payment) {
    throw createAppError("NOT_FOUND", "退款关联订单或支付记录不存在");
  }

  const task = await ctx.db.get("tasks", order.taskId);

  return {
    order,
    payment,
    refund,
    task,
  };
};

const hasResolvedRefundDispute = async (
  ctx: MutationCtx,
  orderId: Id<"orders">,
): Promise<boolean> => {
  for await (const dispute of ctx.db
    .query("disputes")
    .withIndex("by_order_id", (q) => q.eq("orderId", orderId))) {
    if (dispute.status === "RESOLVED_REFUND") {
      return true;
    }
  }

  return false;
};

export const startRefundTx = async (
  ctx: MutationCtx,
  params: {
    actor: string;
    now: number;
    refundId: Id<"refunds">;
  },
): Promise<RefundBundle> => {
  const { order, payment, refund, task } = await loadRefundBundle(
    ctx,
    params.refundId,
  );

  if (refund.status !== "REQUESTED" && refund.status !== "FAILED") {
    throw createAppError("CONFLICT", "退款申请当前状态不能审核");
  }

  const isPaidLate = payment.status === "PAID_LATE";

  if (!isPaidLate) {
    if (
      order.status !== "PAID" ||
      !task ||
      task.status !== "BOOKED" ||
      task.orderId !== order._id
    ) {
      throw createAppError("CONFLICT", "订单状态不允许发起退款");
    }

    const isDisputeRefund = await hasResolvedRefundDispute(ctx, order._id);

    if (task.startAt <= params.now && !isDisputeRefund) {
      throw createAppError("CONFLICT", "服务已开始，无法直接退款");
    }
  }

  const refundPatch = {
    lastError: "",
    reviewedBy: params.actor,
    status: "PROCESSING" as const,
    updatedAt: params.now,
  };

  await ctx.db.patch("refunds", refund._id, refundPatch);

  const updatedRefund: Doc<"refunds"> = {
    ...refund,
    ...refundPatch,
  };

  let updatedOrder = order;
  let updatedTask = task;

  if (!isPaidLate && task) {
    await ctx.db.patch("orders", order._id, { status: "REFUNDING" });
    await ctx.db.patch("tasks", task._id, { status: "REFUNDING" });
    updatedOrder = { ...order, status: "REFUNDING" };
    updatedTask = { ...task, status: "REFUNDING" };
  }

  return {
    order: updatedOrder,
    payment,
    refund: updatedRefund,
    task: updatedTask,
  };
};

export const completeRefundTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    refundId: Id<"refunds">;
  },
): Promise<RefundBundle & { alreadyCompleted: boolean }> => {
  const { order, payment, refund, task } = await loadRefundBundle(
    ctx,
    params.refundId,
  );

  if (refund.status === "SUCCESS") {
    return {
      alreadyCompleted: true,
      order,
      payment,
      refund,
      task,
    };
  }

  if (refund.status !== "PROCESSING" && refund.status !== "FAILED") {
    throw createAppError("CONFLICT", "退款申请尚未进入处理阶段");
  }

  const refundPatch = {
    lastError: "",
    status: "SUCCESS" as const,
    succeededAt: params.now,
    updatedAt: params.now,
  };

  await ctx.db.patch("refunds", refund._id, refundPatch);

  const updatedRefund: Doc<"refunds"> = {
    ...refund,
    ...refundPatch,
  };

  let updatedOrder = order;
  let updatedTask = task;
  const isPaidLate = payment.status === "PAID_LATE";
  const shouldCloseOrder =
    order.status === "REFUNDING" || (!isPaidLate && order.status === "PAID");

  if (shouldCloseOrder) {
    await ctx.db.patch("orders", order._id, { status: "REFUNDED" });
    updatedOrder = { ...order, status: "REFUNDED" };
  }

  if (
    task &&
    task.orderId === order._id &&
    (task.status === "REFUNDING" || (!isPaidLate && task.status === "BOOKED"))
  ) {
    await ctx.db.patch("tasks", task._id, { status: "CANCELLED" });
    updatedTask = { ...task, status: "CANCELLED" };
  }

  if (!isPaidLate || shouldCloseOrder) {
    await releaseStudentSlotsTx(ctx, order._id);

    for await (const settlement of ctx.db
      .query("settlementRecords")
      .withIndex("by_order_id", (q) => q.eq("orderId", order._id))) {
      if (CANCELLABLE_SETTLEMENT_STATUSES.has(settlement.status)) {
        await ctx.db.patch("settlementRecords", settlement._id, {
          holdReason: "订单已退款关闭结算",
          status: "CANCELLED",
          updatedAt: params.now,
        });
      }
    }
  }

  return {
    alreadyCompleted: false,
    order: updatedOrder,
    payment,
    refund: updatedRefund,
    task: updatedTask,
  };
};

export const failRefundTx = async (
  ctx: MutationCtx,
  params: {
    errorMessage: string;
    now: number;
    refundId: Id<"refunds">;
  },
): Promise<RefundBundle & { alreadyFailed: boolean }> => {
  const { order, payment, refund, task } = await loadRefundBundle(
    ctx,
    params.refundId,
  );

  if (refund.status === "SUCCESS" || refund.status === "REJECTED") {
    throw createAppError("CONFLICT", "退款已终结，无法标记失败");
  }

  if (refund.status === "FAILED") {
    return {
      alreadyFailed: true,
      order,
      payment,
      refund,
      task,
    };
  }

  if (refund.status !== "PROCESSING") {
    throw createAppError("CONFLICT", "退款申请尚未进入处理阶段");
  }

  const refundPatch = {
    lastError: truncateChars(
      params.errorMessage.trim(),
      MAX_REFUND_ERROR_CHARS,
    ),
    status: "FAILED" as const,
    updatedAt: params.now,
  };

  await ctx.db.patch("refunds", refund._id, refundPatch);

  const updatedRefund: Doc<"refunds"> = {
    ...refund,
    ...refundPatch,
  };

  let updatedOrder = order;
  let updatedTask = task;

  if (payment.status !== "PAID_LATE") {
    if (order.status === "REFUNDING") {
      await ctx.db.patch("orders", order._id, { status: "PAID" });
      updatedOrder = { ...order, status: "PAID" };
    }

    if (task && task.orderId === order._id && task.status === "REFUNDING") {
      await ctx.db.patch("tasks", task._id, { status: "BOOKED" });
      updatedTask = { ...task, status: "BOOKED" };
    }
  }

  return {
    alreadyFailed: false,
    order: updatedOrder,
    payment,
    refund: updatedRefund,
    task: updatedTask,
  };
};

export const rejectRefundTx = async (
  ctx: MutationCtx,
  params: {
    actor: string;
    now: number;
    reason?: string;
    refundId: Id<"refunds">;
  },
): Promise<RefundBundle> => {
  const { order, payment, refund, task } = await loadRefundBundle(
    ctx,
    params.refundId,
  );

  if (payment.status === "PAID_LATE") {
    throw createAppError("CONFLICT", "超时支付必须原路退款，不能驳回");
  }

  if (refund.status !== "REQUESTED" && refund.status !== "FAILED") {
    throw createAppError("CONFLICT", "退款申请当前状态不能驳回");
  }

  const trimmedReason = validateRefundRejectReason(params.reason);
  const refundPatch = {
    lastError: trimmedReason,
    reviewedBy: params.actor,
    status: "REJECTED" as const,
    updatedAt: params.now,
  };

  await ctx.db.patch("refunds", refund._id, refundPatch);

  const updatedRefund: Doc<"refunds"> = {
    ...refund,
    ...refundPatch,
  };

  return {
    order,
    payment,
    refund: updatedRefund,
    task,
  };
};
