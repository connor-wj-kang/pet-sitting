import type { Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { OrderMessageView } from "./validators";

import { createAppError } from "../../lib/errors";
import { charLength, normalizeTrimmed } from "../../lib/text";
import { toIsoString } from "../../lib/time";
import { resolveMediaUrl, resolveOwnedStorageId } from "../../uploads/model";
import {
  getOrderByRawIdOrThrow,
  getUserOrThrow,
  MAX_MESSAGE_CHARS,
  MAX_ORDER_MESSAGES_LIMIT,
  setIfNonEmpty,
} from "./constants";

export const listOrderMessagesData = async (
  ctx: QueryCtx,
  rawOrderId: string,
  viewerId: Id<"users">,
  limit: number,
): Promise<OrderMessageView[]> => {
  const effectiveLimit =
    limit <= 0 || limit > MAX_ORDER_MESSAGES_LIMIT ? 100 : limit;
  const order = await getOrderByRawIdOrThrow(ctx, rawOrderId);

  if (viewerId !== order.ownerId && viewerId !== order.studentId) {
    throw createAppError("FORBIDDEN", "无权查看该订单消息");
  }

  const [messages, owner, student] = await Promise.all([
    ctx.db
      .query("orderMessages")
      .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
      .order("asc")
      .take(effectiveLimit),
    ctx.db.get("users", order.ownerId),
    ctx.db.get("users", order.studentId),
  ]);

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
      const item: OrderMessageView = {
        content: msg.content,
        createdAt: toIsoString(msg._creationTime),
        id: msg._id,
        orderId: msg.orderId,
        senderId: msg.senderId,
        senderName: nameByUserId.get(msg.senderId) ?? "",
        senderRole: msg.senderRole,
        taskId: msg.taskId,
      };

      setIfNonEmpty(item, "image", image);

      return item;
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
): Promise<OrderMessageView> => {
  const content = normalizeTrimmed(params.content);
  const rawImage = normalizeTrimmed(params.image);

  if (content.length === 0 && rawImage.length === 0) {
    throw createAppError("VALIDATION_ERROR", "消息内容和图片不能同时为空");
  }

  if (charLength(content) > MAX_MESSAGE_CHARS) {
    throw createAppError("VALIDATION_ERROR", "消息不能超过 500 字");
  }

  const order = await getOrderByRawIdOrThrow(ctx, params.orderId);
  let senderRole: "OWNER" | "SITTER";

  if (params.senderId === order.ownerId) {
    senderRole = "OWNER";
  } else if (params.senderId === order.studentId) {
    senderRole = "SITTER";
  } else {
    throw createAppError("FORBIDDEN", "无权在该订单发送消息");
  }

  const { storageId: imageStorageId } = await resolveOwnedStorageId(
    ctx,
    rawImage,
    params.senderId,
  );
  const sender = await getUserOrThrow(ctx, params.senderId);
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

  const view: OrderMessageView = {
    content: created.content,
    createdAt: toIsoString(created._creationTime),
    id: created._id,
    orderId: created.orderId,
    senderId: created.senderId,
    senderName: sender.name,
    senderRole: created.senderRole,
    taskId: created.taskId,
  };

  setIfNonEmpty(view, "image", resolvedImage);

  return view;
};
