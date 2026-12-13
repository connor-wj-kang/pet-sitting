import { z } from "zod";

import { internal } from "../_generated/api";
import {
  createDomainRouter,
  getCurrentUser,
  okData,
  parseOptionalJsonBody,
  requireUserMiddleware,
} from "../lib/http";

const MAX_WEBHOOK_BODY_BYTES = 2 * 1024 * 1024;

const refundRequestSchema = z
  .object({
    ownerId: z.string().optional(),
    reason: z.string().optional(),
  })
  .strict();

const readWebhookBody = async (
  rawBodyPromise: Promise<string>,
): Promise<null | string> => {
  const rawBody = await rawBodyPromise;

  if (new TextEncoder().encode(rawBody).byteLength > MAX_WEBHOOK_BODY_BYTES) {
    return null;
  }

  return rawBody;
};

export const paymentsHttp = createDomainRouter();

paymentsHttp.post("/orders/:id/payments", requireUserMiddleware, async (c) => {
  const user = getCurrentUser(c);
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
    const user = getCurrentUser(c);
    const synced = await c.env.runAction(internal.payments.node.syncPayment, {
      orderId: c.req.param("id"),
      ownerId: user._id,
      paymentId: c.req.param("paymentId"),
    });
    const orderView = await c.env.runQuery(internal.orders.ops.getOrder, {
      now: Date.now(),
      orderId: synced.orderId,
      role: "owner",
      viewerId: user._id,
    });

    return okData(c, orderView, 200);
  },
);

paymentsHttp.post("/orders/:id/refunds", requireUserMiddleware, async (c) => {
  const user = getCurrentUser(c);
  const body = await parseOptionalJsonBody(c, refundRequestSchema);
  const refund = await c.env.runMutation(internal.payments.ops.requestRefund, {
    now: Date.now(),
    orderId: c.req.param("id"),
    ownerId: user._id,
    reason: body.reason,
  });

  return okData(c, refund, 201);
});

const extractWeChatHeaders = (
  getHeader: (name: string) => string | undefined,
) => ({
  nonce: getHeader("Wechatpay-Nonce") ?? "",
  serial: getHeader("Wechatpay-Serial") ?? "",
  signature: getHeader("Wechatpay-Signature") ?? "",
  timestamp: getHeader("Wechatpay-Timestamp") ?? "",
});

paymentsHttp.post("/payments/wechat/notify", async (c) => {
  const rawBody = await readWebhookBody(c.req.text());

  if (rawBody === null) {
    return c.json(
      {
        error: {
          code: "INVALID_NOTIFICATION",
          message: "回调内容无效",
        },
      },
      400,
    );
  }

  await c.env.runAction(internal.payments.node.handlePaymentNotification, {
    headers: extractWeChatHeaders((name) => c.req.header(name)),
    rawBody,
  });

  return c.json({ code: "SUCCESS", message: "成功" }, 200);
});

paymentsHttp.post("/refunds/wechat/notify", async (c) => {
  const rawBody = await readWebhookBody(c.req.text());

  if (rawBody === null) {
    return c.json(
      {
        error: {
          code: "INVALID_NOTIFICATION",
          message: "回调内容无效",
        },
      },
      400,
    );
  }

  await c.env.runAction(internal.payments.node.handleRefundNotification, {
    headers: extractWeChatHeaders((name) => c.req.header(name)),
    rawBody,
  });

  return c.json({ code: "SUCCESS", message: "成功" }, 200);
});

paymentsHttp.post("/transfers/wechat/notify", async (c) => {
  const rawBody = await readWebhookBody(c.req.text());

  if (rawBody === null) {
    return c.json(
      {
        error: {
          code: "INVALID_NOTIFICATION",
          message: "回调内容无效",
        },
      },
      400,
    );
  }

  await c.env.runAction(internal.payments.node.handleTransferNotification, {
    headers: extractWeChatHeaders((name) => c.req.header(name)),
    rawBody,
  });

  return c.json({ code: "SUCCESS", message: "成功" }, 200);
});
