import { mergedStream, stream } from "convex-helpers/server/stream";

import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import type { TaskStatus } from "./constants";
import type { TaskView } from "./validators";

import { batchGetById } from "../../lib/db";
import { createAppError } from "../../lib/errors";
import {
  DEFAULT_DISPATCH_RADIUS_KM,
  getGeohashSearchPrefixes,
  haversineDistanceKm,
  isValidCoord,
  roundKm,
} from "../../lib/geo";
import { getConfiguredPiiKeySet } from "../../lib/piiCrypto";
import schema from "../../schema";
import {
  effectiveAcceptedCategories,
  effectiveMaxDogWeight,
  effectiveServiceRadiusKm,
  getUserOrThrow,
} from "../../users/model";
import {
  assertSitterWithinTaskRadius,
  BIDDING_FILTER_STATUSES,
  COMPLETED_FILTER_STATUSES,
  FULFILLING_FILTER_STATUSES,
  getOrderByRawIdOrThrow,
  getTaskByRawIdOrThrow,
  isDirectTask,
  isTargetedDirectTask,
  SITTER_COMPLETED_ORDER_STATUSES,
  SITTER_ONGOING_ORDER_STATUSES,
} from "./constants";
import { buildSitterTaskView, buildTaskView } from "./views";

const AVAILABLE_TASKS_LEGACY_LIMIT = 100;
const AVAILABLE_TASKS_PER_CELL_LIMIT = 50;
const MAX_AVAILABLE_TASKS = 50;
const MAX_STUDENT_BIDS_QUERY_LIMIT = 100;
const MAX_STUDENT_TASKS_LIMIT = 50;

export const listOwnerTasksData = async (
  ctx: QueryCtx,
  ownerId: Id<"users">,
  filter: string,
  now: number,
): Promise<TaskView[]> => {
  const [owner, piiKeys] = await Promise.all([
    getUserOrThrow(ctx, ownerId),
    getConfiguredPiiKeySet(),
  ]);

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

  const orderIds = taskDocs
    .map((task) => task.orderId)
    .filter((orderId): orderId is Id<"orders"> => orderId !== null);
  const ordersById = await batchGetById(ctx.db, "orders", orderIds);

  const userIds: Id<"users">[] = [];

  for (const task of taskDocs) {
    if (isDirectTask(task)) {
      userIds.push(task.targetSitterId);
    }

    const order =
      task.orderId !== null ? ordersById.get(task.orderId) : undefined;

    if (order !== undefined) {
      userIds.push(order.studentId);
    }
  }

  const usersById = await batchGetById(ctx.db, "users", userIds);
  const preloaded = {
    ordersById,
    usersById,
    viewerUser: owner,
  };

  return await Promise.all(
    taskDocs.map(
      async (task) =>
        await buildTaskView(ctx, task, ownerId, {
          detail: false,
          now,
          ownerView: true,
          piiKeys,
          preloaded,
        }),
    ),
  );
};

const canViewClosedTaskAsStudent = async (
  ctx: QueryCtx,
  task: Doc<"tasks">,
  viewerId: Id<"users">,
): Promise<boolean> => {
  if (task.ownerId === viewerId || task.targetSitterId === viewerId) {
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
    if (isDirectTask(task) && task.targetSitterId !== viewerId) {
      throw createAppError(
        "FORBIDDEN",
        "该任务为指定直约单，仅被指定宠护师可查看",
      );
    }

    const isTargetedDirect = isTargetedDirectTask(task, viewerId);
    const existingBid = await ctx.db
      .query("bids")
      .withIndex("by_task_id_and_student_id", (q) =>
        q.eq("taskId", task._id).eq("studentId", viewerId),
      )
      .first();
    const hasLiveBid =
      existingBid !== null &&
      (existingBid.status === "ACTIVE" || existingBid.status === "WON");

    if (!hasLiveBid && !isTargetedDirect) {
      assertSitterWithinTaskRadius(viewer, task, {
        locationRequiredMessage:
          "请先开启定位，系统会按你的服务半径匹配周边任务",
      });
    }
  } else {
    const allowed = await canViewClosedTaskAsStudent(ctx, task, viewerId);

    if (!allowed) {
      throw createAppError("FORBIDDEN", "无权查看该任务");
    }
  }

  const view = await buildSitterTaskView(ctx, task, viewerId, {
    detail: true,
    now,
    piiKeys,
    preloaded: {
      viewerUser: viewer,
    },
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

  return view;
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

  const preloaded = {
    ordersById: new Map([[order._id, order]]),
  };

  if (role === "owner") {
    if (task.ownerId !== viewerId || order.ownerId !== viewerId) {
      throw createAppError("FORBIDDEN", "无权查看该订单");
    }

    return await buildTaskView(ctx, task, viewerId, {
      detail: true,
      now,
      ownerView: true,
      piiKeys,
      preloaded,
      viewOrderId: order._id,
    });
  }

  if (order.studentId !== viewerId) {
    throw createAppError("FORBIDDEN", "无权查看该订单");
  }

  return await buildSitterTaskView(ctx, task, viewerId, {
    detail: true,
    now,
    piiKeys,
    preloaded,
    viewOrderId: order._id,
  });
};

const queryTasksByGeohashCell = async (
  ctx: QueryCtx,
  precision: 4 | 5,
  cell: string | undefined,
  now: number,
  limit: number,
): Promise<Doc<"tasks">[]> => {
  return precision === 5
    ? await ctx.db
        .query("tasks")
        .withIndex("by_status_and_geohash5_and_bid_deadline_at", (q) =>
          q
            .eq("status", "BIDDING")
            .eq("geohash5", cell)
            .gt("bidDeadlineAt", now),
        )
        .take(limit)
    : await ctx.db
        .query("tasks")
        .withIndex("by_status_and_geohash4_and_bid_deadline_at", (q) =>
          q
            .eq("status", "BIDDING")
            .eq("geohash4", cell)
            .gt("bidDeadlineAt", now),
        )
        .take(limit);
};

export const queryAvailableTaskCandidates = async (
  ctx: QueryCtx,
  params: {
    lat: number;
    lng: number;
    now: number;
    radiusKm: number;
  },
): Promise<Doc<"tasks">[]> => {
  const precision: 4 | 5 =
    params.radiusKm <= DEFAULT_DISPATCH_RADIUS_KM ? 5 : 4;
  const cells = getGeohashSearchPrefixes(
    params.lat,
    params.lng,
    params.radiusKm,
    precision,
  );
  const batches = await Promise.all([
    ...cells.map(
      async (cell) =>
        await queryTasksByGeohashCell(
          ctx,
          precision,
          cell,
          params.now,
          AVAILABLE_TASKS_PER_CELL_LIMIT,
        ),
    ),
    queryTasksByGeohashCell(
      ctx,
      precision,
      undefined,
      params.now,
      AVAILABLE_TASKS_LEGACY_LIMIT,
    ),
  ]);

  const byId = new Map<Id<"tasks">, Doc<"tasks">>();

  for (const batch of batches) {
    for (const task of batch) {
      byId.set(task._id, task);
    }
  }

  return [...byId.values()];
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
      "请先开启定位，系统会按你的服务半径匹配周边任务",
    );
  }

  const radius = effectiveServiceRadiusKm(student);
  const acceptedCategories = effectiveAcceptedCategories(student);
  const maxDogWeight = effectiveMaxDogWeight(student);
  const [geoCandidates, directCandidates] = await Promise.all([
    queryAvailableTaskCandidates(ctx, {
      lat: studentLat,
      lng: studentLng,
      now,
      radiusKm: radius,
    }),
    ctx.db
      .query("tasks")
      .withIndex("by_target_sitter_id_and_status", (q) =>
        q.eq("targetSitterId", studentId).eq("status", "BIDDING"),
      )
      .order("desc")
      .take(AVAILABLE_TASKS_PER_CELL_LIMIT),
  ]);

  const candidateById = new Map<Id<"tasks">, Doc<"tasks">>();

  for (const task of geoCandidates) {
    candidateById.set(task._id, task);
  }

  for (const task of directCandidates) {
    if (task.mode === "direct" && task.bidDeadlineAt > now) {
      candidateById.set(task._id, task);
    }
  }

  const matched: {
    distanceKm: number;
    isTargetedDirect: boolean;
    task: Doc<"tasks">;
  }[] = [];

  for (const task of candidateById.values()) {
    if (task.ownerId === studentId) {
      continue;
    }

    if (isDirectTask(task) && task.targetSitterId !== studentId) {
      continue;
    }

    const isTargetedDirect = isTargetedDirectTask(task, studentId);

    if (!isTargetedDirect) {
      if (!acceptedCategories.includes(task.serviceCategory)) {
        continue;
      }

      if (
        task.serviceCategory === "WALKING" &&
        (task.dogWeightKg ?? 0) > maxDogWeight
      ) {
        continue;
      }
    }

    const taskLat = task.latitude ?? 0;
    const taskLng = task.longitude ?? 0;
    const validTaskCoord = isValidCoord(taskLat, taskLng);

    if (!validTaskCoord && !isTargetedDirect) {
      continue;
    }

    const distance = validTaskCoord
      ? haversineDistanceKm(studentLat, studentLng, taskLat, taskLng)
      : 0;

    if (!isTargetedDirect && distance > radius) {
      continue;
    }

    matched.push({
      distanceKm: roundKm(distance),
      isTargetedDirect,
      task,
    });
  }

  matched.sort((left, right) => {
    if (left.isTargetedDirect !== right.isTargetedDirect) {
      return left.isTargetedDirect ? -1 : 1;
    }

    if (left.distanceKm !== right.distanceKm) {
      return left.distanceKm - right.distanceKm;
    }

    if (left.task.startAt !== right.task.startAt) {
      return left.task.startAt - right.task.startAt;
    }

    return right.task._creationTime - left.task._creationTime;
  });

  const topMatched = matched.slice(0, MAX_AVAILABLE_TASKS);
  const preloaded = {
    viewerUser: student,
  };

  return await Promise.all(
    topMatched.map(async ({ distanceKm, task }) => {
      const view = await buildSitterTaskView(ctx, task, studentId, {
        detail: false,
        now,
        piiKeys,
        preloaded,
      });

      view.distanceKm = distanceKm;

      return view;
    }),
  );
};

export const listStudentTasksData = async (
  ctx: QueryCtx,
  studentId: Id<"users">,
  now: number,
): Promise<TaskView[]> => {
  const db = stream(ctx.db, schema);
  const [
    student,
    recentBids,
    directTasks,
    ongoingOrders,
    completedOrders,
    piiKeys,
  ] = await Promise.all([
    getUserOrThrow(ctx, studentId),
    ctx.db
      .query("bids")
      .withIndex("by_student_id", (q) => q.eq("studentId", studentId))
      .order("desc")
      .take(MAX_STUDENT_BIDS_QUERY_LIMIT),
    ctx.db
      .query("tasks")
      .withIndex("by_target_sitter_id_and_status", (q) =>
        q.eq("targetSitterId", studentId).eq("status", "BIDDING"),
      )
      .order("desc")
      .take(MAX_STUDENT_TASKS_LIMIT),
    mergedStream(
      SITTER_ONGOING_ORDER_STATUSES.map((status) =>
        db
          .query("orders")
          .withIndex("by_student_id_and_status", (q) =>
            q.eq("studentId", studentId).eq("status", status),
          )
          .order("desc"),
      ),
      ["_creationTime"],
    ).take(MAX_STUDENT_TASKS_LIMIT),
    mergedStream(
      SITTER_COMPLETED_ORDER_STATUSES.map((status) =>
        db
          .query("orders")
          .withIndex("by_student_id_and_status", (q) =>
            q.eq("studentId", studentId).eq("status", status),
          )
          .order("desc"),
      ),
      ["_creationTime"],
    ).take(MAX_STUDENT_TASKS_LIMIT),
    getConfiguredPiiKeySet(),
  ]);

  const tasksById = new Map<Id<"tasks">, Doc<"tasks">>();

  for (const task of directTasks) {
    if (task.mode === "direct" && task.ownerId !== studentId) {
      tasksById.set(task._id, task);
    }
  }

  const studentOrders = [...ongoingOrders, ...completedOrders];
  const bidTaskIdSet = new Set(recentBids.map((bid) => bid.taskId));
  const missingTaskIds = [
    ...studentOrders.map((order) => order.taskId),
    ...recentBids.map((bid) => bid.taskId),
  ].filter((taskId) => !tasksById.has(taskId));
  const loadedTasks = await batchGetById(ctx.db, "tasks", missingTaskIds);

  const ongoingOrderTaskIds = new Set<Id<"tasks">>();
  const completedOrderTaskIds = new Set<Id<"tasks">>();

  for (const order of ongoingOrders) {
    const task = tasksById.get(order.taskId) ?? loadedTasks.get(order.taskId);

    if (task !== undefined && task.orderId === order._id) {
      tasksById.set(task._id, task);
      ongoingOrderTaskIds.add(task._id);
    }
  }

  for (const order of completedOrders) {
    const task = tasksById.get(order.taskId) ?? loadedTasks.get(order.taskId);

    if (task !== undefined && task.orderId === order._id) {
      tasksById.set(task._id, task);
      completedOrderTaskIds.add(task._id);
    }
  }

  for (const taskId of bidTaskIdSet) {
    const task = loadedTasks.get(taskId);

    if (task !== undefined) {
      tasksById.set(taskId, task);
    }
  }

  const isPendingDirect = (task: Doc<"tasks">): boolean =>
    isTargetedDirectTask(task, studentId) &&
    task.status === "BIDDING" &&
    task.bidDeadlineAt > now;

  const getStudentTaskPriority = (task: Doc<"tasks">): number => {
    if (isPendingDirect(task)) {
      return 0;
    }

    if (ongoingOrderTaskIds.has(task._id)) {
      return 1;
    }

    if (completedOrderTaskIds.has(task._id)) {
      return 2;
    }

    if (task.status === "BIDDING") {
      return 3;
    }

    return 4;
  };

  const tasks = [...tasksById.values()]
    .toSorted((left, right) => {
      const leftPriority = getStudentTaskPriority(left);
      const rightPriority = getStudentTaskPriority(right);

      if (leftPriority !== rightPriority) {
        return leftPriority - rightPriority;
      }

      if (leftPriority === 2 || leftPriority === 4) {
        return right.startAt - left.startAt;
      }

      return left.startAt - right.startAt;
    })
    .slice(0, MAX_STUDENT_TASKS_LIMIT);

  const myBidByTaskId = new Map<Id<"tasks">, Doc<"bids"> | null>();

  for (const bid of recentBids) {
    if (!myBidByTaskId.has(bid.taskId)) {
      myBidByTaskId.set(bid.taskId, bid);
    }
  }

  if (recentBids.length < MAX_STUDENT_BIDS_QUERY_LIMIT) {
    for (const task of tasks) {
      if (!myBidByTaskId.has(task._id)) {
        myBidByTaskId.set(task._id, null);
      }
    }
  }

  const ordersById = new Map<Id<"orders">, Doc<"orders">>();

  for (const order of studentOrders) {
    ordersById.set(order._id, order);
  }

  const missingOrderIds = tasks
    .map((task) => task.orderId)
    .filter(
      (orderId): orderId is Id<"orders"> =>
        orderId !== null && !ordersById.has(orderId),
    );

  if (missingOrderIds.length > 0) {
    const loadedOrders = await batchGetById(ctx.db, "orders", missingOrderIds);

    for (const [orderId, order] of loadedOrders) {
      ordersById.set(orderId, order);
    }
  }

  const preloaded = {
    myBidByTaskId,
    ordersById,
    viewerUser: student,
  };

  return await Promise.all(
    tasks.map(
      async (task) =>
        await buildSitterTaskView(ctx, task, studentId, {
          detail: false,
          includePricing: false,
          includeVisits: true,
          now,
          piiKeys,
          preloaded,
        }),
    ),
  );
};
