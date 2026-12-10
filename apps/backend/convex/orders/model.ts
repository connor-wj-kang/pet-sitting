import type { QueryStream } from "convex-helpers/server/stream";
import type { Infer } from "convex/values";

import { stream } from "convex-helpers/server/stream";
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

import { createAppError } from "../lib/errors";
import { charLength, normalizeTrimmed, truncateChars } from "../lib/text";
import {
  orderStatusValidator,
  paymentStatusValidator,
  refundStatusValidator,
  serviceCategoryValidator,
  taskStatusValidator,
} from "../lib/validators";
import schema from "../schema";

type OrderListFilters = {
  status?: OrderStatus;
};

type OrderStatus = Doc<"orders">["status"];

type PreloadedRefundRelations = {
  order?: Doc<"orders"> | null;
  payment?: Doc<"payments"> | null;
};

type RefundBundle = {
  order: Doc<"orders">;
  payment: Doc<"payments">;
  refund: Doc<"refunds">;
  task: Doc<"tasks"> | null;
};

type RefundListFilters = {
  status?: RefundStatus;
};

type RefundStatus = Doc<"refunds">["status"];

const CANCELLABLE_SETTLEMENT_STATUSES = new Set<
  Doc<"settlementRecords">["status"]
>(["ELIGIBLE", "FAILED", "NOT_READY", "ON_HOLD"]);
const MAX_REFUND_ERROR_CHARS = 500;
const MAX_REFUND_REJECT_REASON_CHARS = 300;

export const adminOrderItemValidator = v.object({
  _creationTime: v.number(),
  _id: v.id("orders"),
  amountFen: v.number(),
  baseAmountFen: v.number(),
  community: v.string(),
  completedAt: v.union(v.number(), v.null()),
  confirmedAt: v.union(v.number(), v.null()),
  feeFen: v.number(),
  ownerFeeFen: v.number(),
  ownerId: v.id("users"),
  ownerName: v.string(),
  paidAt: v.union(v.number(), v.null()),
  paymentStatus: v.union(paymentStatusValidator, v.null()),
  petName: v.string(),
  serviceCategory: serviceCategoryValidator,
  serviceDate: v.string(),
  sitterFeeFen: v.number(),
  status: orderStatusValidator,
  studentFen: v.number(),
  studentId: v.id("users"),
  studentName: v.string(),
  taskId: v.id("tasks"),
  taskStatus: v.union(taskStatusValidator, v.null()),
  timeWindow: v.string(),
});

export const adminRefundItemValidator = v.object({
  _creationTime: v.number(),
  _id: v.id("refunds"),
  amountFen: v.number(),
  lastError: v.string(),
  orderId: v.id("orders"),
  orderStatus: v.union(orderStatusValidator, v.null()),
  outRefundNo: v.string(),
  paymentId: v.id("payments"),
  paymentStatus: v.union(paymentStatusValidator, v.null()),
  reason: v.string(),
  requestedBy: v.id("users"),
  requesterName: v.string(),
  reviewedBy: v.string(),
  status: refundStatusValidator,
  succeededAt: v.union(v.number(), v.null()),
  totalFen: v.number(),
  updatedAt: v.number(),
});

export type AdminOrderItem = Infer<typeof adminOrderItemValidator>;

export type AdminRefundItem = Infer<typeof adminRefundItemValidator>;

export const validateRefundFailError = (errorMessage: string): string => {
  const trimmed = errorMessage.trim();

  if (trimmed.length === 0 || charLength(trimmed) > MAX_REFUND_ERROR_CHARS) {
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

export const hydrateAdminOrder = async (
  ctx: MutationCtx | QueryCtx,
  order: Doc<"orders">,
): Promise<AdminOrderItem> => {
  const [task, owner, student, payment] = await Promise.all([
    ctx.db.get("tasks", order.taskId),
    ctx.db.get("users", order.ownerId),
    ctx.db.get("users", order.studentId),
    ctx.db
      .query("payments")
      .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
      .order("desc")
      .first(),
  ]);

  const petId = order.petId ?? task?.petId ?? null;
  const pet = petId !== null ? await ctx.db.get("pets", petId) : null;

  return {
    _creationTime: order._creationTime,
    _id: order._id,
    amountFen: order.amountFen,
    baseAmountFen: order.baseAmountFen,
    community: order.community,
    completedAt: order.completedAt,
    confirmedAt: order.confirmedAt,
    feeFen: order.feeFen,
    ownerFeeFen: order.ownerFeeFen,
    ownerId: order.ownerId,
    ownerName: owner?.name ?? "",
    paidAt: order.paidAt,
    paymentStatus: payment?.status ?? null,
    petName: pet?.name ?? task?.petSnapshot ?? "",
    serviceCategory: order.serviceCategory,
    serviceDate: order.serviceDate,
    sitterFeeFen: order.sitterFeeFen,
    status: order.status,
    studentFen: order.studentFen,
    studentId: order.studentId,
    studentName: student?.name ?? "",
    taskId: order.taskId,
    taskStatus: task?.status ?? null,
    timeWindow: order.timeWindow,
  };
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

export const buildOrdersStream = (
  ctx: QueryCtx,
  filters: OrderListFilters,
): QueryStream<Doc<"orders">> => {
  const db = stream(ctx.db, schema);
  const { status } = filters;

  if (status !== undefined) {
    return db
      .query("orders")
      .withIndex("by_status", (q) => q.eq("status", status))
      .order("desc");
  }

  return db.query("orders").order("desc");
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
    for await (const slot of ctx.db
      .query("studentSlots")
      .withIndex("by_order_id", (q) => q.eq("orderId", order._id))) {
      await ctx.db.delete("studentSlots", slot._id);
    }

    for await (const settlement of ctx.db
      .query("settlementRecords")
      .withIndex("by_order_id", (q) => q.eq("orderId", order._id))) {
      if (CANCELLABLE_SETTLEMENT_STATUSES.has(settlement.status)) {
        await ctx.db.patch("settlementRecords", settlement._id, {
          holdReason: "订单已退款关闭结算",
          status: "CANCELLED",
          updatedAt: params.now,
        });
      }
    }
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
      MAX_REFUND_ERROR_CHARS,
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
