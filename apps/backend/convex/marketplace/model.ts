import type { QueryStream } from "convex-helpers/server/stream";
import type { Infer } from "convex/values";

import { stream } from "convex-helpers/server/stream";
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { pricingBreakdownValidator } from "../lib/validators";

import { env } from "../_generated/server";
import { recordAuditLog } from "../lib/audit";
import { createAppError } from "../lib/errors";
import { charLength, normalizeTrimmed, truncateChars } from "../lib/text";
import { toIsoString, toNullableIsoString } from "../lib/time";
import {
  disputeOpenedRoleValidator,
  disputeStatusValidator,
  orderStatusValidator,
  withdrawalChannelValidator,
  withdrawalStatusValidator,
} from "../lib/validators";
import schema from "../schema";
import { resolveOwnedStorageIds } from "../uploads/model";

type DisputeResolutionAction = Infer<typeof disputeResolutionActionValidator>;
type DisputeStatus = Doc<"disputes">["status"];
type FeeRuleFields = Omit<
  Doc<"feeRules">,
  "_creationTime" | "_id" | "updatedAt"
>;
type FeeRuleInput = Omit<FeeRuleFields, "active"> & {
  active?: boolean;
};
type PricingPreviewInput = {
  baseAmountFen: number;
  earlyBirdEligible: boolean;
  repeatCompletedOrders: number;
  rule: Omit<FeeRuleFields, "active">;
};
type PricingPreviewResult = {
  baseAmountFen: number;
  earlyBirdApplied: boolean;
  ownerFeeBps: number;
  ownerFeeCapFen: number;
  ownerFeeFen: number;
  ownerPayFen: number;
  platformRevenueFen: number;
  repeatCompletedOrders: number;
  serviceCategory: ServiceCategory;
  sitterFeeBps: number;
  sitterFeeFen: number;
  sitterPayoutFen: number;
  tierLabel: string;
};
type ServiceCategory = Doc<"feeRules">["serviceCategory"];
type SettlementAccountingFields = {
  baseAmountFen: number;
  ownerFeeFen: number;
  ownerPayFen: number;
  platformRevenueFen: number;
  sitterFeeFen: number;
  sitterPayoutFen: number;
};
type SettlementStatus = Doc<"settlementRecords">["status"];
type WithdrawalAction = Infer<typeof withdrawalActionValidator>;
type WithdrawalStatus = Doc<"withdrawalRequests">["status"];

const ACTIVE_REFUND_STATUSES = new Set<Doc<"refunds">["status"]>([
  "PROCESSING",
  "REQUESTED",
  "SUCCESS",
]);
const BPS_DENOMINATOR = 10_000;
const CANCELLABLE_SETTLEMENT_STATUSES = new Set<SettlementStatus>([
  "ELIGIBLE",
  "FAILED",
  "NOT_READY",
  "ON_HOLD",
]);
const MAX_DISPUTE_RESOLUTION_CHARS = 300;
const MAX_EARLY_BIRD_QUOTA = 100;
const MAX_FEE_BPS = 3000;
const MAX_NOTE_CHARS = 200;
const MAX_REFUND_REASON_CHARS = 80;
const SERVICE_CATEGORIES = [
  "FEEDING",
  "WALKING",
] as const satisfies readonly ServiceCategory[];

export const DEFAULT_FEE_RULES: Record<ServiceCategory, FeeRuleFields> = {
  FEEDING: {
    active: true,
    earlyBirdQuota: 10,
    ownerFeeBps: 600,
    ownerFeeCapFen: 2500,
    ownerFeeMinFen: 0,
    repeatTier2MinOrders: 1,
    repeatTier2OwnerFeeBps: 500,
    repeatTier2SitterFeeBps: 1000,
    repeatTier3MinOrders: 3,
    repeatTier3OwnerFeeBps: 400,
    repeatTier3OwnerFeeCapFen: 990,
    repeatTier3SitterFeeBps: 800,
    serviceCategory: "FEEDING",
    sitterFeeBps: 1500,
  },
  WALKING: {
    active: true,
    earlyBirdQuota: 10,
    ownerFeeBps: 800,
    ownerFeeCapFen: 3000,
    ownerFeeMinFen: 400,
    repeatTier2MinOrders: 1,
    repeatTier2OwnerFeeBps: 600,
    repeatTier2SitterFeeBps: 1000,
    repeatTier3MinOrders: 3,
    repeatTier3OwnerFeeBps: 500,
    repeatTier3OwnerFeeCapFen: 990,
    repeatTier3SitterFeeBps: 800,
    serviceCategory: "WALKING",
    sitterFeeBps: 1500,
  },
};

export const feeRuleDocValidator = schema.doc("feeRules");

export const disputeResolutionActionValidator = v.union(
  v.literal("REFUND"),
  v.literal("RELEASE"),
);

export const adminDisputeItemValidator = v.object({
  _creationTime: v.number(),
  _id: v.id("disputes"),
  category: v.string(),
  description: v.string(),
  openedBy: v.id("users"),
  openedRole: disputeOpenedRoleValidator,
  openerName: v.string(),
  orderAmountFen: v.number(),
  orderId: v.id("orders"),
  orderStatus: v.union(orderStatusValidator, v.null()),
  resolution: v.string(),
  resolvedAt: v.union(v.number(), v.null()),
  resolvedBy: v.string(),
  resolvedEvidenceUrls: v.array(v.string()),
  status: disputeStatusValidator,
  taskId: v.id("tasks"),
});

export const adminSettlementItemValidator = schema
  .doc("settlementRecords")
  .extend({
    hasOpenDispute: v.boolean(),
    orderStatus: v.union(orderStatusValidator, v.null()),
    sitterName: v.string(),
  });

export const adminWithdrawalItemValidator = schema
  .doc("withdrawalRequests")
  .extend({
    settlementCount: v.number(),
    sitterName: v.string(),
  });

export const withdrawalActionValidator = v.union(
  v.literal("APPROVE"),
  v.literal("REJECT"),
);

const isIntegerInRange = (value: number, min: number, max: number): boolean => {
  return Number.isInteger(value) && value >= min && value <= max;
};

const isNonNegativeInteger = (value: number): boolean => {
  return Number.isInteger(value) && value >= 0;
};

const validateOptionalNote = (raw: string | undefined): string => {
  const trimmed = normalizeTrimmed(raw);

  if (charLength(trimmed) > MAX_NOTE_CHARS) {
    throw createAppError("VALIDATION_ERROR", "备注请控制在 200 字以内");
  }

  return trimmed;
};

export const validateFeeRuleInput = (input: FeeRuleInput): FeeRuleInput => {
  if (
    !isIntegerInRange(input.ownerFeeBps, 0, MAX_FEE_BPS) ||
    !isIntegerInRange(input.sitterFeeBps, 0, MAX_FEE_BPS)
  ) {
    throw createAppError("VALIDATION_ERROR", "服务费率需在 0%–30% 之间");
  }

  if (
    !isIntegerInRange(input.repeatTier2OwnerFeeBps, 0, MAX_FEE_BPS) ||
    !isIntegerInRange(input.repeatTier2SitterFeeBps, 0, MAX_FEE_BPS) ||
    !isIntegerInRange(input.repeatTier3OwnerFeeBps, 0, MAX_FEE_BPS) ||
    !isIntegerInRange(input.repeatTier3SitterFeeBps, 0, MAX_FEE_BPS)
  ) {
    throw createAppError("VALIDATION_ERROR", "复购阶梯费率需在 0%–30% 之间");
  }

  if (
    !isNonNegativeInteger(input.ownerFeeCapFen) ||
    !isNonNegativeInteger(input.ownerFeeMinFen) ||
    !isNonNegativeInteger(input.repeatTier3OwnerFeeCapFen)
  ) {
    throw createAppError("VALIDATION_ERROR", "费用封顶或保底需为非负整数");
  }

  if (
    !isNonNegativeInteger(input.repeatTier2MinOrders) ||
    !isNonNegativeInteger(input.repeatTier3MinOrders)
  ) {
    throw createAppError("VALIDATION_ERROR", "复购阶梯门槛单数需为非负整数");
  }

  if (!isIntegerInRange(input.earlyBirdQuota, 0, MAX_EARLY_BIRD_QUOTA)) {
    throw createAppError("VALIDATION_ERROR", "早鸟免佣配额需在 0–100 单之间");
  }

  return input;
};

export const assertSettlementAccountingInvariants = (
  record: SettlementAccountingFields,
): void => {
  const allValid =
    isNonNegativeInteger(record.baseAmountFen) &&
    isNonNegativeInteger(record.ownerFeeFen) &&
    isNonNegativeInteger(record.ownerPayFen) &&
    isNonNegativeInteger(record.platformRevenueFen) &&
    isNonNegativeInteger(record.sitterFeeFen) &&
    isNonNegativeInteger(record.sitterPayoutFen);

  if (
    !allValid ||
    record.ownerPayFen !== record.baseAmountFen + record.ownerFeeFen ||
    record.ownerPayFen !== record.sitterPayoutFen + record.platformRevenueFen ||
    record.platformRevenueFen !== record.ownerFeeFen + record.sitterFeeFen
  ) {
    throw createAppError("CONFLICT", "结算账务守恒校验失败");
  }
};

export const calculatePricingPreview = ({
  baseAmountFen,
  earlyBirdEligible,
  repeatCompletedOrders,
  rule,
}: PricingPreviewInput): PricingPreviewResult => {
  if (!Number.isInteger(baseAmountFen) || baseAmountFen <= 0) {
    throw createAppError("VALIDATION_ERROR", "基础服务金额必须大于 0");
  }

  if (!isNonNegativeInteger(repeatCompletedOrders)) {
    throw createAppError("VALIDATION_ERROR", "复购完成单数需为非负整数");
  }

  let ownerFeeBps = rule.ownerFeeBps;
  let ownerFeeCapFen = rule.ownerFeeCapFen;
  let sitterFeeBps = rule.sitterFeeBps;
  let tierLabel = "首单标准费率";

  if (
    rule.repeatTier3MinOrders > 0 &&
    repeatCompletedOrders >= rule.repeatTier3MinOrders
  ) {
    ownerFeeBps = rule.repeatTier3OwnerFeeBps;
    ownerFeeCapFen = rule.repeatTier3OwnerFeeCapFen;
    sitterFeeBps = rule.repeatTier3SitterFeeBps;
    tierLabel = "熟人长期复购特惠";
  } else if (
    rule.repeatTier2MinOrders > 0 &&
    repeatCompletedOrders >= rule.repeatTier2MinOrders
  ) {
    ownerFeeBps = rule.repeatTier2OwnerFeeBps;
    sitterFeeBps = rule.repeatTier2SitterFeeBps;
    tierLabel = "熟人复购降佣";
  }

  let ownerFeeFen = Math.floor((baseAmountFen * ownerFeeBps) / BPS_DENOMINATOR);

  if (rule.ownerFeeMinFen > 0 && ownerFeeFen < rule.ownerFeeMinFen) {
    ownerFeeFen = rule.ownerFeeMinFen;
  }

  if (ownerFeeCapFen > 0 && ownerFeeFen > ownerFeeCapFen) {
    ownerFeeFen = ownerFeeCapFen;
  }

  let sitterFeeFen = earlyBirdEligible
    ? 0
    : Math.floor((baseAmountFen * sitterFeeBps) / BPS_DENOMINATOR);
  let earlyBirdApplied = false;

  if (earlyBirdEligible) {
    sitterFeeBps = 0;
    sitterFeeFen = 0;
    earlyBirdApplied = true;
    tierLabel = "早鸟宠护师 0 佣金";
  }

  const ownerPayFen = baseAmountFen + ownerFeeFen;
  const sitterPayoutFen = baseAmountFen - sitterFeeFen;
  const platformRevenueFen = ownerFeeFen + sitterFeeFen;

  assertSettlementAccountingInvariants({
    baseAmountFen,
    ownerFeeFen,
    ownerPayFen,
    platformRevenueFen,
    sitterFeeFen,
    sitterPayoutFen,
  });

  return {
    baseAmountFen,
    earlyBirdApplied,
    ownerFeeBps,
    ownerFeeCapFen,
    ownerFeeFen,
    ownerPayFen,
    platformRevenueFen,
    repeatCompletedOrders,
    serviceCategory: rule.serviceCategory,
    sitterFeeBps,
    sitterFeeFen,
    sitterPayoutFen,
    tierLabel,
  };
};

export const listFeeRulesSorted = async (
  ctx: MutationCtx | QueryCtx,
): Promise<Doc<"feeRules">[]> => {
  return await ctx.db
    .query("feeRules")
    .withIndex("by_service_category")
    .order("asc")
    .take(10);
};

export const ensureDefaultFeeRulesTx = async (
  ctx: MutationCtx,
  now: number,
): Promise<Doc<"feeRules">[]> => {
  const existing = await listFeeRulesSorted(ctx);
  const existingCategories = new Set(
    existing.map((rule) => rule.serviceCategory),
  );
  let insertedAny = false;

  for (const category of SERVICE_CATEGORIES) {
    if (!existingCategories.has(category)) {
      await ctx.db.insert("feeRules", {
        ...DEFAULT_FEE_RULES[category],
        updatedAt: now,
      });
      insertedAny = true;
    }
  }

  if (!insertedAny) {
    return existing;
  }

  return await listFeeRulesSorted(ctx);
};

export const upsertFeeRuleTx = async (
  ctx: MutationCtx,
  params: {
    actor: string;
    input: FeeRuleInput;
    now: number;
  },
): Promise<Doc<"feeRules">> => {
  const validated = validateFeeRuleInput(params.input);
  const existing = await ctx.db
    .query("feeRules")
    .withIndex("by_service_category", (q) =>
      q.eq("serviceCategory", validated.serviceCategory),
    )
    .unique();

  const nextFields = {
    active: validated.active ?? existing?.active ?? true,
    earlyBirdQuota: validated.earlyBirdQuota,
    ownerFeeBps: validated.ownerFeeBps,
    ownerFeeCapFen: validated.ownerFeeCapFen,
    ownerFeeMinFen: validated.ownerFeeMinFen,
    repeatTier2MinOrders: validated.repeatTier2MinOrders,
    repeatTier2OwnerFeeBps: validated.repeatTier2OwnerFeeBps,
    repeatTier2SitterFeeBps: validated.repeatTier2SitterFeeBps,
    repeatTier3MinOrders: validated.repeatTier3MinOrders,
    repeatTier3OwnerFeeBps: validated.repeatTier3OwnerFeeBps,
    repeatTier3OwnerFeeCapFen: validated.repeatTier3OwnerFeeCapFen,
    repeatTier3SitterFeeBps: validated.repeatTier3SitterFeeBps,
    serviceCategory: validated.serviceCategory,
    sitterFeeBps: validated.sitterFeeBps,
    updatedAt: params.now,
  };

  await recordAuditLog(ctx, {
    action: "FEE_RULE_UPDATED",
    actor: params.actor,
    detail: "更新双边服务费率配置",
    resourceId: validated.serviceCategory,
    resourceType: "fee_rule",
  });

  if (existing) {
    await ctx.db.patch("feeRules", existing._id, nextFields);

    return {
      ...existing,
      ...nextFields,
    };
  }

  const insertedId = await ctx.db.insert("feeRules", nextFields);
  const inserted = await ctx.db.get("feeRules", insertedId);

  if (!inserted) {
    throw createAppError("INTERNAL_ERROR", "保存费率规则失败");
  }

  return inserted;
};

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

export const buildWithdrawalsStream = (
  ctx: QueryCtx,
  filters: { status?: WithdrawalStatus },
): QueryStream<Doc<"withdrawalRequests">> => {
  const db = stream(ctx.db, schema);

  if (filters.status !== undefined) {
    const { status } = filters;

    return db
      .query("withdrawalRequests")
      .withIndex("by_status", (q) => q.eq("status", status))
      .order("desc");
  }

  return db.query("withdrawalRequests").order("desc");
};

export const hydrateWithdrawal = async (
  ctx: MutationCtx | QueryCtx,
  withdrawal: Doc<"withdrawalRequests">,
): Promise<Infer<typeof adminWithdrawalItemValidator>> => {
  const sitter = await ctx.db.get("users", withdrawal.sitterId);

  return {
    ...withdrawal,
    settlementCount: withdrawal.settlementIds.length,
    sitterName: sitter?.name ?? "",
  };
};

export const processWithdrawalTx = async (
  ctx: MutationCtx,
  params: {
    action: WithdrawalAction;
    actor: string;
    channelOrderId?: string;
    note?: string;
    now: number;
    withdrawalId: Id<"withdrawalRequests">;
  },
): Promise<Doc<"withdrawalRequests">> => {
  const trimmedNote = validateOptionalNote(params.note);
  const withdrawal = await ctx.db.get(
    "withdrawalRequests",
    params.withdrawalId,
  );

  if (!withdrawal) {
    throw createAppError("NOT_FOUND", "提现申请不存在");
  }

  if (withdrawal.status !== "PENDING") {
    throw createAppError("CONFLICT", `该提现申请已处理：${withdrawal.status}`);
  }

  if (params.action === "APPROVE") {
    const trimmedChannelOrderId = normalizeTrimmed(params.channelOrderId);
    const resolvedChannelOrderId =
      trimmedChannelOrderId.length > 0
        ? trimmedChannelOrderId
        : `wx_change_${withdrawal._id}`;
    const nextNote = trimmedNote.length > 0 ? trimmedNote : withdrawal.note;
    const patch = {
      channelOrderId: resolvedChannelOrderId,
      note: nextNote,
      processedAt: params.now,
      status: "PAID" as const,
      updatedAt: params.now,
    };

    await ctx.db.patch("withdrawalRequests", withdrawal._id, patch);

    const uniqueSettlementIds = [...new Set(withdrawal.settlementIds)];

    for (const settlementId of uniqueSettlementIds) {
      const settlement = await ctx.db.get("settlementRecords", settlementId);

      if (settlement && settlement.withdrawalId === withdrawal._id) {
        if (
          settlement.status !== "PROCESSING" ||
          settlement.sitterId !== withdrawal.sitterId
        ) {
          throw createAppError("CONFLICT", "关联结算单状态异常，无法通过提现");
        }

        if (await hasOpenDisputeForOrder(ctx, settlement.orderId)) {
          throw createAppError("CONFLICT", "关联订单存在未结案争议，无法放款");
        }

        assertSettlementAccountingInvariants(settlement);

        await ctx.db.patch("settlementRecords", settlement._id, {
          channelOrderId: resolvedChannelOrderId,
          settledAt: params.now,
          status: "SETTLED",
          updatedAt: params.now,
        });

        const [order, task] = await Promise.all([
          ctx.db.get("orders", settlement.orderId),
          ctx.db.get("tasks", settlement.taskId),
        ]);

        if (order && order.status === "COMPLETED") {
          await ctx.db.patch("orders", order._id, { status: "SETTLED" });
        }

        if (task && task.status === "COMPLETED") {
          await ctx.db.patch("tasks", task._id, { status: "SETTLED" });
        }
      }
    }

    await recordAuditLog(ctx, {
      action: "WITHDRAWAL_APPROVE",
      actor: params.actor,
      detail: nextNote,
      resourceId: withdrawal._id,
      resourceType: "withdrawal",
    });

    return {
      ...withdrawal,
      ...patch,
    };
  }

  const nextNote =
    trimmedNote.length > 0 ? trimmedNote : "审核未通过，金额已退回可提现余额";
  const patch = {
    note: nextNote,
    processedAt: params.now,
    status: "REJECTED" as const,
    updatedAt: params.now,
  };

  await ctx.db.patch("withdrawalRequests", withdrawal._id, patch);

  for await (const settlement of ctx.db
    .query("settlementRecords")
    .withIndex("by_withdrawal_id", (q) =>
      q.eq("withdrawalId", withdrawal._id),
    )) {
    if (settlement.status === "PROCESSING") {
      await ctx.db.patch("settlementRecords", settlement._id, {
        status: "ELIGIBLE",
        updatedAt: params.now,
        withdrawalId: null,
      });
    }
  }

  await recordAuditLog(ctx, {
    action: "WITHDRAWAL_REJECT",
    actor: params.actor,
    detail: nextNote,
    resourceId: withdrawal._id,
    resourceType: "withdrawal",
  });

  return {
    ...withdrawal,
    ...patch,
  };
};

export type PricingBreakdown = Infer<typeof pricingBreakdownValidator>;

const COMPLETED_REPEAT_ORDER_STATUSES = ["COMPLETED", "SETTLED"] as const;

export const computeOrderPricing = async (
  ctx: MutationCtx | QueryCtx,
  params: {
    baseAmountFen: number;
    ownerId?: Id<"users">;
    serviceCategory: ServiceCategory;
    sitterId?: Id<"users">;
  },
): Promise<PricingBreakdown> => {
  const configuredRule = await ctx.db
    .query("feeRules")
    .withIndex("by_service_category", (q) =>
      q.eq("serviceCategory", params.serviceCategory),
    )
    .unique();

  if (configuredRule !== null && !configuredRule.active) {
    throw createAppError("VALIDATION_ERROR", "当前服务品类未配置有效费率规则");
  }

  const rule = configuredRule ?? DEFAULT_FEE_RULES[params.serviceCategory];
  const ruleId =
    configuredRule !== null
      ? configuredRule._id
      : params.serviceCategory === "WALKING"
        ? "fee_walking"
        : "fee_feeding";

  let repeatCompletedOrders = 0;

  if (params.ownerId !== undefined && params.sitterId !== undefined) {
    const { ownerId, sitterId } = params;

    for (const status of COMPLETED_REPEAT_ORDER_STATUSES) {
      for await (const order of ctx.db
        .query("orders")
        .withIndex("by_owner_and_student_and_status", (q) =>
          q
            .eq("ownerId", ownerId)
            .eq("studentId", sitterId)
            .eq("status", status),
        )) {
        if (order.status === status) {
          repeatCompletedOrders += 1;
        }
      }
    }
  }

  let earlyBirdEligible = false;

  if (params.sitterId !== undefined) {
    const sitter = await ctx.db.get("users", params.sitterId);

    if (
      sitter !== null &&
      sitter.earlyBird &&
      sitter.earlyBirdUsed < sitter.earlyBirdQuota
    ) {
      earlyBirdEligible = true;
    }
  }

  const preview = calculatePricingPreview({
    baseAmountFen: params.baseAmountFen,
    earlyBirdEligible,
    repeatCompletedOrders,
    rule,
  });

  return {
    baseAmountFen: preview.baseAmountFen,
    earlyBirdApplied: preview.earlyBirdApplied,
    ownerFeeBps: preview.ownerFeeBps,
    ownerFeeCapFen: preview.ownerFeeCapFen,
    ownerFeeFen: preview.ownerFeeFen,
    ownerPayFen: preview.ownerPayFen,
    platformRevenueFen: preview.platformRevenueFen,
    repeatOrderCount: preview.repeatCompletedOrders,
    ruleId,
    serviceCategory: preview.serviceCategory,
    sitterFeeBps: preview.sitterFeeBps,
    sitterFeeFen: preview.sitterFeeFen,
    sitterPayoutFen: preview.sitterPayoutFen,
    tierLabel: preview.tierLabel,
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
    version: 1,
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
        version: (record.version ?? 1) + 1,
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
    version: (record.version ?? 1) + 1,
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

const DEFAULT_DISPUTE_CATEGORY = "SERVICE_ISSUE";
const DEFAULT_WITHDRAWAL_COOLING_HOURS = 24;
const DEFAULT_WITHDRAWAL_MAX_DAILY_FEN = 500_000;
const DEFAULT_WITHDRAWAL_MIN_FEN = 5000;
const DEFAULT_WITHDRAWAL_WEEKLY_LIMIT = 2;
const DISPUTABLE_ORDER_STATUSES = new Set<Doc<"orders">["status"]>([
  "COMPLETED",
  "IN_SERVICE",
  "PAID",
  "PENDING_CONFIRM",
]);
const EARNING_PENDING_ORDER_STATUSES = new Set<Doc<"orders">["status"]>([
  "DISPUTED",
  "IN_SERVICE",
  "PAID",
  "PENDING_CONFIRM",
]);
const FREEZABLE_SETTLEMENT_STATUSES = new Set<SettlementStatus>([
  "ELIGIBLE",
  "FAILED",
  "NOT_READY",
]);
const HOUR_MS = 60 * 60 * 1000;
const MAX_DISPUTE_CATEGORY_CHARS = 64;
const MAX_DISPUTE_DESCRIPTION_CHARS = 500;
const MIN_PRICING_BASE_AMOUNT_FEN = 2000;
const ONE_DAY_MS = 24 * HOUR_MS;
const SEVEN_DAYS_MS = 7 * ONE_DAY_MS;
const WITHDRAWAL_ARRIVAL_TEXT = "T+1 工作日到账微信零钱（0 手续费）";

export const disputeViewValidator = v.object({
  category: v.string(),
  createdAt: v.string(),
  description: v.string(),
  evidencePhotos: v.array(v.string()),
  id: v.id("disputes"),
  openedBy: v.id("users"),
  openedRole: disputeOpenedRoleValidator,
  orderId: v.id("orders"),
  resolution: v.optional(v.string()),
  resolvedAt: v.optional(v.string()),
  resolvedBy: v.optional(v.string()),
  status: disputeStatusValidator,
  taskId: v.id("tasks"),
});

export const withdrawalPolicyViewValidator = v.object({
  arrivalText: v.string(),
  coolingHours: v.number(),
  maxDailyFen: v.number(),
  minAmountFen: v.number(),
  scheduleText: v.string(),
  weeklyFreeLimit: v.number(),
  weeklyUsed: v.number(),
});

export const withdrawalRecordViewValidator = v.object({
  amountFen: v.number(),
  channel: withdrawalChannelValidator,
  channelOrderId: v.optional(v.string()),
  createdAt: v.string(),
  feeFen: v.number(),
  id: v.id("withdrawalRequests"),
  netAmountFen: v.number(),
  note: v.optional(v.string()),
  processedAt: v.optional(v.string()),
  settlementIds: v.array(v.id("settlementRecords")),
  sitterId: v.id("users"),
  status: withdrawalStatusValidator,
});

export const earningRecordViewValidator = v.object({
  amountFen: v.number(),
  completedAt: v.optional(v.string()),
  feeFen: v.number(),
  orderId: v.id("orders"),
  petName: v.string(),
  serviceDate: v.string(),
  status: orderStatusValidator,
  studentFen: v.number(),
  taskId: v.id("tasks"),
  timeWindow: v.string(),
});

export const studentEarningsViewValidator = v.object({
  availableFen: v.number(),
  completedOrders: v.number(),
  coolingFen: v.number(),
  pendingFen: v.number(),
  policy: withdrawalPolicyViewValidator,
  records: v.array(earningRecordViewValidator),
  studentId: v.id("users"),
  totalFen: v.number(),
  withdrawals: v.array(withdrawalRecordViewValidator),
  withdrawingFen: v.number(),
  withdrawnFen: v.number(),
});

export type DisputeView = Infer<typeof disputeViewValidator>;
export type EarningRecordView = Infer<typeof earningRecordViewValidator>;
export type StudentEarningsView = Infer<typeof studentEarningsViewValidator>;
export type WithdrawalPolicyLimits = {
  coolingHours: number;
  coolingMs: number;
  maxDailyFen: number;
  minFen: number;
  weeklyLimit: number;
};
export type WithdrawalRecordView = Infer<typeof withdrawalRecordViewValidator>;

const parseEnvInt = (raw: string | undefined, fallback: number): number => {
  const trimmed = (raw ?? "").trim();

  if (trimmed.length === 0 || !/^-?\d+$/.test(trimmed)) {
    return fallback;
  }

  const parsed = Number.parseInt(trimmed, 10);

  return Number.isSafeInteger(parsed) ? parsed : fallback;
};

export const getWithdrawalPolicyLimits = (): WithdrawalPolicyLimits => {
  const rawCoolingHours = parseEnvInt(
    env.WITHDRAWAL_COOLING_HOURS,
    DEFAULT_WITHDRAWAL_COOLING_HOURS,
  );
  const coolingHours = rawCoolingHours < 0 ? 0 : rawCoolingHours;
  const rawMinFen = parseEnvInt(
    env.WITHDRAWAL_MIN_FEN,
    DEFAULT_WITHDRAWAL_MIN_FEN,
  );
  const minFen = rawMinFen > 0 ? rawMinFen : DEFAULT_WITHDRAWAL_MIN_FEN;
  const rawMaxDailyFen = parseEnvInt(
    env.WITHDRAWAL_MAX_DAILY_FEN,
    DEFAULT_WITHDRAWAL_MAX_DAILY_FEN,
  );
  const maxDailyFen =
    rawMaxDailyFen > 0 ? rawMaxDailyFen : DEFAULT_WITHDRAWAL_MAX_DAILY_FEN;
  const rawWeeklyLimit = parseEnvInt(
    env.WITHDRAWAL_WEEKLY_LIMIT,
    DEFAULT_WITHDRAWAL_WEEKLY_LIMIT,
  );
  const weeklyLimit =
    rawWeeklyLimit > 0 ? rawWeeklyLimit : DEFAULT_WITHDRAWAL_WEEKLY_LIMIT;

  return {
    coolingHours,
    coolingMs: coolingHours * HOUR_MS,
    maxDailyFen,
    minFen,
    weeklyLimit,
  };
};

export const normalizeServiceCategoryInput = (
  raw: string | undefined,
): ServiceCategory => {
  const upper = (raw ?? "").trim().toUpperCase();

  if (upper.length === 0 || upper === "FEEDING") {
    return "FEEDING";
  }

  if (upper === "WALKING") {
    return "WALKING";
  }

  throw createAppError("VALIDATION_ERROR", "当前服务品类未配置有效费率规则");
};

export const previewPricingQuery = async (
  ctx: QueryCtx,
  params: {
    baseAmountFen: number;
    currentUserId: Id<"users">;
    ownerId?: string;
    serviceCategory?: string;
    sitterId?: string;
  },
): Promise<PricingBreakdown> => {
  if (
    !Number.isInteger(params.baseAmountFen) ||
    params.baseAmountFen < MIN_PRICING_BASE_AMOUNT_FEN
  ) {
    throw createAppError("VALIDATION_ERROR", "基础服务费不能低于 ¥20 底价");
  }

  const serviceCategory = normalizeServiceCategoryInput(params.serviceCategory);
  const rawOwnerId = (params.ownerId ?? "").trim();
  const resolvedOwnerId =
    rawOwnerId.length > 0
      ? (ctx.db.normalizeId("users", rawOwnerId) ?? undefined)
      : params.currentUserId;
  const rawSitterId = (params.sitterId ?? "").trim();
  const resolvedSitterId =
    rawSitterId.length > 0
      ? (ctx.db.normalizeId("users", rawSitterId) ?? undefined)
      : undefined;

  return await computeOrderPricing(ctx, {
    baseAmountFen: params.baseAmountFen,
    ownerId: resolvedOwnerId,
    serviceCategory,
    sitterId: resolvedSitterId,
  });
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
    resolution: "",
    resolvedAt: null,
    resolvedBy: "",
    status: "OPEN",
    taskId: task._id,
  });

  await ctx.db.patch("orders", order._id, {
    autoConfirmAt: null,
    status: "DISPUTED",
    version: (order.version ?? 1) + 1,
  });
  await ctx.db.patch("tasks", task._id, {
    status: "DISPUTED",
    version: (task.version ?? 1) + 1,
  });

  const holdReason = truncateChars(`争议冻结：${category}`, MAX_NOTE_CHARS);

  for (const settlement of orderSettlements) {
    if (FREEZABLE_SETTLEMENT_STATUSES.has(settlement.status)) {
      await ctx.db.patch("settlementRecords", settlement._id, {
        holdReason,
        status: "ON_HOLD",
        updatedAt: params.now,
        version: (settlement.version ?? 1) + 1,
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

  const seenDisputeIds = new Set<Id<"disputes">>();
  const collected: Doc<"disputes">[] = [];

  const collectForOrder = async (orderId: Id<"orders">): Promise<void> => {
    for await (const dispute of ctx.db
      .query("disputes")
      .withIndex("by_order_id", (q) => q.eq("orderId", orderId))) {
      if (!seenDisputeIds.has(dispute._id)) {
        seenDisputeIds.add(dispute._id);
        collected.push(dispute);
      }
    }
  };

  for await (const order of ctx.db
    .query("orders")
    .withIndex("by_owner_id_and_status", (q) =>
      q.eq("ownerId", params.userId),
    )) {
    await collectForOrder(order._id);
  }

  for await (const order of ctx.db
    .query("orders")
    .withIndex("by_student_id_and_status", (q) =>
      q.eq("studentId", params.userId),
    )) {
    await collectForOrder(order._id);
  }

  collected.sort((a, b) => b._creationTime - a._creationTime);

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

export const formatWithdrawalRecordView = (
  withdrawal: Doc<"withdrawalRequests">,
): WithdrawalRecordView => {
  const channelOrderId = withdrawal.channelOrderId.trim();
  const note = withdrawal.note.trim();
  const processedAt = toNullableIsoString(withdrawal.processedAt);

  return {
    amountFen: withdrawal.amountFen,
    channel: withdrawal.channel,
    ...(channelOrderId.length > 0 ? { channelOrderId } : {}),
    createdAt: toIsoString(withdrawal._creationTime),
    feeFen: withdrawal.feeFen,
    id: withdrawal._id,
    netAmountFen: withdrawal.netAmountFen,
    ...(note.length > 0 ? { note } : {}),
    ...(processedAt !== null ? { processedAt } : {}),
    settlementIds: withdrawal.settlementIds,
    sitterId: withdrawal.sitterId,
    status: withdrawal.status,
  };
};

const extractPetName = (task: Doc<"tasks"> | null): string => {
  if (task === null) {
    return "";
  }

  const objName = (task.petSnapshotObj?.name ?? "").trim();

  if (objName.length > 0) {
    return objName;
  }

  const raw = task.petSnapshot.trim();

  if (raw.startsWith("{")) {
    try {
      const parsed: unknown = JSON.parse(raw);

      if (
        typeof parsed === "object" &&
        parsed !== null &&
        "name" in parsed &&
        typeof parsed.name === "string"
      ) {
        return parsed.name.trim();
      }
    } catch {
      return raw;
    }
  }

  return raw;
};

export const listSitterWithdrawalsQuery = async (
  ctx: QueryCtx,
  params: {
    limit: number;
    sitterId: Id<"users">;
  },
): Promise<WithdrawalRecordView[]> => {
  const clampedLimit = Math.max(1, Math.min(params.limit, 100));
  const withdrawals = await ctx.db
    .query("withdrawalRequests")
    .withIndex("by_sitter_id", (q) => q.eq("sitterId", params.sitterId))
    .order("desc")
    .take(clampedLimit);

  return withdrawals.map(formatWithdrawalRecordView);
};

export const getStudentEarningsQuery = async (
  ctx: QueryCtx,
  params: {
    now: number;
    studentId: Id<"users">;
  },
): Promise<StudentEarningsView> => {
  const user = await ctx.db.get("users", params.studentId);

  if (user === null) {
    throw createAppError("NOT_FOUND", "用户不存在");
  }

  const limits = getWithdrawalPolicyLimits();
  const sitterOrders: Doc<"orders">[] = [];

  for await (const order of ctx.db
    .query("orders")
    .withIndex("by_student_id_and_status", (q) =>
      q.eq("studentId", params.studentId),
    )) {
    sitterOrders.push(order);
  }

  sitterOrders.sort((a, b) => b._creationTime - a._creationTime);

  let totalFen = 0;
  let pendingFen = 0;
  let coolingFen = 0;
  let availableFen = 0;
  let withdrawingFen = 0;
  let withdrawnFen = 0;
  let completedOrders = 0;
  const records: EarningRecordView[] = [];

  for (const order of sitterOrders) {
    const isPending = EARNING_PENDING_ORDER_STATUSES.has(order.status);
    const isCompleted = order.status === "COMPLETED";
    const isSettled = order.status === "SETTLED";

    if (!isPending && !isCompleted && !isSettled) {
      continue;
    }

    const [task, settlement] = await Promise.all([
      ctx.db.get("tasks", order.taskId),
      ctx.db
        .query("settlementRecords")
        .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
        .first(),
    ]);

    if (isPending) {
      pendingFen += order.studentFen;
    } else if (isCompleted) {
      completedOrders += 1;

      if (settlement?.status === "ON_HOLD") {
        pendingFen += order.studentFen;
      } else if (
        settlement?.status === "PROCESSING" ||
        (settlement !== null && settlement.withdrawalId !== null)
      ) {
        withdrawingFen += order.studentFen;
      } else if (settlement?.status === "SETTLED") {
        withdrawnFen += order.studentFen;
      } else {
        const eligibleAt = settlement?.eligibleAt ?? null;

        if (
          limits.coolingMs > 0 &&
          eligibleAt !== null &&
          params.now < eligibleAt + limits.coolingMs
        ) {
          coolingFen += order.studentFen;
        } else {
          availableFen += order.studentFen;
        }
      }
    } else {
      completedOrders += 1;
      withdrawnFen += order.studentFen;
    }

    totalFen += order.studentFen;

    const completedAt = toNullableIsoString(order.completedAt);

    records.push({
      amountFen: order.amountFen,
      ...(completedAt !== null ? { completedAt } : {}),
      feeFen: order.feeFen,
      orderId: order._id,
      petName: extractPetName(task),
      serviceDate: (task?.serviceDateText ?? "").trim() || order.serviceDate,
      status: order.status,
      studentFen: order.studentFen,
      taskId: order.taskId,
      timeWindow: task?.timeWindow ?? order.timeWindow,
    });
  }

  const weekAgo = params.now - SEVEN_DAYS_MS;
  let weeklyUsed = 0;
  const recentWithdrawals: WithdrawalRecordView[] = [];

  for await (const withdrawal of ctx.db
    .query("withdrawalRequests")
    .withIndex("by_sitter_id", (q) => q.eq("sitterId", params.studentId))
    .order("desc")) {
    if (recentWithdrawals.length < 20) {
      recentWithdrawals.push(formatWithdrawalRecordView(withdrawal));
    }

    if (
      withdrawal._creationTime >= weekAgo &&
      (withdrawal.status === "PENDING" || withdrawal.status === "PAID")
    ) {
      weeklyUsed += 1;
    }

    if (recentWithdrawals.length >= 20 && withdrawal._creationTime < weekAgo) {
      break;
    }
  }

  return {
    availableFen,
    completedOrders,
    coolingFen,
    pendingFen,
    policy: {
      arrivalText: WITHDRAWAL_ARRIVAL_TEXT,
      coolingHours: limits.coolingHours,
      maxDailyFen: limits.maxDailyFen,
      minAmountFen: limits.minFen,
      scheduleText: `验收后 ${String(Math.max(limits.coolingHours, 24))} 小时冷静期自动解冻 · 每周二统一批结，满 ¥${String(Math.floor(limits.minFen / 100))} 也可随时申请提现（每周限 ${String(limits.weeklyLimit)} 次）`,
      weeklyFreeLimit: limits.weeklyLimit,
      weeklyUsed,
    },
    records,
    studentId: params.studentId,
    totalFen,
    withdrawals: recentWithdrawals,
    withdrawingFen,
    withdrawnFen,
  };
};

export const requestWithdrawalTx = async (
  ctx: MutationCtx,
  params: {
    note?: string;
    now: number;
    sitterId: Id<"users">;
  },
): Promise<WithdrawalRecordView> => {
  const user = await ctx.db.get("users", params.sitterId);

  if (user === null) {
    throw createAppError("NOT_FOUND", "用户不存在");
  }

  if (!user.ownerVerified) {
    throw createAppError("FORBIDDEN", "请先完成实名认证后再申请提现");
  }

  const limits = getWithdrawalPolicyLimits();
  const weekAgo = params.now - SEVEN_DAYS_MS;
  const dayAgo = params.now - ONE_DAY_MS;
  let weeklyUsed = 0;
  let dailyWithdrawn = 0;

  for await (const existing of ctx.db
    .query("withdrawalRequests")
    .withIndex("by_sitter_id", (q) => q.eq("sitterId", params.sitterId))
    .order("desc")) {
    if (existing._creationTime < weekAgo) {
      break;
    }

    if (existing.status === "PENDING" || existing.status === "PAID") {
      weeklyUsed += 1;

      if (existing._creationTime >= dayAgo) {
        dailyWithdrawn += existing.amountFen;
      }
    }
  }

  if (weeklyUsed >= limits.weeklyLimit) {
    throw createAppError(
      "CONFLICT",
      `近 7 天免费提现次数已达上限（${String(limits.weeklyLimit)} 次），请下周再试`,
    );
  }

  const cutoff = params.now - limits.coolingMs;
  const claimable: Doc<"settlementRecords">[] = [];

  for await (const record of ctx.db
    .query("settlementRecords")
    .withIndex("by_sitter_id_and_status_and_eligible_at", (q) =>
      q
        .eq("sitterId", params.sitterId)
        .eq("status", "ELIGIBLE")
        .gte("eligibleAt", 0)
        .lte("eligibleAt", cutoff),
    )
    .order("asc")) {
    if (record.withdrawalId !== null) {
      continue;
    }

    if (await hasOpenDisputeForOrder(ctx, record.orderId)) {
      continue;
    }

    claimable.push(record);
  }

  let totalFen = 0;
  const selected: Doc<"settlementRecords">[] = [];

  for (const item of claimable) {
    if (
      dailyWithdrawn + totalFen + item.sitterPayoutFen > limits.maxDailyFen &&
      selected.length > 0
    ) {
      break;
    }

    totalFen += item.sitterPayoutFen;
    selected.push(item);
  }

  if (totalFen <= 0) {
    if (limits.coolingMs > 0) {
      throw createAppError(
        "CONFLICT",
        `暂无已过 ${String(limits.coolingHours)} 小时冷静期的可提现余额`,
      );
    }

    throw createAppError("CONFLICT", "当前暂无可提现余额");
  }

  if (totalFen < limits.minFen) {
    throw createAppError(
      "VALIDATION_ERROR",
      `可提现余额需满 ¥${String(Math.floor(limits.minFen / 100))} 方可提现（当前可提 ¥${(totalFen / 100).toFixed(2)}）`,
    );
  }

  if (dailyWithdrawn + totalFen > limits.maxDailyFen) {
    throw createAppError(
      "CONFLICT",
      `超出单日提现上限 ¥${String(Math.floor(limits.maxDailyFen / 100))}`,
    );
  }

  const trimmedNote = truncateChars(
    normalizeTrimmed(params.note),
    MAX_NOTE_CHARS,
  );
  const selectedIds = selected.map((item) => item._id);
  const withdrawalId = await ctx.db.insert("withdrawalRequests", {
    amountFen: totalFen,
    channel: "WECHAT_CHANGE",
    channelOrderId: "",
    feeFen: 0,
    netAmountFen: totalFen,
    note: trimmedNote,
    processedAt: null,
    settlementIds: selectedIds,
    sitterId: params.sitterId,
    status: "PENDING",
    updatedAt: params.now,
  });

  for (const settlement of selected) {
    assertSettlementAccountingInvariants(settlement);
    await ctx.db.patch("settlementRecords", settlement._id, {
      channel: "WECHAT_CHANGE",
      status: "PROCESSING",
      updatedAt: params.now,
      version: (settlement.version ?? 1) + 1,
      withdrawalId,
    });
  }

  const created = await ctx.db.get("withdrawalRequests", withdrawalId);

  if (created === null) {
    throw createAppError("INTERNAL_ERROR", "创建提现申请失败");
  }

  return formatWithdrawalRecordView(created);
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
