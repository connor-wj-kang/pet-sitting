import { mergedStream, stream } from "convex-helpers/server/stream";

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { TaskStatus } from "./constants";
import type { TaskView } from "./validators";

import {
  AGREEMENT_ROLE_OWNER,
  validateAgreementAcceptance,
} from "../../legal/model";
import { createAppError } from "../../lib/errors";
import {
  encodeGeohash,
  getGeohashSearchPrefixes,
  haversineDistanceKm,
  isValidCoord,
  roundKm,
} from "../../lib/geo";
import { getConfiguredPiiKeySet } from "../../lib/piiCrypto";
import { charLength, normalizeTrimmed } from "../../lib/text";
import {
  formatShanghaiDateOption,
  getShanghaiDateString,
  parseShanghaiDateStartMs,
  parseShanghaiDateTimeMs,
} from "../../lib/time";
import { closePaymentsForOrderTx } from "../../payments/model";
import schema from "../../schema";
import { upsertAgreementAcceptanceTx } from "./agreements";
import {
  ALLOWED_BID_DURATIONS,
  BIDDING_FILTER_STATUSES,
  BUDGET_MAX_FEN,
  BUDGET_MIN_FEN,
  COMPLETED_FILTER_STATUSES,
  DAY_MS,
  effectiveAcceptedCategories,
  effectiveMaxDogWeight,
  effectiveServiceRadiusKm,
  encryptField,
  FEEDING_SERVICE_TYPES,
  FULFILLING_FILTER_STATUSES,
  getOrderByRawIdOrThrow,
  getTaskByRawIdOrThrow,
  getUserOrThrow,
  HOUR_MS,
  isServiceCategory,
  isTaskMode,
  loadDecryptedOwnerAddressDetail,
  MAX_ADDRESS_CHARS,
  MAX_ADVANCE_DAYS,
  MAX_NOTE_CHARS,
  MAX_PETS_PER_TASK,
  MAX_VISIT_DAYS,
  MAX_WALK_DOG_WEIGHT_KG,
  MIN_ADVANCE_HOURS,
  MINUTE_MS,
  NON_REOPENABLE_ORDER_STATUSES,
  nonEmptyStrings,
  normalizeServiceCategory,
  PII_SCOPE_ADDRESS_DETAIL,
  PII_SCOPE_ADDRESS_NAME,
  PII_SCOPE_TASK_ADDRESS,
  PII_SCOPE_TASK_LOCATION,
  releaseStudentSlotsTx,
  REOPEN_BID_DURATION_MS,
  TIME_WINDOW_SET,
  WALKING_SERVICE_TYPES,
} from "./constants";
import { buildTaskView, sanitizeTaskViewForSitter } from "./views";

type StoredPetSnapshot = NonNullable<Doc<"tasks">["petSnapshotObj"]>;

const AVAILABLE_TASKS_LEGACY_LIMIT = 100;
const AVAILABLE_TASKS_PER_CELL_LIMIT = 50;
const MAX_STUDENT_BIDS_QUERY_LIMIT = 100;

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
    const isDirectTask =
      task.mode === "direct" &&
      task.targetSitterId !== null &&
      task.targetSitterId !== undefined;

    if (isDirectTask && task.targetSitterId !== viewerId) {
      throw createAppError(
        "FORBIDDEN",
        "该任务为指定直约单，仅被指定宠护师可查看",
      );
    }

    const isTargetedDirect = isDirectTask && task.targetSitterId === viewerId;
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
      const studentLat = viewer.serviceLatitude ?? 0;
      const studentLng = viewer.serviceLongitude ?? 0;

      if (!isValidCoord(studentLat, studentLng)) {
        throw createAppError(
          "LOCATION_REQUIRED",
          "请先开启定位，系统会按你的服务半径匹配周边任务",
        );
      }

      const taskLat = task.latitude ?? 0;
      const taskLng = task.longitude ?? 0;
      const radius = effectiveServiceRadiusKm(viewer);

      if (
        !isValidCoord(taskLat, taskLng) ||
        haversineDistanceKm(studentLat, studentLng, taskLat, taskLng) > radius
      ) {
        throw createAppError("FORBIDDEN", "任务距离超过接单范围");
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

export const queryAvailableTaskCandidates = async (
  ctx: QueryCtx,
  params: {
    lat: number;
    lng: number;
    now: number;
    radiusKm: number;
  },
): Promise<Doc<"tasks">[]> => {
  const rawPrefixes = getGeohashSearchPrefixes(
    params.lat,
    params.lng,
    params.radiusKm,
  );
  const useGeohash5 = (rawPrefixes[0]?.length ?? 5) >= 5;

  let batches: Doc<"tasks">[][];

  if (useGeohash5) {
    const cells = [...new Set(rawPrefixes.map((prefix) => prefix.slice(0, 5)))];

    batches = await Promise.all([
      ...cells.map(
        async (cell) =>
          await ctx.db
            .query("tasks")
            .withIndex("by_status_and_geohash5_and_bid_deadline_at", (q) =>
              q
                .eq("status", "BIDDING")
                .eq("geohash5", cell)
                .gt("bidDeadlineAt", params.now),
            )
            .take(AVAILABLE_TASKS_PER_CELL_LIMIT),
      ),
      ctx.db
        .query("tasks")
        .withIndex("by_status_and_geohash5_and_bid_deadline_at", (q) =>
          q
            .eq("status", "BIDDING")
            .eq("geohash5", undefined)
            .gt("bidDeadlineAt", params.now),
        )
        .take(AVAILABLE_TASKS_LEGACY_LIMIT),
    ]);
  } else {
    const cells = [...new Set(rawPrefixes.map((prefix) => prefix.slice(0, 4)))];

    batches = await Promise.all([
      ...cells.map(
        async (cell) =>
          await ctx.db
            .query("tasks")
            .withIndex("by_status_and_geohash4_and_bid_deadline_at", (q) =>
              q
                .eq("status", "BIDDING")
                .eq("geohash4", cell)
                .gt("bidDeadlineAt", params.now),
            )
            .take(AVAILABLE_TASKS_PER_CELL_LIMIT),
      ),
      ctx.db
        .query("tasks")
        .withIndex("by_status_and_geohash4_and_bid_deadline_at", (q) =>
          q
            .eq("status", "BIDDING")
            .eq("geohash4", undefined)
            .gt("bidDeadlineAt", params.now),
        )
        .take(AVAILABLE_TASKS_LEGACY_LIMIT),
    ]);
  }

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
      .withIndex("by_target_sitter_id", (q) =>
        q.eq("targetSitterId", studentId),
      )
      .order("desc")
      .take(AVAILABLE_TASKS_PER_CELL_LIMIT),
  ]);

  const candidateById = new Map<Id<"tasks">, Doc<"tasks">>();

  for (const task of geoCandidates) {
    candidateById.set(task._id, task);
  }

  for (const task of directCandidates) {
    if (
      task.mode === "direct" &&
      task.status === "BIDDING" &&
      task.bidDeadlineAt > now
    ) {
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

    const isDirectTask =
      task.mode === "direct" &&
      task.targetSitterId !== null &&
      task.targetSitterId !== undefined;

    if (isDirectTask && task.targetSitterId !== studentId) {
      continue;
    }

    const isTargetedDirect = isDirectTask && task.targetSitterId === studentId;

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

  const [recentBids, directTasks, piiKeys] = await Promise.all([
    ctx.db
      .query("bids")
      .withIndex("by_student_id", (q) => q.eq("studentId", studentId))
      .order("desc")
      .take(MAX_STUDENT_BIDS_QUERY_LIMIT),
    ctx.db
      .query("tasks")
      .withIndex("by_target_sitter_id", (q) =>
        q.eq("targetSitterId", studentId),
      )
      .order("desc")
      .take(MAX_STUDENT_BIDS_QUERY_LIMIT),
    getConfiguredPiiKeySet(),
  ]);

  const tasksById = new Map<Id<"tasks">, Doc<"tasks">>();

  for (const task of directTasks) {
    if (task.mode === "direct" && task.ownerId !== studentId) {
      tasksById.set(task._id, task);
    }
  }

  const missingTaskIds: Id<"tasks">[] = [];
  const seenMissing = new Set<Id<"tasks">>();

  for (const bid of recentBids) {
    if (!tasksById.has(bid.taskId) && !seenMissing.has(bid.taskId)) {
      seenMissing.add(bid.taskId);
      missingTaskIds.push(bid.taskId);
    }
  }

  const loadedTasks = await Promise.all(
    missingTaskIds.map(async (taskId) => await ctx.db.get("tasks", taskId)),
  );

  for (const task of loadedTasks) {
    if (task !== null) {
      tasksById.set(task._id, task);
    }
  }

  const isPendingDirect = (task: Doc<"tasks">): boolean =>
    task.mode === "direct" &&
    task.status === "BIDDING" &&
    task.targetSitterId === studentId &&
    task.bidDeadlineAt > now;

  const tasks = [...tasksById.values()].toSorted((left, right) => {
    const leftPendingDirect = isPendingDirect(left);
    const rightPendingDirect = isPendingDirect(right);

    if (leftPendingDirect !== rightPendingDirect) {
      return leftPendingDirect ? -1 : 1;
    }

    return left.startAt - right.startAt;
  });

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
    normalizeTrimmed(params.community) || normalizeTrimmed(params.locationName);

  if (community.length === 0) {
    throw createAppError("VALIDATION_ERROR", "请先选择所在小区或地图位置");
  }

  if (charLength(community) > MAX_ADDRESS_CHARS) {
    throw createAppError("VALIDATION_ERROR", "小区名称不能超过 120 字");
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
    const savedDetail = await loadDecryptedOwnerAddressDetail(
      ctx,
      params.ownerId,
      piiKeys,
    );

    if (savedDetail !== null) {
      addressDetail = savedDetail.trim();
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

  const geohash4 = encodeGeohash(params.latitude, params.longitude, 4);
  const geohash5 = encodeGeohash(params.latitude, params.longitude, 5);

  const taskId = await ctx.db.insert("tasks", {
    addressDetail: encryptedTaskAddress,
    addressMasked: `${community} · 门牌成交后可见`,
    bidDeadlineAt,
    budgetFen: params.budgetFen,
    checklist: [...services],
    community,
    dogWeightKg,
    geohash4,
    geohash5,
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
    ...(task.mode === "direct"
      ? { mode: "fixed" as const, targetSitterId: null }
      : {}),
    orderId: null,
    payDeadlineAt: null,
    priceFen: 0,
    status: "BIDDING" as const,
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
