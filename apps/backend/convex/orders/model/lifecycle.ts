import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import type { TaskView } from "./validators";

import { clampInt } from "../../lib/db";
import { createAppError } from "../../lib/errors";
import { getConfiguredPiiKeySet } from "../../lib/piiCrypto";
import {
  hasOpenDisputeForOrder,
  markSettlementEligibleTx,
} from "../../marketplace/model";
import { getActiveUserOrThrow } from "../../users/model";
import {
  getOrderByRawIdOrThrow,
  releaseStudentSlotsTx,
  transitionOrderBidsTx,
} from "./constants";
import { buildTaskView } from "./views";

const CRON_BATCH_SIZE_BOUNDS = {
  defaultValue: 50,
  max: 100,
  min: 1,
} as const;

export const finalizeOrderCompletionTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    order: Doc<"orders">;
  },
): Promise<Doc<"tasks">> => {
  const { now, order } = params;
  const task = await ctx.db.get("tasks", order.taskId);

  if (
    order.status !== "PENDING_CONFIRM" ||
    task === null ||
    task.orderId !== order._id ||
    task.status !== "PENDING_CONFIRM"
  ) {
    throw createAppError("CONFLICT", "订单状态已变化，请刷新后重试");
  }

  await ctx.db.patch("orders", order._id, {
    autoConfirmAt: null,
    confirmedAt: now,
    status: "COMPLETED",
  });

  const taskPatch = {
    status: "COMPLETED" as const,
  };

  await ctx.db.patch("tasks", task._id, taskPatch);

  for await (const visit of ctx.db
    .query("taskVisits")
    .withIndex("by_task_id_and_day_index", (q) => q.eq("taskId", task._id))) {
    if (visit.status !== "COMPLETED") {
      await ctx.db.patch("taskVisits", visit._id, {
        completedAt: visit.completedAt ?? now,
        status: "COMPLETED",
      });
    }
  }

  const sitter = await ctx.db.get("users", order.studentId);

  if (sitter !== null) {
    await ctx.db.patch("users", sitter._id, {
      doneCount: sitter.doneCount + 1,
      updatedAt: now,
    });
  }

  await releaseStudentSlotsTx(ctx, order._id);
  await markSettlementEligibleTx(ctx, {
    now,
    orderId: order._id,
    sitterId: order.studentId,
  });

  return {
    ...task,
    ...taskPatch,
  };
};

export const confirmOrderTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    orderId: string;
    ownerId: Id<"users">;
  },
): Promise<{ changed: boolean; task: TaskView }> => {
  const [, order, piiKeys] = await Promise.all([
    getActiveUserOrThrow(ctx, params.ownerId),
    getOrderByRawIdOrThrow(ctx, params.orderId),
    getConfiguredPiiKeySet(),
  ]);

  if (order.ownerId !== params.ownerId) {
    throw createAppError("FORBIDDEN", "无权操作该订单");
  }

  if (order.status === "COMPLETED" || order.status === "SETTLED") {
    const task = await ctx.db.get("tasks", order.taskId);

    if (task === null) {
      throw createAppError("NOT_FOUND", "任务不存在");
    }

    return {
      changed: false,
      task: await buildTaskView(ctx, task, params.ownerId, {
        detail: true,
        now: params.now,
        ownerView: true,
        piiKeys,
      }),
    };
  }

  if (order.status !== "PENDING_CONFIRM") {
    throw createAppError("CONFLICT", "订单尚未提交验收");
  }

  if (await hasOpenDisputeForOrder(ctx, order._id)) {
    throw createAppError("CONFLICT", "订单处于争议处理中，已冻结结算");
  }

  const updatedTask = await finalizeOrderCompletionTx(ctx, {
    now: params.now,
    order,
  });

  return {
    changed: true,
    task: await buildTaskView(ctx, updatedTask, params.ownerId, {
      detail: true,
      now: params.now,
      ownerView: true,
      piiKeys,
    }),
  };
};

export const expireBiddingTasksBatchTx = async (
  ctx: MutationCtx,
  now: number,
  batchSize?: number,
): Promise<{ expired: number; hasMore: boolean }> => {
  const safeBatchSize = clampInt(batchSize, CRON_BATCH_SIZE_BOUNDS);
  const candidates = await ctx.db
    .query("tasks")
    .withIndex("by_status_and_bid_deadline_at", (q) =>
      q.eq("status", "BIDDING").lte("bidDeadlineAt", now),
    )
    .take(safeBatchSize + 1);

  const hasMore = candidates.length > safeBatchSize;
  const batch = candidates.slice(0, safeBatchSize);
  let expired = 0;

  for (const task of batch) {
    await ctx.db.patch("tasks", task._id, {
      status: "EXPIRED",
    });

    await transitionOrderBidsTx(ctx, task._id, ["ACTIVE"], "EXPIRED", now);
    expired += 1;
  }

  return { expired, hasMore };
};

export const autoConfirmOrdersBatchTx = async (
  ctx: MutationCtx,
  now: number,
  batchSize?: number,
): Promise<{ confirmed: number; hasMore: boolean; skipped: number }> => {
  const safeBatchSize = clampInt(batchSize, CRON_BATCH_SIZE_BOUNDS);
  const candidates = await ctx.db
    .query("orders")
    .withIndex("by_auto_confirm_at", (q) =>
      q.gte("autoConfirmAt", 0).lte("autoConfirmAt", now),
    )
    .take(safeBatchSize + 1);

  const hasMore = candidates.length > safeBatchSize;
  const batch = candidates.slice(0, safeBatchSize);
  let confirmed = 0;
  let skipped = 0;

  for (const order of batch) {
    if (order.status !== "PENDING_CONFIRM") {
      await ctx.db.patch("orders", order._id, { autoConfirmAt: null });
      skipped += 1;
      continue;
    }

    const task = await ctx.db.get("tasks", order.taskId);

    if (
      task === null ||
      task.orderId !== order._id ||
      task.status !== "PENDING_CONFIRM"
    ) {
      await ctx.db.patch("orders", order._id, { autoConfirmAt: null });
      skipped += 1;
      continue;
    }

    if (await hasOpenDisputeForOrder(ctx, order._id)) {
      await ctx.db.patch("orders", order._id, { autoConfirmAt: null });
      skipped += 1;
      continue;
    }

    await finalizeOrderCompletionTx(ctx, { now, order });
    confirmed += 1;
  }

  return { confirmed, hasMore, skipped };
};
