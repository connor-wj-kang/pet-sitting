import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import type { TaskView } from "./validators";

import { createAppError } from "../../lib/errors";
import { haversineDistanceKm, isValidCoord } from "../../lib/geo";
import { getConfiguredPiiKeySet } from "../../lib/piiCrypto";
import { charLength, normalizeTrimmed } from "../../lib/text";
import {
  getShanghaiDateString,
  parseShanghaiDateStartMs,
  parseShanghaiDateTimeMs,
} from "../../lib/time";
import {
  resolveOwnedStorageId,
  resolveOwnedStorageIds,
} from "../../uploads/model";
import { getActiveUserOrThrow } from "../../users/model";
import {
  AUTO_CONFIRM_DELAY_MS,
  getMinServiceDurationSeconds,
  getOrderByRawIdOrThrow,
  HOUR_MS,
  isStrictFulfillment,
  MAX_CHECKIN_DISTANCE_KM,
  MAX_CHECKLIST_ITEM_CHARS,
  MAX_CHECKLIST_ITEMS,
  MAX_PHOTOS_PER_COMPLETE,
  MAX_VISIT_DAYS,
  MIN_PHOTOS_PER_COMPLETE,
  nonEmptyStrings,
} from "./constants";
import { buildSitterTaskView } from "./views";

const CHECK_IN_EARLY_WINDOW_MS = 2 * HOUR_MS;

type FulfillmentEvidenceMessages = {
  farFromTask: string;
  invalidCoords: string;
  missingCoords: string;
  missingPhoto: string;
};

const CHECKIN_EVIDENCE_MESSAGES: FulfillmentEvidenceMessages = {
  farFromTask: "当前位置距离服务地址超过 500 米，请到达现场后再签到",
  invalidCoords: "签到定位坐标无效",
  missingCoords: "请先开启定位并在服务地址 500 米内签到",
  missingPhoto: "到场签到需用相机现拍 1 张到门照",
};

const LEAVE_EVIDENCE_MESSAGES: FulfillmentEvidenceMessages = {
  farFromTask: "离场定位距离服务地址超过 500 米，请在现场关门确认后提交",
  invalidCoords: "离场定位坐标无效",
  missingCoords: "离场提交需获取当前定位以确认现场离场",
  missingPhoto: "离场前需用相机现拍 1 张关门/反锁确认照",
};

const validateFulfillmentEvidence = async (
  ctx: MutationCtx,
  params: {
    latitude: number | undefined;
    longitude: number | undefined;
    messages: FulfillmentEvidenceMessages;
    photo: string | undefined;
    strict: boolean;
    studentId: Id<"users">;
    task: Pick<Doc<"tasks">, "latitude" | "longitude">;
  },
): Promise<{
  distanceM: number;
  latitude: number;
  longitude: number;
  photoStorageId: Id<"_storage"> | null;
}> => {
  const latitude = params.latitude ?? 0;
  const longitude = params.longitude ?? 0;
  const hasCoords = latitude !== 0 || longitude !== 0;

  if (params.strict && !hasCoords) {
    throw createAppError("VALIDATION_ERROR", params.messages.missingCoords);
  }

  let distanceM = 0;

  if (hasCoords) {
    if (!isValidCoord(latitude, longitude)) {
      throw createAppError("VALIDATION_ERROR", params.messages.invalidCoords);
    }

    if (
      params.task.latitude !== null &&
      params.task.longitude !== null &&
      isValidCoord(params.task.latitude, params.task.longitude)
    ) {
      const distKm = haversineDistanceKm(
        latitude,
        longitude,
        params.task.latitude,
        params.task.longitude,
      );

      if (distKm > MAX_CHECKIN_DISTANCE_KM) {
        throw createAppError("FORBIDDEN", params.messages.farFromTask);
      }

      distanceM = Math.floor(distKm * 1000);
    }
  }

  const rawPhoto = normalizeTrimmed(params.photo);

  if (params.strict && rawPhoto.length === 0) {
    throw createAppError("VALIDATION_ERROR", params.messages.missingPhoto);
  }

  const { storageId: photoStorageId } = await resolveOwnedStorageId(
    ctx,
    rawPhoto,
    params.studentId,
  );

  return {
    distanceM,
    latitude,
    longitude,
    photoStorageId,
  };
};

const loadOrderVisits = async (
  ctx: MutationCtx,
  orderId: Id<"orders">,
): Promise<Doc<"taskVisits">[]> => {
  return await ctx.db
    .query("taskVisits")
    .withIndex("by_order_id_and_day_index", (q) => q.eq("orderId", orderId))
    .order("asc")
    .take(MAX_VISIT_DAYS);
};

const resolveEarliestCheckInAt = (
  task: Pick<Doc<"tasks">, "startAt">,
  targetVisit: null | Pick<Doc<"taskVisits">, "timeWindow" | "visitDate">,
): { earliestCheckInAt: number; visitDate: string } => {
  if (targetVisit !== null) {
    const dayStartMs = parseShanghaiDateStartMs(targetVisit.visitDate);

    if (dayStartMs !== null) {
      const scheduledStartMs = parseShanghaiDateTimeMs(
        targetVisit.visitDate,
        targetVisit.timeWindow,
      );

      return {
        earliestCheckInAt:
          scheduledStartMs !== null
            ? Math.max(dayStartMs, scheduledStartMs - CHECK_IN_EARLY_WINDOW_MS)
            : dayStartMs,
        visitDate: targetVisit.visitDate,
      };
    }
  }

  return {
    earliestCheckInAt: task.startAt - CHECK_IN_EARLY_WINDOW_MS,
    visitDate: getShanghaiDateString(task.startAt),
  };
};

const assertVisitCheckInSchedule = (
  task: Pick<Doc<"tasks">, "startAt">,
  targetVisit: null | Pick<
    Doc<"taskVisits">,
    "dayIndex" | "timeWindow" | "visitDate"
  >,
  now: number,
): void => {
  const { earliestCheckInAt, visitDate } = resolveEarliestCheckInAt(
    task,
    targetVisit,
  );

  if (now < earliestCheckInAt) {
    const targetLabel =
      targetVisit !== null
        ? `第 ${String(targetVisit.dayIndex)} 天（${visitDate}）`
        : visitDate;

    throw createAppError(
      "CONFLICT",
      `尚未到达${targetLabel}预约服务签到时间，请于预约开始前 2 小时内签到`,
    );
  }
};

const assertVisitCompleteSchedule = (
  task: Pick<Doc<"tasks">, "startAt">,
  targetVisit: null | Pick<
    Doc<"taskVisits">,
    "dayIndex" | "timeWindow" | "visitDate"
  >,
  checkInAtMs: null | number,
  now: number,
): number => {
  if (checkInAtMs === null) {
    throw createAppError("CONFLICT", "请先到场签到");
  }

  if (now < checkInAtMs) {
    throw createAppError("CONFLICT", "完工时间不能早于签到时间");
  }

  const { earliestCheckInAt, visitDate } = resolveEarliestCheckInAt(
    task,
    targetVisit,
  );

  if (now < earliestCheckInAt) {
    const targetLabel =
      targetVisit !== null
        ? `第 ${String(targetVisit.dayIndex)} 天（${visitDate}）`
        : visitDate;

    throw createAppError(
      "CONFLICT",
      `尚未到达${targetLabel}预约服务时间，无法提交完工`,
    );
  }

  return checkInAtMs;
};

const resolveRequestedDayIndex = (
  visits: readonly Doc<"taskVisits">[],
  requestedDayIndex: number | undefined,
  mode: "checkin" | "checklist" | "complete",
): Doc<"taskVisits"> | null => {
  if (visits.length === 0) {
    return null;
  }

  if (requestedDayIndex !== undefined && requestedDayIndex !== 0) {
    if (!Number.isInteger(requestedDayIndex) || requestedDayIndex < 1) {
      throw createAppError("VALIDATION_ERROR", "服务天数序号无效");
    }

    const matched = visits.find(
      (visit) => visit.dayIndex === requestedDayIndex,
    );

    if (matched === undefined) {
      throw createAppError("VALIDATION_ERROR", "服务天数序号无效");
    }

    return matched;
  }

  const activeVisit = visits.find((visit) => visit.status === "IN_SERVICE");

  if (activeVisit !== undefined) {
    return activeVisit;
  }

  const nextPending = visits.find((visit) => visit.status === "PENDING");

  if (nextPending !== undefined) {
    return nextPending;
  }

  if (mode === "checkin") {
    return visits[0] ?? null;
  }

  return visits.at(-1) ?? null;
};

const mergePhotoStorageIds = (
  existing: readonly Id<"_storage">[] | undefined,
  added: readonly Id<"_storage">[],
): Id<"_storage">[] => {
  const merged: Id<"_storage">[] = [];
  const seen = new Set<string>();

  for (const id of [...(existing ?? []), ...added]) {
    const key = String(id);

    if (!seen.has(key)) {
      seen.add(key);
      merged.push(id);
    }
  }

  return merged;
};

const sameStringArray = (
  left: readonly string[],
  right: readonly string[],
): boolean => {
  return (
    left.length === right.length &&
    left.every((item, index) => item === right[index])
  );
};

const normalizeChecklistDone = (
  values: readonly string[] | undefined,
): string[] => {
  const items = nonEmptyStrings(values);

  if (items.length > MAX_CHECKLIST_ITEMS) {
    throw createAppError("VALIDATION_ERROR", "照护清单最多 20 项");
  }

  const deduped: string[] = [];
  const seen = new Set<string>();

  for (const item of items) {
    if (charLength(item) > MAX_CHECKLIST_ITEM_CHARS) {
      throw createAppError("VALIDATION_ERROR", "单项照护清单不能超过 64 字");
    }

    if (!seen.has(item)) {
      seen.add(item);
      deduped.push(item);
    }
  }

  return deduped;
};

const assertNoUnfinishedEarlierVisit = (
  visits: readonly Doc<"taskVisits">[],
  targetVisit: Doc<"taskVisits">,
): void => {
  const unfinishedEarlier = visits.find(
    (visit) =>
      visit.dayIndex < targetVisit.dayIndex && visit.status !== "COMPLETED",
  );

  if (unfinishedEarlier === undefined) {
    return;
  }

  throw createAppError(
    "CONFLICT",
    unfinishedEarlier.status === "IN_SERVICE"
      ? `请先完成第 ${String(unfinishedEarlier.dayIndex)} 天离场完工，再签到第 ${String(targetVisit.dayIndex)} 天`
      : `请按顺序先完成第 ${String(unfinishedEarlier.dayIndex)} 天上门签到`,
  );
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
): Promise<{ changed: boolean; task: TaskView }> => {
  const [, order, piiKeys] = await Promise.all([
    getActiveUserOrThrow(ctx, params.studentId),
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

  const sitterViewOptions = {
    detail: true,
    now: params.now,
    piiKeys,
    viewOrderId: order._id,
  };
  const evidence = await validateFulfillmentEvidence(ctx, {
    latitude: params.latitude,
    longitude: params.longitude,
    messages: CHECKIN_EVIDENCE_MESSAGES,
    photo: params.arrivePhoto,
    strict: isStrictFulfillment(),
    studentId: params.studentId,
    task,
  });

  if (
    order.status === "PENDING_CONFIRM" ||
    order.status === "COMPLETED" ||
    order.status === "SETTLED"
  ) {
    return {
      changed: false,
      task: await buildSitterTaskView(
        ctx,
        task,
        params.studentId,
        sitterViewOptions,
      ),
    };
  }

  const visits = await loadOrderVisits(ctx, order._id);
  const targetVisit = resolveRequestedDayIndex(
    visits,
    params.dayIndex,
    "checkin",
  );

  if (order.status === "IN_SERVICE") {
    if (task.orderId !== order._id || task.status !== "IN_SERVICE") {
      throw createAppError("CONFLICT", "订单状态已变化，请刷新后重试");
    }

    if (targetVisit === null || targetVisit.status === "IN_SERVICE") {
      return {
        changed: false,
        task: await buildSitterTaskView(
          ctx,
          task,
          params.studentId,
          sitterViewOptions,
        ),
      };
    }

    if (targetVisit.status === "COMPLETED") {
      throw createAppError(
        "CONFLICT",
        `第 ${String(targetVisit.dayIndex)} 天服务已完成，无需重复签到`,
      );
    }

    assertNoUnfinishedEarlierVisit(visits, targetVisit);
    assertVisitCheckInSchedule(task, targetVisit, params.now);

    await ctx.db.patch("taskVisits", targetVisit._id, {
      arriveDistanceM: evidence.distanceM,
      arrivePhotoStorageId: evidence.photoStorageId,
      arrivePhotoUrl: "",
      checkInAt: params.now,
      checkInLat: evidence.latitude,
      checkInLng: evidence.longitude,
      status: "IN_SERVICE",
    });

    return {
      changed: true,
      task: await buildSitterTaskView(
        ctx,
        task,
        params.studentId,
        sitterViewOptions,
      ),
    };
  }

  if (order.status !== "PAID") {
    throw createAppError("CONFLICT", "仅已支付订单可签到");
  }

  if (task.orderId !== order._id || task.status !== "BOOKED") {
    throw createAppError("CONFLICT", "订单状态已变化，请刷新后重试");
  }

  if (targetVisit !== null) {
    assertNoUnfinishedEarlierVisit(visits, targetVisit);
  }

  assertVisitCheckInSchedule(task, targetVisit, params.now);

  await ctx.db.patch("orders", order._id, {
    checkInAt: params.now,
    status: "IN_SERVICE",
  });

  const taskPatch = {
    status: "IN_SERVICE" as const,
  };

  await ctx.db.patch("tasks", task._id, taskPatch);

  if (targetVisit !== null) {
    await ctx.db.patch("taskVisits", targetVisit._id, {
      arriveDistanceM: evidence.distanceM,
      arrivePhotoStorageId: evidence.photoStorageId,
      arrivePhotoUrl: "",
      checkInAt: params.now,
      checkInLat: evidence.latitude,
      checkInLng: evidence.longitude,
      status: "IN_SERVICE",
    });
  }

  return {
    changed: true,
    task: await buildSitterTaskView(
      ctx,
      { ...task, ...taskPatch },
      params.studentId,
      sitterViewOptions,
    ),
  };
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
  const [, order, piiKeys] = await Promise.all([
    getActiveUserOrThrow(ctx, params.studentId),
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

  if (task.orderId !== order._id || task.status !== "IN_SERVICE") {
    throw createAppError("CONFLICT", "订单状态已变化，请刷新后重试");
  }

  const visits = await loadOrderVisits(ctx, order._id);
  const visit = resolveRequestedDayIndex(visits, params.dayIndex, "checklist");
  const done = normalizeChecklistDone(params.checklistDone);

  if (visit !== null) {
    if (visit.status === "COMPLETED") {
      throw createAppError("CONFLICT", "当日服务已完成，无法修改照护清单");
    }

    if (visit.status !== "IN_SERVICE") {
      throw createAppError(
        "CONFLICT",
        `请先完成第 ${String(visit.dayIndex)} 天到门签到，再勾选照护清单`,
      );
    }

    if (!sameStringArray(visit.checklistDone, done)) {
      await ctx.db.patch("taskVisits", visit._id, { checklistDone: done });
    }
  }

  return await buildSitterTaskView(ctx, task, params.studentId, {
    detail: true,
    now: params.now,
    piiKeys,
    viewOrderId: order._id,
  });
};

export const completeOrderTx = async (
  ctx: MutationCtx,
  params: {
    checklistDone?: readonly string[];
    dayIndex?: number;
    leaveLatitude?: number;
    leaveLongitude?: number;
    leavePhoto?: string;
    now: number;
    orderId: string;
    photos: readonly string[];
    studentId: Id<"users">;
  },
): Promise<{ changed: boolean; task: TaskView }> => {
  const [, order, piiKeys] = await Promise.all([
    getActiveUserOrThrow(ctx, params.studentId),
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

  const sitterViewOptions = {
    detail: true,
    now: params.now,
    piiKeys,
    viewOrderId: order._id,
  };

  if (
    order.status === "PENDING_CONFIRM" ||
    order.status === "COMPLETED" ||
    order.status === "SETTLED"
  ) {
    return {
      changed: false,
      task: await buildSitterTaskView(
        ctx,
        task,
        params.studentId,
        sitterViewOptions,
      ),
    };
  }

  if (order.status !== "IN_SERVICE") {
    throw createAppError("CONFLICT", "请先到场签到");
  }

  if (task.orderId !== order._id || task.status !== "IN_SERVICE") {
    throw createAppError("CONFLICT", "订单状态已变化，请刷新后重试");
  }

  const visits = await loadOrderVisits(ctx, order._id);
  const targetVisit = resolveRequestedDayIndex(
    visits,
    params.dayIndex,
    "complete",
  );

  if (targetVisit !== null) {
    if (targetVisit.status === "COMPLETED") {
      return {
        changed: false,
        task: await buildSitterTaskView(
          ctx,
          task,
          params.studentId,
          sitterViewOptions,
        ),
      };
    }

    if (targetVisit.status !== "IN_SERVICE") {
      throw createAppError(
        "CONFLICT",
        `请先完成第 ${String(targetVisit.dayIndex)} 天到门签到`,
      );
    }
  }

  const strict = isStrictFulfillment();
  const checkInAtMs = assertVisitCompleteSchedule(
    task,
    targetVisit,
    targetVisit?.checkInAt ?? order.checkInAt ?? null,
    params.now,
  );
  const durationSeconds = Math.floor((params.now - checkInAtMs) / 1000);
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

  const photoRefs = nonEmptyStrings(params.photos);

  if (photoRefs.length > MAX_PHOTOS_PER_COMPLETE) {
    throw createAppError("VALIDATION_ERROR", "服务凭证最多 9 张");
  }

  const checklistDone = normalizeChecklistDone(params.checklistDone);
  const evidence = await validateFulfillmentEvidence(ctx, {
    latitude: params.leaveLatitude,
    longitude: params.leaveLongitude,
    messages: LEAVE_EVIDENCE_MESSAGES,
    photo: params.leavePhoto,
    strict,
    studentId: params.studentId,
    task,
  });

  const { imageStorageIds: photoStorageIds } = await resolveOwnedStorageIds(
    ctx,
    photoRefs,
    params.studentId,
  );

  if (photoStorageIds.length < MIN_PHOTOS_PER_COMPLETE) {
    throw createAppError("VALIDATION_ERROR", "完工需上传至少 2 张现场过程凭证");
  }

  if (targetVisit !== null) {
    await ctx.db.patch("taskVisits", targetVisit._id, {
      checklistDone:
        checklistDone.length > 0 ? checklistDone : targetVisit.checklistDone,
      completedAt: params.now,
      durationSeconds,
      leaveDistanceM: evidence.distanceM,
      leaveLat: evidence.latitude,
      leaveLng: evidence.longitude,
      leavePhotoStorageId: evidence.photoStorageId,
      leavePhotoUrl: "",
      photoStorageIds,
      photoUrls: [],
      status: "COMPLETED",
    });
  }

  const allVisitsCompleted =
    visits.length === 0 ||
    visits.every((visit) =>
      targetVisit !== null && visit._id === targetVisit._id
        ? true
        : visit.status === "COMPLETED",
    );
  const mergedPhotoStorageIds = mergePhotoStorageIds(
    task.photoStorageIds,
    photoStorageIds,
  );

  if (allVisitsCompleted) {
    await ctx.db.patch("orders", order._id, {
      autoConfirmAt: params.now + AUTO_CONFIRM_DELAY_MS,
      completedAt: params.now,
      status: "PENDING_CONFIRM",
    });

    const taskPatch = {
      photoStorageIds: mergedPhotoStorageIds,
      photoUrls: [],
      status: "PENDING_CONFIRM" as const,
    };

    await ctx.db.patch("tasks", task._id, taskPatch);

    return {
      changed: true,
      task: await buildSitterTaskView(
        ctx,
        { ...task, ...taskPatch },
        params.studentId,
        sitterViewOptions,
      ),
    };
  }

  const taskPatch = {
    photoStorageIds: mergedPhotoStorageIds,
    photoUrls: [],
  };

  await ctx.db.patch("tasks", task._id, taskPatch);

  return {
    changed: true,
    task: await buildSitterTaskView(
      ctx,
      { ...task, ...taskPatch },
      params.studentId,
      sitterViewOptions,
    ),
  };
};
