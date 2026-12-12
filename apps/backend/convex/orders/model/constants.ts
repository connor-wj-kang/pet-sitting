import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { PiiKeySet } from "../../lib/piiCrypto";

import { env } from "../../_generated/server";
import { createAppError } from "../../lib/errors";
import {
  DEFAULT_DISPATCH_RADIUS_KM,
  MAX_DISPATCH_RADIUS_KM,
} from "../../lib/geo";
import { decryptPii, encryptPii } from "../../lib/piiCrypto";
import { normalizeTrimmed } from "../../lib/text";
import { toIsoString } from "../../lib/time";

export type OrderStatus = Doc<"orders">["status"];
export type ServiceCategory = Doc<"tasks">["serviceCategory"];
export type TaskStatus = Doc<"tasks">["status"];

export const MINUTE_MS = 60 * 1000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

export const ACTIVE_ORDER_STATUSES = new Set<OrderStatus>([
  "DISPUTED",
  "IN_SERVICE",
  "PAID",
  "PENDING_CONFIRM",
  "UNPAID",
]);
export const ACTIVE_TASK_STATUSES: readonly TaskStatus[] = [
  "BIDDING",
  "BOOKED",
  "DISPUTED",
  "IN_SERVICE",
  "PENDING_CONFIRM",
  "PENDING_PAYMENT",
  "REFUNDING",
];
export const ALLOWED_BID_DURATIONS = new Set<number>([15, 30, 60, 120, 720]);
export const AUTO_CONFIRM_DELAY_MS = DAY_MS;
export const BIDDING_FILTER_STATUSES: readonly TaskStatus[] = [
  "BIDDING",
  "PENDING_PAYMENT",
];
export const BUDGET_MAX_FEN = 200_000;
export const BUDGET_MIN_FEN = 3000;
export const COMPLETED_FILTER_STATUSES: readonly TaskStatus[] = [
  "COMPLETED",
  "SETTLED",
];
export const DEFAULT_MIN_FEEDING_MINUTES = 20;
export const DEFAULT_SERVICE_AREAS = [
  "马连洼·朗润园附近",
  "马连洼·农大南路附近",
  "马连洼·圆明园西路附近",
] as const;
export const DEFAULT_SERVICE_AREA_SET = new Set<string>(DEFAULT_SERVICE_AREAS);
export const FEE_RATE_BASIS_POINTS = 1500;
export const FEEDING_SERVICE_TYPES = [
  "喂食",
  "换水",
  "清理猫砂",
  "清理生活区",
  "拍照反馈",
] as const;
export const FULFILLING_FILTER_STATUSES: readonly TaskStatus[] = [
  "BOOKED",
  "IN_SERVICE",
  "PENDING_CONFIRM",
];
export const HIDDEN_ADDRESS_ORDER_STATUSES = new Set<OrderStatus>([
  "CANCELLED",
  "REFUNDED",
  "REFUNDING",
  "UNPAID",
]);
export const MAX_ADDRESS_CHARS = 120;
export const MAX_ADVANCE_DAYS = 14;
export const MAX_BID_MESSAGE_CHARS = 200;
export const MAX_BID_REVISIONS = 2;
export const MAX_CHECKIN_DISTANCE_KM = 0.5;
export const MAX_CLIENT_IP_CHARS = 64;
export const MAX_MESSAGE_CHARS = 500;
export const MAX_NOTE_CHARS = 300;
export const MAX_ORDER_MESSAGES_LIMIT = 200;
export const MAX_PETS_PER_TASK = 3;
export const MAX_PHOTOS_PER_COMPLETE = 9;
export const MAX_REVIEW_COMMENT_CHARS = 500;
export const MAX_USER_AGENT_CHARS = 300;
export const MAX_VISIT_DAYS = 7;
export const MAX_WALK_DOG_WEIGHT_KG = 15;
export const MIN_ADVANCE_HOURS = 6;
export const MIN_BID_FEN = 2000;
export const MIN_PHOTOS_PER_COMPLETE = 2;
export const NON_REOPENABLE_ORDER_STATUSES = new Set<OrderStatus>([
  "COMPLETED",
  "DISPUTED",
  "IN_SERVICE",
  "PAID",
  "PENDING_CONFIRM",
  "REFUNDING",
  "SETTLED",
]);
export const ORDER_TO_TASK_STATUS: Record<OrderStatus, TaskStatus> = {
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
export const PAYMENT_TIMEOUT_MINUTES = 10;
export const PAYMENT_TIMEOUT_MS = PAYMENT_TIMEOUT_MINUTES * MINUTE_MS;
export const PII_SCOPE_ADDRESS_DETAIL = "owner_addresses.detail";
export const PII_SCOPE_ADDRESS_NAME = "owner_addresses.location_name";
export const PII_SCOPE_TASK_ADDRESS = "tasks.address_detail";
export const PII_SCOPE_TASK_LOCATION = "tasks.location_name";
export const REOPEN_BID_DURATION_MS = 30 * MINUTE_MS;
export const SLOT_STEP_MS = 30 * MINUTE_MS;
export const TIME_WINDOW_PATTERN = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/;
export const TIME_WINDOWS = [
  "09:00-10:00",
  "12:00-13:00",
  "15:00-16:00",
  "18:00-19:00",
  "20:00-21:00",
] as const;
export const TIME_WINDOW_SET = new Set<string>(TIME_WINDOWS);
export const WALKING_SERVICE_TYPES = [
  "牵绳遛狗",
  "饮水补给",
  "排便清理",
  "拍照反馈",
] as const;

export const setIfNonEmpty = <K extends string>(
  target: Partial<Record<K, string>>,
  key: K,
  value: string | undefined,
): void => {
  if (value !== undefined && value.length > 0) {
    target[key] = value;
  }
};

export const setIfIso = <K extends string>(
  target: Partial<Record<K, string>>,
  key: K,
  timestampMs: null | number | undefined,
): void => {
  if (timestampMs !== null && timestampMs !== undefined) {
    target[key] = toIsoString(timestampMs);
  }
};

export const setIfPositive = <K extends string>(
  target: Partial<Record<K, number>>,
  key: K,
  value: null | number | undefined,
): void => {
  if (value !== null && value !== undefined && value > 0) {
    target[key] = value;
  }
};

export const setIfNonZero = <K extends string>(
  target: Partial<Record<K, number>>,
  key: K,
  value: null | number | undefined,
): void => {
  if (value !== null && value !== undefined && value !== 0) {
    target[key] = value;
  }
};

export const setIfNonEmptyList = <Item, K extends string>(
  target: Partial<Record<K, Item[]>>,
  key: K,
  values: readonly Item[],
): void => {
  if (values.length > 0) {
    target[key] = [...values];
  }
};

export const nonEmptyStrings = (
  values: readonly string[] | undefined,
): string[] => {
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

export const normalizeServiceCategory = (raw: string | undefined): string => {
  const normalized = normalizeTrimmed(raw).toUpperCase();

  return normalized.length === 0 ? "FEEDING" : normalized;
};

export const isServiceCategory = (value: string): value is ServiceCategory => {
  return value === "FEEDING" || value === "WALKING";
};

export const isTaskMode = (value: string): value is Doc<"tasks">["mode"] => {
  return value === "bid" || value === "fixed" || value === "direct";
};

export const effectiveAcceptedCategories = (
  user: Doc<"users">,
): readonly ServiceCategory[] => {
  return user.acceptedCategories.length > 0
    ? user.acceptedCategories
    : ["FEEDING", "WALKING"];
};

export const effectiveMaxDogWeight = (user: Doc<"users">): number => {
  return user.maxDogWeightKg > 0 ? user.maxDogWeightKg : MAX_WALK_DOG_WEIGHT_KG;
};

export const effectiveServiceRadiusKm = (user: Doc<"users">): number => {
  return user.serviceRadiusKm > 0 &&
    user.serviceRadiusKm <= MAX_DISPATCH_RADIUS_KM
    ? user.serviceRadiusKm
    : DEFAULT_DISPATCH_RADIUS_KM;
};

export const getEffectiveStudentFields = (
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

export const isStudentVerificationActive = (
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

export const computeSitterBadges = (
  user: Doc<"users">,
  now: number,
): string[] => {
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

export const studentVerificationLabel = (
  user: Doc<"users">,
  now: number,
): string => {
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

export const getUserOrThrow = async (
  ctx: MutationCtx | QueryCtx,
  userId: Id<"users">,
): Promise<Doc<"users">> => {
  const user = await ctx.db.get("users", userId);

  if (user === null) {
    throw createAppError("NOT_FOUND", "用户不存在");
  }

  return user;
};

export const getTaskByRawIdOrThrow = async (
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

export const getOrderByRawIdOrThrow = async (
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

export const encryptField = async (
  scope: string,
  plaintext: string,
  piiKeys: null | PiiKeySet,
): Promise<string> => {
  if (piiKeys === null || plaintext.length === 0) {
    return plaintext;
  }

  return await encryptPii(scope, plaintext, piiKeys);
};

export const loadDecryptedOwnerAddressDetail = async (
  ctx: MutationCtx | QueryCtx,
  ownerId: Id<"users">,
  piiKeys: null | PiiKeySet,
): Promise<null | string> => {
  const row = await ctx.db
    .query("ownerAddresses")
    .withIndex("by_owner_id", (q) => q.eq("ownerId", ownerId))
    .first();

  if (row === null) {
    return null;
  }

  return await decryptPii(PII_SCOPE_ADDRESS_DETAIL, row.detail, piiKeys);
};
