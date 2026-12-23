import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { AppErrorCode } from "../../lib/errors";
import type { PiiKeySet } from "../../lib/piiCrypto";

import { env } from "../../_generated/server";
import { getDocByRawIdOrThrow } from "../../lib/db";
import { createAppError } from "../../lib/errors";
import { haversineDistanceKm, isValidCoord } from "../../lib/geo";
import { encryptPiiValue } from "../../lib/piiCrypto";
import { normalizeTrimmed } from "../../lib/text";
import { effectiveServiceRadiusKm } from "../../users/model";
import {
  BID_DEADLINE_OPTIONS,
  BUDGET_MAX_FEN,
  BUDGET_MIN_FEN,
  FEEDING_SERVICE_TYPES,
  PAYMENT_TIMEOUT_MINUTES,
  TIME_WINDOWS,
  WALKING_SERVICE_TYPES,
} from "../schema";

export {
  BUDGET_MAX_FEN,
  BUDGET_MIN_FEN,
  FEEDING_SERVICE_TYPES,
  PAYMENT_TIMEOUT_MINUTES,
  TIME_WINDOWS,
  WALKING_SERVICE_TYPES,
};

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
export const ALLOWED_BID_DURATIONS = new Set<number>(
  BID_DEADLINE_OPTIONS.map((option) => option.minutes),
);
export const AUTO_CONFIRM_DELAY_MS = DAY_MS;
export const BIDDING_FILTER_STATUSES: readonly TaskStatus[] = [
  "BIDDING",
  "PENDING_PAYMENT",
];
export const COMPLETED_FILTER_STATUSES: readonly TaskStatus[] = [
  "COMPLETED",
  "SETTLED",
];
export const DEFAULT_MIN_FEEDING_MINUTES = 20;
export const DEFAULT_ORDER_MESSAGES_LIMIT = 100;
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
export const MAX_ACTIVE_BIDS_PER_TASK = 50;
export const MAX_ADDRESS_CHARS = 120;
export const MAX_ADVANCE_DAYS = 14;
export const MAX_BID_MESSAGE_CHARS = 200;
export const MAX_BID_REVISIONS = 2;
export const MAX_CHECKIN_DISTANCE_KM = 0.5;
export const MAX_CHECKLIST_ITEM_CHARS = 64;
export const MAX_CHECKLIST_ITEMS = 20;
export const MAX_CLIENT_IP_CHARS = 64;
export const MAX_MESSAGE_CHARS = 500;
export const MAX_NOTE_CHARS = 300;
export const MAX_ORDER_MESSAGES_LIMIT = 200;
export const MAX_PETS_PER_TASK = 3;
export const MAX_PHOTOS_PER_COMPLETE = 9;
export const MAX_REVIEW_COMMENT_CHARS = 500;
export const MAX_REVIEW_DIMENSION_KEY_CHARS = 32;
export const MAX_REVIEW_DIMENSIONS = 10;
export const MAX_SERVICE_DATE_TEXT_CHARS = 40;
export const MAX_USER_AGENT_CHARS = 300;
export const MAX_VISIT_DAYS = 7;
export const MIN_ADVANCE_HOURS = 6;
export const MIN_BID_FEN = 2000;
export const MIN_PHOTOS_PER_COMPLETE = 2;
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
export const PAYMENT_TIMEOUT_MS = PAYMENT_TIMEOUT_MINUTES * MINUTE_MS;
export const PII_SCOPE_TASK_ADDRESS = "tasks.address_detail";
export const PII_SCOPE_TASK_LOCATION = "tasks.location_name";
export const REOPEN_BID_DURATION_MS = 30 * MINUTE_MS;
export const REOPEN_MIN_LEAD_TIME_MS = HOUR_MS;
export const SITTER_COMPLETED_ORDER_STATUSES: readonly OrderStatus[] = [
  "COMPLETED",
  "SETTLED",
];
export const SITTER_ONGOING_ORDER_STATUSES: readonly OrderStatus[] = [
  "DISPUTED",
  "IN_SERVICE",
  "PAID",
  "PENDING_CONFIRM",
  "REFUNDING",
  "UNPAID",
];
export const SITTER_SCHEDULED_ORDER_STATUSES: readonly OrderStatus[] = [
  "COMPLETED",
  "DISPUTED",
  "IN_SERVICE",
  "PAID",
  "PENDING_CONFIRM",
  "REFUNDING",
  "SETTLED",
];
export const SITTER_SCHEDULED_ORDER_STATUS_SET = new Set<OrderStatus>(
  SITTER_SCHEDULED_ORDER_STATUSES,
);
export const SLOT_STEP_MS = 30 * MINUTE_MS;
export const TIME_WINDOW_PATTERN = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/;
export const TIME_WINDOW_SET = new Set<string>(TIME_WINDOWS);

export const isDirectTask = <
  T extends Pick<Doc<"tasks">, "mode" | "targetSitterId">,
>(
  task: T,
): task is T & { mode: "direct"; targetSitterId: Id<"users"> } => {
  return (
    task.mode === "direct" &&
    task.targetSitterId !== null &&
    task.targetSitterId !== undefined
  );
};

export const isTargetedDirectTask = (
  task: Pick<Doc<"tasks">, "mode" | "targetSitterId">,
  sitterId: Id<"users">,
): boolean => {
  return isDirectTask(task) && task.targetSitterId === sitterId;
};

export const assertSitterWithinTaskRadius = (
  sitter: Pick<
    Doc<"users">,
    "serviceLatitude" | "serviceLongitude" | "serviceRadiusKm"
  >,
  task: Pick<Doc<"tasks">, "latitude" | "longitude">,
  options: {
    invalidTaskCoordError?: {
      code: AppErrorCode;
      message: string;
    };
    locationRequiredMessage: string;
  },
): void => {
  const sitterLat = sitter.serviceLatitude ?? 0;
  const sitterLng = sitter.serviceLongitude ?? 0;

  if (!isValidCoord(sitterLat, sitterLng)) {
    throw createAppError("LOCATION_REQUIRED", options.locationRequiredMessage);
  }

  const taskLat = task.latitude ?? 0;
  const taskLng = task.longitude ?? 0;

  if (!isValidCoord(taskLat, taskLng)) {
    if (options.invalidTaskCoordError !== undefined) {
      throw createAppError(
        options.invalidTaskCoordError.code,
        options.invalidTaskCoordError.message,
      );
    }

    throw createAppError("FORBIDDEN", "任务距离超过接单范围");
  }

  const radius = effectiveServiceRadiusKm(sitter);

  if (haversineDistanceKm(sitterLat, sitterLng, taskLat, taskLng) > radius) {
    throw createAppError("FORBIDDEN", "任务距离超过接单范围");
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
  return await encryptPiiValue(scope, plaintext, piiKeys);
};
