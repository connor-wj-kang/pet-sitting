import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import type { TaskView } from "./validators";

import { createAppError } from "../../lib/errors";
import { getConfiguredPiiKeySet } from "../../lib/piiCrypto";
import { closePaymentsForOrderTx } from "../../payments/model";
import { getActiveUserOrThrow } from "../../users/model";
import {
  getTaskByRawIdOrThrow,
  releaseStudentSlotsTx,
  REOPEN_BID_DURATION_MS,
  REOPEN_MIN_LEAD_TIME_MS,
  transitionOrderBidsTx,
} from "./constants";
import { buildTaskView } from "./views";

const closeUnpaidTaskOrderTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    orderId: Id<"orders"> | null;
    paidErrorMessage: string;
  },
): Promise<{
  closedOrderId: Id<"orders"> | null;
  closedOutTradeNo: null | string;
}> => {
  if (params.orderId === null) {
    return { closedOrderId: null, closedOutTradeNo: null };
  }

  const order = await ctx.db.get("orders", params.orderId);

  if (order !== null) {
    if (order.status === "UNPAID") {
      await ctx.db.patch("orders", order._id, {
        autoConfirmAt: null,
        status: "CANCELLED",
      });
    } else if (order.status === "CANCELLED") {
      if ((order.autoConfirmAt ?? null) !== null) {
        await ctx.db.patch("orders", order._id, {
          autoConfirmAt: null,
        });
      }
    } else {
      throw createAppError("CONFLICT", params.paidErrorMessage);
    }
  }

  await releaseStudentSlotsTx(ctx, params.orderId);
  const closedOutTradeNo = await closePaymentsForOrderTx(
    ctx,
    params.orderId,
    params.now,
  );

  return { closedOrderId: params.orderId, closedOutTradeNo };
};

export const reopenTaskTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    ownerId: Id<"users">;
    taskId: string;
  },
): Promise<{
  closedOrderId: Id<"orders"> | null;
  closedOutTradeNo: null | string;
  task: TaskView;
}> => {
  const [, task, piiKeys] = await Promise.all([
    getActiveUserOrThrow(ctx, params.ownerId),
    getTaskByRawIdOrThrow(ctx, params.taskId),
    getConfiguredPiiKeySet(),
  ]);

  if (task.ownerId !== params.ownerId) {
    throw createAppError("FORBIDDEN", "无权操作该任务");
  }

  if (task.status !== "PENDING_PAYMENT") {
    throw createAppError("CONFLICT", "仅待付款任务可重新竞价");
  }

  if (task.startAt <= params.now + REOPEN_MIN_LEAD_TIME_MS) {
    throw createAppError("CONFLICT", "距离服务开始不足 1 小时，无法重新竞价");
  }

  const { closedOrderId, closedOutTradeNo } = await closeUnpaidTaskOrderTx(
    ctx,
    {
      now: params.now,
      orderId: task.orderId,
      paidErrorMessage: "订单已支付，不能重新竞价",
    },
  );

  const taskPatch = {
    bidDeadlineAt: params.now + REOPEN_BID_DURATION_MS,
    ...(task.mode === "direct"
      ? { mode: "fixed" as const, targetSitterId: null }
      : {}),
    orderId: null,
    payDeadlineAt: null,
    priceFen: 0,
    status: "BIDDING" as const,
    winnerBidId: null,
  };

  await ctx.db.patch("tasks", task._id, taskPatch);

  for await (const visit of ctx.db
    .query("taskVisits")
    .withIndex("by_task_id_and_day_index", (q) => q.eq("taskId", task._id))) {
    if (visit.orderId !== null) {
      await ctx.db.patch("taskVisits", visit._id, { orderId: null });
    }
  }

  await transitionOrderBidsTx(
    ctx,
    task._id,
    ["WON", "INVALIDATED"],
    "ACTIVE",
    params.now,
  );

  const view = await buildTaskView(
    ctx,
    { ...task, ...taskPatch },
    params.ownerId,
    {
      detail: true,
      now: params.now,
      ownerView: true,
      piiKeys,
    },
  );

  return { closedOrderId, closedOutTradeNo, task: view };
};

export const cancelTaskTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    ownerId: Id<"users">;
    taskId: string;
  },
): Promise<{
  closedOrderId: Id<"orders"> | null;
  closedOutTradeNo: null | string;
  task: TaskView;
}> => {
  const [, task, piiKeys] = await Promise.all([
    getActiveUserOrThrow(ctx, params.ownerId),
    getTaskByRawIdOrThrow(ctx, params.taskId),
    getConfiguredPiiKeySet(),
  ]);

  if (task.ownerId !== params.ownerId) {
    throw createAppError("FORBIDDEN", "无权操作该任务");
  }

  if (task.status !== "BIDDING" && task.status !== "PENDING_PAYMENT") {
    throw createAppError("CONFLICT", "当前状态不能直接撤单");
  }

  const { closedOrderId, closedOutTradeNo } = await closeUnpaidTaskOrderTx(
    ctx,
    {
      now: params.now,
      orderId: task.orderId,
      paidErrorMessage: "订单已支付，请走退款/客服流程",
    },
  );

  const taskPatch = {
    status: "CANCELLED" as const,
  };

  await ctx.db.patch("tasks", task._id, taskPatch);
  await transitionOrderBidsTx(
    ctx,
    task._id,
    ["ACTIVE", "WON"],
    "INVALIDATED",
    params.now,
  );

  const view = await buildTaskView(
    ctx,
    { ...task, ...taskPatch },
    params.ownerId,
    {
      detail: true,
      now: params.now,
      ownerView: true,
      piiKeys,
    },
  );

  return { closedOrderId, closedOutTradeNo, task: view };
};
