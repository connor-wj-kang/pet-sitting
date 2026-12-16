import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { OrderAgreementSnapshotView } from "./validators";

import {
  getRequiredAgreement,
  normalizeAgreementItems,
  validateAgreementAcceptance,
} from "../../legal/model";
import { createAppError } from "../../lib/errors";
import { truncateChars } from "../../lib/text";
import { toIsoString } from "../../lib/time";
import { getActiveUserOrThrow } from "../../users/model";
import {
  getOrderByRawIdOrThrow,
  MAX_CLIENT_IP_CHARS,
  MAX_USER_AGENT_CHARS,
} from "./constants";

export const getOrderAgreementData = async (
  ctx: QueryCtx,
  rawOrderId: string,
  viewerId: Id<"users">,
): Promise<OrderAgreementSnapshotView> => {
  const order = await getOrderByRawIdOrThrow(ctx, rawOrderId);

  if (viewerId !== order.ownerId && viewerId !== order.studentId) {
    throw createAppError("FORBIDDEN", "无权查看该订单协议");
  }

  const snapshot = await ctx.db
    .query("orderAgreementSnapshots")
    .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
    .first();

  if (snapshot === null) {
    throw createAppError("CONFLICT", "订单缺少协议签署快照");
  }

  const formatAcceptance = (
    acceptance: Doc<"orderAgreementSnapshots">["ownerAcceptance"],
    includeClientMetadata: boolean,
  ) => ({
    acceptedAt: toIsoString(acceptance.acceptedAt),
    ...(includeClientMetadata && acceptance.clientIp.length > 0
      ? { clientIp: acceptance.clientIp }
      : {}),
    contentHash: acceptance.contentHash,
    id: acceptance.id,
    requiredItems: [...acceptance.requiredItems],
    role: acceptance.role,
    ...(includeClientMetadata && acceptance.userAgent.length > 0
      ? { userAgent: acceptance.userAgent }
      : {}),
    userId: acceptance.userId,
  });

  return {
    content: snapshot.content,
    contentHash: snapshot.contentHash,
    owner: formatAcceptance(
      snapshot.ownerAcceptance,
      viewerId === order.ownerId,
    ),
    sitter: formatAcceptance(
      snapshot.sitterAcceptance,
      viewerId === order.studentId,
    ),
    title: snapshot.title,
    version: snapshot.agreementVersion,
  };
};

export const upsertAgreementAcceptanceTx = async (
  ctx: MutationCtx,
  params: {
    accepted: readonly string[];
    bidId: Id<"bids"> | null;
    clientIp: string;
    now: number;
    role: "OWNER" | "SITTER";
    taskId: Id<"tasks">;
    userAgent: string;
    userId: Id<"users">;
    version: string;
  },
): Promise<void> => {
  await getActiveUserOrThrow(ctx, params.userId);
  validateAgreementAcceptance(params.role, params.version, params.accepted);

  const definition = await getRequiredAgreement(params.role);
  const requiredItems = normalizeAgreementItems(params.role, params.accepted);
  const existing = await ctx.db
    .query("agreementAcceptances")
    .withIndex("by_task_id_and_role_and_user_id", (q) =>
      q
        .eq("taskId", params.taskId)
        .eq("role", params.role)
        .eq("userId", params.userId),
    )
    .first();

  const recordFields = {
    acceptedAt: params.now,
    agreementVersion: definition.version,
    bidId: params.bidId,
    clientIp: truncateChars(params.clientIp.trim(), MAX_CLIENT_IP_CHARS),
    contentHash: definition.contentHash,
    requiredItems,
    userAgent: truncateChars(params.userAgent.trim(), MAX_USER_AGENT_CHARS),
  };

  if (existing !== null) {
    await ctx.db.patch("agreementAcceptances", existing._id, recordFields);

    return;
  }

  await ctx.db.insert("agreementAcceptances", {
    ...recordFields,
    orderId: null,
    role: params.role,
    taskId: params.taskId,
    userId: params.userId,
  });
};
