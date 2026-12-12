import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type {
  PaymentAttempt,
  PaymentRef,
  PaymentSyncOrderView,
} from "./validators";

import { env } from "../../_generated/server";
import { createAppError } from "../../lib/errors";
import { sha256Hex } from "../../lib/session";
import { truncateChars } from "../../lib/text";
import { toIsoString, toNullableIsoString } from "../../lib/time";
import { createFrozenSettlementTx } from "../../marketplace/model";
import { formatRefundView, insertRefundWithOutRefundNo } from "./refunds";
import {
  ACTIVE_REFUND_STATUSES,
  CLOSABLE_PAYMENT_STATUSES,
  MAX_PAYMENT_ERROR_CHARS,
} from "./validators";

const DEFAULT_PAYMENT_DESCRIPTION = "上门喂宠服务";
const LATE_PAYMENT_REFUND_REASON = "支付成功但订单已关闭，需人工审核原路退款";
const MAX_DESCRIPTION_CHARS = 127;
const OUT_TRADE_NO_SAFE_PATTERN = /^[0-9A-Za-z_-]+$/;
const TRANSITIONABLE_PAYMENT_STATUSES = new Set<Doc<"payments">["status"]>([
  "CLOSED",
  "FAILED",
  "PREPARED",
  "PREPARING",
]);
const WECHAT_API_V3_KEY_BYTES = 32;
const WECHAT_OUT_TRADE_NO_HASH_HEX_LEN = 30;
const WECHAT_OUT_TRADE_NO_HASH_PREFIX = "zp";
const WECHAT_OUT_TRADE_NO_MAX_DIRECT_ID_LEN = 28;
const WECHAT_OUT_TRADE_NO_PREFIX = "zoo_";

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

export const closePaymentsForOrderTx = async (
  ctx: MutationCtx,
  orderId: Id<"orders">,
  now: number,
): Promise<null | string> => {
  let closedOutTradeNo: null | string = null;

  for await (const payment of ctx.db
    .query("payments")
    .withIndex("by_order_id", (q) => q.eq("orderId", orderId))) {
    if (CLOSABLE_PAYMENT_STATUSES.has(payment.status)) {
      await ctx.db.patch("payments", payment._id, {
        status: "CLOSED",
        updatedAt: now,
      });

      if (payment.outTradeNo.length > 0) {
        closedOutTradeNo = payment.outTradeNo;
      }
    }
  }

  return closedOutTradeNo;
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
    });
    await ctx.db.patch("tasks", task._id, {
      status: "BOOKED",
    });
    await createFrozenSettlementTx(ctx, {
      now: params.now,
      orderId: order._id,
    });
  } else {
    if (order.status === "UNPAID" || order.status === "CANCELLED") {
      await ctx.db.patch("orders", order._id, {
        status: "REFUNDING",
      });
    }

    if (task.status === "PENDING_PAYMENT" && task.orderId === order._id) {
      await ctx.db.patch("tasks", task._id, {
        status: "REFUNDING",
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
