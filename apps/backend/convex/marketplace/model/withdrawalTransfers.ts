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
import { hasOpenDisputeForOrder } from "./disputeChecks";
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

const validateWithdrawalAmountConservation = (
  withdrawal: Doc<"withdrawalRequests">,
  settlementTotalFen: number,
): void => {
  const validAmounts =
    Number.isInteger(withdrawal.amountFen) &&
    withdrawal.amountFen > 0 &&
    Number.isInteger(withdrawal.feeFen) &&
    withdrawal.feeFen >= 0 &&
    Number.isInteger(withdrawal.netAmountFen) &&
    withdrawal.netAmountFen > 0 &&
    withdrawal.netAmountFen === withdrawal.amountFen - withdrawal.feeFen;

  if (!validAmounts || settlementTotalFen !== withdrawal.amountFen) {
    throw createAppError("CONFLICT", "提现金额与关联结算单金额守恒校验失败");
  }
};

const validateWithdrawalSettlementsForPayout = async (
  ctx: MutationCtx,
  withdrawal: Doc<"withdrawalRequests">,
): Promise<Doc<"settlementRecords">[]> => {
  if (withdrawal.settlementIds.length === 0) {
    throw createAppError("CONFLICT", "提现申请未关联有效结算单，无法通过提现");
  }

  const uniqueIds = new Set(withdrawal.settlementIds);

  if (uniqueIds.size !== withdrawal.settlementIds.length) {
    throw createAppError("CONFLICT", "关联结算单存在重复记录，无法通过提现");
  }

  const settlementsById = await batchGetById(
    ctx.db,
    "settlementRecords",
    withdrawal.settlementIds,
  );
  const matched: Doc<"settlementRecords">[] = [];
  let settlementTotalFen = 0;

  for (const settlementId of withdrawal.settlementIds) {
    const settlement = settlementsById.get(settlementId);

    if (
      settlement === undefined ||
      settlement.withdrawalId !== withdrawal._id ||
      settlement.status !== "PROCESSING" ||
      settlement.sitterId !== withdrawal.sitterId
    ) {
      throw createAppError("CONFLICT", "关联结算单状态异常，无法通过提现");
    }

    assertSettlementAccountingInvariants(settlement);
    settlementTotalFen += settlement.sitterPayoutFen;
    matched.push(settlement);
  }

  validateWithdrawalAmountConservation(withdrawal, settlementTotalFen);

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

const settleConfirmedWithdrawalSettlementsTx = async (
  ctx: MutationCtx,
  params: {
    channelOrderId: string;
    now: number;
    withdrawal: Doc<"withdrawalRequests">;
  },
): Promise<null | string> => {
  const { withdrawal } = params;
  const anomalies: string[] = [];

  if (withdrawal.settlementIds.length === 0) {
    anomalies.push("提现单缺少关联结算单");
  }

  const uniqueIds = [...new Set(withdrawal.settlementIds)];

  if (uniqueIds.length !== withdrawal.settlementIds.length) {
    anomalies.push("提现单包含重复结算单ID");
  }

  const settlementsById = await batchGetById(
    ctx.db,
    "settlementRecords",
    uniqueIds,
  );
  let matchedTotalFen = 0;

  for (const settlementId of uniqueIds) {
    const settlement = settlementsById.get(settlementId);

    if (settlement === undefined) {
      anomalies.push(`结算单缺失:${settlementId}`);
      continue;
    }

    if (
      settlement.withdrawalId !== withdrawal._id ||
      settlement.sitterId !== withdrawal.sitterId
    ) {
      anomalies.push(`结算单归属不匹配:${settlement._id}`);
      continue;
    }

    if (settlement.status === "SETTLED") {
      matchedTotalFen += settlement.sitterPayoutFen;
      continue;
    }

    if (settlement.status !== "PROCESSING") {
      anomalies.push(`结算单状态异常(${settlement.status}):${settlement._id}`);
      continue;
    }

    matchedTotalFen += settlement.sitterPayoutFen;

    if (await hasOpenDisputeForOrder(ctx, settlement.orderId)) {
      anomalies.push(`放款成功但订单存在未结案争议:${settlement.orderId}`);
    }

    await ctx.db.patch("settlementRecords", settlement._id, {
      channelOrderId: params.channelOrderId,
      settledAt: params.now,
      status: "SETTLED",
      updatedAt: params.now,
    });
    await markOrderSettledTx(ctx, settlement.orderId, settlement.taskId);
  }

  if (
    withdrawal.netAmountFen !== withdrawal.amountFen - withdrawal.feeFen ||
    matchedTotalFen !== withdrawal.amountFen
  ) {
    anomalies.push(
      `金额守恒异常(settlementSum=${String(matchedTotalFen)},amount=${String(withdrawal.amountFen)},fee=${String(withdrawal.feeFen)},net=${String(withdrawal.netAmountFen)})`,
    );
  }

  if (anomalies.length === 0) {
    return null;
  }

  const summary = truncateChars(
    anomalies.join("; "),
    MAX_TRANSFER_FAIL_REASON_CHARS,
  );

  console.error("withdrawal PAID settlement reconciliation anomaly:", {
    anomaly: summary,
    channelOrderId: params.channelOrderId,
    withdrawalId: withdrawal._id,
  });

  return summary;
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
    nextReconcileAt: 0,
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
    amountFen?: number;
    cancelAudit?: {
      actor: string;
      detail: string;
    };
    failReason?: string;
    notFoundGracePeriodMs?: number;
    now: number;
    openId?: string;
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

  const normalizedState = params.state.trim().toUpperCase();

  if (
    (normalizedState === "SUCCESS" && params.amountFen === undefined) ||
    (params.amountFen !== undefined &&
      params.amountFen !== withdrawal.netAmountFen)
  ) {
    throw createAppError("VALIDATION_ERROR", "微信转账金额与提现净额不一致");
  }

  if (params.openId !== undefined) {
    const sitter = await ctx.db.get("users", withdrawal.sitterId);
    const expectedOpenId = (sitter?.openId ?? "").trim();
    const incomingOpenId = params.openId.trim();

    if (
      incomingOpenId.length === 0 ||
      expectedOpenId.length === 0 ||
      incomingOpenId !== expectedOpenId
    ) {
      throw createAppError(
        "VALIDATION_ERROR",
        "微信转账收款人与提现宠护师不一致",
      );
    }
  }

  if (TERMINAL_WITHDRAWAL_STATUSES.has(withdrawal.status)) {
    if (
      withdrawal.status !== "PAID" &&
      (normalizedState === "SUCCESS" || normalizedState === "WAIT_USER_CONFIRM")
    ) {
      console.error(
        "withdrawal transfer conflict: received active/success WeChat state for non-PAID terminal withdrawal",
        {
          currentStatus: withdrawal.status,
          incomingState: normalizedState,
          outBillNo: withdrawal.outBillNo ?? params.outBillNo ?? "",
          transferBillNo: params.transferBillNo ?? "",
          withdrawalId: withdrawal._id,
        },
      );
      throw createAppError(
        "CONFLICT",
        `提现单已处于终态 ${withdrawal.status}，却收到微信 ${normalizedState} 状态，请立即人工核对防重复打款`,
      );
    }

    return {
      notifyEvent: null,
      withdrawal,
    };
  }

  const recordCancelAuditIfPresent = async (): Promise<void> => {
    if (params.cancelAudit !== undefined) {
      await recordAuditLog(ctx, {
        action: "WITHDRAWAL_CANCEL",
        actor: params.cancelAudit.actor,
        detail: params.cancelAudit.detail,
        resourceId: withdrawal._id,
        resourceType: "withdrawal",
      });
    }
  };

  const transferBillNo =
    normalizeTrimmed(params.transferBillNo) ||
    (withdrawal.wechatTransferBillNo ?? "").trim();
  const resolvedChannelOrderId =
    transferBillNo ||
    withdrawal.channelOrderId.trim() ||
    (withdrawal.outBillNo ?? "").trim();

  if (normalizedState === "SUCCESS") {
    const anomaly = await settleConfirmedWithdrawalSettlementsTx(ctx, {
      channelOrderId: resolvedChannelOrderId,
      now: params.now,
      withdrawal,
    });

    const patch = {
      channelOrderId: resolvedChannelOrderId,
      nextReconcileAt: undefined,
      packageInfo: "",
      processedAt: params.now,
      ...(anomaly !== null ? { reconciliationAnomaly: anomaly } : {}),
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
      ...(withdrawal.nextReconcileAt === undefined
        ? { nextReconcileAt: 0 }
        : {}),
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
      ...(withdrawal.nextReconcileAt === undefined
        ? { nextReconcileAt: 0 }
        : {}),
      status: "PROCESSING" as const,
      transferState: normalizedState,
      updatedAt: params.now,
      wechatTransferBillNo: transferBillNo,
    };

    await ctx.db.patch("withdrawalRequests", withdrawal._id, patch);
    await recordCancelAuditIfPresent();

    return {
      notifyEvent: null,
      withdrawal: {
        ...withdrawal,
        ...patch,
      },
    };
  }

  if (normalizedState === "FAIL" || normalizedState === "CANCELLED") {
    if (
      normalizedState === "FAIL" &&
      params.notFoundGracePeriodMs !== undefined &&
      (withdrawal.status !== "PROCESSING" ||
        params.now - withdrawal.updatedAt < params.notFoundGracePeriodMs)
    ) {
      return {
        notifyEvent: null,
        withdrawal,
      };
    }

    const isCancelled = normalizedState === "CANCELLED";
    const failReason = formatTransferFailReason(
      params.failReason,
      isCancelled
        ? "转账已撤销或超过 24 小时未确认收款，金额已退回可提现余额"
        : "微信商家转账失败，金额已退回可提现余额",
    );
    const patch = {
      channelOrderId: resolvedChannelOrderId,
      nextReconcileAt: undefined,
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
    await recordCancelAuditIfPresent();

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
  previousNote: string;
  previousTransferState: string;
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

  const previousNote = withdrawal.note;
  const previousTransferState = withdrawal.transferState ?? "";

  await ctx.db.patch("withdrawalRequests", withdrawal._id, {
    note: trimmedReason.length > 0 ? trimmedReason : withdrawal.note,
    transferState: "CANCELING",
    updatedAt: params.now,
  });

  return {
    outBillNo,
    previousNote,
    previousTransferState,
    withdrawalId: withdrawal._id,
  };
};

export const rollbackWithdrawalCancelRequestTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    previousNote: string;
    previousTransferState: string;
    withdrawalId: Id<"withdrawalRequests">;
  },
): Promise<boolean> => {
  const withdrawal = await ctx.db.get(
    "withdrawalRequests",
    params.withdrawalId,
  );

  if (
    withdrawal === null ||
    (withdrawal.status !== "WAIT_USER_CONFIRM" &&
      withdrawal.status !== "PROCESSING") ||
    withdrawal.transferState !== "CANCELING"
  ) {
    return false;
  }

  await ctx.db.patch("withdrawalRequests", withdrawal._id, {
    note: params.previousNote,
    transferState: params.previousTransferState,
    updatedAt: params.now,
  });

  return true;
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
    nextReconcileAt: undefined,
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
    now: number;
  },
): Promise<InFlightWithdrawalTransfer[]> => {
  const clampedLimit = clampInt(params.limit, {
    defaultValue: 50,
    max: 100,
    min: 1,
  });
  const maxScan = Math.max(clampedLimit * 4, 200);
  const results: InFlightWithdrawalTransfer[] = [];
  const seenIds = new Set<Id<"withdrawalRequests">>();

  const tryPush = (doc: Doc<"withdrawalRequests">): boolean => {
    if (seenIds.has(doc._id)) {
      return false;
    }

    if (doc.status !== "PROCESSING" && doc.status !== "WAIT_USER_CONFIRM") {
      return false;
    }

    const outBillNo = (doc.outBillNo ?? "").trim();

    if (outBillNo.length === 0) {
      return false;
    }

    seenIds.add(doc._id);
    results.push({
      amountFen: doc.netAmountFen,
      outBillNo,
      status: doc.status,
      withdrawalId: doc._id,
    });

    return true;
  };

  let scanned = 0;

  for await (const doc of ctx.db
    .query("withdrawalRequests")
    .withIndex("by_next_reconcile_at", (q) =>
      q.gte("nextReconcileAt", 0).lte("nextReconcileAt", params.now),
    )
    .order("asc")) {
    scanned += 1;
    tryPush(doc);

    if (results.length >= clampedLimit || scanned >= maxScan) {
      break;
    }
  }

  if (results.length < clampedLimit) {
    const remaining = clampedLimit - results.length;
    const collectLegacyForStatus = async (
      status: "PROCESSING" | "WAIT_USER_CONFIRM",
    ): Promise<Doc<"withdrawalRequests">[]> => {
      const legacyDocs: Doc<"withdrawalRequests">[] = [];
      let legacyScanned = 0;

      for await (const doc of ctx.db
        .query("withdrawalRequests")
        .withIndex("by_status", (q) => q.eq("status", status))
        .order("asc")) {
        legacyScanned += 1;

        if (
          doc.nextReconcileAt === undefined &&
          !seenIds.has(doc._id) &&
          (doc.outBillNo ?? "").trim().length > 0
        ) {
          legacyDocs.push(doc);
        }

        if (legacyDocs.length >= remaining || legacyScanned >= maxScan) {
          break;
        }
      }

      return legacyDocs;
    };

    const [legacyProcessing, legacyWaitConfirm] = await Promise.all([
      collectLegacyForStatus("PROCESSING"),
      collectLegacyForStatus("WAIT_USER_CONFIRM"),
    ]);
    const legacyCombined = [...legacyProcessing, ...legacyWaitConfirm].sort(
      (a, b) => a._creationTime - b._creationTime,
    );

    for (const doc of legacyCombined) {
      if (results.length >= clampedLimit) {
        break;
      }

      tryPush(doc);
    }
  }

  return results;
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
