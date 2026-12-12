import type { QueryStream } from "convex-helpers/server/stream";
import type { Infer } from "convex/values";

import { stream } from "convex-helpers/server/stream";

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type {
  adminSettlementItemValidator,
  SettlementStatus,
} from "./validators";

import { recordAuditLog } from "../../lib/audit";
import { createAppError } from "../../lib/errors";
import { normalizeTrimmed } from "../../lib/text";
import schema from "../../schema";
import { hasOpenDisputeForOrder } from "./disputes";
import {
  assertSettlementAccountingInvariants,
  validateOptionalNote,
} from "./validators";

export const buildSettlementsStream = (
  ctx: QueryCtx,
  filters: { status?: SettlementStatus },
): QueryStream<Doc<"settlementRecords">> => {
  const db = stream(ctx.db, schema);

  if (filters.status !== undefined) {
    const { status } = filters;

    return db
      .query("settlementRecords")
      .withIndex("by_status", (q) => q.eq("status", status))
      .order("desc");
  }

  return db.query("settlementRecords").order("desc");
};

export const hydrateSettlement = async (
  ctx: MutationCtx | QueryCtx,
  record: Doc<"settlementRecords">,
  prefetched?: {
    hasOpenDispute?: boolean;
    order?: Doc<"orders"> | null;
  },
): Promise<Infer<typeof adminSettlementItemValidator>> => {
  const [sitter, order, hasOpenDispute] = await Promise.all([
    ctx.db.get("users", record.sitterId),
    prefetched?.order !== undefined
      ? Promise.resolve(prefetched.order)
      : ctx.db.get("orders", record.orderId),
    prefetched?.hasOpenDispute !== undefined
      ? Promise.resolve(prefetched.hasOpenDispute)
      : hasOpenDisputeForOrder(ctx, record.orderId),
  ]);

  return {
    ...record,
    hasOpenDispute,
    orderStatus: order?.status ?? null,
    sitterName: sitter?.name ?? "",
  };
};

export const settleRecordTx = async (
  ctx: MutationCtx,
  params: {
    actor: string;
    channelOrderId?: string;
    note?: string;
    now: number;
    settlementId: Id<"settlementRecords">;
  },
): Promise<{
  alreadySettled: boolean;
  order?: Doc<"orders"> | null;
  record: Doc<"settlementRecords">;
}> => {
  const trimmedNote = validateOptionalNote(params.note);
  const record = await ctx.db.get("settlementRecords", params.settlementId);

  if (!record) {
    throw createAppError("NOT_FOUND", "结算单不存在");
  }

  if (record.status === "SETTLED") {
    return {
      alreadySettled: true,
      record,
    };
  }

  if (record.status !== "ELIGIBLE" && record.status !== "FAILED") {
    throw createAppError(
      "CONFLICT",
      `当前结算状态不可放款结算：${record.status}`,
    );
  }

  if (await hasOpenDisputeForOrder(ctx, record.orderId)) {
    throw createAppError("CONFLICT", "订单存在未结案争议，无法放款结算");
  }

  assertSettlementAccountingInvariants(record);

  const trimmedChannelOrderId = normalizeTrimmed(params.channelOrderId);
  const resolvedChannelOrderId =
    trimmedChannelOrderId.length > 0
      ? trimmedChannelOrderId
      : `manual_${record._id}`;
  const patch = {
    channel: "MANUAL_LEDGER",
    channelOrderId: resolvedChannelOrderId,
    lastError: "",
    settledAt: params.now,
    status: "SETTLED" as const,
    updatedAt: params.now,
  };

  await ctx.db.patch("settlementRecords", record._id, patch);

  const [order, task] = await Promise.all([
    ctx.db.get("orders", record.orderId),
    ctx.db.get("tasks", record.taskId),
  ]);

  let nextOrder = order;

  if (order && order.status === "COMPLETED") {
    await ctx.db.patch("orders", order._id, { status: "SETTLED" });
    nextOrder = {
      ...order,
      status: "SETTLED",
    };
  }

  if (task && task.status === "COMPLETED") {
    await ctx.db.patch("tasks", task._id, { status: "SETTLED" });
  }

  await recordAuditLog(ctx, {
    action: "SETTLEMENT_COMPLETED",
    actor: params.actor,
    detail: trimmedNote,
    resourceId: record._id,
    resourceType: "settlement",
  });

  return {
    alreadySettled: false,
    order: nextOrder,
    record: {
      ...record,
      ...patch,
    },
  };
};

export const createFrozenSettlementTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    orderId: Id<"orders">;
  },
): Promise<Doc<"settlementRecords">> => {
  const existing = await ctx.db
    .query("settlementRecords")
    .withIndex("by_order_id", (q) => q.eq("orderId", params.orderId))
    .first();

  if (existing !== null) {
    return existing;
  }

  const order = await ctx.db.get("orders", params.orderId);

  if (order === null) {
    throw createAppError("NOT_FOUND", "订单不存在");
  }

  const legacyFallback = order.baseAmountFen === 0 && order.amountFen > 0;
  const baseAmountFen = legacyFallback ? order.amountFen : order.baseAmountFen;
  const ownerFeeFen = legacyFallback ? 0 : order.ownerFeeFen;
  const sitterFeeFen = legacyFallback ? order.feeFen : order.sitterFeeFen;
  const ownerPayFen = order.amountFen;
  const platformRevenueFen = order.feeFen;
  const sitterPayoutFen = order.studentFen;

  assertSettlementAccountingInvariants({
    baseAmountFen,
    ownerFeeFen,
    ownerPayFen,
    platformRevenueFen,
    sitterFeeFen,
    sitterPayoutFen,
  });

  const settlementId = await ctx.db.insert("settlementRecords", {
    baseAmountFen,
    channel: "WECHAT_PARTNER_PENDING",
    channelOrderId: "",
    earlyBirdApplied: order.pricingSnapshot?.earlyBirdApplied ?? false,
    eligibleAt: null,
    holdReason: "",
    lastError: "",
    orderId: order._id,
    outOrderNo: `zooS_${order._id}`,
    ownerFeeFen,
    ownerPayFen,
    platformRevenueFen,
    settledAt: null,
    sitterFeeFen,
    sitterId: order.studentId,
    sitterPayoutFen,
    status: "NOT_READY",
    taskId: order.taskId,
    updatedAt: params.now,
    withdrawalId: null,
  });

  const created = await ctx.db.get("settlementRecords", settlementId);

  if (created === null) {
    throw createAppError("INTERNAL_ERROR", "创建结算单失败");
  }

  return created;
};

export const markSettlementEligibleTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    orderId: Id<"orders">;
    sitterId: Id<"users">;
  },
): Promise<Doc<"settlementRecords">> => {
  const openDispute = await hasOpenDisputeForOrder(ctx, params.orderId);
  let record = await ctx.db
    .query("settlementRecords")
    .withIndex("by_order_id", (q) => q.eq("orderId", params.orderId))
    .first();

  if (openDispute) {
    if (record === null) {
      record = await createFrozenSettlementTx(ctx, {
        now: params.now,
        orderId: params.orderId,
      });
    }

    if (record.status === "NOT_READY" || record.status === "ELIGIBLE") {
      const holdPatch = {
        holdReason: "存在未决争议，冻结结算",
        status: "ON_HOLD" as const,
        updatedAt: params.now,
      };

      await ctx.db.patch("settlementRecords", record._id, holdPatch);

      return {
        ...record,
        ...holdPatch,
      };
    }

    return record;
  }

  if (record === null) {
    record = await createFrozenSettlementTx(ctx, {
      now: params.now,
      orderId: params.orderId,
    });
  }

  if (record.status !== "NOT_READY") {
    return record;
  }

  const eligiblePatch = {
    eligibleAt: record.eligibleAt ?? params.now,
    holdReason: "",
    status: "ELIGIBLE" as const,
    updatedAt: params.now,
  };

  await ctx.db.patch("settlementRecords", record._id, eligiblePatch);

  if (record.earlyBirdApplied) {
    const sitter = await ctx.db.get("users", params.sitterId);

    if (
      sitter !== null &&
      sitter.earlyBird &&
      sitter.earlyBirdUsed < sitter.earlyBirdQuota
    ) {
      await ctx.db.patch("users", sitter._id, {
        earlyBirdUsed: sitter.earlyBirdUsed + 1,
        updatedAt: params.now,
      });
    }
  }

  return {
    ...record,
    ...eligiblePatch,
  };
};

export const releaseEligibleSettlementsTx = async (
  ctx: MutationCtx,
  params: {
    batchSize: number;
    now: number;
  },
): Promise<{
  checked: number;
  held: number;
  released: number;
}> => {
  const clampedBatch = Math.max(1, Math.min(params.batchSize, 100));
  const candidates = await ctx.db
    .query("settlementRecords")
    .withIndex("by_status", (q) => q.eq("status", "NOT_READY"))
    .order("asc")
    .take(clampedBatch);

  let checked = 0;
  let held = 0;
  let released = 0;

  for (const record of candidates) {
    checked += 1;

    const order = await ctx.db.get("orders", record.orderId);

    if (order === null || order.status !== "COMPLETED") {
      continue;
    }

    const updated = await markSettlementEligibleTx(ctx, {
      now: params.now,
      orderId: record.orderId,
      sitterId: record.sitterId,
    });

    if (updated.status === "ELIGIBLE") {
      released += 1;
    } else if (updated.status === "ON_HOLD") {
      held += 1;
    }
  }

  return {
    checked,
    held,
    released,
  };
};
