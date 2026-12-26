import type { Infer } from "convex/values";

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type {
  adminWithdrawalItemValidator,
  WithdrawalPolicyLimits,
  WithdrawalRecordView,
  WithdrawalStatus,
} from "./validators";

import { env } from "../../_generated/server";
import { recordAuditLog } from "../../lib/audit";
import { batchGetById } from "../../lib/db";
import { createAppError } from "../../lib/errors";
import { normalizeTrimmed, truncateChars } from "../../lib/text";
import { toIsoString, toNullableIsoString } from "../../lib/time";
import { getActiveUserOrThrow } from "../../users/model/profile";
import { hasOpenDisputeForOrder } from "./disputeChecks";
import {
  assertSettlementAccountingInvariants,
  MAX_NOTE_CHARS,
  validateOptionalNote,
} from "./validators";

const DEFAULT_WITHDRAWAL_COOLING_HOURS = 24;
const DEFAULT_WITHDRAWAL_MAX_DAILY_FEN = 500_000;
const DEFAULT_WITHDRAWAL_MIN_FEN = 30;
const DEFAULT_WITHDRAWAL_WEEKLY_LIMIT = 7;
const HOUR_MS = 60 * 60 * 1000;
const MAX_WITHDRAWAL_SETTLEMENT_SCAN = 200;
const ONE_DAY_MS = 24 * HOUR_MS;

export const MAX_SETTLEMENTS_PER_WITHDRAWAL = 30;
export const QUOTA_COUNTED_WITHDRAWAL_STATUSES = new Set<WithdrawalStatus>([
  "PAID",
  "PENDING",
  "PROCESSING",
  "WAIT_USER_CONFIRM",
]);
export const SEVEN_DAYS_MS = 7 * ONE_DAY_MS;
export const WITHDRAWAL_ARRIVAL_TEXT =
  "提交申请后预计 1 个工作日内审核并发起微信商家转账，在本页点击「确认收款」后实时到账微信零钱（0 手续费）";

export const formatYuanThreshold = (fen: number): string => {
  return fen % 100 === 0 ? String(fen / 100) : (fen / 100).toFixed(2);
};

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

export const hydrateWithdrawals = async (
  ctx: MutationCtx | QueryCtx,
  withdrawals: readonly Doc<"withdrawalRequests">[],
): Promise<Infer<typeof adminWithdrawalItemValidator>[]> => {
  if (withdrawals.length === 0) {
    return [];
  }

  const sittersById = await batchGetById(
    ctx.db,
    "users",
    withdrawals.map((withdrawal) => withdrawal.sitterId),
  );

  return withdrawals.map((withdrawal) => ({
    ...withdrawal,
    settlementCount: withdrawal.settlementIds.length,
    sitterName: sittersById.get(withdrawal.sitterId)?.name ?? "",
  }));
};

export const releaseWithdrawalSettlementsTx = async (
  ctx: MutationCtx,
  withdrawalId: Id<"withdrawalRequests">,
  now: number,
): Promise<void> => {
  for await (const settlement of ctx.db
    .query("settlementRecords")
    .withIndex("by_withdrawal_id", (q) => q.eq("withdrawalId", withdrawalId))) {
    if (settlement.status === "PROCESSING") {
      await ctx.db.patch("settlementRecords", settlement._id, {
        status: "ELIGIBLE",
        updatedAt: now,
        withdrawalId: null,
      });
    }
  }
};

export const formatWithdrawalRecordView = (
  withdrawal: Doc<"withdrawalRequests">,
): WithdrawalRecordView => {
  const channelOrderId = withdrawal.channelOrderId.trim();
  const note = withdrawal.note.trim();
  const outBillNo = (withdrawal.outBillNo ?? "").trim();
  const packageInfo = (withdrawal.packageInfo ?? "").trim();
  const processedAt = toNullableIsoString(withdrawal.processedAt);
  const transferFailReason = (withdrawal.transferFailReason ?? "").trim();
  const transferState = (withdrawal.transferState ?? "").trim();
  const appId = (env.WECHAT_APP_ID ?? "").trim();
  const mchId = (env.WECHAT_MCH_ID ?? "").trim();
  const claimParams =
    withdrawal.status === "WAIT_USER_CONFIRM" &&
    packageInfo.length > 0 &&
    appId.length > 0 &&
    mchId.length > 0
      ? {
          appId,
          mchId,
          packageInfo,
        }
      : undefined;

  return {
    amountFen: withdrawal.amountFen,
    channel: withdrawal.channel,
    ...(channelOrderId.length > 0 ? { channelOrderId } : {}),
    ...(claimParams !== undefined ? { claimParams } : {}),
    createdAt: toIsoString(withdrawal._creationTime),
    feeFen: withdrawal.feeFen,
    id: withdrawal._id,
    netAmountFen: withdrawal.netAmountFen,
    ...(note.length > 0 ? { note } : {}),
    ...(outBillNo.length > 0 ? { outBillNo } : {}),
    ...(processedAt !== null ? { processedAt } : {}),
    settlementIds: withdrawal.settlementIds,
    sitterId: withdrawal.sitterId,
    status: withdrawal.status,
    ...(transferFailReason.length > 0 ? { transferFailReason } : {}),
    ...(transferState.length > 0 ? { transferState } : {}),
  };
};

export const rejectWithdrawalTx = async (
  ctx: MutationCtx,
  params: {
    actor: string;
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

  const nextNote =
    trimmedNote.length > 0 ? trimmedNote : "审核未通过，金额已退回可提现余额";
  const patch = {
    note: nextNote,
    processedAt: params.now,
    reviewedBy: params.actor,
    status: "REJECTED" as const,
    updatedAt: params.now,
  };

  await ctx.db.patch("withdrawalRequests", withdrawal._id, patch);
  await releaseWithdrawalSettlementsTx(ctx, withdrawal._id, params.now);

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

export const requestWithdrawalTx = async (
  ctx: MutationCtx,
  params: {
    note?: string;
    now: number;
    sitterId: Id<"users">;
  },
): Promise<WithdrawalRecordView> => {
  const user = await getActiveUserOrThrow(ctx, params.sitterId);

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

    if (QUOTA_COUNTED_WITHDRAWAL_STATUSES.has(existing.status)) {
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
  let totalFen = 0;
  let scanned = 0;
  const selected: Doc<"settlementRecords">[] = [];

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
    scanned += 1;

    if (scanned > MAX_WITHDRAWAL_SETTLEMENT_SCAN) {
      break;
    }

    if (record.withdrawalId !== null) {
      continue;
    }

    if (await hasOpenDisputeForOrder(ctx, record.orderId)) {
      continue;
    }

    if (
      dailyWithdrawn + totalFen + record.sitterPayoutFen > limits.maxDailyFen &&
      selected.length > 0
    ) {
      break;
    }

    totalFen += record.sitterPayoutFen;
    selected.push(record);

    if (
      selected.length >= MAX_SETTLEMENTS_PER_WITHDRAWAL ||
      dailyWithdrawn + totalFen >= limits.maxDailyFen
    ) {
      break;
    }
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
      `可提现余额需满 ¥${formatYuanThreshold(limits.minFen)} 方可提现（当前可提 ¥${(totalFen / 100).toFixed(2)}）`,
    );
  }

  if (dailyWithdrawn + totalFen > limits.maxDailyFen) {
    throw createAppError(
      "CONFLICT",
      `超出单日提现上限 ¥${formatYuanThreshold(limits.maxDailyFen)}`,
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
      withdrawalId,
    });
  }

  const created = await ctx.db.get("withdrawalRequests", withdrawalId);

  if (created === null) {
    throw createAppError("INTERNAL_ERROR", "创建提现申请失败");
  }

  return formatWithdrawalRecordView(created);
};
