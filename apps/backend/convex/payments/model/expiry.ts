import type { Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { ExpiredPendingPayment } from "./validators";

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
  const clampedLimit =
    params.limit <= 0 ? 50 : Math.max(1, Math.min(params.limit, 100));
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

  const items: ExpiredPendingPayment[] = [];

  for (const task of tasks) {
    if (task.orderId === null) {
      continue;
    }

    const order = await ctx.db.get("orders", task.orderId);

    if (order === null || order.status !== "UNPAID") {
      continue;
    }

    const payment = await ctx.db
      .query("payments")
      .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
      .order("desc")
      .first();

    items.push({
      orderId: order._id,
      outTradeNo: payment?.outTradeNo ?? "",
      taskId: task._id,
    });
  }

  return items;
};

export const expirePendingPaymentResultTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    orderId: Id<"orders">;
  },
): Promise<{
  expired: boolean;
  outTradeNo: null | string;
  reopened: boolean;
}> => {
  const order = await ctx.db.get("orders", params.orderId);

  if (order === null || order.status !== "UNPAID") {
    return { expired: false, outTradeNo: null, reopened: false };
  }

  const task = await ctx.db.get("tasks", order.taskId);

  if (
    task === null ||
    task.status !== "PENDING_PAYMENT" ||
    task.orderId !== order._id
  ) {
    return { expired: false, outTradeNo: null, reopened: false };
  }

  const payDeadline = task.payDeadlineAt ?? null;

  if (payDeadline === null || params.now < payDeadline) {
    return { expired: false, outTradeNo: null, reopened: false };
  }

  await ctx.db.patch("orders", order._id, {
    autoConfirmAt: null,
    status: "CANCELLED",
  });

  const closedOutTradeNo = await closePaymentsForOrderTx(
    ctx,
    order._id,
    params.now,
  );

  for await (const slot of ctx.db
    .query("studentSlots")
    .withIndex("by_order_id", (q) => q.eq("orderId", order._id))) {
    await ctx.db.delete("studentSlots", slot._id);
  }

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

    return { expired: true, outTradeNo: closedOutTradeNo, reopened: true };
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

  return { expired: true, outTradeNo: closedOutTradeNo, reopened: false };
};

export const expirePendingPaymentTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    orderId: Id<"orders">;
  },
): Promise<boolean> => {
  const result = await expirePendingPaymentResultTx(ctx, params);

  return result.expired;
};

export const expireOverduePendingPaymentsBatchTx = async (
  ctx: MutationCtx,
  now: number,
  batchSize = 50,
): Promise<{ expired: number; hasMore: boolean; outTradeNos: string[] }> => {
  const dueTasks = await ctx.db
    .query("tasks")
    .withIndex("by_status_and_pay_deadline_at", (q) =>
      q
        .eq("status", "PENDING_PAYMENT")
        .gt("payDeadlineAt", 0)
        .lte("payDeadlineAt", now),
    )
    .take(batchSize + 1);

  const hasMore = dueTasks.length > batchSize;
  const batch = dueTasks.slice(0, batchSize);
  let expired = 0;
  const outTradeNos: string[] = [];

  for (const task of batch) {
    if (task.orderId === null) {
      await ctx.db.patch("tasks", task._id, {
        payDeadlineAt: null,
        status: "EXPIRED",
      });
      continue;
    }

    const result = await expirePendingPaymentResultTx(ctx, {
      now,
      orderId: task.orderId,
    });

    if (result.expired) {
      expired += 1;

      if (result.outTradeNo !== null) {
        outTradeNos.push(result.outTradeNo);
      }
    } else {
      const linkedOrder = await ctx.db.get("orders", task.orderId);

      await ctx.db.patch("tasks", task._id, {
        payDeadlineAt: null,
        ...(linkedOrder === null
          ? { orderId: null, status: "EXPIRED" as const, winnerBidId: null }
          : {}),
      });
    }
  }

  return { expired, hasMore, outTradeNos };
};
