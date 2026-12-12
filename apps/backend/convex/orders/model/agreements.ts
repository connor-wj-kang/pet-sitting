import type { Infer } from "convex/values";

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type {
  agreementAcceptanceViewValidator,
  OrderAgreementSnapshotView,
} from "./validators";

import {
  getCurrentAgreement,
  normalizeAgreementItems,
  validateAgreementAcceptance,
} from "../../legal/model";
import { createAppError } from "../../lib/errors";
import { truncateChars } from "../../lib/text";
import { toIsoString } from "../../lib/time";
import {
  getOrderByRawIdOrThrow,
  MAX_CLIENT_IP_CHARS,
  MAX_USER_AGENT_CHARS,
  setIfNonEmpty,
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
  ) => {
    const view: Infer<typeof agreementAcceptanceViewValidator> = {
      acceptedAt: toIsoString(acceptance.acceptedAt),
      contentHash: acceptance.contentHash,
      id: acceptance.id,
      requiredItems: [...acceptance.requiredItems],
      role: acceptance.role,
      userId: acceptance.userId,
    };

    setIfNonEmpty(view, "clientIp", acceptance.clientIp);
    setIfNonEmpty(view, "userAgent", acceptance.userAgent);

    return view;
  };

  return {
    content: snapshot.content,
    contentHash: snapshot.contentHash,
    owner: formatAcceptance(snapshot.ownerAcceptance),
    sitter: formatAcceptance(snapshot.sitterAcceptance),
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
  validateAgreementAcceptance(params.role, params.version, params.accepted);

  const definition = await getCurrentAgreement(params.role);

  if (definition === null) {
    throw createAppError("VALIDATION_ERROR", "协议角色无效");
  }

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
