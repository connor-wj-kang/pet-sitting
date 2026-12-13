import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import type { TaskView } from "./validators";

import { createAppError } from "../../lib/errors";
import { haversineDistanceKm, isValidCoord } from "../../lib/geo";
import { getConfiguredPiiKeySet } from "../../lib/piiCrypto";
import { normalizeTrimmed } from "../../lib/text";
import {
  resolveOwnedStorageId,
  resolveOwnedStorageIds,
} from "../../uploads/model";
import {
  AUTO_CONFIRM_DELAY_MS,
  getMinServiceDurationSeconds,
  getOrderByRawIdOrThrow,
  isStrictFulfillment,
  MAX_CHECKIN_DISTANCE_KM,
  MAX_PHOTOS_PER_COMPLETE,
  MAX_VISIT_DAYS,
  MIN_PHOTOS_PER_COMPLETE,
  nonEmptyStrings,
} from "./constants";
import { buildTaskView, sanitizeTaskViewForSitter } from "./views";

const loadTaskVisits = async (
  ctx: MutationCtx,
  taskId: Id<"tasks">,
): Promise<Doc<"taskVisits">[]> => {
  return await ctx.db
    .query("taskVisits")
    .withIndex("by_task_id_and_day_index", (q) => q.eq("taskId", taskId))
    .order("asc")
    .take(MAX_VISIT_DAYS);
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

  const visits = await loadTaskVisits(ctx, task._id);
  const targetVisit = resolveRequestedDayIndex(
    visits,
    params.dayIndex,
    "checkin",
  );

  if (order.status === "IN_SERVICE") {
    if (task.orderId !== order._id || task.status !== "IN_SERVICE") {
      throw createAppError("CONFLICT", "订单状态已变化，请刷新后重试");
    }

    if (targetVisit !== null) {
      if (targetVisit.status === "IN_SERVICE") {
        const idempotentView = await buildTaskView(
          ctx,
          task,
          params.studentId,
          {
            detail: true,
            now: params.now,
            ownerView: false,
            piiKeys,
          },
        );

        return sanitizeTaskViewForSitter(idempotentView);
      }

      if (targetVisit.status === "COMPLETED") {
        throw createAppError(
          "CONFLICT",
          `第 ${String(targetVisit.dayIndex)} 天服务已完成，无需重复签到`,
        );
      }

      const unfinishedEarlier = visits.find(
        (visit) =>
          visit.dayIndex < targetVisit.dayIndex && visit.status !== "COMPLETED",
      );

      if (unfinishedEarlier !== undefined) {
        throw createAppError(
          "CONFLICT",
          unfinishedEarlier.status === "IN_SERVICE"
            ? `请先完成第 ${String(unfinishedEarlier.dayIndex)} 天离场完工，再签到第 ${String(targetVisit.dayIndex)} 天`
            : `请按顺序先完成第 ${String(unfinishedEarlier.dayIndex)} 天上门签到`,
        );
      }

      await ctx.db.patch("taskVisits", targetVisit._id, {
        arriveDistanceM,
        arrivePhotoStorageId,
        arrivePhotoUrl: "",
        checkInAt: params.now,
        checkInLat: latitude,
        checkInLng: longitude,
        status: "IN_SERVICE",
      });
    }

    const updatedView = await buildTaskView(ctx, task, params.studentId, {
      detail: true,
      now: params.now,
      ownerView: false,
      piiKeys,
    });

    return sanitizeTaskViewForSitter(updatedView);
  }

  if (order.status !== "PAID") {
    throw createAppError("CONFLICT", "仅已支付订单可签到");
  }

  if (task.orderId !== order._id || task.status !== "BOOKED") {
    throw createAppError("CONFLICT", "订单状态已变化，请刷新后重试");
  }

  if (targetVisit !== null) {
    const unfinishedEarlier = visits.find(
      (visit) =>
        visit.dayIndex < targetVisit.dayIndex && visit.status !== "COMPLETED",
    );

    if (unfinishedEarlier !== undefined) {
      throw createAppError(
        "CONFLICT",
        `请按顺序先完成第 ${String(unfinishedEarlier.dayIndex)} 天上门签到`,
      );
    }
  }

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

  const visits = await loadTaskVisits(ctx, task._id);
  const visit = resolveRequestedDayIndex(visits, params.dayIndex, "checklist");
  const done = nonEmptyStrings(params.checklistDone);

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
    dayIndex?: number;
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

  const visits = await loadTaskVisits(ctx, task._id);
  const targetVisit = resolveRequestedDayIndex(
    visits,
    params.dayIndex,
    "complete",
  );

  if (targetVisit !== null) {
    if (targetVisit.status === "COMPLETED") {
      const idempotentView = await buildTaskView(ctx, task, params.studentId, {
        detail: true,
        now: params.now,
        ownerView: false,
        piiKeys,
      });

      return sanitizeTaskViewForSitter(idempotentView);
    }

    if (targetVisit.status !== "IN_SERVICE") {
      throw createAppError(
        "CONFLICT",
        `请先完成第 ${String(targetVisit.dayIndex)} 天到门签到`,
      );
    }
  }

  const strict = isStrictFulfillment();
  const checkInAtMs = targetVisit?.checkInAt ?? order.checkInAt ?? null;
  const durationSeconds =
    checkInAtMs !== null && params.now > checkInAtMs
      ? Math.floor((params.now - checkInAtMs) / 1000)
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

  const checklistDone = nonEmptyStrings(params.checklistDone);

  if (targetVisit !== null) {
    await ctx.db.patch("taskVisits", targetVisit._id, {
      checklistDone:
        checklistDone.length > 0 ? checklistDone : targetVisit.checklistDone,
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
  }

  const taskPatch = {
    photoStorageIds: mergedPhotoStorageIds,
    photoUrls: [],
  };

  await ctx.db.patch("tasks", task._id, taskPatch);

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
