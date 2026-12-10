import type { QueryStream } from "convex-helpers/server/stream";
import type { Infer } from "convex/values";

import { stream } from "convex-helpers/server/stream";
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

import { recordAuditLog } from "../lib/audit";
import { createAppError } from "../lib/errors";
import { charLength, normalizeTrimmed, truncateChars } from "../lib/text";
import {
  disputeOpenedRoleValidator,
  disputeStatusValidator,
  orderStatusValidator,
} from "../lib/validators";
import schema from "../schema";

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
