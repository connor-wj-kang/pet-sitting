import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { PiiKeySet } from "../../lib/piiCrypto";

import { env } from "../../_generated/server";
import { getDocByRawIdOrThrow } from "../../lib/db";
import { createAppError } from "../../lib/errors";
import { encryptPii } from "../../lib/piiCrypto";
import { normalizeTrimmed } from "../../lib/text";
import { toIsoString } from "../../lib/time";

export type BidStatus = Doc<"bids">["status"];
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
export const DEFAULT_SERVICE_AREAS: readonly string[] = [];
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

export const extractPetName = (
  task: null | Pick<Doc<"tasks">, "petSnapshot" | "petSnapshotObj"> | undefined,
): string => {
  if (task === null || task === undefined) {
    return "";
  }

  const objName = (task.petSnapshotObj?.name ?? "").trim();

  if (objName.length > 0) {
    return objName;
  }

  const raw = task.petSnapshot.trim();

  if (raw.startsWith("{")) {
    try {
      const parsed: unknown = JSON.parse(raw);

      if (
        typeof parsed === "object" &&
        parsed !== null &&
        "name" in parsed &&
        typeof parsed.name === "string"
      ) {
        const trimmed = parsed.name.trim();

        if (trimmed.length > 0) {
          return trimmed;
        }
      }
    } catch {
      return raw;
    }
  }

  return raw;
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

export const transitionOrderBidsTx = async (
  ctx: MutationCtx,
  taskId: Id<"tasks">,
  fromStatuses: readonly BidStatus[],
  nextStatus: BidStatus,
  now: number,
  options?: { excludeBidId?: Id<"bids"> },
): Promise<void> => {
  for (const status of fromStatuses) {
    for await (const bid of ctx.db
      .query("bids")
      .withIndex("by_task_id_and_status", (q) =>
        q.eq("taskId", taskId).eq("status", status),
      )) {
      if (
        options?.excludeBidId !== undefined &&
        bid._id === options.excludeBidId
      ) {
        continue;
      }

      await ctx.db.patch("bids", bid._id, {
        status: nextStatus,
        updatedAt: now,
      });
    }
  }
};

export const getTaskByRawIdOrThrow = async (
  ctx: MutationCtx | QueryCtx,
  rawTaskId: string,
): Promise<Doc<"tasks">> => {
  return await getDocByRawIdOrThrow(ctx, "tasks", rawTaskId, "任务不存在");
};

export const getOrderByRawIdOrThrow = async (
  ctx: MutationCtx | QueryCtx,
  rawOrderId: string,
): Promise<Doc<"orders">> => {
  return await getDocByRawIdOrThrow(ctx, "orders", rawOrderId, "订单不存在");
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
