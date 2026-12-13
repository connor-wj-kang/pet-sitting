import type { QueryStream } from "convex-helpers/server/stream";
import type { Infer } from "convex/values";

import { mergedStream, stream } from "convex-helpers/server/stream";

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type {
  adminWithdrawalItemValidator,
  EarningRecordView,
  InFlightWithdrawalTransfer,
  SettlementStatus,
  SitterWithdrawalSyncRef,
  StudentEarningsView,
  WithdrawalPolicyLimits,
  WithdrawalRecordView,
  WithdrawalStatus,
  WithdrawalTransferAttempt,
} from "./validators";

import { env } from "../../_generated/server";
import { recordAuditLog } from "../../lib/audit";
import { createAppError } from "../../lib/errors";
import { normalizeTrimmed, truncateChars } from "../../lib/text";
import { toIsoString, toNullableIsoString } from "../../lib/time";
import {
  ordersByStudentStatusAggregate,
  settlementsBySitterStatusAggregate,
} from "../../lib/triggers";
import schema from "../../schema";
import { getVerifiedIdentityRealNameForUser } from "../../verifications/model";
import { hasOpenDisputeForOrder } from "./disputes";
import {
  assertSettlementAccountingInvariants,
  MAX_NOTE_CHARS,
  validateOptionalNote,
} from "./validators";

const COOLING_SETTLEMENT_STATUSES = [
  "ELIGIBLE",
  "FAILED",
  "NOT_READY",
] as const satisfies readonly SettlementStatus[];
const DEFAULT_WITHDRAWAL_COOLING_HOURS = 24;
const DEFAULT_WITHDRAWAL_MAX_DAILY_FEN = 500_000;
const DEFAULT_WITHDRAWAL_MIN_FEN = 5000;
const DEFAULT_WITHDRAWAL_WEEKLY_LIMIT = 2;
const EARNING_PENDING_STATUSES = [
  "DISPUTED",
  "IN_SERVICE",
  "PAID",
  "PENDING_CONFIRM",
] as const satisfies readonly Doc<"orders">["status"][];
const EARNING_RECORD_STATUSES = [
  "COMPLETED",
  "DISPUTED",
  "IN_SERVICE",
  "PAID",
  "PENDING_CONFIRM",
  "SETTLED",
] as const satisfies readonly Doc<"orders">["status"][];
const HOUR_MS = 60 * 60 * 1000;
const IN_FLIGHT_TRANSFER_STATES = new Set([
  "ACCEPTED",
  "CANCELING",
  "PROCESSING",
  "TRANSFERING",
]);
const MAX_COOLING_SETTLEMENTS_SCAN = 200;
const MAX_EARNING_RECORDS = 100;
const MAX_ON_HOLD_SETTLEMENTS_SCAN = 100;
const MAX_RECENT_WITHDRAWALS_SCAN = 100;
const MAX_TRANSFER_FAIL_REASON_CHARS = 300;
const ONE_DAY_MS = 24 * HOUR_MS;
const QUOTA_COUNTED_WITHDRAWAL_STATUSES = new Set<WithdrawalStatus>([
  "PAID",
  "PENDING",
  "PROCESSING",
  "WAIT_USER_CONFIRM",
]);
const SEVEN_DAYS_MS = 7 * ONE_DAY_MS;
const TERMINAL_WITHDRAWAL_STATUSES = new Set<WithdrawalStatus>([
  "CANCELLED",
  "FAILED",
  "PAID",
  "REJECTED",
]);
const TRANSFER_USER_NAME_THRESHOLD_FEN = 200_000;
const WECHAT_TRANSFER_FAIL_REASON_LABELS: Record<string, string> = {
  MERCHANT_REJECT: "商家主动撤销转账，金额已退回可提现余额",
  NAME_MISMATCH: "微信实名与平台实名姓名不一致，请核对实名后重试",
  OVERDUE_CLOSE: "超过 24 小时未确认收款，资金已自动退回可提现余额",
  PAYEE_ACCOUNT_ABNORMAL: "收款微信账户异常，请检查微信零钱状态后重试",
  REALNAME_ACCOUNT_RECEIVED_QUOTA_EXCEEDED:
    "收款微信零钱收款额度已达上限，请次日或次月重试",
};
const WITHDRAWAL_ARRIVAL_TEXT =
  "审核通过后在微信内确认收款，实时到账零钱（0 手续费）";

export type WithdrawalTransferNotifyEvent =
  | "WITHDRAWAL_CANCELLED"
  | "WITHDRAWAL_FAILED"
  | "WITHDRAWAL_PAID"
  | "WITHDRAWAL_READY_TO_CLAIM";

const formatTransferFailReason = (
  rawReason: string | undefined,
  fallback: string,
): string => {
  const trimmed = normalizeTrimmed(rawReason);

  if (trimmed.length === 0) {
    return fallback;
  }

  const mapped = WECHAT_TRANSFER_FAIL_REASON_LABELS[trimmed.toUpperCase()];

  if (mapped !== undefined) {
    return mapped;
  }

  return truncateChars(trimmed, MAX_TRANSFER_FAIL_REASON_CHARS);
};

export const makeWithdrawalOutBillNo = (
  withdrawalId: Id<"withdrawalRequests">,
  now: number,
): string => {
  const cleanId = withdrawalId.replaceAll(/[^0-9A-Za-z]/g, "").slice(-21);
  const tsPart = String(Math.max(0, Math.trunc(now))).slice(-10);

  return `W${tsPart}${cleanId}`;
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

const validateWithdrawalSettlementsForPayout = async (
  ctx: MutationCtx,
  withdrawal: Doc<"withdrawalRequests">,
): Promise<Doc<"settlementRecords">[]> => {
  const uniqueSettlementIds = [...new Set(withdrawal.settlementIds)];
  const matched: Doc<"settlementRecords">[] = [];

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
      matched.push(settlement);
    }
  }

  return matched;
};

const settleWithdrawalSettlementsTx = async (
  ctx: MutationCtx,
  params: {
    channelOrderId: string;
    now: number;
    withdrawal: Doc<"withdrawalRequests">;
  },
): Promise<void> => {
  const settlements = await validateWithdrawalSettlementsForPayout(
    ctx,
    params.withdrawal,
  );

  for (const settlement of settlements) {
    await ctx.db.patch("settlementRecords", settlement._id, {
      channelOrderId: params.channelOrderId,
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
};

const releaseWithdrawalSettlementsTx = async (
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

export const startWithdrawalTransferTx = async (
  ctx: MutationCtx,
  params: {
    actor: string;
    note?: string;
    now: number;
    withdrawalId: Id<"withdrawalRequests">;
  },
): Promise<WithdrawalTransferAttempt> => {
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

  const sitter = await ctx.db.get("users", withdrawal.sitterId);

  if (!sitter) {
    throw createAppError("NOT_FOUND", "提现对应的宠护师账号不存在");
  }

  const openId = sitter.openId.trim();

  if (openId.length === 0 || openId.startsWith("dev:")) {
    throw createAppError(
      "CONFLICT",
      "该账号未使用真实微信登录，无法发起微信商家转账",
    );
  }

  await validateWithdrawalSettlementsForPayout(ctx, withdrawal);

  let userName: string | undefined;

  if (withdrawal.netAmountFen >= TRANSFER_USER_NAME_THRESHOLD_FEN) {
    const verifiedName = await getVerifiedIdentityRealNameForUser(
      ctx,
      withdrawal.sitterId,
    );

    if (verifiedName === null) {
      throw createAppError(
        "CONFLICT",
        "单笔提现满 2000 元须校验实名姓名，当前缺少已核验实名记录",
      );
    }

    userName = verifiedName;
  }

  const outBillNo =
    (withdrawal.outBillNo ?? "").trim() ||
    makeWithdrawalOutBillNo(withdrawal._id, params.now);
  const nextNote = trimmedNote.length > 0 ? trimmedNote : withdrawal.note;

  await ctx.db.patch("withdrawalRequests", withdrawal._id, {
    note: nextNote,
    outBillNo,
    reviewedBy: params.actor,
    status: "PROCESSING",
    transferFailReason: "",
    transferState: "ACCEPTED",
    updatedAt: params.now,
  });

  await recordAuditLog(ctx, {
    action: "WITHDRAWAL_APPROVE",
    actor: params.actor,
    detail: nextNote || `已发起微信商家转账（单号 ${outBillNo}）`,
    resourceId: withdrawal._id,
    resourceType: "withdrawal",
  });

  return {
    amountFen: withdrawal.netAmountFen,
    openId,
    outBillNo,
    remark: `喂宠到家服务报酬结算(${String(withdrawal.settlementIds.length)}单)`,
    ...(userName !== undefined ? { userName } : {}),
    withdrawalId: withdrawal._id,
  };
};

export const applyWithdrawalTransferResultTx = async (
  ctx: MutationCtx,
  params: {
    failReason?: string;
    now: number;
    outBillNo?: string;
    packageInfo?: string;
    state: string;
    transferBillNo?: string;
    withdrawalId?: Id<"withdrawalRequests">;
  },
): Promise<{
  notifyEvent: null | WithdrawalTransferNotifyEvent;
  withdrawal: Doc<"withdrawalRequests">;
}> => {
  let withdrawal: Doc<"withdrawalRequests"> | null = null;

  if (params.withdrawalId !== undefined) {
    withdrawal = await ctx.db.get("withdrawalRequests", params.withdrawalId);
  } else {
    const trimmedOutBillNo = normalizeTrimmed(params.outBillNo);

    if (trimmedOutBillNo.length > 0) {
      withdrawal = await ctx.db
        .query("withdrawalRequests")
        .withIndex("by_out_bill_no", (q) => q.eq("outBillNo", trimmedOutBillNo))
        .first();
    }
  }

  if (withdrawal === null) {
    throw createAppError("NOT_FOUND", "提现申请不存在");
  }

  if (TERMINAL_WITHDRAWAL_STATUSES.has(withdrawal.status)) {
    return {
      notifyEvent: null,
      withdrawal,
    };
  }

  const normalizedState = params.state.trim().toUpperCase();
  const transferBillNo =
    normalizeTrimmed(params.transferBillNo) ||
    (withdrawal.wechatTransferBillNo ?? "").trim();
  const resolvedChannelOrderId =
    transferBillNo ||
    withdrawal.channelOrderId.trim() ||
    (withdrawal.outBillNo ?? "").trim();

  if (normalizedState === "SUCCESS") {
    await settleWithdrawalSettlementsTx(ctx, {
      channelOrderId: resolvedChannelOrderId,
      now: params.now,
      withdrawal,
    });

    const patch = {
      channelOrderId: resolvedChannelOrderId,
      packageInfo: "",
      processedAt: params.now,
      status: "PAID" as const,
      transferFailReason: "",
      transferState: "SUCCESS",
      updatedAt: params.now,
      wechatTransferBillNo: transferBillNo,
    };

    await ctx.db.patch("withdrawalRequests", withdrawal._id, patch);

    return {
      notifyEvent: "WITHDRAWAL_PAID",
      withdrawal: {
        ...withdrawal,
        ...patch,
      },
    };
  }

  if (normalizedState === "WAIT_USER_CONFIRM") {
    const wasAlreadyWaitConfirm = withdrawal.status === "WAIT_USER_CONFIRM";
    const nextPackageInfo =
      normalizeTrimmed(params.packageInfo) ||
      (withdrawal.packageInfo ?? "").trim();
    const patch = {
      channelOrderId: resolvedChannelOrderId,
      packageInfo: nextPackageInfo,
      status: "WAIT_USER_CONFIRM" as const,
      transferFailReason: "",
      transferState: "WAIT_USER_CONFIRM",
      updatedAt: params.now,
      wechatTransferBillNo: transferBillNo,
    };

    await ctx.db.patch("withdrawalRequests", withdrawal._id, patch);

    return {
      notifyEvent: wasAlreadyWaitConfirm ? null : "WITHDRAWAL_READY_TO_CLAIM",
      withdrawal: {
        ...withdrawal,
        ...patch,
      },
    };
  }

  if (IN_FLIGHT_TRANSFER_STATES.has(normalizedState)) {
    const patch = {
      channelOrderId: resolvedChannelOrderId,
      status: "PROCESSING" as const,
      transferState: normalizedState,
      updatedAt: params.now,
      wechatTransferBillNo: transferBillNo,
    };

    await ctx.db.patch("withdrawalRequests", withdrawal._id, patch);

    return {
      notifyEvent: null,
      withdrawal: {
        ...withdrawal,
        ...patch,
      },
    };
  }

  if (normalizedState === "FAIL") {
    const failReason = formatTransferFailReason(
      params.failReason,
      "微信商家转账失败，金额已退回可提现余额",
    );
    const patch = {
      channelOrderId: resolvedChannelOrderId,
      packageInfo: "",
      processedAt: params.now,
      status: "FAILED" as const,
      transferFailReason: failReason,
      transferState: "FAIL",
      updatedAt: params.now,
      wechatTransferBillNo: transferBillNo,
    };

    await ctx.db.patch("withdrawalRequests", withdrawal._id, patch);
    await releaseWithdrawalSettlementsTx(ctx, withdrawal._id, params.now);

    return {
      notifyEvent: "WITHDRAWAL_FAILED",
      withdrawal: {
        ...withdrawal,
        ...patch,
      },
    };
  }

  if (normalizedState === "CANCELLED") {
    const failReason = formatTransferFailReason(
      params.failReason,
      "转账已撤销或超过 24 小时未确认收款，金额已退回可提现余额",
    );
    const patch = {
      channelOrderId: resolvedChannelOrderId,
      packageInfo: "",
      processedAt: params.now,
      status: "CANCELLED" as const,
      transferFailReason: failReason,
      transferState: "CANCELLED",
      updatedAt: params.now,
      wechatTransferBillNo: transferBillNo,
    };

    await ctx.db.patch("withdrawalRequests", withdrawal._id, patch);
    await releaseWithdrawalSettlementsTx(ctx, withdrawal._id, params.now);

    return {
      notifyEvent: "WITHDRAWAL_CANCELLED",
      withdrawal: {
        ...withdrawal,
        ...patch,
      },
    };
  }

  throw createAppError("VALIDATION_ERROR", `未知微信转账状态：${params.state}`);
};

export const markWithdrawalCancelRequestedTx = async (
  ctx: MutationCtx,
  params: {
    actor: string;
    now: number;
    reason?: string;
    withdrawalId: Id<"withdrawalRequests">;
  },
): Promise<{
  outBillNo: string;
  withdrawalId: Id<"withdrawalRequests">;
}> => {
  const trimmedReason = validateOptionalNote(params.reason);
  const withdrawal = await ctx.db.get(
    "withdrawalRequests",
    params.withdrawalId,
  );

  if (!withdrawal) {
    throw createAppError("NOT_FOUND", "提现申请不存在");
  }

  if (
    withdrawal.status !== "WAIT_USER_CONFIRM" &&
    withdrawal.status !== "PROCESSING"
  ) {
    throw createAppError(
      "CONFLICT",
      `当前状态不可撤销转账：${withdrawal.status}`,
    );
  }

  const outBillNo = (withdrawal.outBillNo ?? "").trim();

  if (outBillNo.length === 0) {
    throw createAppError("CONFLICT", "缺少商户转账单号，无法撤销");
  }

  await ctx.db.patch("withdrawalRequests", withdrawal._id, {
    note: trimmedReason.length > 0 ? trimmedReason : withdrawal.note,
    transferState: "CANCELING",
    updatedAt: params.now,
  });

  await recordAuditLog(ctx, {
    action: "WITHDRAWAL_CANCEL",
    actor: params.actor,
    detail: trimmedReason || `撤销微信商家转账（单号 ${outBillNo}）`,
    resourceId: withdrawal._id,
    resourceType: "withdrawal",
  });

  return {
    outBillNo,
    withdrawalId: withdrawal._id,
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

export const approveWithdrawalInTestModeTx = async (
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

  const outBillNo =
    (withdrawal.outBillNo ?? "").trim() ||
    makeWithdrawalOutBillNo(withdrawal._id, params.now);
  const resolvedChannelOrderId = `wx_transfer_test_${outBillNo}`;
  const nextNote = trimmedNote.length > 0 ? trimmedNote : withdrawal.note;

  await settleWithdrawalSettlementsTx(ctx, {
    channelOrderId: resolvedChannelOrderId,
    now: params.now,
    withdrawal,
  });

  const patch = {
    channelOrderId: resolvedChannelOrderId,
    note: nextNote,
    outBillNo,
    packageInfo: "",
    processedAt: params.now,
    reviewedBy: params.actor,
    status: "PAID" as const,
    transferFailReason: "",
    transferState: "SUCCESS",
    updatedAt: params.now,
    wechatTransferBillNo: resolvedChannelOrderId,
  };

  await ctx.db.patch("withdrawalRequests", withdrawal._id, patch);

  await recordAuditLog(ctx, {
    action: "WITHDRAWAL_APPROVE",
    actor: params.actor,
    detail: nextNote || `测试模式通过提现打款（单号 ${outBillNo}）`,
    resourceId: withdrawal._id,
    resourceType: "withdrawal",
  });

  return {
    ...withdrawal,
    ...patch,
  };
};

export const listInFlightWithdrawalTransfersQuery = async (
  ctx: QueryCtx,
  params: {
    limit: number;
  },
): Promise<InFlightWithdrawalTransfer[]> => {
  const clampedLimit = Math.max(1, Math.min(params.limit, 100));
  const [processingDocs, waitConfirmDocs] = await Promise.all([
    ctx.db
      .query("withdrawalRequests")
      .withIndex("by_status", (q) => q.eq("status", "PROCESSING"))
      .order("asc")
      .take(clampedLimit),
    ctx.db
      .query("withdrawalRequests")
      .withIndex("by_status", (q) => q.eq("status", "WAIT_USER_CONFIRM"))
      .order("asc")
      .take(clampedLimit),
  ]);

  const candidates: InFlightWithdrawalTransfer[] = [];

  for (const doc of [...processingDocs, ...waitConfirmDocs]) {
    if (candidates.length >= clampedLimit) {
      break;
    }

    const outBillNo = (doc.outBillNo ?? "").trim();

    if (outBillNo.length === 0) {
      continue;
    }

    candidates.push({
      amountFen: doc.netAmountFen,
      outBillNo,
      status: doc.status,
      withdrawalId: doc._id,
    });
  }

  return candidates;
};

export const getWithdrawalForSitterSyncQuery = async (
  ctx: QueryCtx,
  params: {
    sitterId: Id<"users">;
    withdrawalId: string;
  },
): Promise<SitterWithdrawalSyncRef> => {
  const normalizedId = ctx.db.normalizeId(
    "withdrawalRequests",
    params.withdrawalId.trim(),
  );

  if (normalizedId === null) {
    throw createAppError("NOT_FOUND", "提现记录不存在");
  }

  const withdrawal = await ctx.db.get("withdrawalRequests", normalizedId);

  if (withdrawal === null || withdrawal.sitterId !== params.sitterId) {
    throw createAppError("NOT_FOUND", "提现记录不存在");
  }

  return {
    outBillNo: (withdrawal.outBillNo ?? "").trim(),
    status: withdrawal.status,
    withdrawalId: withdrawal._id,
  };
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
  const db = stream(ctx.db, schema);
  const recentOrdersStream = mergedStream(
    EARNING_RECORD_STATUSES.map((status) =>
      db
        .query("orders")
        .withIndex("by_student_id_and_status", (q) =>
          q.eq("studentId", params.studentId).eq("status", status),
        )
        .order("desc"),
    ),
    ["_creationTime"],
  );

  const coolingCutoff = Math.max(0, params.now - limits.coolingMs);

  const [
    pendingSums,
    completedOrderCount,
    completedOrderFen,
    settledOrderCount,
    settledOrderFen,
    processingSettlementFen,
    settledSettlementFen,
    onHoldSettlements,
    coolingBatches,
    recentOrders,
    withdrawalDocs,
  ] = await Promise.all([
    Promise.all(
      EARNING_PENDING_STATUSES.map(
        async (status) =>
          await ordersByStudentStatusAggregate.sum(ctx, {
            namespace: `${params.studentId}:${status}`,
          }),
      ),
    ),
    ordersByStudentStatusAggregate.count(ctx, {
      namespace: `${params.studentId}:COMPLETED`,
    }),
    ordersByStudentStatusAggregate.sum(ctx, {
      namespace: `${params.studentId}:COMPLETED`,
    }),
    ordersByStudentStatusAggregate.count(ctx, {
      namespace: `${params.studentId}:SETTLED`,
    }),
    ordersByStudentStatusAggregate.sum(ctx, {
      namespace: `${params.studentId}:SETTLED`,
    }),
    settlementsBySitterStatusAggregate.sum(ctx, {
      namespace: `${params.studentId}:PROCESSING`,
    }),
    settlementsBySitterStatusAggregate.sum(ctx, {
      namespace: `${params.studentId}:SETTLED`,
    }),
    ctx.db
      .query("settlementRecords")
      .withIndex("by_sitter_id_and_status_and_eligible_at", (q) =>
        q.eq("sitterId", params.studentId).eq("status", "ON_HOLD"),
      )
      .take(MAX_ON_HOLD_SETTLEMENTS_SCAN),
    limits.coolingMs > 0
      ? Promise.all(
          COOLING_SETTLEMENT_STATUSES.map(
            async (status) =>
              await ctx.db
                .query("settlementRecords")
                .withIndex("by_sitter_id_and_status_and_eligible_at", (q) =>
                  q
                    .eq("sitterId", params.studentId)
                    .eq("status", status)
                    .gt("eligibleAt", coolingCutoff),
                )
                .take(MAX_COOLING_SETTLEMENTS_SCAN),
          ),
        )
      : Promise.resolve([] as Doc<"settlementRecords">[][]),
    recentOrdersStream.take(MAX_EARNING_RECORDS),
    ctx.db
      .query("withdrawalRequests")
      .withIndex("by_sitter_id", (q) => q.eq("sitterId", params.studentId))
      .order("desc")
      .take(MAX_RECENT_WITHDRAWALS_SCAN),
  ]);

  const onHoldOrders = await Promise.all(
    onHoldSettlements.map(
      async (settlement) => await ctx.db.get("orders", settlement.orderId),
    ),
  );
  let completedOnHoldFen = 0;

  for (const order of onHoldOrders) {
    if (order !== null && order.status === "COMPLETED") {
      completedOnHoldFen += order.studentFen;
    }
  }

  let coolingFen = 0;

  for (const batch of coolingBatches) {
    for (const settlement of batch) {
      if (
        settlement.withdrawalId === null &&
        settlement.eligibleAt !== null &&
        params.now < settlement.eligibleAt + limits.coolingMs
      ) {
        coolingFen += settlement.sitterPayoutFen;
      }
    }
  }

  const pendingOrderFen = pendingSums.reduce((acc, value) => acc + value, 0);
  const completedOrders = completedOrderCount + settledOrderCount;
  const totalFen = pendingOrderFen + completedOrderFen + settledOrderFen;
  const pendingFen = pendingOrderFen + completedOnHoldFen;
  const withdrawingFen = processingSettlementFen;
  const settledCompletedFen = Math.max(
    0,
    settledSettlementFen - settledOrderFen,
  );
  const withdrawnFen = settledOrderFen + settledCompletedFen;
  const availableFen = Math.max(
    0,
    completedOrderFen -
      completedOnHoldFen -
      withdrawingFen -
      settledCompletedFen -
      coolingFen,
  );

  const records: EarningRecordView[] = await Promise.all(
    recentOrders.map(async (order): Promise<EarningRecordView> => {
      const task = await ctx.db.get("tasks", order.taskId);
      const completedAt = toNullableIsoString(order.completedAt);

      return {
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
      };
    }),
  );

  const weekAgo = params.now - SEVEN_DAYS_MS;
  let weeklyUsed = 0;
  const recentWithdrawals: WithdrawalRecordView[] = [];

  for (const withdrawal of withdrawalDocs) {
    if (recentWithdrawals.length < 20) {
      recentWithdrawals.push(formatWithdrawalRecordView(withdrawal));
    }

    if (
      withdrawal._creationTime >= weekAgo &&
      QUOTA_COUNTED_WITHDRAWAL_STATUSES.has(withdrawal.status)
    ) {
      weeklyUsed += 1;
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
      scheduleText: `验收后 ${String(Math.max(limits.coolingHours, 24))} 小时冷静期自动解冻 · 满 ¥${String(Math.floor(limits.minFen / 100))} 即可申请提现（每周限 ${String(limits.weeklyLimit)} 次），审核通过后在微信内确认收款实时到账`,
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
      withdrawalId,
    });
  }

  const created = await ctx.db.get("withdrawalRequests", withdrawalId);

  if (created === null) {
    throw createAppError("INTERNAL_ERROR", "创建提现申请失败");
  }

  return formatWithdrawalRecordView(created);
};
