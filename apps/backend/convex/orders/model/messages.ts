import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { OrderStatus } from "./constants";
import type { OrderMessageView } from "./validators";

import { clampInt } from "../../lib/db";
import { createAppError } from "../../lib/errors";
import { rateLimiter } from "../../lib/rateLimit";
import { charLength, normalizeTrimmed } from "../../lib/text";
import { toIsoString } from "../../lib/time";
import { resolveMediaUrl, resolveOwnedStorageId } from "../../uploads/model";
import { getActiveUserOrThrow } from "../../users/model";
import {
  DEFAULT_ORDER_MESSAGES_LIMIT,
  getOrderByRawIdOrThrow,
  MAX_MESSAGE_CHARS,
  MAX_ORDER_MESSAGES_LIMIT,
} from "./constants";

const BLOCKED_MESSAGE_ORDER_STATUSES = new Set<OrderStatus>([
  "CANCELLED",
  "REFUNDED",
  "UNPAID",
]);

export const listOrderMessagesData = async (
  ctx: QueryCtx,
  rawOrderId: string,
  viewerId: Id<"users">,
  limit: number,
): Promise<OrderMessageView[]> => {
  const effectiveLimit =
    !Number.isFinite(limit) || limit <= 0
      ? DEFAULT_ORDER_MESSAGES_LIMIT
      : clampInt(limit, {
          defaultValue: DEFAULT_ORDER_MESSAGES_LIMIT,
          max: MAX_ORDER_MESSAGES_LIMIT,
          min: 1,
        });
  const order = await getOrderByRawIdOrThrow(ctx, rawOrderId);

  if (viewerId !== order.ownerId && viewerId !== order.studentId) {
    throw createAppError("FORBIDDEN", "无权查看该订单消息");
  }

  const [recentMessages, owner, student] = await Promise.all([
    ctx.db
      .query("orderMessages")
      .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
      .order("desc")
      .take(effectiveLimit),
    ctx.db.get("users", order.ownerId),
    ctx.db.get("users", order.studentId),
  ]);

  const messages = recentMessages.toReversed();
  const nameByUserId = new Map<Id<"users">, string>([
    [order.ownerId, owner?.name ?? ""],
    [order.studentId, student?.name ?? ""],
  ]);

  return await Promise.all(
    messages.map(async (msg): Promise<OrderMessageView> => {
      const image = await resolveMediaUrl(
        ctx,
        msg.imageStorageId,
        msg.imageUrl,
      );

      return {
        content: msg.content,
        createdAt: toIsoString(msg._creationTime),
        id: msg._id,
        ...(image.length > 0 ? { image } : {}),
        orderId: msg.orderId,
        senderId: msg.senderId,
        senderName: nameByUserId.get(msg.senderId) ?? "",
        senderRole: msg.senderRole,
        taskId: msg.taskId,
      };
    }),
  );
};

export const sendOrderMessageTx = async (
  ctx: MutationCtx,
  params: {
    content?: string;
    image?: string;
    orderId: string;
    senderId: Id<"users">;
  },
): Promise<{
  community: string;
  message: OrderMessageView;
  ownerId: Id<"users">;
  recipientId: Id<"users">;
  serviceCategory: Doc<"orders">["serviceCategory"];
}> => {
  const sender = await getActiveUserOrThrow(ctx, params.senderId);
  const content = normalizeTrimmed(params.content);
  const rawImage = normalizeTrimmed(params.image);

  if (content.length === 0 && rawImage.length === 0) {
    throw createAppError("VALIDATION_ERROR", "消息内容和图片不能同时为空");
  }

  if (charLength(content) > MAX_MESSAGE_CHARS) {
    throw createAppError("VALIDATION_ERROR", "消息不能超过 500 字");
  }

  const order = await getOrderByRawIdOrThrow(ctx, params.orderId);
  let recipientId: Id<"users">;
  let senderRole: "OWNER" | "SITTER";

  if (params.senderId === order.ownerId) {
    recipientId = order.studentId;
    senderRole = "OWNER";
  } else if (params.senderId === order.studentId) {
    recipientId = order.ownerId;
    senderRole = "SITTER";
  } else {
    throw createAppError("FORBIDDEN", "无权在该订单发送消息");
  }

  if (BLOCKED_MESSAGE_ORDER_STATUSES.has(order.status)) {
    throw createAppError("CONFLICT", "当前订单状态暂不支持发送消息");
  }

  const rateResult = await rateLimiter.limit(ctx, "orderMessageSend", {
    key: params.senderId,
  });

  if (!rateResult.ok) {
    throw createAppError("RATE_LIMITED", "发送消息过于频繁，请稍后再试");
  }

  const { storageId: imageStorageId } = await resolveOwnedStorageId(
    ctx,
    rawImage,
    params.senderId,
  );
  const messageId = await ctx.db.insert("orderMessages", {
    content,
    imageStorageId,
    imageUrl: "",
    orderId: order._id,
    senderId: params.senderId,
    senderRole,
    taskId: order.taskId,
  });

  const [created, resolvedImage] = await Promise.all([
    ctx.db.get("orderMessages", messageId),
    resolveMediaUrl(ctx, imageStorageId, ""),
  ]);

  if (created === null) {
    throw createAppError("INTERNAL_ERROR", "发送消息失败");
  }

  return {
    community: order.community,
    message: {
      content: created.content,
      createdAt: toIsoString(created._creationTime),
      id: created._id,
      ...(resolvedImage.length > 0 ? { image: resolvedImage } : {}),
      orderId: created.orderId,
      senderId: created.senderId,
      senderName: sender.name,
      senderRole: created.senderRole,
      taskId: created.taskId,
    },
    ownerId: order.ownerId,
    recipientId,
    serviceCategory: order.serviceCategory,
  };
};
