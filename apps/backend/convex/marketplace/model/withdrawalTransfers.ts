import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type {
  InFlightWithdrawalTransfer,
  SitterWithdrawalSyncRef,
  WithdrawalStatus,
  WithdrawalTransferAttempt,
} from "./validators";

import { recordAuditLog } from "../../lib/audit";
import { batchGetById, clampInt, getDocByRawIdOrThrow } from "../../lib/db";
import { createAppError } from "../../lib/errors";
import { normalizeTrimmed, truncateChars } from "../../lib/text";
import { getVerifiedIdentityRealNameForUser } from "../../verifications/model";
import { hasOpenDisputeForOrder } from "./disputes";
import { markOrderSettledTx } from "./settlements";
import {
  assertSettlementAccountingInvariants,
  validateOptionalNote,
} from "./validators";
import { releaseWithdrawalSettlementsTx } from "./withdrawalRequests";

const IN_FLIGHT_TRANSFER_STATES = new Set([
  "ACCEPTED",
  "CANCELING",
  "PROCESSING",
  "TRANSFERING",
]);
const MAX_TRANSFER_FAIL_REASON_CHARS = 300;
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

const validateWithdrawalSettlementsForPayout = async (
  ctx: MutationCtx,
  withdrawal: Doc<"withdrawalRequests">,
): Promise<Doc<"settlementRecords">[]> => {
  const settlementsById = await batchGetById(
    ctx.db,
    "settlementRecords",
    withdrawal.settlementIds,
  );
  const matched: Doc<"settlementRecords">[] = [];

  for (const settlement of settlementsById.values()) {
    if (settlement.withdrawalId !== withdrawal._id) {
      continue;
    }

    if (
      settlement.status !== "PROCESSING" ||
      settlement.sitterId !== withdrawal.sitterId
    ) {
      throw createAppError("CONFLICT", "关联结算单状态异常，无法通过提现");
    }

    assertSettlementAccountingInvariants(settlement);
    matched.push(settlement);
  }

  const openDisputeFlags = await Promise.all(
    matched.map(
      async (settlement) =>
        await hasOpenDisputeForOrder(ctx, settlement.orderId),
    ),
  );

  if (openDisputeFlags.some(Boolean)) {
    throw createAppError("CONFLICT", "关联订单存在未结案争议，无法放款");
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
    await markOrderSettledTx(ctx, settlement.orderId, settlement.taskId);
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

  if (normalizedState === "FAIL" || normalizedState === "CANCELLED") {
    const isCancelled = normalizedState === "CANCELLED";
    const failReason = formatTransferFailReason(
      params.failReason,
      isCancelled
        ? "转账已撤销或超过 24 小时未确认收款，金额已退回可提现余额"
        : "微信商家转账失败，金额已退回可提现余额",
    );
    const patch = {
      channelOrderId: resolvedChannelOrderId,
      packageInfo: "",
      processedAt: params.now,
      status: isCancelled ? ("CANCELLED" as const) : ("FAILED" as const),
      transferFailReason: failReason,
      transferState: normalizedState,
      updatedAt: params.now,
      wechatTransferBillNo: transferBillNo,
    };

    await ctx.db.patch("withdrawalRequests", withdrawal._id, patch);
    await releaseWithdrawalSettlementsTx(ctx, withdrawal._id, params.now);

    return {
      notifyEvent: isCancelled ? "WITHDRAWAL_CANCELLED" : "WITHDRAWAL_FAILED",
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
  const clampedLimit = clampInt(params.limit, {
    defaultValue: 50,
    max: 100,
    min: 1,
  });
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
  const withdrawal = await getDocByRawIdOrThrow(
    ctx,
    "withdrawalRequests",
    params.withdrawalId,
    "提现记录不存在",
  );

  if (withdrawal.sitterId !== params.sitterId) {
    throw createAppError("NOT_FOUND", "提现记录不存在");
  }

  return {
    outBillNo: (withdrawal.outBillNo ?? "").trim(),
    status: withdrawal.status,
    withdrawalId: withdrawal._id,
  };
};
