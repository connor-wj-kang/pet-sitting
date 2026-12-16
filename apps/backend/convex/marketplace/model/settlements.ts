import type { Infer } from "convex/values";

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { adminSettlementItemValidator } from "./validators";

import { recordAuditLog } from "../../lib/audit";
import { batchGetById, clampInt } from "../../lib/db";
import { createAppError } from "../../lib/errors";
import { normalizeTrimmed } from "../../lib/text";
import { hasActiveRefundTx } from "../../payments/model/refunds";
import { hasOpenDisputeForOrder } from "./disputeChecks";
import {
  assertSettlementAccountingInvariants,
  validateOptionalNote,
} from "./validators";

export const markOrderSettledTx = async (
  ctx: MutationCtx,
  orderId: Id<"orders">,
  taskId: Id<"tasks">,
): Promise<Doc<"orders"> | null> => {
  const [order, task] = await Promise.all([
    ctx.db.get("orders", orderId),
    ctx.db.get("tasks", taskId),
  ]);

  let nextOrder = order;

  if (order !== null && order.status === "COMPLETED") {
    await ctx.db.patch("orders", order._id, { status: "SETTLED" });
    nextOrder = {
      ...order,
      status: "SETTLED",
    };
  }

  if (task !== null && task.status === "COMPLETED") {
    await ctx.db.patch("tasks", task._id, { status: "SETTLED" });
  }

  return nextOrder;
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

export const hydrateSettlements = async (
  ctx: MutationCtx | QueryCtx,
  records: readonly Doc<"settlementRecords">[],
): Promise<Infer<typeof adminSettlementItemValidator>[]> => {
  if (records.length === 0) {
    return [];
  }

  const uniqueOrderIds = [...new Set(records.map((record) => record.orderId))];
  const [sittersById, ordersById, disputeEntries] = await Promise.all([
    batchGetById(
      ctx.db,
      "users",
      records.map((record) => record.sitterId),
    ),
    batchGetById(ctx.db, "orders", uniqueOrderIds),
    Promise.all(
      uniqueOrderIds.map(
        async (orderId) =>
          [orderId, await hasOpenDisputeForOrder(ctx, orderId)] as const,
      ),
    ),
  ]);
  const openDisputeByOrderId = new Map(disputeEntries);

  return records.map((record) => ({
    ...record,
    hasOpenDispute: openDisputeByOrderId.get(record.orderId) ?? false,
    orderStatus: ordersById.get(record.orderId)?.status ?? null,
    sitterName: sittersById.get(record.sitterId)?.name ?? "",
  }));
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

  if (record.withdrawalId !== null) {
    throw createAppError(
      "CONFLICT",
      "该结算单已关联提现申请，无法手动放款结算",
    );
  }

  const [order, hasOpenDispute, hasActiveRefund] = await Promise.all([
    ctx.db.get("orders", record.orderId),
    hasOpenDisputeForOrder(ctx, record.orderId),
    hasActiveRefundTx(ctx, record.orderId),
  ]);

  if (order === null || order.status !== "COMPLETED") {
    throw createAppError("CONFLICT", "仅已完成验收的订单可手动放款结算");
  }

  if (hasOpenDispute) {
    throw createAppError("CONFLICT", "订单存在未结案争议，无法放款结算");
  }

  if (hasActiveRefund) {
    throw createAppError(
      "CONFLICT",
      "订单存在处理中或已完成退款，无法放款结算",
    );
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

  const nextOrder = await markOrderSettledTx(
    ctx,
    record.orderId,
    record.taskId,
  );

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
    allowFromOnHold?: boolean;
    now: number;
    orderId: Id<"orders">;
    sitterId: Id<"users">;
  },
): Promise<Doc<"settlementRecords">> => {
  const openDispute = await hasOpenDisputeForOrder(ctx, params.orderId);
  const existingRecords: Doc<"settlementRecords">[] = [];

  for await (const settlement of ctx.db
    .query("settlementRecords")
    .withIndex("by_order_id", (q) => q.eq("orderId", params.orderId))) {
    existingRecords.push(settlement);
  }

  const firstExisting = existingRecords[0];
  let primaryRecord: Doc<"settlementRecords">;
  let records: Doc<"settlementRecords">[];

  if (firstExisting !== undefined) {
    primaryRecord = firstExisting;
    records = existingRecords;
  } else {
    primaryRecord = await createFrozenSettlementTx(ctx, {
      now: params.now,
      orderId: params.orderId,
    });
    records = [primaryRecord];
  }

  if (openDispute) {
    let heldRecord: Doc<"settlementRecords"> | null = null;

    for (const record of records) {
      if (record.status === "NOT_READY" || record.status === "ELIGIBLE") {
        const holdPatch = {
          holdReason: "存在未决争议，冻结结算",
          status: "ON_HOLD" as const,
          updatedAt: params.now,
        };

        await ctx.db.patch("settlementRecords", record._id, holdPatch);

        if (heldRecord === null) {
          heldRecord = {
            ...record,
            ...holdPatch,
          };
        }
      }
    }

    return heldRecord ?? primaryRecord;
  }

  let releasedRecord: Doc<"settlementRecords"> | null = null;
  let earlyBirdCredited = false;

  for (const record of records) {
    const canRelease =
      record.status === "NOT_READY" ||
      (params.allowFromOnHold === true && record.status === "ON_HOLD");

    if (!canRelease) {
      continue;
    }

    const wasAlreadyEligible = record.eligibleAt !== null;
    const eligiblePatch = {
      eligibleAt: record.eligibleAt ?? params.now,
      holdReason: "",
      status: "ELIGIBLE" as const,
      updatedAt: params.now,
    };

    await ctx.db.patch("settlementRecords", record._id, eligiblePatch);

    if (releasedRecord === null) {
      releasedRecord = {
        ...record,
        ...eligiblePatch,
      };
    }

    if (record.earlyBirdApplied && !wasAlreadyEligible && !earlyBirdCredited) {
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

      earlyBirdCredited = true;
    }
  }

  primaryRecord = releasedRecord ?? primaryRecord;

  return primaryRecord;
};

export const releaseEligibleSettlementsTx = async (
  ctx: MutationCtx,
  params: {
    batchSize: number;
    cursor?: null | string;
    now: number;
  },
): Promise<{
  checked: number;
  continueCursor: string;
  held: number;
  isDone: boolean;
  released: number;
}> => {
  const clampedBatch = clampInt(params.batchSize, {
    defaultValue: 50,
    max: 200,
    min: 1,
  });
  const page = await ctx.db
    .query("settlementRecords")
    .withIndex("by_status", (q) => q.eq("status", "NOT_READY"))
    .order("asc")
    .paginate({
      cursor: params.cursor ?? null,
      numItems: clampedBatch,
    });
  const ordersById = await batchGetById(
    ctx.db,
    "orders",
    page.page.map((record) => record.orderId),
  );

  let checked = 0;
  let held = 0;
  let released = 0;

  for (const record of page.page) {
    checked += 1;

    const order = ordersById.get(record.orderId);

    if (order === undefined || order.status !== "COMPLETED") {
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
    continueCursor: page.continueCursor,
    held,
    isDone: page.isDone,
    released,
  };
};
