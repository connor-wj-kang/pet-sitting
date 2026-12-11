import type { Infer } from "convex/values";

import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

import { env } from "../_generated/server";
import { createAppError } from "../lib/errors";
import { sha256Hex } from "../lib/session";
import { charLength, truncateChars } from "../lib/text";
import { toIsoString, toNullableIsoString } from "../lib/time";
import {
  orderStatusValidator,
  paymentStatusValidator,
  refundStatusValidator,
  serviceCategoryValidator,
  taskStatusValidator,
} from "../lib/validators";
import { createFrozenSettlementTx } from "../marketplace/model";

const ACTIVE_REFUND_STATUSES = new Set<Doc<"refunds">["status"]>([
  "PROCESSING",
  "REQUESTED",
  "SUCCESS",
]);
const CANCELLABLE_SETTLEMENT_STATUSES = new Set<
  Doc<"settlementRecords">["status"]
>(["ELIGIBLE", "FAILED", "NOT_READY", "ON_HOLD"]);
const CLOSABLE_PAYMENT_STATUSES = new Set<Doc<"payments">["status"]>([
  "FAILED",
  "PREPARED",
  "PREPARING",
]);
const DEFAULT_PAYMENT_DESCRIPTION = "上门喂宠服务";
const DEFAULT_REFUND_REASON = "主人申请取消服务并退款";
const LATE_PAYMENT_REFUND_REASON = "支付成功但订单已关闭，需人工审核原路退款";
const MAX_DESCRIPTION_CHARS = 127;
const MAX_PAYMENT_ERROR_CHARS = 500;
const MAX_REFUND_REASON_CHARS = 80;
const OUT_TRADE_NO_SAFE_PATTERN = /^[0-9A-Za-z_-]+$/;
const REOPEN_BID_EXTENSION_MS = 30 * 60 * 1000;
const REOPEN_MIN_LEAD_TIME_MS = 60 * 60 * 1000;
const TRANSITIONABLE_PAYMENT_STATUSES = new Set<Doc<"payments">["status"]>([
  "CLOSED",
  "FAILED",
  "PREPARED",
  "PREPARING",
]);
const WECHAT_API_V3_KEY_BYTES = 32;
const WECHAT_OUT_TRADE_NO_PREFIX = "zoo_";
const WECHAT_OUT_TRADE_NO_MAX_DIRECT_ID_LEN = 28;
const WECHAT_OUT_TRADE_NO_HASH_PREFIX = "zp";
const WECHAT_OUT_TRADE_NO_HASH_HEX_LEN = 30;

export const paymentAttemptValidator = v.object({
  amountFen: v.number(),
  description: v.string(),
  expireAt: v.number(),
  orderId: v.id("orders"),
  outTradeNo: v.string(),
  payerOpenId: v.string(),
  paymentId: v.id("payments"),
  profitSharing: v.boolean(),
});

export const paymentParamsValidator = v.object({
  nonceStr: v.string(),
  package: v.string(),
  paySign: v.string(),
  signType: v.literal("RSA"),
  timeStamp: v.string(),
});

export const paymentChallengeValidator = v.object({
  orderId: v.id("orders"),
  outTradeNo: v.string(),
  params: paymentParamsValidator,
  paymentId: v.id("payments"),
});

export const paymentRefValidator = v.object({
  orderId: v.id("orders"),
  outTradeNo: v.string(),
  paymentId: v.id("payments"),
  status: paymentStatusValidator,
});

export const refundViewValidator = v.object({
  amountFen: v.number(),
  createdAt: v.string(),
  id: v.id("refunds"),
  orderId: v.id("orders"),
  outRefundNo: v.string(),
  paymentId: v.id("payments"),
  reason: v.string(),
  status: refundStatusValidator,
  succeededAt: v.optional(v.string()),
  totalFen: v.number(),
  wechatRefundId: v.optional(v.string()),
});

export const paymentSyncOrderViewValidator = v.object({
  id: v.id("tasks"),
  order: v.object({
    amountFen: v.number(),
    baseAmountFen: v.number(),
    completedAt: v.optional(v.string()),
    confirmedAt: v.optional(v.string()),
    createdAt: v.string(),
    feeFen: v.number(),
    id: v.id("orders"),
    outTradeNo: v.optional(v.string()),
    ownerFeeFen: v.number(),
    ownerId: v.id("users"),
    paidAt: v.optional(v.string()),
    paymentStatus: v.optional(paymentStatusValidator),
    serviceCategory: serviceCategoryValidator,
    sitterFeeFen: v.number(),
    status: orderStatusValidator,
    studentFen: v.number(),
    studentId: v.id("users"),
    taskId: v.id("tasks"),
  }),
  orderId: v.id("orders"),
  paymentId: v.id("payments"),
  paymentStatus: paymentStatusValidator,
  refund: v.optional(refundViewValidator),
  status: taskStatusValidator,
});

export const expiredPendingPaymentValidator = v.object({
  orderId: v.id("orders"),
  outTradeNo: v.string(),
  taskId: v.id("tasks"),
});

export const processingRefundCandidateValidator = v.object({
  amountFen: v.number(),
  outRefundNo: v.string(),
  outTradeNo: v.string(),
  reason: v.string(),
  refundId: v.id("refunds"),
  totalFen: v.number(),
});

export type ExpiredPendingPayment = Infer<
  typeof expiredPendingPaymentValidator
>;
export type PaymentAttempt = Infer<typeof paymentAttemptValidator>;
export type PaymentChallenge = Infer<typeof paymentChallengeValidator>;
export type PaymentParams = Infer<typeof paymentParamsValidator>;
export type PaymentRef = Infer<typeof paymentRefValidator>;
export type PaymentSyncOrderView = Infer<typeof paymentSyncOrderViewValidator>;
export type ProcessingRefundCandidate = Infer<
  typeof processingRefundCandidateValidator
>;
export type RefundView = Infer<typeof refundViewValidator>;

const nextVersion = (version: number | undefined): number => {
  return (version ?? 1) + 1;
};

const readTrimmedEnv = (value: string | undefined): string => {
  return (value ?? "").trim();
};

export const isWeChatPayEnvConfigured = (): boolean => {
  const appId = readTrimmedEnv(env.WECHAT_APP_ID);
  const mchId = readTrimmedEnv(env.WECHAT_MCH_ID);
  const serialNo = readTrimmedEnv(env.WECHAT_PAY_SERIAL_NO);
  const apiV3Key = env.WECHAT_PAY_API_V3_KEY ?? "";
  const privateKeyPem = readTrimmedEnv(env.WECHAT_PAY_PRIVATE_KEY_PEM);
  const platformPublicKeyPem = readTrimmedEnv(
    env.WECHAT_PAY_PLATFORM_PUBLIC_KEY_PEM,
  );
  const platformSerialNo = readTrimmedEnv(env.WECHAT_PAY_PLATFORM_SERIAL_NO);
  const siteUrl = readTrimmedEnv(env.CONVEX_SITE_URL).replace(/\/+$/, "");
  const paymentNotifyUrl =
    readTrimmedEnv(env.WECHAT_PAY_NOTIFY_URL) ||
    (siteUrl.length > 0 ? `${siteUrl}/v1/payments/wechat/notify` : "");
  const refundNotifyUrl =
    readTrimmedEnv(env.WECHAT_REFUND_NOTIFY_URL) ||
    (siteUrl.length > 0 ? `${siteUrl}/v1/refunds/wechat/notify` : "");

  return (
    appId.length > 0 &&
    mchId.length > 0 &&
    serialNo.length > 0 &&
    new TextEncoder().encode(apiV3Key).byteLength === WECHAT_API_V3_KEY_BYTES &&
    privateKeyPem.length > 0 &&
    platformPublicKeyPem.length > 0 &&
    platformSerialNo.length > 0 &&
    paymentNotifyUrl.length > 0 &&
    refundNotifyUrl.length > 0
  );
};

export const makeOutTradeNo = async (orderId: string): Promise<string> => {
  const trimmed = orderId.trim();

  if (
    trimmed.length > 0 &&
    trimmed.length <= WECHAT_OUT_TRADE_NO_MAX_DIRECT_ID_LEN &&
    OUT_TRADE_NO_SAFE_PATTERN.test(trimmed)
  ) {
    return `${WECHAT_OUT_TRADE_NO_PREFIX}${trimmed}`;
  }

  const digest = await sha256Hex(trimmed);

  return `${WECHAT_OUT_TRADE_NO_HASH_PREFIX}${digest.slice(0, WECHAT_OUT_TRADE_NO_HASH_HEX_LEN)}`;
};

export const extractPetNameFromTask = (task: Doc<"tasks">): string => {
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
        const trimmed = parsed.name.trim();

        if (trimmed.length > 0) {
          return trimmed;
        }
      }
    } catch {
      return raw;
    }
  }

  return raw;
};

export const formatPaymentDescription = (task: Doc<"tasks">): string => {
  const petName = extractPetNameFromTask(task);
  const raw =
    petName.length > 0
      ? `${DEFAULT_PAYMENT_DESCRIPTION}-${petName}`
      : DEFAULT_PAYMENT_DESCRIPTION;

  return truncateChars(raw, MAX_DESCRIPTION_CHARS);
};

export const formatRefundView = (refund: Doc<"refunds">): RefundView => {
  const succeededAt = toNullableIsoString(refund.succeededAt);
  const wechatRefundId = (refund.wechatRefundId ?? "").trim();

  return {
    amountFen: refund.amountFen,
    createdAt: toIsoString(refund._creationTime),
    id: refund._id,
    orderId: refund.orderId,
    outRefundNo: refund.outRefundNo,
    paymentId: refund.paymentId,
    reason: refund.reason,
    status: refund.status,
    ...(succeededAt !== null ? { succeededAt } : {}),
    totalFen: refund.totalFen,
    ...(wechatRefundId.length > 0 ? { wechatRefundId } : {}),
  };
};

const insertRefundWithOutRefundNo = async (
  ctx: MutationCtx,
  params: {
    amountFen: number;
    now: number;
    orderId: Id<"orders">;
    paymentId: Id<"payments">;
    reason: string;
    requestedBy: Id<"users">;
    totalFen: number;
  },
): Promise<Doc<"refunds">> => {
  const refundId = await ctx.db.insert("refunds", {
    amountFen: params.amountFen,
    lastError: "",
    orderId: params.orderId,
    outRefundNo: "",
    paymentId: params.paymentId,
    reason: params.reason,
    requestedBy: params.requestedBy,
    reviewedBy: "",
    status: "REQUESTED",
    succeededAt: null,
    totalFen: params.totalFen,
    updatedAt: params.now,
    wechatRefundId: "",
  });

  const inserted = await ctx.db.get("refunds", refundId);

  if (inserted === null) {
    throw createAppError("INTERNAL_ERROR", "创建退款记录失败");
  }

  const outRefundNo = `zooR_${refundId}`;

  await ctx.db.patch("refunds", refundId, { outRefundNo });

  return {
    ...inserted,
    outRefundNo,
  };
};

export const preparePaymentTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    orderId: string;
    ownerId: Id<"users">;
  },
): Promise<PaymentAttempt> => {
  const normalizedOrderId = ctx.db.normalizeId("orders", params.orderId.trim());

  if (normalizedOrderId === null) {
    throw createAppError("NOT_FOUND", "订单不存在");
  }

  const order = await ctx.db.get("orders", normalizedOrderId);

  if (order === null || order.ownerId !== params.ownerId) {
    throw createAppError("NOT_FOUND", "订单不存在");
  }

  const [task, owner] = await Promise.all([
    ctx.db.get("tasks", order.taskId),
    ctx.db.get("users", order.ownerId),
  ]);

  if (task === null || owner === null) {
    throw createAppError("NOT_FOUND", "订单不存在");
  }

  if (order.status !== "UNPAID") {
    throw createAppError("CONFLICT", "订单当前状态不能发起支付");
  }

  if (task.status !== "PENDING_PAYMENT") {
    throw createAppError("CONFLICT", "任务状态已变化，不能支付");
  }

  if (task.orderId !== order._id) {
    throw createAppError("CONFLICT", "该订单已不是任务当前成交订单");
  }

  if (order.amountFen <= 0) {
    throw createAppError("CONFLICT", "订单金额无效");
  }

  const expireAt = task.payDeadlineAt ?? null;

  if (expireAt === null || params.now >= expireAt) {
    throw createAppError("CONFLICT", "中选资格已超时，请重新选择");
  }

  const openId = owner.openId.trim();

  if (openId.length === 0 || openId.startsWith("dev:")) {
    throw createAppError("CONFLICT", "当前登录不是可支付的微信账号");
  }

  const existing = await ctx.db
    .query("payments")
    .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
    .first();

  let paymentId: Id<"payments">;
  let outTradeNo: string;

  if (existing !== null) {
    if (existing.status === "PAID" || existing.status === "PAID_LATE") {
      throw createAppError("CONFLICT", "订单已经支付");
    }

    paymentId = existing._id;
    outTradeNo =
      existing.outTradeNo.trim().length > 0
        ? existing.outTradeNo
        : await makeOutTradeNo(order._id);

    await ctx.db.patch("payments", existing._id, {
      lastError: "",
      outTradeNo,
      status: "PREPARING",
      updatedAt: params.now,
    });
  } else {
    outTradeNo = await makeOutTradeNo(order._id);
    paymentId = await ctx.db.insert("payments", {
      amountFen: order.amountFen,
      lastError: "",
      orderId: order._id,
      outTradeNo,
      paidAt: null,
      prepayId: "",
      status: "PREPARING",
      updatedAt: params.now,
      wechatTransactionId: "",
    });
  }

  return {
    amountFen: order.amountFen,
    description: formatPaymentDescription(task),
    expireAt,
    orderId: order._id,
    outTradeNo,
    payerOpenId: openId,
    paymentId,
    profitSharing: true,
  };
};

export const markPaymentPreparedTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    paymentId: Id<"payments">;
    prepayId: string;
  },
): Promise<boolean> => {
  const payment = await ctx.db.get("payments", params.paymentId);

  if (
    payment === null ||
    (payment.status !== "PREPARING" && payment.status !== "FAILED")
  ) {
    return false;
  }

  await ctx.db.patch("payments", payment._id, {
    lastError: "",
    prepayId: params.prepayId.trim(),
    status: "PREPARED",
    updatedAt: params.now,
  });

  return true;
};

export const markPaymentFailedTx = async (
  ctx: MutationCtx,
  params: {
    allowPrepared?: boolean;
    message: string;
    now: number;
    paymentId: Id<"payments">;
  },
): Promise<boolean> => {
  const payment = await ctx.db.get("payments", params.paymentId);

  if (payment === null) {
    return false;
  }

  const hasPrepayId = (payment.prepayId ?? "").trim().length > 0;
  const canFailPreparing = payment.status === "PREPARING" && !hasPrepayId;
  const canFailPrepared =
    params.allowPrepared === true &&
    (payment.status === "PREPARING" || payment.status === "PREPARED");

  if (!canFailPreparing && !canFailPrepared) {
    return false;
  }

  await ctx.db.patch("payments", payment._id, {
    lastError: truncateChars(params.message.trim(), MAX_PAYMENT_ERROR_CHARS),
    status: "FAILED",
    updatedAt: params.now,
  });

  return true;
};

export const getPaymentForOwnerQuery = async (
  ctx: QueryCtx,
  params: {
    orderId: string;
    ownerId: Id<"users">;
    paymentId: string;
  },
): Promise<PaymentRef> => {
  const normalizedOrderId = ctx.db.normalizeId("orders", params.orderId.trim());
  const normalizedPaymentId = ctx.db.normalizeId(
    "payments",
    params.paymentId.trim(),
  );

  if (normalizedOrderId === null || normalizedPaymentId === null) {
    throw createAppError("NOT_FOUND", "支付单不存在");
  }

  const [payment, order] = await Promise.all([
    ctx.db.get("payments", normalizedPaymentId),
    ctx.db.get("orders", normalizedOrderId),
  ]);

  if (
    payment === null ||
    order === null ||
    payment.orderId !== order._id ||
    order.ownerId !== params.ownerId
  ) {
    throw createAppError("NOT_FOUND", "支付单不存在");
  }

  return {
    orderId: order._id,
    outTradeNo: payment.outTradeNo,
    paymentId: payment._id,
    status: payment.status,
  };
};

export const applyPaymentNoticeTx = async (
  ctx: MutationCtx,
  params: {
    amountFen: number;
    now: number;
    outTradeNo: string;
    successAt: null | number;
    tradeState: string;
    transactionId: string;
  },
): Promise<{
  late: boolean;
  orderId: Id<"orders">;
  paymentId: Id<"payments">;
}> => {
  if (params.tradeState !== "SUCCESS") {
    throw createAppError("CONFLICT", "支付尚未成功");
  }

  const transactionId = params.transactionId.trim();

  if (transactionId.length === 0) {
    throw createAppError("VALIDATION_ERROR", "支付交易号不能为空");
  }

  const payment = await ctx.db
    .query("payments")
    .withIndex("by_out_trade_no", (q) =>
      q.eq("outTradeNo", params.outTradeNo.trim()),
    )
    .first();

  if (payment === null) {
    throw createAppError("NOT_FOUND", "支付单不存在");
  }

  const order = await ctx.db.get("orders", payment.orderId);

  if (order === null) {
    throw createAppError("NOT_FOUND", "支付单不存在");
  }

  const task = await ctx.db.get("tasks", order.taskId);

  if (task === null) {
    throw createAppError("NOT_FOUND", "支付单不存在");
  }

  if (
    payment.amountFen !== params.amountFen ||
    order.amountFen !== params.amountFen
  ) {
    throw createAppError("VALIDATION_ERROR", "支付金额与订单金额不一致");
  }

  if (
    (payment.status === "PAID" || payment.status === "PAID_LATE") &&
    payment.wechatTransactionId === transactionId
  ) {
    return {
      late: payment.status === "PAID_LATE",
      orderId: order._id,
      paymentId: payment._id,
    };
  }

  if (
    payment.wechatTransactionId.length > 0 &&
    payment.wechatTransactionId !== transactionId
  ) {
    throw createAppError("CONFLICT", "支付交易号冲突");
  }

  for await (const existingTx of ctx.db
    .query("payments")
    .withIndex("by_wechat_transaction_id", (q) =>
      q.eq("wechatTransactionId", transactionId),
    )) {
    if (existingTx._id !== payment._id) {
      throw createAppError("CONFLICT", "微信支付交易号已被使用");
    }
  }

  if (!TRANSITIONABLE_PAYMENT_STATUSES.has(payment.status)) {
    throw createAppError("CONFLICT", "支付单状态已变化");
  }

  const paidAt =
    params.successAt !== null && params.successAt > 0
      ? params.successAt
      : params.now;
  const deadline = task.payDeadlineAt ?? null;
  const late =
    order.status !== "UNPAID" ||
    task.status !== "PENDING_PAYMENT" ||
    task.orderId !== order._id ||
    deadline === null ||
    paidAt > deadline;

  if (!late) {
    await ctx.db.patch("orders", order._id, {
      paidAt,
      paymentKey: payment.outTradeNo,
      status: "PAID",
      version: nextVersion(order.version),
    });
    await ctx.db.patch("tasks", task._id, {
      status: "BOOKED",
      version: nextVersion(task.version),
    });
    await createFrozenSettlementTx(ctx, {
      now: params.now,
      orderId: order._id,
    });
  } else {
    if (order.status === "UNPAID" || order.status === "CANCELLED") {
      await ctx.db.patch("orders", order._id, {
        status: "REFUNDING",
        version: nextVersion(order.version),
      });
    }

    if (task.status === "PENDING_PAYMENT" && task.orderId === order._id) {
      await ctx.db.patch("tasks", task._id, {
        status: "REFUNDING",
        version: nextVersion(task.version),
      });
    }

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
      await insertRefundWithOutRefundNo(ctx, {
        amountFen: payment.amountFen,
        now: params.now,
        orderId: order._id,
        paymentId: payment._id,
        reason: LATE_PAYMENT_REFUND_REASON,
        requestedBy: order.ownerId,
        totalFen: payment.amountFen,
      });
    }
  }

  await ctx.db.patch("payments", payment._id, {
    lastError: "",
    paidAt,
    status: late ? "PAID_LATE" : "PAID",
    updatedAt: params.now,
    wechatTransactionId: transactionId,
  });

  return {
    late,
    orderId: order._id,
    paymentId: payment._id,
  };
};

export const requestRefundTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    orderId: string;
    ownerId: Id<"users">;
    reason?: string;
  },
): Promise<RefundView> => {
  const trimmedReason = (params.reason ?? "").trim() || DEFAULT_REFUND_REASON;

  if (charLength(trimmedReason) > MAX_REFUND_REASON_CHARS) {
    throw createAppError("VALIDATION_ERROR", "退款原因不能超过 80 字");
  }

  const normalizedOrderId = ctx.db.normalizeId("orders", params.orderId.trim());

  if (normalizedOrderId === null) {
    throw createAppError("NOT_FOUND", "订单不存在");
  }

  const order = await ctx.db.get("orders", normalizedOrderId);

  if (order === null) {
    throw createAppError("NOT_FOUND", "订单不存在");
  }

  const [task, payment] = await Promise.all([
    ctx.db.get("tasks", order.taskId),
    ctx.db
      .query("payments")
      .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
      .order("desc")
      .first(),
  ]);

  if (task === null) {
    throw createAppError("NOT_FOUND", "订单不存在");
  }

  if (order.ownerId !== params.ownerId) {
    throw createAppError("FORBIDDEN", "无权申请该订单退款");
  }

  if (order.status !== "PAID" || task.status !== "BOOKED") {
    throw createAppError("CONFLICT", "仅已支付且尚未开始服务的订单可申请退款");
  }

  if (task.startAt <= params.now) {
    throw createAppError("CONFLICT", "服务已开始，请通过客服处理退款");
  }

  if (payment === null || payment.status !== "PAID") {
    throw createAppError("CONFLICT", "未找到可退款的微信支付记录");
  }

  if (payment.amountFen !== order.amountFen) {
    throw createAppError("CONFLICT", "支付金额与订单金额不一致");
  }

  for await (const existing of ctx.db
    .query("refunds")
    .withIndex("by_order_id", (q) => q.eq("orderId", order._id))) {
    if (ACTIVE_REFUND_STATUSES.has(existing.status)) {
      return formatRefundView(existing);
    }
  }

  const created = await insertRefundWithOutRefundNo(ctx, {
    amountFen: order.amountFen,
    now: params.now,
    orderId: order._id,
    paymentId: payment._id,
    reason: trimmedReason,
    requestedBy: params.ownerId,
    totalFen: order.amountFen,
  });

  return formatRefundView(created);
};

export const applyRefundResultTx = async (
  ctx: MutationCtx,
  params: {
    amountFen: number;
    now: number;
    refundId: Id<"refunds">;
    status: string;
    successAt: null | number;
    wechatRefundId: string;
  },
): Promise<RefundView> => {
  const refund = await ctx.db.get("refunds", params.refundId);

  if (refund === null) {
    throw createAppError("NOT_FOUND", "退款申请不存在");
  }

  const [order, payment] = await Promise.all([
    ctx.db.get("orders", refund.orderId),
    ctx.db.get("payments", refund.paymentId),
  ]);

  if (order === null || payment === null) {
    throw createAppError("NOT_FOUND", "退款申请不存在");
  }

  if (params.amountFen <= 0 || params.amountFen !== refund.amountFen) {
    throw createAppError("VALIDATION_ERROR", "退款金额与申请金额不一致");
  }

  const normalizedStatus = params.status.trim().toUpperCase();

  if (refund.status === "SUCCESS") {
    return formatRefundView(refund);
  }

  if (refund.status !== "PROCESSING" && refund.status !== "FAILED") {
    throw createAppError("CONFLICT", "退款申请尚未进入处理阶段");
  }

  const task = await ctx.db.get("tasks", order.taskId);
  const isPaidLate = payment.status === "PAID_LATE";
  const wechatRefundId = params.wechatRefundId.trim();

  if (normalizedStatus === "SUCCESS") {
    const succeededAt =
      params.successAt !== null && params.successAt > 0
        ? params.successAt
        : params.now;
    const refundPatch = {
      lastError: "",
      status: "SUCCESS" as const,
      succeededAt,
      updatedAt: params.now,
      wechatRefundId,
    };

    await ctx.db.patch("refunds", refund._id, refundPatch);

    const canCloseOrder =
      order.status === "REFUNDING" || order.status === "PAID";

    if (canCloseOrder) {
      await ctx.db.patch("orders", order._id, {
        status: "REFUNDED",
        version: nextVersion(order.version),
      });
    } else if (!isPaidLate) {
      throw createAppError("CONFLICT", "订单状态已变化");
    }

    if (
      task !== null &&
      task.orderId === order._id &&
      (task.status === "REFUNDING" || task.status === "BOOKED")
    ) {
      await ctx.db.patch("tasks", task._id, {
        status: "CANCELLED",
        version: nextVersion(task.version),
      });
    }

    for await (const slot of ctx.db
      .query("studentSlots")
      .withIndex("by_order_id", (q) => q.eq("orderId", order._id))) {
      await ctx.db.delete("studentSlots", slot._id);
    }

    for await (const settlement of ctx.db
      .query("settlementRecords")
      .withIndex("by_order_id", (q) => q.eq("orderId", order._id))) {
      if (CANCELLABLE_SETTLEMENT_STATUSES.has(settlement.status)) {
        await ctx.db.patch("settlementRecords", settlement._id, {
          holdReason: "订单已退款关闭结算",
          status: "CANCELLED",
          updatedAt: params.now,
          version: nextVersion(settlement.version),
        });
      }
    }

    return formatRefundView({
      ...refund,
      ...refundPatch,
    });
  }

  if (normalizedStatus === "PROCESSING") {
    const refundPatch = {
      status: "PROCESSING" as const,
      updatedAt: params.now,
      wechatRefundId,
    };

    await ctx.db.patch("refunds", refund._id, refundPatch);

    return formatRefundView({
      ...refund,
      ...refundPatch,
    });
  }

  if (
    normalizedStatus === "CLOSED" ||
    normalizedStatus === "ABNORMAL" ||
    normalizedStatus === "FAILED"
  ) {
    const refundPatch = {
      lastError: truncateChars(params.status.trim(), MAX_PAYMENT_ERROR_CHARS),
      status: "FAILED" as const,
      updatedAt: params.now,
      wechatRefundId,
    };

    await ctx.db.patch("refunds", refund._id, refundPatch);

    if (!isPaidLate) {
      if (order.status === "REFUNDING") {
        await ctx.db.patch("orders", order._id, {
          status: "PAID",
          version: nextVersion(order.version),
        });
      }

      if (
        task !== null &&
        task.orderId === order._id &&
        task.status === "REFUNDING"
      ) {
        await ctx.db.patch("tasks", task._id, {
          status: "BOOKED",
          version: nextVersion(task.version),
        });
      }
    }

    return formatRefundView({
      ...refund,
      ...refundPatch,
    });
  }

  throw createAppError("VALIDATION_ERROR", "未知退款状态");
};

export const listExpiredPendingPaymentsQuery = async (
  ctx: QueryCtx,
  params: {
    limit: number;
    now: number;
  },
): Promise<ExpiredPendingPayment[]> => {
  const clampedLimit = Math.max(1, Math.min(params.limit, 100));
  const tasks = await ctx.db
    .query("tasks")
    .withIndex("by_status_and_pay_deadline_at", (q) =>
      q
        .eq("status", "PENDING_PAYMENT")
        .gte("payDeadlineAt", 0)
        .lte("payDeadlineAt", params.now),
    )
    .order("asc")
    .take(clampedLimit);

  const items: ExpiredPendingPayment[] = [];

  for (const task of tasks) {
    if (task.orderId === null) {
      continue;
    }

    const order = await ctx.db.get("orders", task.orderId);

    if (order === null || order.status !== "UNPAID") {
      continue;
    }

    const payment = await ctx.db
      .query("payments")
      .withIndex("by_order_id", (q) => q.eq("orderId", order._id))
      .order("desc")
      .first();

    items.push({
      orderId: order._id,
      outTradeNo: payment?.outTradeNo ?? "",
      taskId: task._id,
    });
  }

  return items;
};

export const expirePendingPaymentTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    orderId: Id<"orders">;
  },
): Promise<boolean> => {
  const order = await ctx.db.get("orders", params.orderId);

  if (order === null || order.status !== "UNPAID") {
    return false;
  }

  const task = await ctx.db.get("tasks", order.taskId);

  if (
    task === null ||
    task.status !== "PENDING_PAYMENT" ||
    task.orderId !== order._id
  ) {
    return false;
  }

  const payDeadline = task.payDeadlineAt ?? null;

  if (payDeadline === null || params.now < payDeadline) {
    return false;
  }

  await ctx.db.patch("orders", order._id, {
    autoConfirmAt: null,
    status: "CANCELLED",
    version: nextVersion(order.version),
  });

  for await (const payment of ctx.db
    .query("payments")
    .withIndex("by_order_id", (q) => q.eq("orderId", order._id))) {
    if (CLOSABLE_PAYMENT_STATUSES.has(payment.status)) {
      await ctx.db.patch("payments", payment._id, {
        status: "CLOSED",
        updatedAt: params.now,
      });
    }
  }

  for await (const slot of ctx.db
    .query("studentSlots")
    .withIndex("by_order_id", (q) => q.eq("orderId", order._id))) {
    await ctx.db.delete("studentSlots", slot._id);
  }

  for await (const visit of ctx.db
    .query("taskVisits")
    .withIndex("by_task_id_and_day_index", (q) => q.eq("taskId", task._id))) {
    if (visit.orderId === order._id) {
      await ctx.db.patch("taskVisits", visit._id, {
        orderId: null,
      });
    }
  }

  if (task.startAt > params.now + REOPEN_MIN_LEAD_TIME_MS) {
    await ctx.db.patch("tasks", task._id, {
      bidDeadlineAt: params.now + REOPEN_BID_EXTENSION_MS,
      orderId: null,
      payDeadlineAt: null,
      priceFen: 0,
      status: "BIDDING",
      version: nextVersion(task.version),
      winnerBidId: null,
    });

    for (const status of ["WON", "INVALIDATED"] as const) {
      for await (const bid of ctx.db
        .query("bids")
        .withIndex("by_task_id_and_status", (q) =>
          q.eq("taskId", task._id).eq("status", status),
        )) {
        await ctx.db.patch("bids", bid._id, {
          status: "ACTIVE",
          updatedAt: params.now,
        });
      }
    }
  } else {
    await ctx.db.patch("tasks", task._id, {
      orderId: null,
      payDeadlineAt: null,
      status: "EXPIRED",
      version: nextVersion(task.version),
      winnerBidId: null,
    });

    if (task.winnerBidId !== undefined && task.winnerBidId !== null) {
      const winnerBid = await ctx.db.get("bids", task.winnerBidId);

      if (winnerBid !== null && winnerBid.status === "WON") {
        await ctx.db.patch("bids", winnerBid._id, {
          status: "EXPIRED",
          updatedAt: params.now,
        });
      }
    }
  }

  return true;
};

export const listProcessingRefundsQuery = async (
  ctx: QueryCtx,
  params: {
    limit: number;
  },
): Promise<ProcessingRefundCandidate[]> => {
  const clampedLimit = Math.max(1, Math.min(params.limit, 100));
  const refunds = await ctx.db
    .query("refunds")
    .withIndex("by_status", (q) => q.eq("status", "PROCESSING"))
    .order("asc")
    .take(clampedLimit);

  const items: ProcessingRefundCandidate[] = [];

  for (const refund of refunds) {
    const payment = await ctx.db.get("payments", refund.paymentId);

    if (payment === null || payment.outTradeNo.trim().length === 0) {
      continue;
    }

    items.push({
      amountFen: refund.amountFen,
      outRefundNo: refund.outRefundNo,
      outTradeNo: payment.outTradeNo,
      reason: refund.reason,
      refundId: refund._id,
      totalFen: refund.totalFen,
    });
  }

  return items;
};

export const getPaymentOutTradeNoForOrderQuery = async (
  ctx: QueryCtx,
  orderId: Id<"orders">,
): Promise<null | string> => {
  const payment = await ctx.db
    .query("payments")
    .withIndex("by_order_id", (q) => q.eq("orderId", orderId))
    .order("desc")
    .first();

  if (payment === null || payment.outTradeNo.trim().length === 0) {
    return null;
  }

  return payment.outTradeNo;
};

export const getRefundByOutRefundNoQuery = async (
  ctx: QueryCtx,
  outRefundNo: string,
): Promise<Doc<"refunds"> | null> => {
  const trimmed = outRefundNo.trim();

  if (trimmed.length === 0) {
    return null;
  }

  return await ctx.db
    .query("refunds")
    .withIndex("by_out_refund_no", (q) => q.eq("outRefundNo", trimmed))
    .first();
};

export const buildPaymentSyncOrderViewQuery = async (
  ctx: QueryCtx,
  params: {
    orderId: Id<"orders">;
    ownerId: Id<"users">;
    paymentId: Id<"payments">;
  },
): Promise<PaymentSyncOrderView> => {
  const [order, payment, latestRefund] = await Promise.all([
    ctx.db.get("orders", params.orderId),
    ctx.db.get("payments", params.paymentId),
    ctx.db
      .query("refunds")
      .withIndex("by_order_id", (q) => q.eq("orderId", params.orderId))
      .order("desc")
      .first(),
  ]);

  if (
    order === null ||
    payment === null ||
    order.ownerId !== params.ownerId ||
    payment.orderId !== order._id
  ) {
    throw createAppError("NOT_FOUND", "订单不存在");
  }

  const task = await ctx.db.get("tasks", order.taskId);

  if (task === null) {
    throw createAppError("NOT_FOUND", "订单不存在");
  }

  const paidAt = toNullableIsoString(order.paidAt);
  const completedAt = toNullableIsoString(order.completedAt);
  const confirmedAt = toNullableIsoString(order.confirmedAt);

  return {
    id: task._id,
    order: {
      amountFen: order.amountFen,
      baseAmountFen: order.baseAmountFen,
      ...(completedAt !== null ? { completedAt } : {}),
      ...(confirmedAt !== null ? { confirmedAt } : {}),
      createdAt: toIsoString(order._creationTime),
      feeFen: order.feeFen,
      id: order._id,
      ...(payment.outTradeNo.length > 0
        ? { outTradeNo: payment.outTradeNo }
        : {}),
      ownerFeeFen: order.ownerFeeFen,
      ownerId: order.ownerId,
      ...(paidAt !== null ? { paidAt } : {}),
      paymentStatus: payment.status,
      serviceCategory: order.serviceCategory,
      sitterFeeFen: order.sitterFeeFen,
      status: order.status,
      studentFen: order.studentFen,
      studentId: order.studentId,
      taskId: order.taskId,
    },
    orderId: order._id,
    paymentId: payment._id,
    paymentStatus: payment.status,
    ...(latestRefund !== null
      ? { refund: formatRefundView(latestRefund) }
      : {}),
    status: task.status,
  };
};
