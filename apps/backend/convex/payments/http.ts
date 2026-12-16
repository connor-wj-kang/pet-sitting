import type { Context } from "hono";

import { z } from "zod";

import type { AuthenticatedApiEnv } from "../lib/http";

import { internal } from "../_generated/api";
import { encodeUtf8 } from "../lib/crypto";
import {
  createAppError,
  getAppErrorHttpStatus,
  parseAppError,
} from "../lib/errors";
import {
  createDomainRouter,
  okData,
  parseContentLengthHeader,
  parseOptionalJsonBody,
  requireUserMiddleware,
} from "../lib/http";
import { rateLimiter } from "../lib/rateLimit";

const MAX_WEBHOOK_BODY_BYTES = 2 * 1024 * 1024;

type WeChatWebhookAction =
  | typeof internal.payments.node.handlePaymentNotification
  | typeof internal.payments.node.handleRefundNotification
  | typeof internal.payments.node.handleTransferNotification;

const refundRequestSchema = z
  .object({
    reason: z.string().optional(),
  })
  .strict();

const readWebhookBody = async (
  contentLengthHeader: string | undefined,
  readText: () => Promise<string>,
): Promise<null | string> => {
  const declaredBytes = parseContentLengthHeader(contentLengthHeader);

  if (declaredBytes !== null && declaredBytes > MAX_WEBHOOK_BODY_BYTES) {
    return null;
  }

  const rawBody = await readText();

  if (encodeUtf8(rawBody).byteLength > MAX_WEBHOOK_BODY_BYTES) {
    return null;
  }

  return rawBody;
};

const extractWeChatHeaders = (
  getHeader: (name: string) => string | undefined,
) => ({
  nonce: getHeader("Wechatpay-Nonce") ?? "",
  serial: getHeader("Wechatpay-Serial") ?? "",
  signature: getHeader("Wechatpay-Signature") ?? "",
  timestamp: getHeader("Wechatpay-Timestamp") ?? "",
});

const syncPaymentAndFetchOrder = async (
  c: Context<AuthenticatedApiEnv>,
  params: {
    orderId: string;
    paymentId: string;
  },
): Promise<Response> => {
  const user = c.var.currentUser;
  const limit = await rateLimiter.limit(c.env, "paymentSync", {
    key: user._id,
  });

  if (!limit.ok) {
    throw createAppError("RATE_LIMITED", "支付状态查询过于频繁，请稍后再试");
  }

  const synced = await c.env.runAction(internal.payments.node.syncPayment, {
    orderId: params.orderId,
    ownerId: user._id,
    paymentId: params.paymentId,
  });
  const orderView = await c.env.runQuery(internal.orders.ops.getOrder, {
    now: Date.now(),
    orderId: synced.orderId,
    role: "owner",
    viewerId: user._id,
  });

  return okData(c, orderView, 200);
};

export const paymentsHttp = createDomainRouter();

paymentsHttp.post("/orders/:id/payments", requireUserMiddleware, async (c) => {
  const user = c.var.currentUser;
  const limit = await rateLimiter.limit(c.env, "paymentCreate", {
    key: user._id,
  });

  if (!limit.ok) {
    throw createAppError("RATE_LIMITED", "支付请求过于频繁，请稍后再试");
  }

  const challenge = await c.env.runAction(
    internal.payments.node.createChallenge,
    {
      orderId: c.req.param("id"),
      ownerId: user._id,
    },
  );

  return okData(c, challenge, 201);
});

paymentsHttp.get(
  "/orders/:id/payments/:paymentId",
  requireUserMiddleware,
  async (c) => {
    return await syncPaymentAndFetchOrder(c, {
      orderId: c.req.param("id"),
      paymentId: c.req.param("paymentId"),
    });
  },
);

paymentsHttp.post(
  "/orders/:id/payments/:paymentId/sync",
  requireUserMiddleware,
  async (c) => {
    return await syncPaymentAndFetchOrder(c, {
      orderId: c.req.param("id"),
      paymentId: c.req.param("paymentId"),
    });
  },
);

paymentsHttp.post("/orders/:id/refunds", requireUserMiddleware, async (c) => {
  const user = c.var.currentUser;
  const body = await parseOptionalJsonBody(c, refundRequestSchema);
  const refund = await c.env.runMutation(internal.payments.ops.requestRefund, {
    now: Date.now(),
    orderId: c.req.param("id"),
    ownerId: user._id,
    reason: body.reason,
  });

  return okData(c, refund, 201);
});

const registerWeChatWebhook = (
  path: string,
  action: WeChatWebhookAction,
): void => {
  paymentsHttp.post(path, async (c) => {
    const rawBody = await readWebhookBody(c.req.header("Content-Length"), () =>
      c.req.text(),
    );

    if (rawBody === null) {
      return c.json({ code: "FAIL", message: "回调内容无效" }, 400);
    }

    try {
      await c.env.runAction(action, {
        headers: extractWeChatHeaders((name) => c.req.header(name)),
        rawBody,
      });
    } catch (error) {
      const appError = parseAppError(error);

      if (appError !== null) {
        return c.json(
          { code: "FAIL", message: appError.message },
          getAppErrorHttpStatus(appError.code),
        );
      }

      console.error("Unhandled WeChat webhook error:", error);

      return c.json({ code: "FAIL", message: "回调处理失败" }, 500);
    }

    return c.json({ code: "SUCCESS", message: "成功" }, 200);
  });
};

registerWeChatWebhook(
  "/payments/wechat/notify",
  internal.payments.node.handlePaymentNotification,
);
registerWeChatWebhook(
  "/refunds/wechat/notify",
  internal.payments.node.handleRefundNotification,
);
registerWeChatWebhook(
  "/transfers/wechat/notify",
  internal.payments.node.handleTransferNotification,
);
