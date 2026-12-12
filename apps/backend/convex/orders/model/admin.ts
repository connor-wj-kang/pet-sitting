import type { QueryStream } from "convex-helpers/server/stream";

import { stream } from "convex-helpers/server/stream";

import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { OrderStatus } from "./constants";
import type { AdminOrderItem } from "./validators";

import schema from "../../schema";

type OrderListFilters = {
  status?: OrderStatus;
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
