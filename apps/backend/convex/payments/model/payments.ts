import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { PaymentAttempt, PaymentRef } from "./validators";

import { sha256Hex } from "../../lib/crypto";
import { getDocByRawIdOrThrow } from "../../lib/db";
import { createAppError } from "../../lib/errors";
import { truncateChars } from "../../lib/text";
import { createFrozenSettlementTx } from "../../marketplace/model/settlements";
import {
  extractPetName,
  releaseStudentSlotsTx,
} from "../../orders/model/constants";
import { getActiveUserOrThrow } from "../../users/model/profile";
import { hasActiveRefundTx, insertRefundWithOutRefundNo } from "./refunds";
import {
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
const WECHAT_OUT_TRADE_NO_HASH_HEX_LEN = 30;
const WECHAT_OUT_TRADE_NO_HASH_PREFIX = "zp";
const WECHAT_OUT_TRADE_NO_MAX_DIRECT_ID_LEN = 28;
const WECHAT_OUT_TRADE_NO_PREFIX = "zoo_";

export const makeOutTradeNo = async (
  orderId: string,
  attempt?: number,
): Promise<string> => {
  const trimmed = orderId.trim();
  const suffix =
    attempt !== undefined && Number.isInteger(attempt) && attempt > 1
      ? `_${String(attempt)}`
      : "";
  const candidate = `${trimmed}${suffix}`;

  if (
    trimmed.length > 0 &&
    candidate.length <= WECHAT_OUT_TRADE_NO_MAX_DIRECT_ID_LEN &&
    OUT_TRADE_NO_SAFE_PATTERN.test(candidate)
  ) {
    return `${WECHAT_OUT_TRADE_NO_PREFIX}${candidate}`;
  }

  const digest = await sha256Hex(candidate);

  return `${WECHAT_OUT_TRADE_NO_HASH_PREFIX}${digest.slice(0, WECHAT_OUT_TRADE_NO_HASH_HEX_LEN)}`;
};

export const formatPaymentDescription = (task: Doc<"tasks">): string => {
  const petName = extractPetName(task);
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
  const owner = await getActiveUserOrThrow(ctx, params.ownerId);
  const order = await getDocByRawIdOrThrow(
    ctx,
    "orders",
    params.orderId,
    "订单不存在",
  );

  if (order.ownerId !== params.ownerId) {
    throw createAppError("NOT_FOUND", "订单不存在");
  }

  const task = await ctx.db.get("tasks", order.taskId);

  if (task === null) {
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
    const isRetryAfterClosedOrFailed =
      existing.status === "CLOSED" || existing.status === "FAILED";

    if (isRetryAfterClosedOrFailed) {
      let nextAttempt = (existing.attemptCount ?? 1) + 1;
      outTradeNo = await makeOutTradeNo(order._id, nextAttempt);

      if (outTradeNo === existing.outTradeNo) {
        nextAttempt += 1;
        outTradeNo = await makeOutTradeNo(order._id, nextAttempt);
      }

      await ctx.db.patch("payments", existing._id, {
        attemptCount: nextAttempt,
        lastError: "",
        nextReconcileAt: undefined,
        outTradeNo,
        prepayId: undefined,
        status: "PREPARING",
        updatedAt: params.now,
      });
    } else {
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
    }
  } else {
    outTradeNo = await makeOutTradeNo(order._id);
    paymentId = await ctx.db.insert("payments", {
      amountFen: order.amountFen,
      attemptCount: 1,
      lastError: "",
      orderId: order._id,
      outTradeNo,
      paidAt: null,
      status: "PREPARING",
      updatedAt: params.now,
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
  const [payment, order] = await Promise.all([
    getDocByRawIdOrThrow(ctx, "payments", params.paymentId, "支付单不存在"),
    getDocByRawIdOrThrow(ctx, "orders", params.orderId, "支付单不存在"),
  ]);

  if (payment.orderId !== order._id || order.ownerId !== params.ownerId) {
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
  alreadyPaid: boolean;
  late: boolean;
  order: Doc<"orders">;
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

  const existingTransactionId = (payment.wechatTransactionId ?? "").trim();

  if (
    (payment.status === "PAID" || payment.status === "PAID_LATE") &&
    existingTransactionId === transactionId
  ) {
    return {
      alreadyPaid: true,
      late: payment.status === "PAID_LATE",
      order,
      orderId: order._id,
      paymentId: payment._id,
    };
  }

  if (
    existingTransactionId.length > 0 &&
    existingTransactionId !== transactionId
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

  let nextOrder = order;

  if (!late) {
    const orderPatch = {
      paidAt,
      paymentKey: payment.outTradeNo,
      status: "PAID" as const,
    };

    await ctx.db.patch("orders", order._id, orderPatch);
    nextOrder = {
      ...order,
      ...orderPatch,
    };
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
      nextOrder = {
        ...order,
        status: "REFUNDING",
      };
    }

    if (task.status === "PENDING_PAYMENT" && task.orderId === order._id) {
      await ctx.db.patch("tasks", task._id, {
        status: "REFUNDING",
      });
    }

    await releaseStudentSlotsTx(ctx, order._id);

    if (!(await hasActiveRefundTx(ctx, order._id))) {
      await insertRefundWithOutRefundNo(ctx, {
        amountFen: payment.amountFen,
        now: params.now,
        orderId: order._id,
        paymentId: payment._id,
        reason: LATE_PAYMENT_REFUND_REASON,
        requestedBy: order.ownerId,
        source: "LATE_PAYMENT",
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
    alreadyPaid: false,
    late,
    order: nextOrder,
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
