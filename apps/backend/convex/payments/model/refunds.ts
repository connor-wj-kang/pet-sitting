import type { QueryStream } from "convex-helpers/server/stream";

import { stream } from "convex-helpers/server/stream";

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type {
  AdminRefundItem,
  PreloadedRefundRelations,
  ProcessingRefundCandidate,
  RefundBundle,
  RefundListFilters,
  RefundView,
} from "./validators";

import { createAppError } from "../../lib/errors";
import { charLength, normalizeTrimmed, truncateChars } from "../../lib/text";
import { toIsoString, toNullableIsoString } from "../../lib/time";
import schema from "../../schema";
import {
  ACTIVE_REFUND_STATUSES,
  CANCELLABLE_SETTLEMENT_STATUSES,
  MAX_PAYMENT_ERROR_CHARS,
} from "./validators";

const DEFAULT_REFUND_REASON = "主人申请取消服务并退款";
const MAX_REFUND_REASON_CHARS = 80;
const MAX_REFUND_REJECT_REASON_CHARS = 300;

export const formatRefundView = (refund: Doc<"refunds">): RefundView => {
  const succeededAt = toNullableIsoString(refund.succeededAt);
  const wechatRefundId = (refund.wechatRefundId ?? "").trim();

  return {
    amountFen: refund.amountFen,
    createdAt: toIsoString(refund._creationTime),
    id: refund._id,
    orderId: refund.orderId,
    outRefundNo: refund.outRefundNo,
    paymentId: refund.paymentId,
    reason: refund.reason,
    status: refund.status,
    ...(succeededAt !== null ? { succeededAt } : {}),
    totalFen: refund.totalFen,
    ...(wechatRefundId.length > 0 ? { wechatRefundId } : {}),
  };
};

export const validateRefundFailError = (errorMessage: string): string => {
  const trimmed = errorMessage.trim();

  if (trimmed.length === 0 || charLength(trimmed) > MAX_PAYMENT_ERROR_CHARS) {
    throw createAppError("VALIDATION_ERROR", "请填写退款失败原因（500字以内）");
  }

  return trimmed;
};

export const validateRefundRejectReason = (
  reason: string | undefined,
): string => {
  const trimmed = normalizeTrimmed(reason);

  if (charLength(trimmed) > MAX_REFUND_REJECT_REASON_CHARS) {
    throw createAppError("VALIDATION_ERROR", "驳回原因不能超过 300 字");
  }

  return trimmed;
};

export const insertRefundWithOutRefundNo = async (
  ctx: MutationCtx,
  params: {
    amountFen: number;
    now: number;
    orderId: Id<"orders">;
    paymentId: Id<"payments">;
    reason: string;
    requestedBy: Id<"users">;
    totalFen: number;
  },
): Promise<Doc<"refunds">> => {
  const refundId = await ctx.db.insert("refunds", {
    amountFen: params.amountFen,
    lastError: "",
    orderId: params.orderId,
    outRefundNo: "",
    paymentId: params.paymentId,
    reason: params.reason,
    requestedBy: params.requestedBy,
    reviewedBy: "",
    status: "REQUESTED",
    succeededAt: null,
    totalFen: params.totalFen,
    updatedAt: params.now,
    wechatRefundId: "",
  });

  const inserted = await ctx.db.get("refunds", refundId);

  if (inserted === null) {
    throw createAppError("INTERNAL_ERROR", "创建退款记录失败");
  }

  const outRefundNo = `zooR_${refundId}`;

  await ctx.db.patch("refunds", refundId, { outRefundNo });

  return {
    ...inserted,
    outRefundNo,
  };
};

const releaseOrderSlotsAndCancelSettlementsTx = async (
  ctx: MutationCtx,
  orderId: Id<"orders">,
  now: number,
): Promise<void> => {
  for await (const slot of ctx.db
    .query("studentSlots")
    .withIndex("by_order_id", (q) => q.eq("orderId", orderId))) {
    await ctx.db.delete("studentSlots", slot._id);
  }

  for await (const settlement of ctx.db
    .query("settlementRecords")
    .withIndex("by_order_id", (q) => q.eq("orderId", orderId))) {
    if (CANCELLABLE_SETTLEMENT_STATUSES.has(settlement.status)) {
      await ctx.db.patch("settlementRecords", settlement._id, {
        holdReason: "订单已退款关闭结算",
        status: "CANCELLED",
        updatedAt: now,
      });
    }
  }
};

export const requestRefundTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    orderId: string;
    ownerId: Id<"users">;
    reason?: string;
  },
): Promise<RefundView> => {
  const trimmedReason = (params.reason ?? "").trim() || DEFAULT_REFUND_REASON;

  if (charLength(trimmedReason) > MAX_REFUND_REASON_CHARS) {
    throw createAppError("VALIDATION_ERROR", "退款原因不能超过 80 字");
  }

  const normalizedOrderId = ctx.db.normalizeId("orders", params.orderId.trim());

  if (normalizedOrderId === null) {
    throw createAppError("NOT_FOUND", "订单不存在");
  }

  const order = await ctx.db.get("orders", normalizedOrderId);

  if (order === null) {
    throw createAppError("NOT_FOUND", "订单不存在");
  }

  const [task, payment] = await Promise.all([
    ctx.db.get("tasks", order.taskId),
    ctx.db
      .query("payments")
      .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
      .order("desc")
      .first(),
  ]);

  if (task === null) {
    throw createAppError("NOT_FOUND", "订单不存在");
  }

  if (order.ownerId !== params.ownerId) {
    throw createAppError("FORBIDDEN", "无权申请该订单退款");
  }

  if (order.status !== "PAID" || task.status !== "BOOKED") {
    throw createAppError("CONFLICT", "仅已支付且尚未开始服务的订单可申请退款");
  }

  if (task.startAt <= params.now) {
    throw createAppError("CONFLICT", "服务已开始，请通过客服处理退款");
  }

  if (payment === null || payment.status !== "PAID") {
    throw createAppError("CONFLICT", "未找到可退款的微信支付记录");
  }

  if (payment.amountFen !== order.amountFen) {
    throw createAppError("CONFLICT", "支付金额与订单金额不一致");
  }

  for await (const existing of ctx.db
    .query("refunds")
    .withIndex("by_order_id", (q) => q.eq("orderId", order._id))) {
    if (ACTIVE_REFUND_STATUSES.has(existing.status)) {
      return formatRefundView(existing);
    }
  }

  const created = await insertRefundWithOutRefundNo(ctx, {
    amountFen: order.amountFen,
    now: params.now,
    orderId: order._id,
    paymentId: payment._id,
    reason: trimmedReason,
    requestedBy: params.ownerId,
    totalFen: order.amountFen,
  });

  return formatRefundView(created);
};

export const applyRefundResultTx = async (
  ctx: MutationCtx,
  params: {
    amountFen: number;
    now: number;
    refundId: Id<"refunds">;
    status: string;
    successAt: null | number;
    wechatRefundId: string;
  },
): Promise<RefundView> => {
  const refund = await ctx.db.get("refunds", params.refundId);

  if (refund === null) {
    throw createAppError("NOT_FOUND", "退款申请不存在");
  }

  const [order, payment] = await Promise.all([
    ctx.db.get("orders", refund.orderId),
    ctx.db.get("payments", refund.paymentId),
  ]);

  if (order === null || payment === null) {
    throw createAppError("NOT_FOUND", "退款申请不存在");
  }

  if (params.amountFen <= 0 || params.amountFen !== refund.amountFen) {
    throw createAppError("VALIDATION_ERROR", "退款金额与申请金额不一致");
  }

  const normalizedStatus = params.status.trim().toUpperCase();

  if (refund.status === "SUCCESS") {
    return formatRefundView(refund);
  }

  if (refund.status !== "PROCESSING" && refund.status !== "FAILED") {
    throw createAppError("CONFLICT", "退款申请尚未进入处理阶段");
  }

  const task = await ctx.db.get("tasks", order.taskId);
  const isPaidLate = payment.status === "PAID_LATE";
  const wechatRefundId = params.wechatRefundId.trim();

  if (normalizedStatus === "SUCCESS") {
    const succeededAt =
      params.successAt !== null && params.successAt > 0
        ? params.successAt
        : params.now;
    const refundPatch = {
      lastError: "",
      status: "SUCCESS" as const,
      succeededAt,
      updatedAt: params.now,
      wechatRefundId,
    };

    await ctx.db.patch("refunds", refund._id, refundPatch);

    const canCloseOrder =
      order.status === "REFUNDING" || order.status === "PAID";

    if (canCloseOrder) {
      await ctx.db.patch("orders", order._id, {
        status: "REFUNDED",
      });
    } else if (!isPaidLate) {
      throw createAppError("CONFLICT", "订单状态已变化");
    }

    if (
      task !== null &&
      task.orderId === order._id &&
      (task.status === "REFUNDING" || task.status === "BOOKED")
    ) {
      await ctx.db.patch("tasks", task._id, {
        status: "CANCELLED",
      });
    }

    await releaseOrderSlotsAndCancelSettlementsTx(ctx, order._id, params.now);

    return formatRefundView({
      ...refund,
      ...refundPatch,
    });
  }

  if (normalizedStatus === "PROCESSING") {
    const refundPatch = {
      status: "PROCESSING" as const,
      updatedAt: params.now,
      wechatRefundId,
    };

    await ctx.db.patch("refunds", refund._id, refundPatch);

    return formatRefundView({
      ...refund,
      ...refundPatch,
    });
  }

  if (
    normalizedStatus === "CLOSED" ||
    normalizedStatus === "ABNORMAL" ||
    normalizedStatus === "FAILED"
  ) {
    const refundPatch = {
      lastError: truncateChars(params.status.trim(), MAX_PAYMENT_ERROR_CHARS),
      status: "FAILED" as const,
      updatedAt: params.now,
      wechatRefundId,
    };

    await ctx.db.patch("refunds", refund._id, refundPatch);

    if (!isPaidLate) {
      if (order.status === "REFUNDING") {
        await ctx.db.patch("orders", order._id, {
          status: "PAID",
        });
      }

      if (
        task !== null &&
        task.orderId === order._id &&
        task.status === "REFUNDING"
      ) {
        await ctx.db.patch("tasks", task._id, {
          status: "BOOKED",
        });
      }
    }

    return formatRefundView({
      ...refund,
      ...refundPatch,
    });
  }

  throw createAppError("VALIDATION_ERROR", "未知退款状态");
};

export const listProcessingRefundsQuery = async (
  ctx: QueryCtx,
  params: {
    limit: number;
  },
): Promise<ProcessingRefundCandidate[]> => {
  const clampedLimit = Math.max(1, Math.min(params.limit, 100));
  const refunds = await ctx.db
    .query("refunds")
    .withIndex("by_status", (q) => q.eq("status", "PROCESSING"))
    .order("asc")
    .take(clampedLimit);

  const items: ProcessingRefundCandidate[] = [];

  for (const refund of refunds) {
    const payment = await ctx.db.get("payments", refund.paymentId);

    if (payment === null || payment.outTradeNo.trim().length === 0) {
      continue;
    }

    items.push({
      amountFen: refund.amountFen,
      outRefundNo: refund.outRefundNo,
      outTradeNo: payment.outTradeNo,
      reason: refund.reason,
      refundId: refund._id,
      totalFen: refund.totalFen,
    });
  }

  return items;
};

export const getRefundByOutRefundNoQuery = async (
  ctx: QueryCtx,
  outRefundNo: string,
): Promise<Doc<"refunds"> | null> => {
  const trimmed = outRefundNo.trim();

  if (trimmed.length === 0) {
    return null;
  }

  return await ctx.db
    .query("refunds")
    .withIndex("by_out_refund_no", (q) => q.eq("outRefundNo", trimmed))
    .first();
};

export const hydrateAdminRefund = async (
  ctx: MutationCtx | QueryCtx,
  refund: Doc<"refunds">,
  preloaded?: PreloadedRefundRelations,
): Promise<AdminRefundItem> => {
  const [order, payment, requester] = await Promise.all([
    preloaded?.order !== undefined
      ? Promise.resolve(preloaded.order)
      : ctx.db.get("orders", refund.orderId),
    preloaded?.payment !== undefined
      ? Promise.resolve(preloaded.payment)
      : ctx.db.get("payments", refund.paymentId),
    ctx.db.get("users", refund.requestedBy),
  ]);

  return {
    _creationTime: refund._creationTime,
    _id: refund._id,
    amountFen: refund.amountFen,
    lastError: refund.lastError,
    orderId: refund.orderId,
    orderStatus: order?.status ?? null,
    outRefundNo: refund.outRefundNo,
    paymentId: refund.paymentId,
    paymentStatus: payment?.status ?? null,
    reason: refund.reason,
    requestedBy: refund.requestedBy,
    requesterName: requester?.name ?? "",
    reviewedBy: refund.reviewedBy,
    status: refund.status,
    succeededAt: refund.succeededAt,
    totalFen: refund.totalFen,
    updatedAt: refund.updatedAt,
  };
};

export const buildRefundsStream = (
  ctx: QueryCtx,
  filters: RefundListFilters,
): QueryStream<Doc<"refunds">> => {
  const db = stream(ctx.db, schema);
  const { status } = filters;

  if (status !== undefined) {
    return db
      .query("refunds")
      .withIndex("by_status", (q) => q.eq("status", status))
      .order("asc");
  }

  return db.query("refunds").order("asc");
};

const loadRefundBundle = async (
  ctx: MutationCtx,
  refundId: Id<"refunds">,
): Promise<RefundBundle> => {
  const refund = await ctx.db.get("refunds", refundId);

  if (!refund) {
    throw createAppError("NOT_FOUND", "退款申请不存在");
  }

  const [order, payment] = await Promise.all([
    ctx.db.get("orders", refund.orderId),
    ctx.db.get("payments", refund.paymentId),
  ]);

  if (!order || !payment) {
    throw createAppError("NOT_FOUND", "退款关联订单或支付记录不存在");
  }

  const task = await ctx.db.get("tasks", order.taskId);

  return {
    order,
    payment,
    refund,
    task,
  };
};

const hasResolvedRefundDispute = async (
  ctx: MutationCtx,
  orderId: Id<"orders">,
): Promise<boolean> => {
  for await (const dispute of ctx.db
    .query("disputes")
    .withIndex("by_order_id", (q) => q.eq("orderId", orderId))) {
    if (dispute.status === "RESOLVED_REFUND") {
      return true;
    }
  }

  return false;
};

export const startRefundTx = async (
  ctx: MutationCtx,
  params: {
    actor: string;
    now: number;
    refundId: Id<"refunds">;
  },
): Promise<RefundBundle> => {
  const { order, payment, refund, task } = await loadRefundBundle(
    ctx,
    params.refundId,
  );

  if (refund.status !== "REQUESTED" && refund.status !== "FAILED") {
    throw createAppError("CONFLICT", "退款申请当前状态不能审核");
  }

  const isPaidLate = payment.status === "PAID_LATE";

  if (!isPaidLate) {
    if (
      order.status !== "PAID" ||
      !task ||
      task.status !== "BOOKED" ||
      task.orderId !== order._id
    ) {
      throw createAppError("CONFLICT", "订单状态不允许发起退款");
    }

    const isDisputeRefund = await hasResolvedRefundDispute(ctx, order._id);

    if (task.startAt <= params.now && !isDisputeRefund) {
      throw createAppError("CONFLICT", "服务已开始，无法直接退款");
    }
  }

  const refundPatch = {
    lastError: "",
    reviewedBy: params.actor,
    status: "PROCESSING" as const,
    updatedAt: params.now,
  };

  await ctx.db.patch("refunds", refund._id, refundPatch);

  const updatedRefund: Doc<"refunds"> = {
    ...refund,
    ...refundPatch,
  };

  let updatedOrder = order;
  let updatedTask = task;

  if (!isPaidLate && task) {
    await ctx.db.patch("orders", order._id, { status: "REFUNDING" });
    await ctx.db.patch("tasks", task._id, { status: "REFUNDING" });
    updatedOrder = { ...order, status: "REFUNDING" };
    updatedTask = { ...task, status: "REFUNDING" };
  }

  return {
    order: updatedOrder,
    payment,
    refund: updatedRefund,
    task: updatedTask,
  };
};

export const completeRefundTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    refundId: Id<"refunds">;
  },
): Promise<RefundBundle & { alreadyCompleted: boolean }> => {
  const { order, payment, refund, task } = await loadRefundBundle(
    ctx,
    params.refundId,
  );

  if (refund.status === "SUCCESS") {
    return {
      alreadyCompleted: true,
      order,
      payment,
      refund,
      task,
    };
  }

  if (refund.status !== "PROCESSING" && refund.status !== "FAILED") {
    throw createAppError("CONFLICT", "退款申请尚未进入处理阶段");
  }

  const refundPatch = {
    lastError: "",
    status: "SUCCESS" as const,
    succeededAt: params.now,
    updatedAt: params.now,
  };

  await ctx.db.patch("refunds", refund._id, refundPatch);

  const updatedRefund: Doc<"refunds"> = {
    ...refund,
    ...refundPatch,
  };

  let updatedOrder = order;
  let updatedTask = task;
  const isPaidLate = payment.status === "PAID_LATE";
  const shouldCloseOrder =
    order.status === "REFUNDING" || (!isPaidLate && order.status === "PAID");

  if (shouldCloseOrder) {
    await ctx.db.patch("orders", order._id, { status: "REFUNDED" });
    updatedOrder = { ...order, status: "REFUNDED" };
  }

  if (
    task &&
    task.orderId === order._id &&
    (task.status === "REFUNDING" || (!isPaidLate && task.status === "BOOKED"))
  ) {
    await ctx.db.patch("tasks", task._id, { status: "CANCELLED" });
    updatedTask = { ...task, status: "CANCELLED" };
  }

  if (!isPaidLate || shouldCloseOrder) {
    await releaseOrderSlotsAndCancelSettlementsTx(ctx, order._id, params.now);
  }

  return {
    alreadyCompleted: false,
    order: updatedOrder,
    payment,
    refund: updatedRefund,
    task: updatedTask,
  };
};

export const failRefundTx = async (
  ctx: MutationCtx,
  params: {
    errorMessage: string;
    now: number;
    refundId: Id<"refunds">;
  },
): Promise<RefundBundle & { alreadyFailed: boolean }> => {
  const { order, payment, refund, task } = await loadRefundBundle(
    ctx,
    params.refundId,
  );

  if (refund.status === "SUCCESS" || refund.status === "REJECTED") {
    throw createAppError("CONFLICT", "退款已终结，无法标记失败");
  }

  if (refund.status === "FAILED") {
    return {
      alreadyFailed: true,
      order,
      payment,
      refund,
      task,
    };
  }

  if (refund.status !== "PROCESSING") {
    throw createAppError("CONFLICT", "退款申请尚未进入处理阶段");
  }

  const refundPatch = {
    lastError: truncateChars(
      params.errorMessage.trim(),
      MAX_PAYMENT_ERROR_CHARS,
    ),
    status: "FAILED" as const,
    updatedAt: params.now,
  };

  await ctx.db.patch("refunds", refund._id, refundPatch);

  const updatedRefund: Doc<"refunds"> = {
    ...refund,
    ...refundPatch,
  };

  let updatedOrder = order;
  let updatedTask = task;

  if (payment.status !== "PAID_LATE") {
    if (order.status === "REFUNDING") {
      await ctx.db.patch("orders", order._id, { status: "PAID" });
      updatedOrder = { ...order, status: "PAID" };
    }

    if (task && task.orderId === order._id && task.status === "REFUNDING") {
      await ctx.db.patch("tasks", task._id, { status: "BOOKED" });
      updatedTask = { ...task, status: "BOOKED" };
    }
  }

  return {
    alreadyFailed: false,
    order: updatedOrder,
    payment,
    refund: updatedRefund,
    task: updatedTask,
  };
};

export const rejectRefundTx = async (
  ctx: MutationCtx,
  params: {
    actor: string;
    now: number;
    reason?: string;
    refundId: Id<"refunds">;
  },
): Promise<RefundBundle> => {
  const { order, payment, refund, task } = await loadRefundBundle(
    ctx,
    params.refundId,
  );

  if (payment.status === "PAID_LATE") {
    throw createAppError("CONFLICT", "超时支付必须原路退款，不能驳回");
  }

  if (refund.status !== "REQUESTED" && refund.status !== "FAILED") {
    throw createAppError("CONFLICT", "退款申请当前状态不能驳回");
  }

  const trimmedReason = validateRefundRejectReason(params.reason);
  const refundPatch = {
    lastError: trimmedReason,
    reviewedBy: params.actor,
    status: "REJECTED" as const,
    updatedAt: params.now,
  };

  await ctx.db.patch("refunds", refund._id, refundPatch);

  const updatedRefund: Doc<"refunds"> = {
    ...refund,
    ...refundPatch,
  };

  return {
    order,
    payment,
    refund: updatedRefund,
    task,
  };
};
