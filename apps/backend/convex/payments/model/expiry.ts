import type { Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { ExpiredPendingPaymentEntry } from "./validators";

import { batchGetById, clampInt } from "../../lib/db";
import {
  releaseStudentSlotsTx,
  transitionOrderBidsTx,
} from "../../orders/model/constants";
import { closePaymentsForOrderTx } from "./payments";

const MAX_EXPIRED_PAYMENT_SCAN_FLOOR = 200;
const REOPEN_BID_EXTENSION_MS = 30 * 60 * 1000;
const REOPEN_MIN_LEAD_TIME_MS = 60 * 60 * 1000;

export const listExpiredPendingPaymentsForReconcileQuery = async (
  ctx: QueryCtx,
  params: {
    limit: number;
    now: number;
  },
): Promise<ExpiredPendingPaymentEntry[]> => {
  const clampedLimit = clampInt(params.limit <= 0 ? undefined : params.limit, {
    defaultValue: 50,
    max: 100,
    min: 1,
  });
  const scanLimit = Math.max(clampedLimit * 4, MAX_EXPIRED_PAYMENT_SCAN_FLOOR);
  const tasks = await ctx.db
    .query("tasks")
    .withIndex("by_status_and_pay_deadline_at", (q) =>
      q
        .eq("status", "PENDING_PAYMENT")
        .gt("payDeadlineAt", 0)
        .lte("payDeadlineAt", params.now),
    )
    .order("asc")
    .take(scanLimit);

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
      ? [
          {
            orderId: order._id,
            payDeadlineAt: task.payDeadlineAt ?? 0,
            taskId: task._id,
          },
        ]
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

  const dueEntries: Array<{
    entry: ExpiredPendingPaymentEntry;
    nextReconcileAt: number;
    payDeadlineAt: number;
  }> = [];

  for (const [index, candidate] of unpaidCandidates.entries()) {
    const payment = latestPayments[index] ?? null;

    if (
      payment !== null &&
      payment.nextReconcileAt !== undefined &&
      payment.nextReconcileAt > params.now
    ) {
      continue;
    }

    dueEntries.push({
      entry: {
        candidate: {
          orderId: candidate.orderId,
          outTradeNo: payment?.outTradeNo ?? "",
          taskId: candidate.taskId,
        },
        paymentId: payment?._id ?? null,
      },
      nextReconcileAt: payment?.nextReconcileAt ?? 0,
      payDeadlineAt: candidate.payDeadlineAt,
    });
  }

  dueEntries.sort(
    (a, b) =>
      a.nextReconcileAt - b.nextReconcileAt ||
      a.payDeadlineAt - b.payDeadlineAt,
  );

  return dueEntries.slice(0, clampedLimit).map((item) => item.entry);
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
