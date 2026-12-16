import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type {
  FeeRuleFields,
  FeeRuleInput,
  PricingBreakdown,
  ServiceCategory,
} from "./validators";

import { recordAuditLog } from "../../lib/audit";
import { batchGetById } from "../../lib/db";
import { createAppError } from "../../lib/errors";
import {
  assertSettlementAccountingInvariants,
  DEFAULT_FEE_RULES,
  isIntegerInRange,
  isNonNegativeInteger,
} from "./validators";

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

const BPS_DENOMINATOR = 10_000;
const COMPLETED_REPEAT_ORDER_STATUSES = ["COMPLETED", "SETTLED"] as const;
const MAX_EARLY_BIRD_QUOTA = 100;
const MAX_FEE_BPS = 3000;
const MAX_SHARED_RELATIONS_SCAN = 50;
const MIN_PRICING_BASE_AMOUNT_FEN = 2000;
const SERVICE_CATEGORIES = [
  "FEEDING",
  "WALKING",
] as const satisfies readonly ServiceCategory[];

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

  if (input.ownerFeeCapFen > 0 && input.ownerFeeMinFen > input.ownerFeeCapFen) {
    throw createAppError("VALIDATION_ERROR", "主人服务费保底不能高于封顶");
  }

  if (
    input.repeatTier3OwnerFeeCapFen > 0 &&
    input.ownerFeeMinFen > input.repeatTier3OwnerFeeCapFen
  ) {
    throw createAppError(
      "VALIDATION_ERROR",
      "主人服务费保底不能高于复购三档封顶",
    );
  }

  if (
    !isNonNegativeInteger(input.repeatTier2MinOrders) ||
    !isNonNegativeInteger(input.repeatTier3MinOrders)
  ) {
    throw createAppError("VALIDATION_ERROR", "复购阶梯门槛单数需为非负整数");
  }

  if (
    input.repeatTier3MinOrders > 0 &&
    input.repeatTier3MinOrders <= input.repeatTier2MinOrders
  ) {
    throw createAppError(
      "VALIDATION_ERROR",
      "复购三档门槛单数需大于二档门槛单数",
    );
  }

  if (!isIntegerInRange(input.earlyBirdQuota, 0, MAX_EARLY_BIRD_QUOTA)) {
    throw createAppError("VALIDATION_ERROR", "早鸟免佣配额需在 0–100 单之间");
  }

  return input;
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

  let sitterFeeFen: number;
  let earlyBirdApplied: boolean;

  if (earlyBirdEligible) {
    sitterFeeBps = 0;
    sitterFeeFen = 0;
    earlyBirdApplied = true;
    tierLabel = "早鸟宠护师 0 佣金";
  } else {
    sitterFeeFen = Math.floor((baseAmountFen * sitterFeeBps) / BPS_DENOMINATOR);
    earlyBirdApplied = false;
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

export const computeOrderPricing = async (
  ctx: MutationCtx | QueryCtx,
  params: {
    baseAmountFen: number;
    ownerId?: Id<"users">;
    serviceCategory: ServiceCategory;
    sitterId?: Id<"users">;
  },
): Promise<PricingBreakdown> => {
  const [configuredRule, sitter] = await Promise.all([
    ctx.db
      .query("feeRules")
      .withIndex("by_service_category", (q) =>
        q.eq("serviceCategory", params.serviceCategory),
      )
      .unique(),
    params.sitterId !== undefined
      ? ctx.db.get("users", params.sitterId)
      : Promise.resolve(null),
  ]);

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
  const repeatCap = Math.max(
    rule.repeatTier2MinOrders,
    rule.repeatTier3MinOrders,
  );
  let repeatCompletedOrders = 0;

  if (
    repeatCap > 0 &&
    params.ownerId !== undefined &&
    params.sitterId !== undefined
  ) {
    const { ownerId, sitterId } = params;
    const repeatBatches = await Promise.all(
      COMPLETED_REPEAT_ORDER_STATUSES.map(
        async (status) =>
          await ctx.db
            .query("orders")
            .withIndex("by_owner_and_student_and_status", (q) =>
              q
                .eq("ownerId", ownerId)
                .eq("studentId", sitterId)
                .eq("status", status),
            )
            .take(repeatCap),
      ),
    );

    repeatCompletedOrders = repeatBatches.reduce(
      (total, batch) => total + batch.length,
      0,
    );
  }

  const earlyBirdEligible =
    sitter !== null &&
    sitter.earlyBird &&
    sitter.earlyBirdUsed < sitter.earlyBirdQuota;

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

const hasSharedTaskOrBid = async (
  ctx: QueryCtx,
  ownerId: Id<"users">,
  sitterId: Id<"users">,
): Promise<boolean> => {
  const [targetedTasks, sitterBids] = await Promise.all([
    ctx.db
      .query("tasks")
      .withIndex("by_target_sitter_id_and_status", (q) =>
        q.eq("targetSitterId", sitterId),
      )
      .order("desc")
      .take(MAX_SHARED_RELATIONS_SCAN),
    ctx.db
      .query("bids")
      .withIndex("by_student_id", (q) => q.eq("studentId", sitterId))
      .order("desc")
      .take(MAX_SHARED_RELATIONS_SCAN),
  ]);

  if (targetedTasks.some((task) => task.ownerId === ownerId)) {
    return true;
  }

  if (sitterBids.length === 0) {
    return false;
  }

  const bidTasksById = await batchGetById(
    ctx.db,
    "tasks",
    sitterBids.map((bid) => bid.taskId),
  );

  return sitterBids.some(
    (bid) => bidTasksById.get(bid.taskId)?.ownerId === ownerId,
  );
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
  const rawSitterId = (params.sitterId ?? "").trim();
  const requestedSitterId =
    rawSitterId.length > 0
      ? (ctx.db.normalizeId("users", rawSitterId) ?? undefined)
      : undefined;
  const rawOwnerId = (params.ownerId ?? "").trim();
  const requestedOwnerId =
    rawOwnerId.length > 0
      ? (ctx.db.normalizeId("users", rawOwnerId) ?? undefined)
      : undefined;

  let resolvedOwnerId: Id<"users"> | undefined;

  if (
    requestedSitterId === undefined ||
    requestedSitterId !== params.currentUserId
  ) {
    resolvedOwnerId = params.currentUserId;
  } else if (
    requestedOwnerId !== undefined &&
    requestedOwnerId !== params.currentUserId &&
    (await hasSharedTaskOrBid(ctx, requestedOwnerId, params.currentUserId))
  ) {
    resolvedOwnerId = requestedOwnerId;
  } else {
    resolvedOwnerId = undefined;
  }

  return await computeOrderPricing(ctx, {
    baseAmountFen: params.baseAmountFen,
    ownerId: resolvedOwnerId,
    serviceCategory,
    sitterId: requestedSitterId,
  });
};
