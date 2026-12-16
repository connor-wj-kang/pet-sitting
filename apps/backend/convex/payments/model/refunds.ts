import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type {
  AdminRefundItem,
  PreloadedRefundRelations,
  ProcessingRefundCandidate,
  RefundBundle,
  RefundView,
} from "./validators";

import { sha256Hex } from "../../lib/crypto";
import { batchGetById, clampInt, getDocByRawIdOrThrow } from "../../lib/db";
import { createAppError } from "../../lib/errors";
import { charLength, normalizeTrimmed, truncateChars } from "../../lib/text";
import { toIsoString, toNullableIsoString } from "../../lib/time";
import {
  buildOrderStatusPayload,
  formatServiceLabel,
} from "../../notifications/model";
import { releaseStudentSlotsTx } from "../../orders/model/constants";
import { getActiveUserOrThrow } from "../../users/model/profile";
import {
  ACTIVE_REFUND_STATUSES,
  CANCELLABLE_SETTLEMENT_STATUSES,
  MAX_PAYMENT_ERROR_CHARS,
} from "./validators";

const DEFAULT_REFUND_REASON = "主人申请取消服务并退款";
const MAX_OUT_REFUND_NO_LEN = 64;
const MAX_REFUND_REASON_CHARS = 80;
const MAX_REFUND_REJECT_REASON_CHARS = 300;
const OUT_REFUND_NO_HASH_HEX_LEN = 40;
const OUT_REFUND_NO_PREFIX = "zooR_";
const OUT_REFUND_NO_SAFE_PATTERN = /^[0-9A-Za-z_-]+$/;

export const makeOutRefundNo = async (
  orderId: string,
  attempt: number,
): Promise<string> => {
  const trimmed = orderId.trim();
  const normalizedAttempt =
    Number.isInteger(attempt) && attempt > 0 ? attempt : 1;
  const candidate = `${OUT_REFUND_NO_PREFIX}${trimmed}_${String(normalizedAttempt)}`;

  if (
    trimmed.length > 0 &&
    candidate.length <= MAX_OUT_REFUND_NO_LEN &&
    OUT_REFUND_NO_SAFE_PATTERN.test(candidate)
  ) {
    return candidate;
  }

  const digest = await sha256Hex(`${trimmed}_${String(normalizedAttempt)}`);

  return `${OUT_REFUND_NO_PREFIX}${digest.slice(0, OUT_REFUND_NO_HASH_HEX_LEN)}`;
};

export const buildRefundCompletedNotificationArgs = (
  order: Pick<
    Doc<"orders">,
    "_id" | "community" | "ownerId" | "serviceCategory"
  >,
  now: number,
) => ({
  eventType: "REFUND_COMPLETED" as const,
  now,
  page: `pages/owner/order/index?id=${order._id}`,
  payload: buildOrderStatusPayload({
    hint: "退款已原路退回，请注意查收",
    now,
    serviceName: formatServiceLabel(order.serviceCategory, order.community),
    status: "退款已完成",
  }),
  templateKey: "ORDER_STATUS" as const,
  userId: order.ownerId,
});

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

export const findActiveRefundTx = async (
  ctx: MutationCtx | QueryCtx,
  orderId: Id<"orders">,
): Promise<Doc<"refunds"> | null> => {
  for await (const refund of ctx.db
    .query("refunds")
    .withIndex("by_order_id", (q) => q.eq("orderId", orderId))) {
    if (ACTIVE_REFUND_STATUSES.has(refund.status)) {
      return refund;
    }
  }

  return null;
};

export const hasActiveRefundTx = async (
  ctx: MutationCtx | QueryCtx,
  orderId: Id<"orders">,
): Promise<boolean> => {
  return (await findActiveRefundTx(ctx, orderId)) !== null;
};

export const cancelPendingSettlementsTx = async (
  ctx: MutationCtx,
  params: {
    holdReason: string;
    now: number;
    orderId: Id<"orders">;
    rejectLockedMessage?: string;
  },
): Promise<void> => {
  const settlements: Doc<"settlementRecords">[] = [];

  for await (const settlement of ctx.db
    .query("settlementRecords")
    .withIndex("by_order_id", (q) => q.eq("orderId", params.orderId))) {
    if (
      params.rejectLockedMessage !== undefined &&
      (settlement.status === "PROCESSING" || settlement.status === "SETTLED")
    ) {
      throw createAppError("CONFLICT", params.rejectLockedMessage);
    }

    settlements.push(settlement);
  }

  for (const settlement of settlements) {
    if (CANCELLABLE_SETTLEMENT_STATUSES.has(settlement.status)) {
      await ctx.db.patch("settlementRecords", settlement._id, {
        holdReason: params.holdReason,
        status: "CANCELLED",
        updatedAt: params.now,
      });
    }
  }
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
    source?: Doc<"refunds">["source"];
    totalFen: number;
  },
): Promise<Doc<"refunds">> => {
  const existingOutRefundNos = new Set<string>();

  for await (const existing of ctx.db
    .query("refunds")
    .withIndex("by_order_id", (q) => q.eq("orderId", params.orderId))) {
    if (existing.outRefundNo.length > 0) {
      existingOutRefundNos.add(existing.outRefundNo);
    }
  }

  let attempt = existingOutRefundNos.size + 1;
  let outRefundNo = await makeOutRefundNo(params.orderId, attempt);

  while (existingOutRefundNos.has(outRefundNo)) {
    attempt += 1;
    outRefundNo = await makeOutRefundNo(params.orderId, attempt);
  }

  const refundDoc = {
    amountFen: params.amountFen,
    lastError: "",
    orderId: params.orderId,
    outRefundNo,
    paymentId: params.paymentId,
    reason: params.reason,
    requestedBy: params.requestedBy,
    reviewedBy: "",
    ...(params.source !== undefined ? { source: params.source } : {}),
    status: "REQUESTED" as const,
    succeededAt: null,
    totalFen: params.totalFen,
    updatedAt: params.now,
  };
  const refundId = await ctx.db.insert("refunds", refundDoc);

  return {
    ...refundDoc,
    _creationTime: params.now,
    _id: refundId,
  };
};

const loadRefundBundleFromDoc = async (
  ctx: MutationCtx,
  refund: Doc<"refunds">,
): Promise<RefundBundle> => {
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

const loadRefundBundle = async (
  ctx: MutationCtx,
  refundId: Id<"refunds">,
): Promise<RefundBundle> => {
  const refund = await ctx.db.get("refunds", refundId);

  if (!refund) {
    throw createAppError("NOT_FOUND", "退款申请不存在");
  }

  return await loadRefundBundleFromDoc(ctx, refund);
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

const completeRefundBundleTx = async (
  ctx: MutationCtx,
  bundle: RefundBundle,
  params: {
    now: number;
    requireClosableOrderForNormal?: boolean;
    succeededAt?: null | number;
    wechatRefundId?: string;
  },
): Promise<RefundBundle> => {
  const { order, payment, refund, task } = bundle;
  const isPaidLate = payment.status === "PAID_LATE";
  const shouldCloseOrder =
    order.status === "REFUNDING" || (!isPaidLate && order.status === "PAID");

  if (
    params.requireClosableOrderForNormal === true &&
    !shouldCloseOrder &&
    !isPaidLate
  ) {
    throw createAppError("CONFLICT", "订单状态已变化");
  }

  const succeededAt =
    params.succeededAt !== undefined &&
    params.succeededAt !== null &&
    params.succeededAt > 0
      ? params.succeededAt
      : params.now;
  const refundPatch = {
    lastError: "",
    nextReconcileAt: undefined,
    status: "SUCCESS" as const,
    succeededAt,
    updatedAt: params.now,
    ...(params.wechatRefundId !== undefined
      ? { wechatRefundId: params.wechatRefundId }
      : {}),
  };

  await ctx.db.patch("refunds", refund._id, refundPatch);

  let updatedOrder = order;
  let updatedTask = task;

  if (shouldCloseOrder) {
    await ctx.db.patch("orders", order._id, { status: "REFUNDED" });
    updatedOrder = { ...order, status: "REFUNDED" };
  }

  if (
    task !== null &&
    task.orderId === order._id &&
    (task.status === "REFUNDING" || (!isPaidLate && task.status === "BOOKED"))
  ) {
    await ctx.db.patch("tasks", task._id, { status: "CANCELLED" });
    updatedTask = { ...task, status: "CANCELLED" };
  }

  if (!isPaidLate || shouldCloseOrder) {
    await releaseStudentSlotsTx(ctx, order._id);
    await cancelPendingSettlementsTx(ctx, {
      holdReason: "订单已退款关闭结算",
      now: params.now,
      orderId: order._id,
    });
  }

  return {
    order: updatedOrder,
    payment,
    refund: {
      ...refund,
      ...refundPatch,
    },
    task: updatedTask,
  };
};

const failRefundBundleTx = async (
  ctx: MutationCtx,
  bundle: RefundBundle,
  params: {
    errorMessage: string;
    now: number;
    wechatRefundId?: string;
  },
): Promise<RefundBundle> => {
  const { order, payment, refund, task } = bundle;
  const refundPatch = {
    lastError: truncateChars(
      params.errorMessage.trim(),
      MAX_PAYMENT_ERROR_CHARS,
    ),
    nextReconcileAt: undefined,
    status: "FAILED" as const,
    updatedAt: params.now,
    ...(params.wechatRefundId !== undefined
      ? { wechatRefundId: params.wechatRefundId }
      : {}),
  };

  await ctx.db.patch("refunds", refund._id, refundPatch);

  let updatedOrder = order;
  let updatedTask = task;

  const preservesRefundingState =
    payment.status === "PAID_LATE" ||
    refund.source === "ADMIN_CANCEL" ||
    refund.source === "DISPUTE_REFUND";

  if (!preservesRefundingState) {
    if (order.status === "REFUNDING") {
      await ctx.db.patch("orders", order._id, { status: "PAID" });
      updatedOrder = { ...order, status: "PAID" };
    }

    if (
      task !== null &&
      task.orderId === order._id &&
      task.status === "REFUNDING"
    ) {
      await ctx.db.patch("tasks", task._id, { status: "BOOKED" });
      updatedTask = { ...task, status: "BOOKED" };
    }
  }

  return {
    order: updatedOrder,
    payment,
    refund: {
      ...refund,
      ...refundPatch,
    },
    task: updatedTask,
  };
};

export const getRefundByOutRefundNoQuery = async (
  ctx: MutationCtx | QueryCtx,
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

export const requestRefundTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    orderId: string;
    ownerId: Id<"users">;
    reason?: string;
  },
): Promise<RefundView> => {
  await getActiveUserOrThrow(ctx, params.ownerId);

  const trimmedReason = (params.reason ?? "").trim() || DEFAULT_REFUND_REASON;

  if (charLength(trimmedReason) > MAX_REFUND_REASON_CHARS) {
    throw createAppError("VALIDATION_ERROR", "退款原因不能超过 80 字");
  }

  const order = await getDocByRawIdOrThrow(
    ctx,
    "orders",
    params.orderId,
    "订单不存在",
  );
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

  const existing = await findActiveRefundTx(ctx, order._id);

  if (existing !== null) {
    return formatRefundView(existing);
  }

  const created = await insertRefundWithOutRefundNo(ctx, {
    amountFen: order.amountFen,
    now: params.now,
    orderId: order._id,
    paymentId: payment._id,
    reason: trimmedReason,
    requestedBy: params.ownerId,
    source: "USER_REQUEST",
    totalFen: order.amountFen,
  });

  return formatRefundView(created);
};

export const applyRefundResultTx = async (
  ctx: MutationCtx,
  params: {
    amountFen: number;
    now: number;
    outRefundNo?: string;
    refundId?: Id<"refunds">;
    status: string;
    successAt: null | number;
    wechatRefundId: string;
  },
): Promise<{
  justCompleted: boolean;
  order: Doc<"orders">;
  refund: RefundView;
}> => {
  const refundDoc =
    params.refundId !== undefined
      ? await ctx.db.get("refunds", params.refundId)
      : params.outRefundNo !== undefined
        ? await getRefundByOutRefundNoQuery(ctx, params.outRefundNo)
        : null;

  if (refundDoc === null) {
    throw createAppError("NOT_FOUND", "退款申请不存在");
  }

  const bundle = await loadRefundBundleFromDoc(ctx, refundDoc);
  const { refund } = bundle;

  if (params.amountFen <= 0 || params.amountFen !== refund.amountFen) {
    throw createAppError("VALIDATION_ERROR", "退款金额与申请金额不一致");
  }

  const normalizedStatus = params.status.trim().toUpperCase();

  if (refund.status === "SUCCESS") {
    return {
      justCompleted: false,
      order: bundle.order,
      refund: formatRefundView(refund),
    };
  }

  if (refund.status !== "PROCESSING" && refund.status !== "FAILED") {
    throw createAppError("CONFLICT", "退款申请尚未进入处理阶段");
  }

  const trimmedWechatRefundId = params.wechatRefundId.trim();
  const wechatRefundId =
    trimmedWechatRefundId.length > 0 ? trimmedWechatRefundId : undefined;

  if (normalizedStatus === "SUCCESS") {
    const completed = await completeRefundBundleTx(ctx, bundle, {
      now: params.now,
      requireClosableOrderForNormal: true,
      succeededAt: params.successAt,
      ...(wechatRefundId !== undefined ? { wechatRefundId } : {}),
    });

    return {
      justCompleted: true,
      order: completed.order,
      refund: formatRefundView(completed.refund),
    };
  }

  if (normalizedStatus === "PROCESSING") {
    const refundPatch = {
      ...(refund.nextReconcileAt === undefined ? { nextReconcileAt: 0 } : {}),
      status: "PROCESSING" as const,
      updatedAt: params.now,
      ...(wechatRefundId !== undefined ? { wechatRefundId } : {}),
    };

    await ctx.db.patch("refunds", refund._id, refundPatch);

    return {
      justCompleted: false,
      order: bundle.order,
      refund: formatRefundView({
        ...refund,
        ...refundPatch,
      }),
    };
  }

  if (
    normalizedStatus === "CLOSED" ||
    normalizedStatus === "ABNORMAL" ||
    normalizedStatus === "FAILED"
  ) {
    const failed = await failRefundBundleTx(ctx, bundle, {
      errorMessage: params.status,
      now: params.now,
      ...(wechatRefundId !== undefined ? { wechatRefundId } : {}),
    });

    return {
      justCompleted: false,
      order: failed.order,
      refund: formatRefundView(failed.refund),
    };
  }

  throw createAppError("VALIDATION_ERROR", "未知退款状态");
};

export const listProcessingRefundsQuery = async (
  ctx: QueryCtx,
  params: {
    limit: number;
    now: number;
  },
): Promise<ProcessingRefundCandidate[]> => {
  const clampedLimit = clampInt(params.limit, {
    defaultValue: 50,
    max: 100,
    min: 1,
  });
  const maxScan = Math.max(clampedLimit * 4, 200);
  const items: ProcessingRefundCandidate[] = [];
  const seenRefundIds = new Set<Id<"refunds">>();

  const flushBatch = async (refundsBatch: Doc<"refunds">[]): Promise<void> => {
    if (refundsBatch.length === 0) {
      return;
    }

    const paymentsById = await batchGetById(
      ctx.db,
      "payments",
      refundsBatch.map((refund) => refund.paymentId),
    );

    for (const refund of refundsBatch) {
      if (items.length >= clampedLimit) {
        break;
      }

      if (seenRefundIds.has(refund._id)) {
        continue;
      }

      seenRefundIds.add(refund._id);

      const payment = paymentsById.get(refund.paymentId);

      if (payment === undefined || payment.outTradeNo.trim().length === 0) {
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
  };

  let batch: Doc<"refunds">[] = [];
  let scanned = 0;

  for await (const refund of ctx.db
    .query("refunds")
    .withIndex("by_next_reconcile_at", (q) =>
      q.gte("nextReconcileAt", 0).lte("nextReconcileAt", params.now),
    )
    .order("asc")) {
    scanned += 1;

    if (refund.status === "PROCESSING") {
      batch.push(refund);
    }

    if (batch.length >= clampedLimit || scanned >= maxScan) {
      await flushBatch(batch);
      batch = [];

      if (items.length >= clampedLimit || scanned >= maxScan) {
        break;
      }
    }
  }

  if (batch.length > 0 && items.length < clampedLimit) {
    await flushBatch(batch);
    batch = [];
  }

  if (items.length < clampedLimit) {
    let legacyScanned = 0;

    for await (const refund of ctx.db
      .query("refunds")
      .withIndex("by_status", (q) => q.eq("status", "PROCESSING"))
      .order("asc")) {
      legacyScanned += 1;

      if (refund.nextReconcileAt === undefined) {
        batch.push(refund);
      }

      if (batch.length >= clampedLimit || legacyScanned >= maxScan) {
        await flushBatch(batch);
        batch = [];

        if (items.length >= clampedLimit || legacyScanned >= maxScan) {
          break;
        }
      }
    }

    if (batch.length > 0 && items.length < clampedLimit) {
      await flushBatch(batch);
    }
  }

  return items;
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
    ...(refund.source !== undefined ? { source: refund.source } : {}),
    status: refund.status,
    succeededAt: refund.succeededAt,
    totalFen: refund.totalFen,
    updatedAt: refund.updatedAt,
  };
};

const isAdminCancelRefundBundle = (
  bundle: Pick<RefundBundle, "order" | "refund" | "task">,
): boolean => {
  return (
    bundle.refund.source === "ADMIN_CANCEL" ||
    (bundle.refund.source === undefined &&
      bundle.order.status === "REFUNDING" &&
      bundle.task !== null &&
      bundle.task.orderId === bundle.order._id &&
      bundle.task.status === "REFUNDING")
  );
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
  const isAdminCancelRefund = isAdminCancelRefundBundle({
    order,
    refund,
    task,
  });
  const isDisputeRefund = refund.source === "DISPUTE_REFUND";
  const isPreLockedRefund = isAdminCancelRefund || isDisputeRefund;

  if (!isPaidLate) {
    if (isPreLockedRefund) {
      const taskMatchesOrder = task !== null && task.orderId === order._id;

      if (
        order.status !== "REFUNDING" ||
        (taskMatchesOrder && task.status !== "REFUNDING")
      ) {
        throw createAppError("CONFLICT", "订单状态不允许发起退款");
      }
    } else {
      if (
        order.status !== "PAID" ||
        !task ||
        task.status !== "BOOKED" ||
        task.orderId !== order._id
      ) {
        throw createAppError("CONFLICT", "订单状态不允许发起退款");
      }

      const hasDisputeRefundResolution = await hasResolvedRefundDispute(
        ctx,
        order._id,
      );

      if (task.startAt <= params.now && !hasDisputeRefundResolution) {
        throw createAppError("CONFLICT", "服务已开始，无法直接退款");
      }
    }
  }

  const refundPatch = {
    lastError: "",
    nextReconcileAt: 0,
    reviewedBy: params.actor,
    ...(isAdminCancelRefund && refund.source === undefined
      ? { source: "ADMIN_CANCEL" as const }
      : {}),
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

  if (!isPaidLate && !isPreLockedRefund && task) {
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
  const bundle = await loadRefundBundle(ctx, params.refundId);

  if (bundle.refund.status === "SUCCESS") {
    return {
      alreadyCompleted: true,
      ...bundle,
    };
  }

  if (
    bundle.refund.status !== "PROCESSING" &&
    bundle.refund.status !== "FAILED"
  ) {
    throw createAppError("CONFLICT", "退款申请尚未进入处理阶段");
  }

  const completed = await completeRefundBundleTx(ctx, bundle, {
    now: params.now,
  });

  return {
    alreadyCompleted: false,
    ...completed,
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
  const bundle = await loadRefundBundle(ctx, params.refundId);

  if (
    bundle.refund.status === "SUCCESS" ||
    bundle.refund.status === "REJECTED"
  ) {
    throw createAppError("CONFLICT", "退款已终结，无法标记失败");
  }

  if (bundle.refund.status === "FAILED") {
    return {
      alreadyFailed: true,
      ...bundle,
    };
  }

  if (bundle.refund.status !== "PROCESSING") {
    throw createAppError("CONFLICT", "退款申请尚未进入处理阶段");
  }

  const failed = await failRefundBundleTx(ctx, bundle, {
    errorMessage: params.errorMessage,
    now: params.now,
  });

  return {
    alreadyFailed: false,
    ...failed,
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

  if (isAdminCancelRefundBundle({ order, refund, task })) {
    throw createAppError("CONFLICT", "运营取消订单必须原路退款，不能驳回");
  }

  if (refund.source === "DISPUTE_REFUND") {
    throw createAppError("CONFLICT", "争议裁决退款必须原路退款，不能驳回");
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

  return {
    order,
    payment,
    refund: {
      ...refund,
      ...refundPatch,
    },
    task,
  };
};
