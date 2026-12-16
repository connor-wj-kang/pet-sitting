import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import type { TaskView } from "./validators";

import { createAppError } from "../../lib/errors";
import { getConfiguredPiiKeySet } from "../../lib/piiCrypto";
import { charLength, normalizeTrimmed } from "../../lib/text";
import { reviewsByRevieweeAggregate } from "../../lib/triggers";
import { getActiveUserOrThrow } from "../../users/model";
import {
  getOrderByRawIdOrThrow,
  MAX_REVIEW_COMMENT_CHARS,
  MAX_REVIEW_DIMENSION_KEY_CHARS,
  MAX_REVIEW_DIMENSIONS,
} from "./constants";
import { buildSitterTaskView, buildTaskView } from "./views";

export const rateOrderTx = async (
  ctx: MutationCtx,
  params: {
    comment?: string;
    dimensions?: Record<string, number>;
    now: number;
    orderId: string;
    reviewerId: Id<"users">;
    role?: string;
    stars: number;
  },
): Promise<TaskView> => {
  await getActiveUserOrThrow(ctx, params.reviewerId);

  if (!Number.isInteger(params.stars) || params.stars < 1 || params.stars > 5) {
    throw createAppError("VALIDATION_ERROR", "评分需为 1–5 星");
  }

  const comment = normalizeTrimmed(params.comment);

  if (charLength(comment) > MAX_REVIEW_COMMENT_CHARS) {
    throw createAppError("VALIDATION_ERROR", "评价内容不能超过 500 字");
  }

  const dimensions: Record<string, number> = {};

  if (params.dimensions !== undefined) {
    const entries = Object.entries(params.dimensions);

    if (entries.length > MAX_REVIEW_DIMENSIONS) {
      throw createAppError("VALIDATION_ERROR", "细分维度评分最多 10 项");
    }

    for (const [key, value] of entries) {
      const trimmedKey = key.trim();

      if (charLength(trimmedKey) > MAX_REVIEW_DIMENSION_KEY_CHARS) {
        throw createAppError("VALIDATION_ERROR", "细分维度名称不能超过 32 字");
      }

      if (
        trimmedKey.length === 0 ||
        !Number.isInteger(value) ||
        value < 1 ||
        value > 5
      ) {
        throw createAppError("VALIDATION_ERROR", "细分维度评分需为 1–5 星");
      }

      dimensions[trimmedKey] = value;
    }
  }

  const normalizedRole = normalizeTrimmed(params.role).toUpperCase() || "OWNER";

  if (normalizedRole !== "OWNER" && normalizedRole !== "SITTER") {
    throw createAppError("VALIDATION_ERROR", "评价角色无效");
  }

  const [order, piiKeys] = await Promise.all([
    getOrderByRawIdOrThrow(ctx, params.orderId),
    getConfiguredPiiKeySet(),
  ]);
  const task = await ctx.db.get("tasks", order.taskId);

  if (task === null) {
    throw createAppError("NOT_FOUND", "任务不存在");
  }

  let revieweeId: Id<"users">;

  if (normalizedRole === "OWNER") {
    if (order.ownerId !== params.reviewerId) {
      throw createAppError("FORBIDDEN", "无权评价该订单");
    }

    revieweeId = order.studentId;
  } else {
    if (order.studentId !== params.reviewerId) {
      throw createAppError("FORBIDDEN", "无权评价该订单");
    }

    revieweeId = order.ownerId;
  }

  if (order.status !== "COMPLETED" && order.status !== "SETTLED") {
    throw createAppError("CONFLICT", "仅已完成订单可评价");
  }

  const existingReview = await ctx.db
    .query("reviews")
    .withIndex("by_order_id_and_role", (q) =>
      q.eq("orderId", order._id).eq("role", normalizedRole),
    )
    .first();

  let inserted = false;

  if (existingReview === null) {
    await ctx.db.insert("reviews", {
      comment,
      dimensions,
      orderId: order._id,
      revieweeId,
      reviewerId: params.reviewerId,
      role: normalizedRole,
      stars: params.stars,
      taskId: task._id,
    });
    inserted = true;
  }

  const effectiveStars =
    existingReview !== null ? existingReview.stars : params.stars;
  let updatedTask = task;

  if (normalizedRole === "OWNER" && (!(task.rated ?? false) || inserted)) {
    await ctx.db.patch("tasks", task._id, { rated: true });
    await ctx.db.patch("orders", order._id, { ratingStars: effectiveStars });
    updatedTask = { ...task, rated: true };

    const reviewNamespace = `${order.studentId}:OWNER` as const;
    const [reviewCount, reviewSum] = await Promise.all([
      reviewsByRevieweeAggregate.count(ctx, { namespace: reviewNamespace }),
      reviewsByRevieweeAggregate.sum(ctx, { namespace: reviewNamespace }),
    ]);
    const avgRating =
      reviewCount > 0 ? Math.round((reviewSum / reviewCount) * 100) / 100 : 0;
    const sitter = await ctx.db.get("users", order.studentId);

    if (sitter !== null) {
      await ctx.db.patch("users", sitter._id, {
        rating: avgRating,
        updatedAt: params.now,
      });
    }
  }

  if (normalizedRole === "SITTER") {
    return await buildSitterTaskView(ctx, updatedTask, params.reviewerId, {
      detail: true,
      now: params.now,
      piiKeys,
    });
  }

  return await buildTaskView(ctx, updatedTask, params.reviewerId, {
    detail: true,
    now: params.now,
    ownerView: true,
    piiKeys,
  });
};
