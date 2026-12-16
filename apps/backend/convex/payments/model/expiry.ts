import type { Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { ExpiredPendingPayment } from "./validators";

import { batchGetById, clampInt } from "../../lib/db";
import {
  releaseStudentSlotsTx,
  transitionOrderBidsTx,
} from "../../orders/model/constants";
import { closePaymentsForOrderTx } from "./payments";

const REOPEN_BID_EXTENSION_MS = 30 * 60 * 1000;
const REOPEN_MIN_LEAD_TIME_MS = 60 * 60 * 1000;

export const listExpiredPendingPaymentsQuery = async (
  ctx: QueryCtx,
  params: {
    limit: number;
    now: number;
  },
): Promise<ExpiredPendingPayment[]> => {
  const clampedLimit = clampInt(params.limit <= 0 ? undefined : params.limit, {
    defaultValue: 50,
    max: 100,
    min: 1,
  });
  const tasks = await ctx.db
    .query("tasks")
    .withIndex("by_status_and_pay_deadline_at", (q) =>
      q
        .eq("status", "PENDING_PAYMENT")
        .gt("payDeadlineAt", 0)
        .lte("payDeadlineAt", params.now),
    )
    .order("asc")
    .take(clampedLimit);

  const tasksWithOrders = tasks.flatMap((task) =>
    task.orderId !== null ? [{ orderId: task.orderId, task }] : [],
  );
  const ordersById = await batchGetById(
    ctx.db,
    "orders",
    tasksWithOrders.map((entry) => entry.orderId),
  );
  const unpaidCandidates = tasksWithOrders.flatMap(({ orderId, task }) => {
    const order = ordersById.get(orderId);

    return order !== undefined && order.status === "UNPAID"
      ? [{ orderId: order._id, taskId: task._id }]
      : [];
  });
  const latestPayments = await Promise.all(
    unpaidCandidates.map(
      async ({ orderId }) =>
        await ctx.db
          .query("payments")
          .withIndex("by_order_id", (q) => q.eq("orderId", orderId))
          .order("desc")
          .first(),
    ),
  );

  return unpaidCandidates.map((candidate, index) => ({
    orderId: candidate.orderId,
    outTradeNo: latestPayments[index]?.outTradeNo ?? "",
    taskId: candidate.taskId,
  }));
};

export const expirePendingPaymentTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    orderId: Id<"orders">;
  },
): Promise<boolean> => {
  const order = await ctx.db.get("orders", params.orderId);

  if (order === null || order.status !== "UNPAID") {
    return false;
  }

  const task = await ctx.db.get("tasks", order.taskId);

  if (
    task === null ||
    task.status !== "PENDING_PAYMENT" ||
    task.orderId !== order._id
  ) {
    return false;
  }

  const payDeadline = task.payDeadlineAt ?? null;

  if (payDeadline === null || params.now < payDeadline) {
    return false;
  }

  await ctx.db.patch("orders", order._id, {
    autoConfirmAt: null,
    status: "CANCELLED",
  });

  await closePaymentsForOrderTx(ctx, order._id, params.now);
  await releaseStudentSlotsTx(ctx, order._id);

  for await (const visit of ctx.db
    .query("taskVisits")
    .withIndex("by_task_id_and_day_index", (q) => q.eq("taskId", task._id))) {
    if (visit.orderId === order._id) {
      await ctx.db.patch("taskVisits", visit._id, {
        orderId: null,
      });
    }
  }

  if (task.startAt > params.now + REOPEN_MIN_LEAD_TIME_MS) {
    await ctx.db.patch("tasks", task._id, {
      bidDeadlineAt: params.now + REOPEN_BID_EXTENSION_MS,
      orderId: null,
      payDeadlineAt: null,
      priceFen: 0,
      status: "BIDDING",
      winnerBidId: null,
    });
    await transitionOrderBidsTx(
      ctx,
      task._id,
      ["WON", "INVALIDATED"],
      "ACTIVE",
      params.now,
    );

    return true;
  }

  await ctx.db.patch("tasks", task._id, {
    orderId: null,
    payDeadlineAt: null,
    status: "EXPIRED",
    winnerBidId: null,
  });

  if (task.winnerBidId !== undefined && task.winnerBidId !== null) {
    const winnerBid = await ctx.db.get("bids", task.winnerBidId);

    if (winnerBid !== null && winnerBid.status === "WON") {
      await ctx.db.patch("bids", winnerBid._id, {
        status: "EXPIRED",
        updatedAt: params.now,
      });
    }
  }

  return true;
};
