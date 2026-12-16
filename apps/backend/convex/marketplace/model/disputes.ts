import type { Infer } from "convex/values";

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type {
  adminDisputeItemValidator,
  DisputeResolutionAction,
  DisputeView,
  SettlementStatus,
} from "./validators";

import { recordAuditLog } from "../../lib/audit";
import { batchGetById, getDocByRawIdOrThrow } from "../../lib/db";
import { createAppError } from "../../lib/errors";
import { charLength, normalizeTrimmed, truncateChars } from "../../lib/text";
import { toIsoString, toNullableIsoString } from "../../lib/time";
import { releaseStudentSlotsTx } from "../../orders/model/constants";
import {
  cancelPendingSettlementsTx,
  findActiveRefundTx,
  hasActiveRefundTx,
  insertRefundWithOutRefundNo,
} from "../../payments/model/refunds";
import { resolveMediaUrls, resolveOwnedStorageIds } from "../../uploads/model";
import { getActiveUserOrThrow } from "../../users/model/profile";
import { hasOpenDisputeForOrder } from "./disputeChecks";
import { markSettlementEligibleTx } from "./settlements";
import { MAX_NOTE_CHARS } from "./validators";

export { hasOpenDisputeForOrder };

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
    resolveMediaUrls(ctx, dispute.evidenceStorageIds, dispute.evidenceUrls),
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

export const hydrateDisputes = async (
  ctx: MutationCtx | QueryCtx,
  disputes: readonly Doc<"disputes">[],
): Promise<Infer<typeof adminDisputeItemValidator>[]> => {
  if (disputes.length === 0) {
    return [];
  }

  const [openersById, ordersById, resolvedEvidenceLists] = await Promise.all([
    batchGetById(
      ctx.db,
      "users",
      disputes.map((dispute) => dispute.openedBy),
    ),
    batchGetById(
      ctx.db,
      "orders",
      disputes.map((dispute) => dispute.orderId),
    ),
    Promise.all(
      disputes.map(
        async (dispute) =>
          await resolveMediaUrls(
            ctx,
            dispute.evidenceStorageIds,
            dispute.evidenceUrls,
          ),
      ),
    ),
  ]);

  return disputes.map((dispute, index) => {
    const order = ordersById.get(dispute.orderId);

    return {
      _creationTime: dispute._creationTime,
      _id: dispute._id,
      category: dispute.category,
      description: dispute.description,
      openedBy: dispute.openedBy,
      openedRole: dispute.openedRole,
      openerName: openersById.get(dispute.openedBy)?.name ?? "",
      orderAmountFen: order?.amountFen ?? 0,
      orderId: dispute.orderId,
      orderStatus: order?.status ?? null,
      resolution: dispute.resolution,
      resolvedAt: dispute.resolvedAt,
      resolvedBy: dispute.resolvedBy,
      resolvedEvidenceUrls: resolvedEvidenceLists[index] ?? [],
      status: dispute.status,
      taskId: dispute.taskId,
    };
  });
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
    const wasPreviouslyConfirmed = order.confirmedAt !== null;
    const confirmedAt = order.confirmedAt ?? params.now;

    await ctx.db.patch("orders", order._id, {
      autoConfirmAt: null,
      confirmedAt,
      status: "COMPLETED",
    });
    nextOrder = {
      ...order,
      autoConfirmAt: null,
      confirmedAt,
      status: "COMPLETED",
    };

    if (task.orderId === order._id) {
      await ctx.db.patch("tasks", task._id, { status: "COMPLETED" });
    }

    if (!wasPreviouslyConfirmed) {
      const sitter = await ctx.db.get("users", order.studentId);

      if (sitter !== null) {
        await ctx.db.patch("users", sitter._id, {
          doneCount: sitter.doneCount + 1,
          updatedAt: params.now,
        });
      }
    }

    await releaseStudentSlotsTx(ctx, order._id);
    await markSettlementEligibleTx(ctx, {
      allowFromOnHold: true,
      now: params.now,
      orderId: order._id,
      sitterId: order.studentId,
    });
  } else {
    const cancelHoldReason = truncateChars(
      `争议裁决退款：${resolution}`,
      MAX_NOTE_CHARS,
    );

    await cancelPendingSettlementsTx(ctx, {
      holdReason: cancelHoldReason,
      now: params.now,
      orderId: order._id,
      rejectLockedMessage: "订单结算已进入打款或已完成，无法裁决退款",
    });
    await releaseStudentSlotsTx(ctx, order._id);

    let paidPayment: Doc<"payments"> | null = null;

    for await (const payment of ctx.db
      .query("payments")
      .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
      .order("desc")) {
      if (payment.status === "PAID") {
        paidPayment = payment;
        break;
      }
    }

    const activeRefund = await findActiveRefundTx(ctx, order._id);
    const hasPaidPayment = paidPayment !== null && paidPayment.amountFen > 0;
    const nextOrderStatus: "CANCELLED" | "REFUNDING" =
      hasPaidPayment || activeRefund !== null ? "REFUNDING" : "CANCELLED";

    if (paidPayment !== null && paidPayment.amountFen > 0) {
      if (activeRefund === null) {
        await insertRefundWithOutRefundNo(ctx, {
          amountFen: paidPayment.amountFen,
          now: params.now,
          orderId: order._id,
          paymentId: paidPayment._id,
          reason: truncateChars(
            `争议裁决退款：${resolution}`,
            MAX_REFUND_REASON_CHARS,
          ),
          requestedBy: order.ownerId,
          source: "DISPUTE_REFUND",
          totalFen: paidPayment.amountFen,
        });
      } else if (
        activeRefund.status !== "SUCCESS" &&
        activeRefund.source !== "ADMIN_CANCEL" &&
        activeRefund.source !== "LATE_PAYMENT" &&
        activeRefund.source !== "DISPUTE_REFUND"
      ) {
        await ctx.db.patch("refunds", activeRefund._id, {
          source: "DISPUTE_REFUND",
          updatedAt: params.now,
        });
      }
    }

    await ctx.db.patch("orders", order._id, {
      autoConfirmAt: null,
      status: nextOrderStatus,
    });
    nextOrder = {
      ...order,
      autoConfirmAt: null,
      status: nextOrderStatus,
    };

    if (task.orderId === order._id) {
      await ctx.db.patch("tasks", task._id, { status: nextOrderStatus });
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

export const formatDisputeView = async (
  ctx: MutationCtx | QueryCtx,
  dispute: Doc<"disputes">,
): Promise<DisputeView> => {
  const evidencePhotos = await resolveMediaUrls(
    ctx,
    dispute.evidenceStorageIds,
    dispute.evidenceUrls,
  );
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
  await getActiveUserOrThrow(ctx, params.actorId);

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

  const order = await getDocByRawIdOrThrow(
    ctx,
    "orders",
    params.orderId,
    "订单不存在",
  );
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

  if (await hasActiveRefundTx(ctx, order._id)) {
    throw createAppError(
      "CONFLICT",
      "该订单已有处理中的退款申请，无法发起争议",
    );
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
