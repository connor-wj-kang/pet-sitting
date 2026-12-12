import type { Id } from "../../_generated/dataModel";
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
  MIN_PHOTOS_PER_COMPLETE,
  nonEmptyStrings,
} from "./constants";
import { buildTaskView, sanitizeTaskViewForSitter } from "./views";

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
  });

  const taskPatch = {
    status: "IN_SERVICE" as const,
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
  });

  const taskPatch = {
    photoStorageIds,
    photoUrls: [],
    status: "PENDING_CONFIRM" as const,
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
