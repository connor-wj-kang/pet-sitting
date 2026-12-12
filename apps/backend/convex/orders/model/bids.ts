import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import type { TaskView } from "./validators";

import {
  AGREEMENT_ROLE_OWNER,
  AGREEMENT_ROLE_SITTER,
  getCurrentAgreement,
  validateAgreementAcceptance,
} from "../../legal/model";
import { createAppError } from "../../lib/errors";
import { haversineDistanceKm, isValidCoord } from "../../lib/geo";
import { getConfiguredPiiKeySet } from "../../lib/piiCrypto";
import { charLength, normalizeTrimmed } from "../../lib/text";
import { computeOrderPricing } from "../../marketplace/model";
import { upsertAgreementAcceptanceTx } from "./agreements";
import {
  ACTIVE_ORDER_STATUSES,
  computeReservationSlots,
  effectiveAcceptedCategories,
  effectiveMaxDogWeight,
  effectiveServiceRadiusKm,
  getTaskByRawIdOrThrow,
  getUserOrThrow,
  MAX_BID_MESSAGE_CHARS,
  MAX_BID_REVISIONS,
  MIN_BID_FEN,
  PAYMENT_TIMEOUT_MS,
} from "./constants";
import { buildTaskView, sanitizeTaskViewForSitter } from "./views";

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

  const view = await buildTaskView(ctx, task, params.studentId, {
    detail: true,
    now: params.now,
    ownerView: false,
    piiKeys,
  });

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
