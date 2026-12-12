import type { QueryStream } from "convex-helpers/server/stream";
import type { Infer } from "convex/values";

import { stream } from "convex-helpers/server/stream";

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type {
  adminDisputeItemValidator,
  DisputeResolutionAction,
  DisputeStatus,
  DisputeView,
  SettlementStatus,
} from "./validators";

import { recordAuditLog } from "../../lib/audit";
import { createAppError } from "../../lib/errors";
import { charLength, normalizeTrimmed, truncateChars } from "../../lib/text";
import { toIsoString, toNullableIsoString } from "../../lib/time";
import schema from "../../schema";
import { resolveOwnedStorageIds } from "../../uploads/model";
import {
  ACTIVE_REFUND_STATUSES,
  CANCELLABLE_SETTLEMENT_STATUSES,
  MAX_NOTE_CHARS,
} from "./validators";

const DEFAULT_DISPUTE_CATEGORY = "SERVICE_ISSUE";
const DISPUTABLE_ORDER_STATUSES = new Set<Doc<"orders">["status"]>([
  "COMPLETED",
  "IN_SERVICE",
  "PAID",
  "PENDING_CONFIRM",
]);
const FREEZABLE_SETTLEMENT_STATUSES = new Set<SettlementStatus>([
  "ELIGIBLE",
  "FAILED",
  "NOT_READY",
]);
const MAX_DISPUTE_CATEGORY_CHARS = 64;
const MAX_DISPUTE_DESCRIPTION_CHARS = 500;
const MAX_DISPUTE_RESOLUTION_CHARS = 300;
const MAX_REFUND_REASON_CHARS = 80;

export const buildDisputesStream = (
  ctx: QueryCtx,
  filters: { status?: DisputeStatus },
): QueryStream<Doc<"disputes">> => {
  const db = stream(ctx.db, schema);

  if (filters.status !== undefined) {
    const { status } = filters;

    return db
      .query("disputes")
      .withIndex("by_status", (q) => q.eq("status", status))
      .order("desc");
  }

  return db.query("disputes").order("desc");
};

const resolveDisputeEvidenceUrls = async (
  ctx: MutationCtx | QueryCtx,
  dispute: Doc<"disputes">,
): Promise<string[]> => {
  const storageUrls = await Promise.all(
    dispute.evidenceStorageIds.map(
      async (storageId) => await ctx.storage.getUrl(storageId),
    ),
  );
  const seen = new Set<string>();
  const resolved: string[] = [];

  for (const candidate of [...storageUrls, ...dispute.evidenceUrls]) {
    const trimmed = (candidate ?? "").trim();

    if (trimmed.length > 0 && !seen.has(trimmed)) {
      seen.add(trimmed);
      resolved.push(trimmed);
    }
  }

  return resolved;
};

export const hydrateDispute = async (
  ctx: MutationCtx | QueryCtx,
  dispute: Doc<"disputes">,
  prefetchedOrder?: Doc<"orders"> | null,
): Promise<Infer<typeof adminDisputeItemValidator>> => {
  const [opener, order, resolvedEvidenceUrls] = await Promise.all([
    ctx.db.get("users", dispute.openedBy),
    prefetchedOrder !== undefined
      ? Promise.resolve(prefetchedOrder)
      : ctx.db.get("orders", dispute.orderId),
    resolveDisputeEvidenceUrls(ctx, dispute),
  ]);

  return {
    _creationTime: dispute._creationTime,
    _id: dispute._id,
    category: dispute.category,
    description: dispute.description,
    openedBy: dispute.openedBy,
    openedRole: dispute.openedRole,
    openerName: opener?.name ?? "",
    orderAmountFen: order?.amountFen ?? 0,
    orderId: dispute.orderId,
    orderStatus: order?.status ?? null,
    resolution: dispute.resolution,
    resolvedAt: dispute.resolvedAt,
    resolvedBy: dispute.resolvedBy,
    resolvedEvidenceUrls,
    status: dispute.status,
    taskId: dispute.taskId,
  };
};

export const validateDisputeResolution = (resolution: string): string => {
  const trimmed = resolution.trim();

  if (
    trimmed.length === 0 ||
    charLength(trimmed) > MAX_DISPUTE_RESOLUTION_CHARS
  ) {
    throw createAppError("VALIDATION_ERROR", "请填写 1–300 字的处理结论");
  }

  return trimmed;
};

export const resolveDisputeTx = async (
  ctx: MutationCtx,
  params: {
    action: DisputeResolutionAction;
    actor: string;
    disputeId: Id<"disputes">;
    now: number;
    resolution: string;
  },
): Promise<{ dispute: Doc<"disputes">; order: Doc<"orders"> }> => {
  const resolution = validateDisputeResolution(params.resolution);
  const dispute = await ctx.db.get("disputes", params.disputeId);

  if (!dispute) {
    throw createAppError("NOT_FOUND", "争议工单不存在");
  }

  if (dispute.status !== "OPEN" && dispute.status !== "UNDER_REVIEW") {
    throw createAppError("CONFLICT", "该争议工单已处理");
  }

  const [order, task] = await Promise.all([
    ctx.db.get("orders", dispute.orderId),
    ctx.db.get("tasks", dispute.taskId),
  ]);

  if (!order || !task) {
    throw createAppError("NOT_FOUND", "关联订单或任务不存在");
  }

  const actor = normalizeTrimmed(params.actor) || "admin";
  const nextStatus =
    params.action === "RELEASE" ? "RESOLVED_RELEASE" : "RESOLVED_REFUND";
  const disputePatch = {
    resolution,
    resolvedAt: params.now,
    resolvedBy: actor,
    status: nextStatus,
  } as const;

  await ctx.db.patch("disputes", dispute._id, disputePatch);

  let nextOrder: Doc<"orders">;

  if (params.action === "RELEASE") {
    const confirmedAt = order.confirmedAt ?? params.now;

    await ctx.db.patch("orders", order._id, {
      confirmedAt,
      status: "COMPLETED",
    });
    nextOrder = {
      ...order,
      confirmedAt,
      status: "COMPLETED",
    };

    await ctx.db.patch("tasks", task._id, { status: "COMPLETED" });

    for await (const slot of ctx.db
      .query("studentSlots")
      .withIndex("by_order_id", (q) => q.eq("orderId", order._id))) {
      await ctx.db.delete("studentSlots", slot._id);
    }

    for await (const settlement of ctx.db
      .query("settlementRecords")
      .withIndex("by_order_id", (q) => q.eq("orderId", order._id))) {
      if (
        settlement.status === "ON_HOLD" ||
        settlement.status === "NOT_READY"
      ) {
        await ctx.db.patch("settlementRecords", settlement._id, {
          eligibleAt: settlement.eligibleAt ?? params.now,
          holdReason: "",
          status: "ELIGIBLE",
          updatedAt: params.now,
        });
      }
    }
  } else {
    const cancelHoldReason = truncateChars(
      `争议裁决退款：${resolution}`,
      MAX_NOTE_CHARS,
    );

    for await (const settlement of ctx.db
      .query("settlementRecords")
      .withIndex("by_order_id", (q) => q.eq("orderId", order._id))) {
      if (
        settlement.status === "PROCESSING" ||
        settlement.status === "SETTLED"
      ) {
        throw createAppError(
          "CONFLICT",
          "订单结算已进入打款或已完成，无法裁决退款",
        );
      }

      if (CANCELLABLE_SETTLEMENT_STATUSES.has(settlement.status)) {
        await ctx.db.patch("settlementRecords", settlement._id, {
          holdReason: cancelHoldReason,
          status: "CANCELLED",
          updatedAt: params.now,
        });
      }
    }

    await ctx.db.patch("orders", order._id, { status: "PAID" });
    nextOrder = {
      ...order,
      status: "PAID",
    };

    await ctx.db.patch("tasks", task._id, { status: "BOOKED" });

    const payment = await ctx.db
      .query("payments")
      .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
      .order("desc")
      .first();

    if (payment && order.amountFen > 0) {
      let hasActiveRefund = false;

      for await (const refund of ctx.db
        .query("refunds")
        .withIndex("by_order_id", (q) => q.eq("orderId", order._id))) {
        if (ACTIVE_REFUND_STATUSES.has(refund.status)) {
          hasActiveRefund = true;
          break;
        }
      }

      if (!hasActiveRefund) {
        await ctx.db.insert("refunds", {
          amountFen: order.amountFen,
          lastError: "",
          orderId: order._id,
          outRefundNo: `zooR_${order._id}_${String(params.now)}`,
          paymentId: payment._id,
          reason: truncateChars(
            `争议裁决退款：${resolution}`,
            MAX_REFUND_REASON_CHARS,
          ),
          requestedBy: order.ownerId,
          reviewedBy: "",
          status: "REQUESTED",
          succeededAt: null,
          totalFen: order.amountFen,
          updatedAt: params.now,
        });
      }
    }
  }

  await recordAuditLog(ctx, {
    action: "DISPUTE_RESOLVED",
    actor,
    detail: `${params.action}: ${resolution}`,
    resourceId: dispute._id,
    resourceType: "dispute",
  });

  return {
    dispute: {
      ...dispute,
      ...disputePatch,
    },
    order: nextOrder,
  };
};

export const hasOpenDisputeForOrder = async (
  ctx: MutationCtx | QueryCtx,
  orderId: Id<"orders">,
): Promise<boolean> => {
  for await (const dispute of ctx.db
    .query("disputes")
    .withIndex("by_order_id", (q) => q.eq("orderId", orderId))) {
    if (dispute.status === "OPEN" || dispute.status === "UNDER_REVIEW") {
      return true;
    }
  }

  return false;
};

export const formatDisputeView = async (
  ctx: MutationCtx | QueryCtx,
  dispute: Doc<"disputes">,
): Promise<DisputeView> => {
  const evidencePhotos = await resolveDisputeEvidenceUrls(ctx, dispute);
  const resolvedAt = toNullableIsoString(dispute.resolvedAt);
  const resolution = dispute.resolution.trim();
  const resolvedBy = dispute.resolvedBy.trim();

  return {
    category: dispute.category,
    createdAt: toIsoString(dispute._creationTime),
    description: dispute.description,
    evidencePhotos,
    id: dispute._id,
    openedBy: dispute.openedBy,
    openedRole: dispute.openedRole,
    orderId: dispute.orderId,
    ...(resolution.length > 0 ? { resolution } : {}),
    ...(resolvedAt !== null ? { resolvedAt } : {}),
    ...(resolvedBy.length > 0 ? { resolvedBy } : {}),
    status: dispute.status,
    taskId: dispute.taskId,
  };
};

export const openDisputeTx = async (
  ctx: MutationCtx,
  params: {
    actorId: Id<"users">;
    category?: string;
    description: string;
    evidencePhotos?: readonly string[];
    now: number;
    orderId: string;
  },
): Promise<DisputeView> => {
  const category = (params.category ?? "").trim() || DEFAULT_DISPUTE_CATEGORY;

  if (charLength(category) > MAX_DISPUTE_CATEGORY_CHARS) {
    throw createAppError("VALIDATION_ERROR", "争议分类不能超过 64 字");
  }

  const description = params.description.trim();

  if (
    description.length === 0 ||
    charLength(description) > MAX_DISPUTE_DESCRIPTION_CHARS
  ) {
    throw createAppError("VALIDATION_ERROR", "请填写 1–500 字的异常/争议说明");
  }

  const normalizedOrderId = ctx.db.normalizeId("orders", params.orderId.trim());

  if (normalizedOrderId === null) {
    throw createAppError("NOT_FOUND", "订单不存在");
  }

  const order = await ctx.db.get("orders", normalizedOrderId);

  if (order === null) {
    throw createAppError("NOT_FOUND", "订单不存在");
  }

  const task = await ctx.db.get("tasks", order.taskId);

  if (task === null) {
    throw createAppError("NOT_FOUND", "订单不存在");
  }

  let openedRole: Doc<"disputes">["openedRole"];

  if (params.actorId === order.ownerId) {
    openedRole = "OWNER";
  } else if (params.actorId === order.studentId) {
    openedRole = "SITTER";
  } else {
    throw createAppError("FORBIDDEN", "无权对该订单发起争议");
  }

  if (order.status === "SETTLED") {
    throw createAppError("CONFLICT", "订单已完成资金结算，请联系人工客服处理");
  }

  if (order.status === "DISPUTED") {
    throw createAppError("CONFLICT", "该订单已有处理中的争议工单");
  }

  if (!DISPUTABLE_ORDER_STATUSES.has(order.status)) {
    throw createAppError("CONFLICT", "当前订单状态不能发起争议");
  }

  if (await hasOpenDisputeForOrder(ctx, order._id)) {
    throw createAppError("CONFLICT", "该订单已有处理中的争议工单");
  }

  const orderSettlements: Doc<"settlementRecords">[] = [];

  for await (const settlement of ctx.db
    .query("settlementRecords")
    .withIndex("by_order_id", (q) => q.eq("orderId", order._id))) {
    if (settlement.status === "SETTLED" || settlement.status === "PROCESSING") {
      throw createAppError(
        "CONFLICT",
        "订单结算已进入出款阶段，请联系人工客服介入",
      );
    }

    orderSettlements.push(settlement);
  }

  const resolvedMedia = await resolveOwnedStorageIds(
    ctx,
    params.evidencePhotos ?? [],
    params.actorId,
  );

  const disputeId = await ctx.db.insert("disputes", {
    category,
    description,
    evidenceStorageIds: resolvedMedia.imageStorageIds,
    evidenceUrls: resolvedMedia.imageUrls,
    openedBy: params.actorId,
    openedRole,
    orderId: order._id,
    ownerId: order.ownerId,
    resolution: "",
    resolvedAt: null,
    resolvedBy: "",
    status: "OPEN",
    studentId: order.studentId,
    taskId: task._id,
  });

  await ctx.db.patch("orders", order._id, {
    autoConfirmAt: null,
    status: "DISPUTED",
  });
  await ctx.db.patch("tasks", task._id, {
    status: "DISPUTED",
  });

  const holdReason = truncateChars(`争议冻结：${category}`, MAX_NOTE_CHARS);

  for (const settlement of orderSettlements) {
    if (FREEZABLE_SETTLEMENT_STATUSES.has(settlement.status)) {
      await ctx.db.patch("settlementRecords", settlement._id, {
        holdReason,
        status: "ON_HOLD",
        updatedAt: params.now,
      });
    }
  }

  const created = await ctx.db.get("disputes", disputeId);

  if (created === null) {
    throw createAppError("INTERNAL_ERROR", "创建争议工单失败");
  }

  return await formatDisputeView(ctx, created);
};

export const listDisputesForUserQuery = async (
  ctx: QueryCtx,
  params: {
    limit: number;
    orderId?: string;
    userId: Id<"users">;
  },
): Promise<DisputeView[]> => {
  const clampedLimit = Math.max(1, Math.min(params.limit, 100));

  if (params.orderId !== undefined && params.orderId.trim().length > 0) {
    const normalizedOrderId = ctx.db.normalizeId(
      "orders",
      params.orderId.trim(),
    );

    if (normalizedOrderId === null) {
      throw createAppError("NOT_FOUND", "订单不存在");
    }

    const order = await ctx.db.get("orders", normalizedOrderId);

    if (order === null) {
      throw createAppError("NOT_FOUND", "订单不存在");
    }

    if (order.ownerId !== params.userId && order.studentId !== params.userId) {
      throw createAppError("FORBIDDEN", "无权查看该订单争议");
    }

    const disputes = await ctx.db
      .query("disputes")
      .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
      .order("desc")
      .take(clampedLimit);

    return await Promise.all(
      disputes.map(async (item) => await formatDisputeView(ctx, item)),
    );
  }

  const [ownerDisputes, studentDisputes] = await Promise.all([
    ctx.db
      .query("disputes")
      .withIndex("by_owner_id", (q) => q.eq("ownerId", params.userId))
      .order("desc")
      .take(clampedLimit),
    ctx.db
      .query("disputes")
      .withIndex("by_student_id", (q) => q.eq("studentId", params.userId))
      .order("desc")
      .take(clampedLimit),
  ]);

  const byId = new Map<Id<"disputes">, Doc<"disputes">>();

  for (const dispute of [...ownerDisputes, ...studentDisputes]) {
    byId.set(dispute._id, dispute);
  }

  const collected = [...byId.values()].toSorted(
    (a, b) => b._creationTime - a._creationTime,
  );

  return await Promise.all(
    collected
      .slice(0, clampedLimit)
      .map(async (item) => await formatDisputeView(ctx, item)),
  );
};

export const getDisputeDetailQuery = async (
  ctx: QueryCtx,
  params: {
    disputeId: string;
    viewerId: Id<"users">;
  },
): Promise<DisputeView> => {
  const normalizedDisputeId = ctx.db.normalizeId(
    "disputes",
    params.disputeId.trim(),
  );

  if (normalizedDisputeId === null) {
    throw createAppError("NOT_FOUND", "争议工单不存在");
  }

  const dispute = await ctx.db.get("disputes", normalizedDisputeId);

  if (dispute === null) {
    throw createAppError("NOT_FOUND", "争议工单不存在");
  }

  const order = await ctx.db.get("orders", dispute.orderId);

  if (order === null) {
    throw createAppError("NOT_FOUND", "关联订单不存在");
  }

  if (
    order.ownerId !== params.viewerId &&
    order.studentId !== params.viewerId
  ) {
    throw createAppError("FORBIDDEN", "无权查看该争议工单");
  }

  return await formatDisputeView(ctx, dispute);
};
