import type { QueryStream } from "convex-helpers/server/stream";

import { stream } from "convex-helpers/server/stream";

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { OrderStatus } from "./constants";
import type {
  AdminOrderDetail,
  AdminOrderItem,
  AdminOrderVisit,
} from "./validators";

import { batchGetById } from "../../lib/db";
import { createAppError } from "../../lib/errors";
import { charLength, normalizeTrimmed, truncateChars } from "../../lib/text";
import { formatDisputeView } from "../../marketplace/model";
import { closePaymentsForOrderTx } from "../../payments/model/payments";
import {
  cancelPendingSettlementsTx,
  formatRefundView,
  hasActiveRefundTx,
  insertRefundWithOutRefundNo,
} from "../../payments/model/refunds";
import schema from "../../schema";
import { resolveMediaUrl, resolveMediaUrls } from "../../uploads/model";
import {
  extractPetName,
  MAX_ORDER_MESSAGES_LIMIT,
  MAX_VISIT_DAYS,
  releaseStudentSlotsTx,
  transitionOrderBidsTx,
} from "./constants";

type OrderListFilters = {
  search?: string;
  status?: OrderStatus;
};

const ADMIN_CANCEL_REASON_MAX_CHARS = 300;
const CANCELLABLE_ADMIN_ORDER_STATUSES = new Set<OrderStatus>([
  "DISPUTED",
  "IN_SERVICE",
  "PAID",
  "PENDING_CONFIRM",
  "UNPAID",
]);
const PAID_PAYMENT_STATUSES = new Set(["PAID", "PAID_LATE"]);

export const validateAdminCancelReason = (reason: string): string => {
  const trimmed = normalizeTrimmed(reason);

  if (
    trimmed.length === 0 ||
    charLength(trimmed) > ADMIN_CANCEL_REASON_MAX_CHARS
  ) {
    throw createAppError("VALIDATION_ERROR", "请填写 300 字以内的取消原因");
  }

  return trimmed;
};

const formatAdminOrderItem = (
  order: Doc<"orders">,
  related: {
    owner: Doc<"users"> | null | undefined;
    payment: Doc<"payments"> | null | undefined;
    pet: Doc<"pets"> | null | undefined;
    student: Doc<"users"> | null | undefined;
    task: Doc<"tasks"> | null | undefined;
  },
): AdminOrderItem => {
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
    ownerName: related.owner?.name ?? "",
    paidAt: order.paidAt,
    paymentStatus: related.payment?.status ?? null,
    petName: related.pet?.name ?? extractPetName(related.task),
    serviceCategory: order.serviceCategory,
    serviceDate: order.serviceDate,
    sitterFeeFen: order.sitterFeeFen,
    status: order.status,
    studentFen: order.studentFen,
    studentId: order.studentId,
    studentName: related.student?.name ?? "",
    taskId: order.taskId,
    taskStatus: related.task?.status ?? null,
    timeWindow: order.timeWindow,
  };
};

export const hydrateAdminOrders = async (
  ctx: MutationCtx | QueryCtx,
  orders: readonly Doc<"orders">[],
): Promise<AdminOrderItem[]> => {
  if (orders.length === 0) {
    return [];
  }

  const [tasksById, usersById, latestPayments] = await Promise.all([
    batchGetById(
      ctx.db,
      "tasks",
      orders.map((order) => order.taskId),
    ),
    batchGetById(
      ctx.db,
      "users",
      orders.flatMap((order) => [order.ownerId, order.studentId]),
    ),
    Promise.all(
      orders.map((order) =>
        ctx.db
          .query("payments")
          .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
          .order("desc")
          .first(),
      ),
    ),
  ]);

  const petIds: Id<"pets">[] = [];

  for (const order of orders) {
    const petId = order.petId ?? tasksById.get(order.taskId)?.petId ?? null;

    if (petId !== null) {
      petIds.push(petId);
    }
  }

  const petsById = await batchGetById(ctx.db, "pets", petIds);

  return orders.map((order, index) => {
    const task = tasksById.get(order.taskId);
    const petId = order.petId ?? task?.petId ?? null;

    return formatAdminOrderItem(order, {
      owner: usersById.get(order.ownerId),
      payment: latestPayments[index],
      pet: petId !== null ? petsById.get(petId) : null,
      student: usersById.get(order.studentId),
      task,
    });
  });
};

export const hydrateAdminOrderDetail = async (
  ctx: MutationCtx | QueryCtx,
  order: Doc<"orders">,
): Promise<AdminOrderDetail> => {
  const [
    task,
    owner,
    student,
    payment,
    visitDocs,
    messageDocs,
    latestRefund,
    latestDispute,
    settlementDoc,
  ] = await Promise.all([
    ctx.db.get("tasks", order.taskId),
    ctx.db.get("users", order.ownerId),
    ctx.db.get("users", order.studentId),
    ctx.db
      .query("payments")
      .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
      .order("desc")
      .first(),
    ctx.db
      .query("taskVisits")
      .withIndex("by_task_id_and_day_index", (q) =>
        q.eq("taskId", order.taskId),
      )
      .order("asc")
      .take(MAX_VISIT_DAYS),
    ctx.db
      .query("orderMessages")
      .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
      .order("asc")
      .take(MAX_ORDER_MESSAGES_LIMIT),
    ctx.db
      .query("refunds")
      .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
      .order("desc")
      .first(),
    ctx.db
      .query("disputes")
      .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
      .order("desc")
      .first(),
    ctx.db
      .query("settlementRecords")
      .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
      .first(),
  ]);

  const petId = order.petId ?? task?.petId ?? null;
  const ownerName = owner?.name ?? "";
  const studentName = student?.name ?? "";
  const nameByUserId = new Map<Id<"users">, string>([
    [order.ownerId, ownerName],
    [order.studentId, studentName],
  ]);

  const [pet, visits, messages, dispute] = await Promise.all([
    petId !== null ? ctx.db.get("pets", petId) : Promise.resolve(null),
    Promise.all(
      visitDocs.map(async (visit): Promise<AdminOrderVisit> => {
        const [arrivePhotoUrl, leavePhotoUrl, photoUrls] = await Promise.all([
          resolveMediaUrl(
            ctx,
            visit.arrivePhotoStorageId,
            visit.arrivePhotoUrl,
          ),
          resolveMediaUrl(ctx, visit.leavePhotoStorageId, visit.leavePhotoUrl),
          resolveMediaUrls(ctx, visit.photoStorageIds, visit.photoUrls),
        ]);

        return {
          arriveDistanceM: visit.arriveDistanceM,
          arrivePhotoUrl,
          checkInAt: visit.checkInAt,
          checklistDone: [...visit.checklistDone],
          completedAt: visit.completedAt,
          dayIndex: visit.dayIndex,
          durationSeconds: visit.durationSeconds,
          id: visit._id,
          leaveDistanceM: visit.leaveDistanceM,
          leavePhotoUrl,
          photoUrls,
          status: visit.status,
          timeWindow: visit.timeWindow,
          visitDate: visit.visitDate,
        };
      }),
    ),
    Promise.all(
      messageDocs.map(async (message) => {
        const imageUrl = await resolveMediaUrl(
          ctx,
          message.imageStorageId,
          message.imageUrl,
        );

        return {
          content: message.content,
          createdAt: message._creationTime,
          id: message._id,
          imageUrl,
          senderId: message.senderId,
          senderName: nameByUserId.get(message.senderId) ?? "",
          senderRole: message.senderRole,
        };
      }),
    ),
    latestDispute !== null
      ? formatDisputeView(ctx, latestDispute)
      : Promise.resolve(null),
  ]);

  const base = formatAdminOrderItem(order, {
    owner,
    payment,
    pet,
    student,
    task,
  });

  return {
    ...base,
    addressMasked: task?.addressMasked ?? "",
    dispute,
    messages,
    note: task?.note ?? "",
    refund: latestRefund !== null ? formatRefundView(latestRefund) : null,
    settlement:
      settlementDoc !== null
        ? {
            channel: settlementDoc.channel,
            channelOrderId: settlementDoc.channelOrderId,
            holdReason: settlementDoc.holdReason,
            id: settlementDoc._id,
            status: settlementDoc.status,
          }
        : null,
    visitDays: task !== null && task.visitDays >= 1 ? task.visitDays : 1,
    visits,
  };
};

export const cancelOrderByAdminTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    orderId: Id<"orders">;
    reason: string;
  },
): Promise<{
  createdRefund: boolean;
  order: Doc<"orders">;
  reason: string;
}> => {
  const reason = validateAdminCancelReason(params.reason);
  const order = await ctx.db.get("orders", params.orderId);

  if (order === null) {
    throw createAppError("NOT_FOUND", "订单不存在");
  }

  if (!CANCELLABLE_ADMIN_ORDER_STATUSES.has(order.status)) {
    throw createAppError("CONFLICT", "当前订单状态不支持运营取消");
  }

  const task = await ctx.db.get("tasks", order.taskId);

  await releaseStudentSlotsTx(ctx, order._id);

  if (order.status === "UNPAID") {
    await closePaymentsForOrderTx(ctx, order._id, params.now);

    const orderPatch = {
      autoConfirmAt: null,
      status: "CANCELLED" as const,
    };

    await ctx.db.patch("orders", order._id, orderPatch);

    if (task !== null) {
      await ctx.db.patch("tasks", task._id, {
        status: "CANCELLED",
      });
      await transitionOrderBidsTx(
        ctx,
        task._id,
        ["ACTIVE", "WON"],
        "INVALIDATED",
        params.now,
      );
    }

    return {
      createdRefund: false,
      order: {
        ...order,
        ...orderPatch,
      },
      reason,
    };
  }

  await cancelPendingSettlementsTx(ctx, {
    holdReason: "运营取消订单转退款",
    now: params.now,
    orderId: order._id,
  });

  let paidPayment: Doc<"payments"> | null = null;

  for await (const payment of ctx.db
    .query("payments")
    .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
    .order("desc")) {
    if (PAID_PAYMENT_STATUSES.has(payment.status)) {
      paidPayment = payment;
      break;
    }
  }

  const hasActiveRefund = await hasActiveRefundTx(ctx, order._id);

  let createdRefund = false;
  let nextStatus: "CANCELLED" | "REFUNDING" = "CANCELLED";

  if (paidPayment !== null) {
    nextStatus = "REFUNDING";

    if (!hasActiveRefund) {
      await insertRefundWithOutRefundNo(ctx, {
        amountFen: paidPayment.amountFen,
        now: params.now,
        orderId: order._id,
        paymentId: paidPayment._id,
        reason: truncateChars(`运营取消订单：${reason}`, 80),
        requestedBy: order.ownerId,
        totalFen: paidPayment.amountFen,
      });
      createdRefund = true;
    }
  } else if (hasActiveRefund) {
    nextStatus = "REFUNDING";
  }

  const orderPatch = {
    autoConfirmAt: null,
    status: nextStatus,
  };

  await ctx.db.patch("orders", order._id, orderPatch);

  if (task !== null) {
    await ctx.db.patch("tasks", task._id, {
      status: nextStatus,
    });
  }

  return {
    createdRefund,
    order: {
      ...order,
      ...orderPatch,
    },
    reason,
  };
};

export const buildOrdersStream = (
  ctx: QueryCtx,
  filters: OrderListFilters,
): QueryStream<Doc<"orders">> => {
  const db = stream(ctx.db, schema);
  const { search, status } = filters;
  const baseStream =
    status !== undefined
      ? db
          .query("orders")
          .withIndex("by_status", (q) => q.eq("status", status))
          .order("desc")
      : db.query("orders").order("desc");
  const normalizedSearch = normalizeTrimmed(search).toLowerCase();

  if (normalizedSearch.length === 0) {
    return baseStream;
  }

  return baseStream.filterWith(async (order) => {
    const directFields = [
      order._id,
      order.taskId,
      order.community,
      order.serviceDate,
      order.ownerId,
      order.studentId,
    ];

    if (
      directFields.some((value) =>
        value.toLowerCase().includes(normalizedSearch),
      )
    ) {
      return true;
    }

    const [task, owner, student, pet] = await Promise.all([
      ctx.db.get("tasks", order.taskId),
      ctx.db.get("users", order.ownerId),
      ctx.db.get("users", order.studentId),
      order.petId !== null
        ? ctx.db.get("pets", order.petId)
        : Promise.resolve(null),
    ]);
    const relatedFields = [
      owner?.name ?? "",
      student?.name ?? "",
      pet?.name ?? extractPetName(task),
    ];

    return relatedFields.some((value) =>
      value.toLowerCase().includes(normalizedSearch),
    );
  });
};
