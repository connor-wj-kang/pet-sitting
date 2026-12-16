import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import type { TaskView } from "./validators";

import {
  AGREEMENT_ROLE_OWNER,
  AGREEMENT_ROLE_SITTER,
  getRequiredAgreement,
  validateAgreementAcceptance,
} from "../../legal/model";
import { createAppError } from "../../lib/errors";
import { getConfiguredPiiKeySet } from "../../lib/piiCrypto";
import { charLength, normalizeTrimmed } from "../../lib/text";
import { bidsByTaskAggregate } from "../../lib/triggers";
import { computeOrderPricing } from "../../marketplace/model";
import {
  effectiveAcceptedCategories,
  effectiveMaxDogWeight,
  getActiveUserOrThrow,
} from "../../users/model";
import { upsertAgreementAcceptanceTx } from "./agreements";
import {
  ACTIVE_ORDER_STATUSES,
  assertSitterWithinTaskRadius,
  computeReservationSlots,
  extractPetName,
  getTaskByRawIdOrThrow,
  isDirectTask,
  isTargetedDirectTask,
  MAX_ACTIVE_BIDS_PER_TASK,
  MAX_BID_MESSAGE_CHARS,
  MAX_BID_REVISIONS,
  MIN_BID_FEN,
  PAYMENT_TIMEOUT_MS,
  transitionOrderBidsTx,
} from "./constants";
import { buildSitterTaskView, buildTaskView } from "./views";

const assertNoStudentSlotConflict = async (
  ctx: MutationCtx,
  studentId: Id<"users">,
  slots: readonly number[],
  message: string,
): Promise<void> => {
  const conflicts = await Promise.all(
    slots.map((slotAt) =>
      ctx.db
        .query("studentSlots")
        .withIndex("by_student_id_and_slot_at", (q) =>
          q.eq("studentId", studentId).eq("slotAt", slotAt),
        )
        .first(),
    ),
  );

  if (conflicts.some((conflict) => conflict !== null)) {
    throw createAppError("CONFLICT", message);
  }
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
    getActiveUserOrThrow(ctx, params.studentId),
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

  if (isDirectTask(task) && task.targetSitterId !== params.studentId) {
    throw createAppError(
      "FORBIDDEN",
      "该任务为指定直约单，仅被指定宠护师可响应",
    );
  }

  const isTargetedDirect = isTargetedDirectTask(task, params.studentId);

  if (!effectiveAcceptedCategories(student).includes(task.serviceCategory)) {
    throw createAppError("FORBIDDEN", "你的服务偏好未开启该品类");
  }

  if (
    task.serviceCategory === "WALKING" &&
    (task.dogWeightKg ?? 0) > effectiveMaxDogWeight(student)
  ) {
    throw createAppError("FORBIDDEN", "狗狗体重超出你设置的可接上限");
  }

  if (!isTargetedDirect) {
    assertSitterWithinTaskRadius(student, task, {
      invalidTaskCoordError: {
        code: "CONFLICT",
        message: "该任务缺少有效服务位置，无法报价",
      },
      locationRequiredMessage: "请先开启定位后再报价",
    });
  }

  let priceFen = params.priceFen ?? 0;

  if (task.mode === "fixed" || isTargetedDirect) {
    if (priceFen === 0) {
      priceFen = task.budgetFen;
    }

    if (priceFen !== task.budgetFen) {
      throw createAppError(
        "VALIDATION_ERROR",
        isTargetedDirect
          ? "指定直约单需按约定服务费确认接单"
          : "一口价任务需按固定价格响应",
      );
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

  await assertNoStudentSlotConflict(
    ctx,
    params.studentId,
    slots,
    "预约时段内已有冲突订单，暂不能报价",
  );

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
    const activeBidCount = await bidsByTaskAggregate.count(ctx, {
      namespace: `${task._id}:ACTIVE`,
    });

    if (activeBidCount >= MAX_ACTIVE_BIDS_PER_TASK) {
      throw createAppError("CONFLICT", "该任务当前报价人数已满");
    }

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

  const nextTask = isTargetedDirect
    ? await finalizeTaskOrderTx(ctx, {
        bidId,
        now: params.now,
        ownerId: task.ownerId,
        priceFen,
        studentId: params.studentId,
        task,
        verifiedSlots: slots,
      })
    : task;

  return await buildSitterTaskView(ctx, nextTask, params.studentId, {
    detail: true,
    now: params.now,
    piiKeys,
  });
};

export const declineDirectTaskTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    studentId: Id<"users">;
    taskId: string;
  },
): Promise<TaskView> => {
  const [, task, piiKeys] = await Promise.all([
    getActiveUserOrThrow(ctx, params.studentId),
    getTaskByRawIdOrThrow(ctx, params.taskId),
    getConfiguredPiiKeySet(),
  ]);

  if (!isTargetedDirectTask(task, params.studentId)) {
    throw createAppError("FORBIDDEN", "无权操作该直约邀请");
  }

  if (task.status !== "BIDDING") {
    throw createAppError("CONFLICT", "该直约邀请已处理或已关闭");
  }

  const taskPatch = {
    status: "CANCELLED" as const,
  };

  await ctx.db.patch("tasks", task._id, taskPatch);
  await transitionOrderBidsTx(
    ctx,
    task._id,
    ["ACTIVE"],
    "INVALIDATED",
    params.now,
  );

  return await buildSitterTaskView(
    ctx,
    { ...task, ...taskPatch },
    params.studentId,
    {
      detail: true,
      now: params.now,
      piiKeys,
    },
  );
};

const finalizeTaskOrderTx = async (
  ctx: MutationCtx,
  params: {
    bidId: Id<"bids">;
    now: number;
    ownerId: Id<"users">;
    priceFen: number;
    studentId: Id<"users">;
    task: Doc<"tasks">;
    verifiedSlots?: readonly number[];
  },
): Promise<Doc<"tasks">> => {
  const { bidId, now, ownerId, priceFen, studentId, task } = params;
  const [owner, sitter] = await Promise.all([
    ctx.db.get("users", ownerId),
    ctx.db.get("users", studentId),
  ]);

  if (owner === null || owner.accountStatus === "DISABLED") {
    throw createAppError("CONFLICT", "该宠主账号状态异常");
  }

  if (
    sitter === null ||
    !sitter.ownerVerified ||
    sitter.accountStatus === "DISABLED"
  ) {
    throw createAppError("CONFLICT", "该宠护师实名或账号状态异常");
  }

  const [ownerDef, sitterDef, ownerAcceptance, sitterAcceptance] =
    await Promise.all([
      getRequiredAgreement(AGREEMENT_ROLE_OWNER),
      getRequiredAgreement(AGREEMENT_ROLE_SITTER),
      ctx.db
        .query("agreementAcceptances")
        .withIndex("by_task_id_and_role_and_user_id", (q) =>
          q
            .eq("taskId", task._id)
            .eq("role", AGREEMENT_ROLE_OWNER)
            .eq("userId", ownerId),
        )
        .first(),
      ctx.db
        .query("agreementAcceptances")
        .withIndex("by_task_id_and_role_and_user_id", (q) =>
          q
            .eq("taskId", task._id)
            .eq("role", AGREEMENT_ROLE_SITTER)
            .eq("userId", studentId),
        )
        .first(),
    ]);

  if (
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

  const slots =
    params.verifiedSlots ??
    computeReservationSlots(task.startAt, task.timeWindow, task.visitDays);

  if (params.verifiedSlots === undefined) {
    await assertNoStudentSlotConflict(
      ctx,
      studentId,
      slots,
      "该宠护师在预约时段内已有其他有效订单",
    );
  }

  const pricing = await computeOrderPricing(ctx, {
    baseAmountFen: priceFen,
    ownerId,
    serviceCategory: task.serviceCategory,
    sitterId: studentId,
  });

  const payDeadlineAt = now + PAYMENT_TIMEOUT_MS;
  const orderId = await ctx.db.insert("orders", {
    amountFen: pricing.ownerPayFen,
    autoConfirmAt: null,
    baseAmountFen: pricing.baseAmountFen,
    bidId,
    checkInAt: null,
    community: task.community,
    completedAt: null,
    confirmedAt: null,
    feeFen: pricing.platformRevenueFen,
    ownerFeeFen: pricing.ownerFeeFen,
    ownerId,
    ownerName: owner.name,
    paidAt: null,
    paymentKey: "",
    petId: task.petId,
    petName: extractPetName(task),
    pricingSnapshot: pricing,
    ratingStars: null,
    serviceCategory: task.serviceCategory,
    serviceDate: task.serviceDate,
    sitterFeeFen: pricing.sitterFeeFen,
    status: "UNPAID",
    studentFen: pricing.sitterPayoutFen,
    studentId,
    studentName: sitter.name,
    taskId: task._id,
    timeWindow: task.timeWindow,
  });

  for (const slotAt of slots) {
    await ctx.db.insert("studentSlots", {
      orderId,
      slotAt,
      studentId,
    });
  }

  const taskPatch = {
    orderId,
    payDeadlineAt,
    priceFen: pricing.ownerPayFen,
    status: "PENDING_PAYMENT" as const,
    winnerBidId: bidId,
  };

  await ctx.db.patch("tasks", task._id, taskPatch);

  await ctx.db.patch("bids", bidId, {
    status: "WON",
    updatedAt: now,
  });

  await transitionOrderBidsTx(ctx, task._id, ["ACTIVE"], "INVALIDATED", now, {
    excludeBidId: bidId,
  });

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
        userId: ownerId,
      },
      sitterAcceptance: {
        acceptedAt: sitterAcceptance.acceptedAt,
        clientIp: sitterAcceptance.clientIp,
        contentHash: sitterAcceptance.contentHash,
        id: sitterAcceptance._id,
        requiredItems: [...sitterAcceptance.requiredItems],
        role: AGREEMENT_ROLE_SITTER,
        userAgent: sitterAcceptance.userAgent,
        userId: studentId,
      },
      title: ownerDef.title,
    }),
  ]);

  return { ...task, ...taskPatch };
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
  const [, task, piiKeys] = await Promise.all([
    getActiveUserOrThrow(ctx, params.ownerId),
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

  const updatedTask = await finalizeTaskOrderTx(ctx, {
    bidId: bid._id,
    now: params.now,
    ownerId: params.ownerId,
    priceFen: bid.priceFen,
    studentId: bid.studentId,
    task,
  });

  return await buildTaskView(ctx, updatedTask, params.ownerId, {
    detail: true,
    now: params.now,
    ownerView: true,
    piiKeys,
  });
};
