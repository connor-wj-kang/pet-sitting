import {
  constants,
  createCipheriv,
  generateKeyPairSync,
  privateDecrypt,
  sign,
  verify,
} from "node:crypto";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { Id } from "../_generated/dataModel";
import type { TestConvexInstance } from "../test.setup";

import { api, internal } from "../_generated/api";
import { cancelAllWorkpools } from "../lib/workpool";
import { listInFlightWithdrawalTransfersQuery } from "../marketplace/model";
import {
  createTestConvex,
  createTestUserSession,
  makeOrderDoc,
  makeSettlementDoc,
  makeTaskDoc,
  signUpTestAdmin,
} from "../test.setup";
import {
  isWeChatPayEnvConfigured,
  listExpiredPendingPaymentsForReconcileQuery,
  listProcessingRefundsQuery,
} from "./model";
import {
  createWeChatPayClient,
  decryptWeChatResource,
  formatShanghaiRfc3339,
  isWeChatOrderNotExistError,
  isWeChatOrderPaidError,
  isWeChatRefundNotExistError,
  isWeChatTransferNotExistError,
  parseWeChatPayPrivateKey,
  parseWeChatPayPublicKey,
  parseWeChatTime,
  resolveWeChatPayConfigFromEnv,
  WeChatPayApiError,
} from "./node";

const API_V3_KEY = "01234567890123456789012345678901";
const APP_ID = "wx_test_app_id";
const MCH_ID = "1900000001";
const MERCHANT_SERIAL = "MERCHANT_SERIAL_001";
const PLATFORM_SERIAL = "PUB_KEY_ID_TEST";

const makeKeyMaterial = () => {
  const merchant = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { format: "pem", type: "pkcs8" },
    publicKeyEncoding: { format: "pem", type: "spki" },
  });
  const platform = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { format: "pem", type: "pkcs8" },
    publicKeyEncoding: { format: "pem", type: "spki" },
  });

  return { merchant, platform };
};

const signWithPem = (privateKeyPem: string, message: string): string => {
  return sign("sha256", Buffer.from(message, "utf8"), {
    key: privateKeyPem,
    padding: constants.RSA_PKCS1_PADDING,
  }).toString("base64");
};

const verifyWithPem = (
  publicKeyPem: string,
  message: string,
  signature: string,
): boolean => {
  return verify(
    "sha256",
    Buffer.from(message, "utf8"),
    {
      key: publicKeyPem,
      padding: constants.RSA_PKCS1_PADDING,
    },
    Buffer.from(signature, "base64"),
  );
};

const encryptWeChatPayload = (
  apiV3Key: string,
  nonce: string,
  plaintext: string,
  associatedData: string,
): string => {
  const cipher = createCipheriv(
    "aes-256-gcm",
    Buffer.from(apiV3Key, "utf8"),
    Buffer.from(nonce, "utf8"),
  );

  cipher.setAAD(Buffer.from(associatedData, "utf8"));

  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();

  return Buffer.concat([encrypted, tag]).toString("base64");
};

const buildSignedWeChatResponse = (
  platformPrivateKeyPem: string,
  bodyObject: Record<string, unknown>,
  timestampSec: number,
  serial = PLATFORM_SERIAL,
): Response => {
  const rawBody = JSON.stringify(bodyObject);
  const nonce = "resp-nonce-001";
  const timestamp = String(timestampSec);
  const signature = signWithPem(
    platformPrivateKeyPem,
    `${timestamp}\n${nonce}\n${rawBody}\n`,
  );

  return new Response(rawBody, {
    headers: {
      "Content-Type": "application/json",
      "Wechatpay-Nonce": nonce,
      "Wechatpay-Serial": serial,
      "Wechatpay-Signature": signature,
      "Wechatpay-Timestamp": timestamp,
    },
    status: 200,
  });
};

const buildSignedWebhook = (
  platformPrivateKeyPem: string,
  eventType: string,
  payloadObject: Record<string, unknown>,
  timestampSec: number,
  associatedData: string,
  serial = PLATFORM_SERIAL,
) => {
  const resourceNonce = "0123456789ab";
  const ciphertext = encryptWeChatPayload(
    API_V3_KEY,
    resourceNonce,
    JSON.stringify(payloadObject),
    associatedData,
  );
  const rawBody = JSON.stringify({
    event_type: eventType,
    id: "notify-event-1",
    resource: {
      algorithm: "AEAD_AES_256_GCM",
      associated_data: associatedData,
      ciphertext,
      nonce: resourceNonce,
    },
  });
  const headerNonce = "webhook-nonce-001";
  const timestamp = String(timestampSec);
  const signature = signWithPem(
    platformPrivateKeyPem,
    `${timestamp}\n${headerNonce}\n${rawBody}\n`,
  );

  return {
    headers: {
      nonce: headerNonce,
      serial,
      signature,
      timestamp,
    },
    rawBody,
  };
};

const runReconcileBatch = async (
  t: TestConvexInstance,
  options: { batchSize?: number } = {},
): Promise<{
  expiredCount: number;
  latePaymentsApplied: number;
  reconciledRefunds: number;
  reconciledTransfers: number;
}> => {
  const limit = options.batchSize ?? 50;
  const now = Date.now();
  const wechatConfigured = isWeChatPayEnvConfigured();
  const { expiredPayments, inFlightTransfers, processingRefunds } = await t.run(
    async (ctx) => {
      const [expiredEntries, refunds, transfers] = await Promise.all([
        listExpiredPendingPaymentsForReconcileQuery(ctx, { limit, now }),
        wechatConfigured
          ? listProcessingRefundsQuery(ctx, { limit, now })
          : Promise.resolve([]),
        wechatConfigured
          ? listInFlightWithdrawalTransfersQuery(ctx, { limit, now })
          : Promise.resolve([]),
      ]);

      return {
        expiredPayments: expiredEntries.map((entry) => entry.candidate),
        inFlightTransfers: transfers,
        processingRefunds: refunds,
      };
    },
  );

  let expiredCount = 0;
  let latePaymentsApplied = 0;
  let reconciledRefunds = 0;
  let reconciledTransfers = 0;

  for (const candidate of expiredPayments) {
    const result = await t.action(
      internal.payments.node.reconcileExpiredPendingPayment,
      candidate,
    );

    if (result.expired) {
      expiredCount += 1;
    }

    if (result.latePaymentApplied) {
      latePaymentsApplied += 1;
    }
  }

  for (const refund of processingRefunds) {
    const result = await t.action(
      internal.payments.node.reconcileProcessingRefund,
      refund,
    );

    if (result.reconciled) {
      reconciledRefunds += 1;
    }
  }

  for (const transfer of inFlightTransfers) {
    const result = await t.action(
      internal.payments.node.reconcileInFlightTransfer,
      transfer,
    );

    if (result.reconciled) {
      reconciledTransfers += 1;
    }
  }

  return {
    expiredCount,
    latePaymentsApplied,
    reconciledRefunds,
    reconciledTransfers,
  };
};

const stubWeChatPayActionEnv = (
  merchantPrivateKeyPem: string,
  platformPublicKeyPem: string,
): void => {
  vi.stubEnv("CONVEX_SITE_URL", "https://site.homepet.cn");
  vi.stubEnv("WECHAT_APP_ID", APP_ID);
  vi.stubEnv("WECHAT_MCH_ID", MCH_ID);
  vi.stubEnv("WECHAT_PAY_SERIAL_NO", MERCHANT_SERIAL);
  vi.stubEnv("WECHAT_PAY_API_V3_KEY", API_V3_KEY);
  vi.stubEnv("WECHAT_PAY_PRIVATE_KEY_PEM", merchantPrivateKeyPem);
  vi.stubEnv("WECHAT_PAY_PLATFORM_PUBLIC_KEY_PEM", platformPublicKeyPem);
  vi.stubEnv("WECHAT_PAY_PLATFORM_SERIAL_NO", PLATFORM_SERIAL);
  vi.stubEnv("WECHAT_PAY_API_BASE_URL", "https://wechat.test");
};

const seedNodePaymentOrder = async (
  t: TestConvexInstance,
  now: number,
  payDeadlineOffsetMs = 10 * 60 * 1000,
) => {
  const owner = await createTestUserSession(t, {
    now,
    user: { openId: "wx_real_openid_1", ownerVerified: true },
  });
  const sitter = await createTestUserSession(t, {
    now,
    user: { ownerVerified: true },
  });
  const amountFen = 5300;

  const ids = await t.run(async (ctx) => {
    const taskId = await ctx.db.insert(
      "tasks",
      makeTaskDoc(owner.userId, {
        bidDeadlineAt: now + 3_600_000,
        budgetFen: 5000,
        community: "朗润园",
        mode: "bid",
        payDeadlineAt: now + payDeadlineOffsetMs,
        petSnapshot: JSON.stringify({ name: "泡芙" }),
        priceFen: 5000,
        startAt: now + 4 * 60 * 60 * 1000,
        status: "PENDING_PAYMENT",
        timeWindow: "09:00-10:00",
      }),
    );
    const orderId = await ctx.db.insert(
      "orders",
      makeOrderDoc(taskId, owner.userId, sitter.userId, {
        amountFen,
        baseAmountFen: 5000,
        community: "朗润园",
        feeFen: 1050,
        ownerFeeFen: 300,
        sitterFeeFen: 750,
        status: "UNPAID",
        studentFen: 4250,
        timeWindow: "09:00-10:00",
      }),
    );

    await ctx.db.patch("tasks", taskId, { orderId });

    return { orderId, taskId };
  });

  return { amountFen, orderId: ids.orderId, owner, sitter, taskId: ids.taskId };
};

describe("payments/node WeChat Pay v3 crypto, client, and actions", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  test("verifies RSA-SHA256 signing, response verification, AES-256-GCM webhooks, and error helpers", async () => {
    const { merchant, platform } = makeKeyMaterial();
    const nowSec = 1_800_000_000;
    const nowMs = nowSec * 1000;

    expect(formatShanghaiRfc3339(Date.UTC(2026, 11, 10, 1, 5, 9))).toBe(
      "2026-12-10T09:05:09+08:00",
    );
    expect(parseWeChatTime("")).toBeNull();
    expect(parseWeChatTime("not-a-date")).toBeNull();
    expect(parseWeChatTime("2027-01-15T08:00:00+08:00")).toBe(
      Date.UTC(2027, 0, 15, 0, 0, 0),
    );

    const ecPair = generateKeyPairSync("ec", {
      namedCurve: "P-256",
      privateKeyEncoding: { format: "pem", type: "pkcs8" },
      publicKeyEncoding: { format: "pem", type: "spki" },
    });
    expect(() => parseWeChatPayPrivateKey("")).toThrow();
    expect(() => parseWeChatPayPrivateKey(ecPair.privateKey)).toThrow();
    expect(() => parseWeChatPayPublicKey("")).toThrow();
    expect(() => parseWeChatPayPublicKey(ecPair.publicKey)).toThrow();

    expect(
      isWeChatOrderNotExistError(
        new WeChatPayApiError(404, "ORDER_NOT_EXIST", "not found"),
      ),
    ).toBe(true);
    expect(
      isWeChatRefundNotExistError(
        new WeChatPayApiError(404, "RESOURCE_NOT_EXISTS", "not found"),
      ),
    ).toBe(true);
    expect(
      isWeChatOrderPaidError(
        new WeChatPayApiError(400, "ORDERPAID", "already paid"),
      ),
    ).toBe(true);

    expect(() =>
      decryptWeChatResource(Buffer.from(API_V3_KEY), "short", "abc", "aad"),
    ).toThrow();
    expect(() =>
      decryptWeChatResource(
        Buffer.from(API_V3_KEY),
        "0123456789ab",
        Buffer.from("tiny").toString("base64"),
        "aad",
      ),
    ).toThrow();

    expect(resolveWeChatPayConfigFromEnv()).toBeNull();
    stubWeChatPayActionEnv(
      merchant.privateKey.replaceAll("\n", "\\n"),
      platform.publicKey.replaceAll("\n", "\\n"),
    );
    const resolvedEnvConfig = resolveWeChatPayConfigFromEnv();
    expect(resolvedEnvConfig?.paymentNotifyUrl).toBe(
      "https://site.homepet.cn/v1/payments/wechat/notify",
    );
    expect(resolvedEnvConfig?.refundNotifyUrl).toBe(
      "https://site.homepet.cn/v1/refunds/wechat/notify",
    );
    vi.stubEnv("WECHAT_PAY_API_V3_KEY", "short");
    expect(resolveWeChatPayConfigFromEnv()).toBeNull();
    vi.stubEnv("WECHAT_PAY_API_V3_KEY", API_V3_KEY);

    expect(() =>
      createWeChatPayClient({
        apiV3Key: "short-key",
        appId: APP_ID,
        mchId: MCH_ID,
        merchantPrivateKeyPem: merchant.privateKey,
        merchantSerialNo: MERCHANT_SERIAL,
        paymentNotifyUrl: "https://example.com/notify",
        platformPublicKeyPem: platform.publicKey,
        platformSerialNo: PLATFORM_SERIAL,
        refundNotifyUrl: "https://example.com/refund",
      }),
    ).toThrow();

    const fetchMock = vi.fn<typeof fetch>();
    const client = createWeChatPayClient(
      {
        apiBaseUrl: "https://wechat.test",
        apiV3Key: API_V3_KEY,
        appId: APP_ID,
        mchId: MCH_ID,
        merchantPrivateKeyPem: merchant.privateKey,
        merchantSerialNo: MERCHANT_SERIAL,
        paymentNotifyUrl: "https://example.com/notify",
        platformPublicKeyPem: platform.publicKey,
        platformSerialNo: PLATFORM_SERIAL,
        refundNotifyUrl: "https://example.com/refund",
      },
      {
        fetchFn: fetchMock,
        nonceFn: () => "fixednonce123456",
        nowFn: () => nowMs,
      },
    );

    fetchMock.mockImplementationOnce(async (input, init) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      const body = typeof init?.body === "string" ? init.body : "";

      expect(init?.signal).toBeInstanceOf(AbortSignal);
      const headers = init?.headers as Record<string, string>;
      const auth = headers.Authorization ?? "";
      const sigMatch = /signature="([^"]+)"/.exec(auth);

      expect(url).toBe("https://wechat.test/v3/pay/transactions/jsapi");
      expect(auth).toContain(`mchid="${MCH_ID}"`);
      expect(auth).toContain(`serial_no="${MERCHANT_SERIAL}"`);
      expect(sigMatch?.[1]).toBeTruthy();

      const canonicalMsg = `POST\n/v3/pay/transactions/jsapi\n${String(nowSec)}\nfixednonce123456\n${body}\n`;

      expect(
        verifyWithPem(merchant.publicKey, canonicalMsg, sigMatch?.[1] ?? ""),
      ).toBe(true);

      return buildSignedWeChatResponse(
        platform.privateKey,
        { prepay_id: "wx_prepay_verified" },
        nowSec,
      );
    });

    const jsapi = await client.createJsapi({
      amountFen: 4500,
      description: "上门喂宠服务-团子",
      expireAt: nowMs + 10 * 60 * 1000,
      orderId: "ord_1" as Id<"orders">,
      outTradeNo: "zoo_ord_1",
      payerOpenId: "wx_openid_1",
      paymentId: "pay_1" as Id<"payments">,
    });
    expect(jsapi.package).toBe("prepay_id=wx_prepay_verified");
    expect(jsapi.signType).toBe("RSA");
    expect(
      verifyWithPem(
        merchant.publicKey,
        `${APP_ID}\n${jsapi.timeStamp}\n${jsapi.nonceStr}\n${jsapi.package}\n`,
        jsapi.paySign,
      ),
    ).toBe(true);

    await expect(
      client.createJsapi({
        amountFen: 0,
        description: "bad",
        expireAt: nowMs,
        orderId: "ord_1" as Id<"orders">,
        outTradeNo: "zoo_ord_1",
        payerOpenId: "wx_openid_1",
        paymentId: "pay_1" as Id<"payments">,
      }),
    ).rejects.toThrow();

    fetchMock.mockResolvedValueOnce(
      buildSignedWeChatResponse(
        platform.privateKey,
        {
          amount: { total: 4500 },
          appid: APP_ID,
          mchid: MCH_ID,
          out_trade_no: "zoo_ord_1",
          success_time: "2027-01-15T08:00:00+08:00",
          trade_state: "SUCCESS",
          transaction_id: "4200000001",
        },
        nowSec,
      ),
    );
    const queried = await client.queryPayment("zoo_ord_1");
    expect(queried.tradeState).toBe("SUCCESS");
    expect(queried.transactionId).toBe("4200000001");
    expect(queried.amountFen).toBe(4500);

    fetchMock.mockResolvedValueOnce(
      buildSignedWeChatResponse(
        platform.privateKey,
        {
          amount: { total: 4500 },
          appid: "other_app",
          mchid: MCH_ID,
          out_trade_no: "zoo_ord_1",
          trade_state: "SUCCESS",
          transaction_id: "4200000001",
        },
        nowSec,
      ),
    );
    await expect(client.queryPayment("zoo_ord_1")).rejects.toThrow();

    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(client.closePayment("zoo_ord_1")).resolves.toBeUndefined();

    fetchMock.mockResolvedValueOnce(
      buildSignedWeChatResponse(
        platform.privateKey,
        {
          amount: { refund: 4500, total: 4500 },
          out_refund_no: "zooR_1",
          refund_id: "50000001",
          status: "SUCCESS",
          success_time: "2027-01-15T09:00:00+08:00",
        },
        nowSec,
      ),
    );
    const refundRes = await client.createRefund({
      outRefundNo: "zooR_1",
      outTradeNo: "zoo_ord_1",
      reason: "取消服务",
      refundFen: 4500,
      totalFen: 4500,
    });
    expect(refundRes.wechatRefundId).toBe("50000001");
    expect(refundRes.status).toBe("SUCCESS");

    await expect(
      client.createRefund({
        outRefundNo: "zooR_1",
        outTradeNo: "zoo_ord_1",
        reason: "bad",
        refundFen: 5000,
        totalFen: 4500,
      }),
    ).rejects.toThrow();

    fetchMock.mockResolvedValueOnce(
      buildSignedWeChatResponse(
        platform.privateKey,
        {
          amount: { refund: 4500, total: 4500 },
          out_refund_no: "zooR_1",
          refund_id: "50000001",
          status: "PROCESSING",
        },
        nowSec,
      ),
    );
    const queriedRefund = await client.queryRefund("zooR_1");
    expect(queriedRefund.status).toBe("PROCESSING");

    const payHook = buildSignedWebhook(
      platform.privateKey,
      "TRANSACTION.SUCCESS",
      {
        amount: { total: 4500 },
        appid: APP_ID,
        mchid: MCH_ID,
        out_trade_no: "zoo_ord_1",
        success_time: "2027-01-15T08:00:00+08:00",
        trade_state: "SUCCESS",
        transaction_id: "4200000099",
      },
      nowSec,
      "transaction",
    );
    const parsedPayHook = client.parsePaymentNotification(
      payHook.headers,
      payHook.rawBody,
    );
    expect(parsedPayHook.eventType).toBe("TRANSACTION.SUCCESS");
    expect(parsedPayHook.notice.transactionId).toBe("4200000099");
    expect(parsedPayHook.notice.amountFen).toBe(4500);

    expect(() =>
      client.parsePaymentNotification(
        { ...payHook.headers, serial: "WRONG_SERIAL" },
        payHook.rawBody,
      ),
    ).toThrow();
    expect(() =>
      client.parsePaymentNotification(
        { ...payHook.headers, timestamp: String(nowSec - 600) },
        payHook.rawBody,
      ),
    ).toThrow();
    expect(() =>
      client.parsePaymentNotification(
        { ...payHook.headers, timestamp: "not-int" },
        payHook.rawBody,
      ),
    ).toThrow();
    expect(() =>
      client.parsePaymentNotification(
        { ...payHook.headers, signature: "bad" },
        payHook.rawBody,
      ),
    ).toThrow();
    expect(() =>
      client.parsePaymentNotification(
        { ...payHook.headers, nonce: "" },
        payHook.rawBody,
      ),
    ).toThrow();

    const refHook = buildSignedWebhook(
      platform.privateKey,
      "REFUND.SUCCESS",
      {
        amount: { refund: 4500 },
        mchid: MCH_ID,
        out_refund_no: "zooR_1",
        refund_id: "50000009",
        refund_status: "SUCCESS",
        success_time: "2027-01-15T09:30:00+08:00",
      },
      nowSec,
      "refund",
    );
    const parsedRefHook = client.parseRefundNotification(
      refHook.headers,
      refHook.rawBody,
    );
    expect(parsedRefHook.eventType).toBe("REFUND.SUCCESS");
    expect(parsedRefHook.notice.outRefundNo).toBe("zooR_1");
    expect(parsedRefHook.notice.wechatRefundId).toBe("50000009");
  });

  test("executes all 7 payments Node internalActions end-to-end against convex-test DB", async () => {
    const { merchant, platform } = makeKeyMaterial();
    const now = Date.now();
    const nowSec = Math.floor(now / 1000);
    const t = createTestConvex();
    const seeded = await seedNodePaymentOrder(t, now);

    await expect(
      t.action(internal.payments.node.createChallenge, {
        orderId: seeded.orderId,
        ownerId: seeded.owner.userId,
      }),
    ).rejects.toThrow();

    expect(
      await t.action(internal.payments.node.closeOrderPayment, {
        orderId: seeded.orderId,
      }),
    ).toEqual({ closed: false, latePaymentApplied: false });

    stubWeChatPayActionEnv(merchant.privateKey, platform.publicKey);
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ code: "SYSTEM_ERROR", message: "wechat down" }),
        { status: 500 },
      ),
    );
    await expect(
      t.action(internal.payments.node.createChallenge, {
        orderId: seeded.orderId,
        ownerId: seeded.owner.userId,
      }),
    ).rejects.toThrow();

    fetchSpy.mockResolvedValueOnce(
      buildSignedWeChatResponse(
        platform.privateKey,
        { prepay_id: "wx_prepay_e2e_1" },
        nowSec,
      ),
    );
    const challenge = await t.action(internal.payments.node.createChallenge, {
      orderId: seeded.orderId,
      ownerId: seeded.owner.userId,
    });
    expect(challenge.params.package).toBe("prepay_id=wx_prepay_e2e_1");

    fetchSpy.mockResolvedValueOnce(
      buildSignedWeChatResponse(
        platform.privateKey,
        {
          amount: { total: seeded.amountFen },
          appid: APP_ID,
          mchid: MCH_ID,
          out_trade_no: challenge.outTradeNo,
          trade_state: "NOTPAY",
          transaction_id: "",
        },
        nowSec,
      ),
    );
    const syncPending = await t.action(internal.payments.node.syncPayment, {
      orderId: seeded.orderId,
      ownerId: seeded.owner.userId,
      paymentId: challenge.paymentId,
    });
    expect(syncPending).toEqual({
      orderId: seeded.orderId,
      paymentId: challenge.paymentId,
      status: "PREPARED",
    });

    const payHook = buildSignedWebhook(
      platform.privateKey,
      "TRANSACTION.SUCCESS",
      {
        amount: { total: seeded.amountFen },
        appid: APP_ID,
        mchid: MCH_ID,
        out_trade_no: challenge.outTradeNo,
        success_time: new Date(now).toISOString(),
        trade_state: "SUCCESS",
        transaction_id: "wx_tx_node_e2e",
      },
      nowSec,
      "transaction",
    );
    const payHookRes = await t.action(
      internal.payments.node.handlePaymentNotification,
      payHook,
    );
    expect(payHookRes).toEqual({ handled: true, late: false });

    await expect(
      t.action(internal.payments.node.handlePaymentNotification, {
        headers: { ...payHook.headers, signature: "invalid" },
        rawBody: payHook.rawBody,
      }),
    ).rejects.toThrow();

    const syncAfterPaid = await t.action(internal.payments.node.syncPayment, {
      orderId: seeded.orderId,
      ownerId: seeded.owner.userId,
      paymentId: challenge.paymentId,
    });
    expect(syncAfterPaid).toEqual({
      orderId: seeded.orderId,
      paymentId: challenge.paymentId,
      status: "PAID",
    });

    const requestedRefund = await t.mutation(
      internal.payments.ops.requestRefund,
      {
        now: now + 1000,
        orderId: seeded.orderId,
        ownerId: seeded.owner.userId,
        reason: "计划变更",
      },
    );

    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ code: "PARAM_ERROR", message: "bad refund" }),
        { status: 400 },
      ),
    );
    await expect(
      t.action(internal.payments.node.approveRefund, {
        refundId: requestedRefund.id,
        reviewer: "admin",
      }),
    ).rejects.toThrow();

    fetchSpy.mockResolvedValueOnce(
      buildSignedWeChatResponse(
        platform.privateKey,
        {
          amount: { refund: seeded.amountFen, total: seeded.amountFen },
          out_refund_no: requestedRefund.outRefundNo,
          refund_id: "wx_refund_node_1",
          status: "PROCESSING",
        },
        nowSec,
      ),
    );
    const approved = await t.action(internal.payments.node.approveRefund, {
      refundId: requestedRefund.id,
      reviewer: "admin",
    });
    expect(approved.status).toBe("PROCESSING");

    const refHook = buildSignedWebhook(
      platform.privateKey,
      "REFUND.SUCCESS",
      {
        amount: { refund: seeded.amountFen },
        mchid: MCH_ID,
        out_refund_no: requestedRefund.outRefundNo,
        refund_id: "wx_refund_node_1",
        refund_status: "SUCCESS",
        success_time: new Date(now + 2000).toISOString(),
      },
      nowSec,
      "refund",
    );
    expect(
      await t.action(internal.payments.node.handleRefundNotification, refHook),
    ).toEqual({ handled: true });

    const expSeeded = await seedNodePaymentOrder(t, now, -5000);
    const expAttempt = await t.mutation(internal.payments.ops.preparePayment, {
      now: now - 10_000,
      orderId: expSeeded.orderId,
      ownerId: expSeeded.owner.userId,
    });

    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ code: "ORDERPAID", message: "paid" }), {
        status: 400,
      }),
    );
    fetchSpy.mockResolvedValueOnce(
      buildSignedWeChatResponse(
        platform.privateKey,
        {
          amount: { total: expSeeded.amountFen },
          appid: APP_ID,
          mchid: MCH_ID,
          out_trade_no: expAttempt.outTradeNo,
          success_time: new Date(now).toISOString(),
          trade_state: "SUCCESS",
          transaction_id: "wx_tx_close_late",
        },
        nowSec,
      ),
    );
    const closeResult = await t.action(
      internal.payments.node.closeOrderPayment,
      { orderId: expSeeded.orderId },
    );
    expect(closeResult).toEqual({ closed: false, latePaymentApplied: true });

    const expSeeded2 = await seedNodePaymentOrder(t, now, -5000);
    await t.mutation(internal.payments.ops.preparePayment, {
      now: now - 10_000,
      orderId: expSeeded2.orderId,
      ownerId: expSeeded2.owner.userId,
    });
    const lateRefund = await t.run(async (ctx) => {
      return await ctx.db
        .query("refunds")
        .withIndex("by_order_id", (q) => q.eq("orderId", expSeeded.orderId))
        .first();
    });

    if (lateRefund !== null) {
      await t.mutation(internal.payments.ops.startRefund, {
        actor: "admin",
        id: lateRefund._id,
      });
    }

    fetchSpy.mockResolvedValueOnce(new Response(null, { status: 204 }));
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ code: "RESOURCE_NOT_EXISTS", message: "missing" }),
        { status: 404 },
      ),
    );
    fetchSpy.mockResolvedValueOnce(
      buildSignedWeChatResponse(
        platform.privateKey,
        {
          amount: { refund: expSeeded.amountFen, total: expSeeded.amountFen },
          out_refund_no: lateRefund?.outRefundNo ?? "",
          refund_id: "wx_ref_reconciled",
          status: "SUCCESS",
          success_time: new Date(now).toISOString(),
        },
        nowSec,
      ),
    );

    const maint = await runReconcileBatch(t, {
      batchSize: 10,
    });
    expect(maint.expiredCount).toBe(1);
    expect(maint.reconciledRefunds).toBe(1);
  });

  test("covers additional WeChat Pay error branches, non-matching events, and maintenance fallbacks", async () => {
    const { merchant, platform } = makeKeyMaterial();
    const now = Date.now();
    const nowSec = Math.floor(now / 1000);
    const fetchMock = vi.fn<typeof fetch>();
    const client = createWeChatPayClient(
      {
        apiBaseUrl: "https://wechat.test",
        apiV3Key: API_V3_KEY,
        appId: APP_ID,
        mchId: MCH_ID,
        merchantPrivateKeyPem: merchant.privateKey,
        merchantSerialNo: MERCHANT_SERIAL,
        paymentNotifyUrl: "https://example.com/notify",
        platformPublicKeyPem: platform.publicKey,
        platformSerialNo: PLATFORM_SERIAL,
        refundNotifyUrl: "https://example.com/refund",
      },
      {
        fetchFn: fetchMock,
        nonceFn: () => "fixednonce123456",
        nowFn: () => nowSec * 1000,
      },
    );

    fetchMock.mockResolvedValueOnce(
      new Response("plain text error", {
        status: 502,
        statusText: "Bad Gateway",
      }),
    );
    await expect(client.closePayment("zoo_1")).rejects.toThrow(
      WeChatPayApiError,
    );

    fetchMock.mockResolvedValueOnce(
      buildSignedWeChatResponse(platform.privateKey, {}, nowSec),
    );
    await expect(
      client.createJsapi({
        amountFen: 4500,
        description: "desc",
        expireAt: now + 60_000,
        orderId: "ord_1" as Id<"orders">,
        outTradeNo: "zoo_1",
        payerOpenId: "wx_1",
        paymentId: "pay_1" as Id<"payments">,
      }),
    ).rejects.toThrow("empty prepay_id");

    fetchMock.mockResolvedValueOnce(
      buildSignedWeChatResponse(
        platform.privateKey,
        {
          amount: { total: 4500 },
          appid: APP_ID,
          mchid: MCH_ID,
          out_trade_no: "zoo_other",
          trade_state: "SUCCESS",
        },
        nowSec,
      ),
    );
    await expect(client.queryPayment("zoo_1")).rejects.toThrow("out_trade_no");

    fetchMock.mockResolvedValueOnce(
      buildSignedWeChatResponse(
        platform.privateKey,
        {
          amount: { refund: 4500 },
          out_refund_no: "zooR_other",
          refund_id: "r1",
          status: "SUCCESS",
        },
        nowSec,
      ),
    );
    await expect(
      client.createRefund({
        outRefundNo: "zooR_1",
        outTradeNo: "zoo_1",
        reason: "cancel",
        refundFen: 4500,
        totalFen: 4500,
      }),
    ).rejects.toThrow("out_refund_no");

    fetchMock.mockResolvedValueOnce(
      buildSignedWeChatResponse(
        platform.privateKey,
        {
          amount: { refund: 4500 },
          out_refund_no: "zooR_other",
          refund_id: "r1",
          status: "SUCCESS",
        },
        nowSec,
      ),
    );
    await expect(client.queryRefund("zooR_1")).rejects.toThrow("out_refund_no");

    const badAlgBody = JSON.stringify({
      event_type: "TRANSACTION.SUCCESS",
      resource: { algorithm: "PLAIN" },
    });
    const badAlgSig = signWithPem(
      platform.privateKey,
      `${String(nowSec)}\nn1\n${badAlgBody}\n`,
    );
    expect(() =>
      client.parsePaymentNotification(
        {
          nonce: "n1",
          serial: PLATFORM_SERIAL,
          signature: badAlgSig,
          timestamp: String(nowSec),
        },
        badAlgBody,
      ),
    ).toThrow("unsupported notification algorithm");

    const wrongMerchantPay = buildSignedWebhook(
      platform.privateKey,
      "TRANSACTION.SUCCESS",
      { appid: "wrong", mchid: MCH_ID, out_trade_no: "zoo_1" },
      nowSec,
      "transaction",
    );
    expect(() =>
      client.parsePaymentNotification(
        wrongMerchantPay.headers,
        wrongMerchantPay.rawBody,
      ),
    ).toThrow("another merchant");

    const wrongMerchantRef = buildSignedWebhook(
      platform.privateKey,
      "REFUND.SUCCESS",
      { mchid: "wrong", out_refund_no: "zooR_1" },
      nowSec,
      "refund",
    );
    expect(() =>
      client.parseRefundNotification(
        wrongMerchantRef.headers,
        wrongMerchantRef.rawBody,
      ),
    ).toThrow("another merchant");

    const t = createTestConvex();
    stubWeChatPayActionEnv(merchant.privateKey, platform.publicKey);
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const seeded = await seedNodePaymentOrder(t, now);
    const attempt = await t.mutation(internal.payments.ops.preparePayment, {
      now,
      orderId: seeded.orderId,
      ownerId: seeded.owner.userId,
    });
    await t.mutation(internal.payments.ops.markPaymentPrepared, {
      now,
      paymentId: attempt.paymentId,
      prepayId: "prepay_sync_branches",
    });

    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ code: "SYSTEM_ERROR", message: "err" }), {
        status: 500,
      }),
    );
    await expect(
      t.action(internal.payments.node.syncPayment, {
        orderId: seeded.orderId,
        ownerId: seeded.owner.userId,
        paymentId: attempt.paymentId,
      }),
    ).rejects.toThrow();

    fetchSpy.mockResolvedValueOnce(
      buildSignedWeChatResponse(
        platform.privateKey,
        {
          amount: { total: seeded.amountFen },
          appid: APP_ID,
          mchid: MCH_ID,
          out_trade_no: attempt.outTradeNo,
          trade_state: "CLOSED",
          transaction_id: "",
        },
        nowSec,
      ),
    );
    const syncClosed = await t.action(internal.payments.node.syncPayment, {
      orderId: seeded.orderId,
      ownerId: seeded.owner.userId,
      paymentId: attempt.paymentId,
    });
    expect(syncClosed.status).toBe("FAILED");

    fetchSpy.mockResolvedValueOnce(
      buildSignedWeChatResponse(
        platform.privateKey,
        {
          amount: { total: seeded.amountFen },
          appid: APP_ID,
          mchid: MCH_ID,
          out_trade_no: attempt.outTradeNo,
          success_time: new Date(now).toISOString(),
          trade_state: "SUCCESS",
          transaction_id: "wx_tx_sync_success",
        },
        nowSec,
      ),
    );
    const syncSuccess = await t.action(internal.payments.node.syncPayment, {
      orderId: seeded.orderId,
      ownerId: seeded.owner.userId,
      paymentId: attempt.paymentId,
    });
    expect(syncSuccess.status).toBe("PAID");

    const refReq = await t.mutation(internal.payments.ops.requestRefund, {
      now: now + 1000,
      orderId: seeded.orderId,
      ownerId: seeded.owner.userId,
    });
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ code: "SYSTEM_ERROR", message: "down" }), {
        status: 500,
      }),
    );
    await expect(
      t.action(internal.payments.node.approveRefund, {
        refundId: refReq.id,
        reviewer: "admin",
      }),
    ).rejects.toThrow();

    const ignoredPayHook = buildSignedWebhook(
      platform.privateKey,
      "TRANSACTION.OTHER",
      {
        amount: { total: 100 },
        appid: APP_ID,
        mchid: MCH_ID,
        out_trade_no: "zoo_x",
        trade_state: "NOTPAY",
      },
      nowSec,
      "transaction",
    );
    expect(
      await t.action(
        internal.payments.node.handlePaymentNotification,
        ignoredPayHook,
      ),
    ).toEqual({ handled: false, late: false });

    const missingPayHook = buildSignedWebhook(
      platform.privateKey,
      "TRANSACTION.SUCCESS",
      {
        amount: { total: 100 },
        appid: APP_ID,
        mchid: MCH_ID,
        out_trade_no: "zoo_does_not_exist",
        trade_state: "SUCCESS",
        transaction_id: "wx_missing",
      },
      nowSec,
      "transaction",
    );
    await expect(
      t.action(
        internal.payments.node.handlePaymentNotification,
        missingPayHook,
      ),
    ).rejects.toThrow();

    const ignoredRefHook = buildSignedWebhook(
      platform.privateKey,
      "OTHER.EVENT",
      { mchid: MCH_ID, out_refund_no: "zooR_1", refund_status: "SUCCESS" },
      nowSec,
      "refund",
    );
    expect(
      await t.action(
        internal.payments.node.handleRefundNotification,
        ignoredRefHook,
      ),
    ).toEqual({ handled: false });

    const emptyStatusRefHook = buildSignedWebhook(
      platform.privateKey,
      "REFUND.SUCCESS",
      { mchid: MCH_ID, out_refund_no: "zooR_1", refund_status: "" },
      nowSec,
      "refund",
    );
    expect(
      await t.action(
        internal.payments.node.handleRefundNotification,
        emptyStatusRefHook,
      ),
    ).toEqual({ handled: false });

    const missingRefHook = buildSignedWebhook(
      platform.privateKey,
      "REFUND.SUCCESS",
      {
        mchid: MCH_ID,
        out_refund_no: "zooR_unknown",
        refund_status: "SUCCESS",
      },
      nowSec,
      "refund",
    );
    await expect(
      t.action(internal.payments.node.handleRefundNotification, missingRefHook),
    ).rejects.toThrow();

    await expect(
      t.action(internal.payments.node.handleRefundNotification, {
        headers: { ...missingRefHook.headers, signature: "bad" },
        rawBody: missingRefHook.rawBody,
      }),
    ).rejects.toThrow();

    const noPayOrder = await seedNodePaymentOrder(t, now);
    expect(
      await t.action(internal.payments.node.closeOrderPayment, {
        orderId: noPayOrder.orderId,
      }),
    ).toEqual({ closed: false, latePaymentApplied: false });

    fetchSpy.mockResolvedValueOnce(new Response(null, { status: 204 }));
    expect(
      await t.action(internal.payments.node.closeOrderPayment, {
        orderId: noPayOrder.orderId,
        outTradeNo: "zoo_direct_close",
      }),
    ).toEqual({ closed: true, latePaymentApplied: false });

    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ code: "SYSTEM_ERROR", message: "err" }), {
        status: 500,
      }),
    );
    expect(
      await t.action(internal.payments.node.closeOrderPayment, {
        orderId: noPayOrder.orderId,
        outTradeNo: "zoo_err_close",
      }),
    ).toEqual({ closed: false, latePaymentApplied: false });

    const expUncertain = await seedNodePaymentOrder(t, now, -5000);
    await t.mutation(internal.payments.ops.preparePayment, {
      now: now - 10_000,
      orderId: expUncertain.orderId,
      ownerId: expUncertain.owner.userId,
    });
    const expPaidLate = await seedNodePaymentOrder(t, now, -5000);
    const expPaidLateAttempt = await t.mutation(
      internal.payments.ops.preparePayment,
      {
        now: now - 10_000,
        orderId: expPaidLate.orderId,
        ownerId: expPaidLate.owner.userId,
      },
    );
    const expNotExist = await seedNodePaymentOrder(t, now, -5000);
    await t.mutation(internal.payments.ops.preparePayment, {
      now: now - 10_000,
      orderId: expNotExist.orderId,
      ownerId: expNotExist.owner.userId,
    });

    fetchSpy
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: "SYSTEM_ERROR", message: "net" }), {
          status: 500,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: "SYSTEM_ERROR", message: "net" }), {
          status: 500,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: "ORDERPAID", message: "paid" }), {
          status: 400,
        }),
      )
      .mockResolvedValueOnce(
        buildSignedWeChatResponse(
          platform.privateKey,
          {
            amount: { total: expPaidLate.amountFen },
            appid: APP_ID,
            mchid: MCH_ID,
            out_trade_no: expPaidLateAttempt.outTradeNo,
            success_time: new Date(now).toISOString(),
            trade_state: "SUCCESS",
            transaction_id: "wx_tx_maint_late",
          },
          nowSec,
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ code: "ORDER_NOT_EXIST", message: "missing" }),
          { status: 404 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ code: "ORDER_NOT_EXIST", message: "missing" }),
          { status: 404 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ code: "SYSTEM_ERROR", message: "refund q err" }),
          { status: 500 },
        ),
      );

    const maintRes = await runReconcileBatch(t);
    expect(maintRes.latePaymentsApplied).toBe(1);
    expect(maintRes.expiredCount).toBe(1);

    await expect(
      t.action(internal.payments.node.handlePaymentNotification, {
        headers: {
          nonce: "",
          serial: "",
          signature: "",
          timestamp: "",
        },
        rawBody: "",
      }),
    ).rejects.toMatchObject({
      data: {
        code: "INVALID_NOTIFICATION",
      },
    });
  });

  test("isolates maintenance mutation errors and treats malformed keys as unconfigured", async () => {
    const { merchant, platform } = makeKeyMaterial();
    const now = Date.now();
    const nowSec = Math.floor(now / 1000);
    const t = createTestConvex();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {
      return;
    });

    stubWeChatPayActionEnv("NOT_A_VALID_PEM", "NOT_A_VALID_PUB_PEM");
    const malformedOrder = await seedNodePaymentOrder(t, now, -5000);

    await expect(
      t.action(internal.payments.node.createChallenge, {
        orderId: malformedOrder.orderId,
        ownerId: malformedOrder.owner.userId,
      }),
    ).rejects.toMatchObject({
      data: {
        code: "PAYMENT_NOT_CONFIGURED",
      },
    });

    await expect(
      t.action(internal.payments.node.handlePaymentNotification, {
        headers: {
          nonce: "",
          serial: "",
          signature: "",
          timestamp: "",
        },
        rawBody: "",
      }),
    ).rejects.toMatchObject({
      data: {
        code: "PAYMENT_NOT_CONFIGURED",
      },
    });

    const malformedMaint = await runReconcileBatch(t);
    expect(malformedMaint.expiredCount).toBe(1);
    expect(errorSpy).toHaveBeenCalled();

    stubWeChatPayActionEnv(merchant.privateKey, platform.publicKey);
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const paidApplyFailOrder = await seedNodePaymentOrder(t, now, -6000);
    const paidApplyFailAttempt = await t.mutation(
      internal.payments.ops.preparePayment,
      {
        now: now - 10_000,
        orderId: paidApplyFailOrder.orderId,
        ownerId: paidApplyFailOrder.owner.userId,
      },
    );
    const healthyExpireOrder = await seedNodePaymentOrder(t, now, -5000);
    await t.mutation(internal.payments.ops.preparePayment, {
      now: now - 10_000,
      orderId: healthyExpireOrder.orderId,
      ownerId: healthyExpireOrder.owner.userId,
    });

    const badRefundOrder = await seedNodePaymentOrder(t, now);
    const badRefundAttempt = await t.mutation(
      internal.payments.ops.preparePayment,
      {
        now,
        orderId: badRefundOrder.orderId,
        ownerId: badRefundOrder.owner.userId,
      },
    );
    await t.mutation(internal.payments.ops.applyPaymentNotice, {
      amountFen: badRefundOrder.amountFen,
      now: now + 500,
      outTradeNo: badRefundAttempt.outTradeNo,
      successAt: now + 500,
      tradeState: "SUCCESS",
      transactionId: "wx_tx_bad_refund_maint",
    });
    const badRefundReq = await t.mutation(internal.payments.ops.requestRefund, {
      now: now + 600,
      orderId: badRefundOrder.orderId,
      ownerId: badRefundOrder.owner.userId,
    });
    await t.mutation(internal.payments.ops.startRefund, {
      actor: "admin",
      id: badRefundReq.id,
    });

    const goodRefundOrder = await seedNodePaymentOrder(t, now);
    const goodRefundAttempt = await t.mutation(
      internal.payments.ops.preparePayment,
      {
        now,
        orderId: goodRefundOrder.orderId,
        ownerId: goodRefundOrder.owner.userId,
      },
    );
    await t.mutation(internal.payments.ops.applyPaymentNotice, {
      amountFen: goodRefundOrder.amountFen,
      now: now + 500,
      outTradeNo: goodRefundAttempt.outTradeNo,
      successAt: now + 500,
      tradeState: "SUCCESS",
      transactionId: "wx_tx_good_refund_maint",
    });
    const goodRefundReq = await t.mutation(
      internal.payments.ops.requestRefund,
      {
        now: now + 600,
        orderId: goodRefundOrder.orderId,
        ownerId: goodRefundOrder.owner.userId,
      },
    );
    await t.mutation(internal.payments.ops.startRefund, {
      actor: "admin",
      id: goodRefundReq.id,
    });

    fetchSpy
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ code: "ORDER_NOT_EXIST", message: "missing" }),
          { status: 404 },
        ),
      )
      .mockResolvedValueOnce(
        buildSignedWeChatResponse(
          platform.privateKey,
          {
            amount: { total: paidApplyFailOrder.amountFen + 100 },
            appid: APP_ID,
            mchid: MCH_ID,
            out_trade_no: paidApplyFailAttempt.outTradeNo,
            success_time: new Date(now).toISOString(),
            trade_state: "SUCCESS",
            transaction_id: "wx_tx_amount_mismatch",
          },
          nowSec,
        ),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(
        buildSignedWeChatResponse(
          platform.privateKey,
          {
            amount: { refund: badRefundOrder.amountFen },
            out_refund_no: badRefundReq.outRefundNo,
            refund_id: "wx_ref_bad_status",
            status: "UNSUPPORTED_STATUS",
          },
          nowSec,
        ),
      )
      .mockResolvedValueOnce(
        buildSignedWeChatResponse(
          platform.privateKey,
          {
            amount: { refund: goodRefundOrder.amountFen },
            out_refund_no: goodRefundReq.outRefundNo,
            refund_id: "wx_ref_good_status",
            status: "SUCCESS",
            success_time: new Date(now + 1000).toISOString(),
          },
          nowSec,
        ),
      );

    const isolatedMaint = await runReconcileBatch(t);
    expect(isolatedMaint).toEqual({
      expiredCount: 1,
      latePaymentsApplied: 0,
      reconciledRefunds: 1,
      reconciledTransfers: 0,
    });

    const postState = await t.run(async (ctx) => ({
      badRefund: await ctx.db.get("refunds", badRefundReq.id),
      goodRefund: await ctx.db.get("refunds", goodRefundReq.id),
      healthyOrder: await ctx.db.get("orders", healthyExpireOrder.orderId),
      paidFailOrder: await ctx.db.get("orders", paidApplyFailOrder.orderId),
      paidFailTask: await ctx.db.get("tasks", paidApplyFailOrder.taskId),
    }));
    expect(postState.paidFailOrder?.status).toBe("UNPAID");
    expect(postState.paidFailTask?.status).toBe("PENDING_PAYMENT");
    expect(postState.healthyOrder?.status).toBe("CANCELLED");
    expect(postState.badRefund?.status).toBe("PROCESSING");
    expect(postState.goodRefund?.status).toBe("SUCCESS");
  });

  test("executes WeChat merchant transfer 1005 end-to-end, >=2000 yuan RSA-OAEP user_name, cancel, sync, maintenance, and admin real refund", async () => {
    vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3210");
    const { merchant, platform } = makeKeyMaterial();
    const now = Date.now();
    const nowSec = Math.floor(now / 1000);
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);

    stubWeChatPayActionEnv(merchant.privateKey, platform.publicKey);
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    expect(
      isWeChatTransferNotExistError(
        new WeChatPayApiError(404, "NOT_EXIST", "missing"),
      ),
    ).toBe(true);
    expect(
      isWeChatTransferNotExistError(
        new WeChatPayApiError(400, "INVALID_REQUEST", "bad"),
      ),
    ).toBe(false);

    const directFetch = vi.fn<typeof fetch>();
    const transferClient = createWeChatPayClient(
      {
        apiBaseUrl: "https://wechat.test",
        apiV3Key: API_V3_KEY,
        appId: APP_ID,
        mchId: MCH_ID,
        merchantPrivateKeyPem: merchant.privateKey,
        merchantSerialNo: MERCHANT_SERIAL,
        paymentNotifyUrl: "https://example.com/notify",
        platformPublicKeyPem: platform.publicKey,
        platformSerialNo: PLATFORM_SERIAL,
        refundNotifyUrl: "https://example.com/refund",
        transferNotifyUrl: "https://example.com/transfer",
      },
      {
        fetchFn: directFetch,
        nonceFn: () => "transfernonce001",
        nowFn: () => nowSec * 1000,
      },
    );

    await expect(
      transferClient.createTransfer({
        amountFen: 0,
        openId: "wx_open_1",
        outBillNo: "wd_bad_amt",
        remark: "test",
      }),
    ).rejects.toThrow("invalid transfer amount");

    await expect(
      transferClient.createTransfer({
        amountFen: 5000,
        openId: "",
        outBillNo: "wd_no_open",
        remark: "test",
      }),
    ).rejects.toThrow("transfer outBillNo and openId are required");

    await expect(
      transferClient.createTransfer({
        amountFen: 200_000,
        openId: "wx_open_1",
        outBillNo: "wd_no_name",
        remark: "test",
      }),
    ).rejects.toThrow();

    directFetch.mockResolvedValueOnce(
      buildSignedWeChatResponse(
        platform.privateKey,
        {
          out_bill_no: "wd_high_amt",
          package_info: "pkg_high_1",
          state: "WAIT_USER_CONFIRM",
          transfer_amount: 200_000,
          transfer_bill_no: "wx_tb_high_1",
        },
        nowSec,
      ),
    );
    const highNotice = await transferClient.createTransfer({
      amountFen: 200_000,
      openId: "wx_open_high",
      outBillNo: "wd_high_amt",
      remark: "大额提现",
      userName: "张三",
    });
    expect(highNotice.state).toBe("WAIT_USER_CONFIRM");
    expect(highNotice.packageInfo).toBe("pkg_high_1");

    const highCall = directFetch.mock.calls[0];
    const highInit = highCall?.[1];
    const highHeaders = new Headers(highInit?.headers);
    expect(highHeaders.get("Wechatpay-Serial")).toBe(PLATFORM_SERIAL);
    const parseFetchBody = <T>(body: BodyInit | null | undefined): T =>
      JSON.parse(typeof body === "string" ? body : "") as T;

    const highBody = parseFetchBody<{
      notify_url: string;
      transfer_scene_id: string;
      transfer_scene_report_infos: Array<{
        info_content: string;
        info_type: string;
      }>;
      user_name: string;
    }>(highInit?.body);
    expect(highBody.transfer_scene_id).toBe("1005");
    expect(highBody.notify_url).toBe("https://example.com/transfer");
    expect(highBody.transfer_scene_report_infos).toHaveLength(2);
    const decryptedName = privateDecrypt(
      {
        key: platform.privateKey,
        oaepHash: "sha1",
        padding: constants.RSA_PKCS1_OAEP_PADDING,
      },
      Buffer.from(highBody.user_name, "base64"),
    ).toString("utf8");
    expect(decryptedName).toBe("张三");

    const badMchHook = buildSignedWebhook(
      platform.privateKey,
      "MCHTRANSFER.BILL.FINISHED",
      {
        mch_id: "9999999999",
        out_bill_no: "wd_high_amt",
        state: "SUCCESS",
        transfer_amount: 200_000,
        transfer_bill_no: "wx_tb_bad_mch",
      },
      nowSec,
      "mch_payment",
    );
    expect(() =>
      transferClient.parseTransferNotification(
        badMchHook.headers,
        badMchHook.rawBody,
      ),
    ).toThrow("transfer notification is for another merchant");

    const seedWithdrawalScenario = async (amountFen = 8500) => {
      const orderSeed = await seedNodePaymentOrder(t, now);
      return await t.run(async (ctx) => {
        await ctx.db.patch("orders", orderSeed.orderId, {
          status: "COMPLETED",
        });
        await ctx.db.patch("tasks", orderSeed.taskId, {
          status: "COMPLETED",
        });
        const settlementId = await ctx.db.insert(
          "settlementRecords",
          makeSettlementDoc(orderSeed.orderId, orderSeed.sitter.userId, {
            baseAmountFen: amountFen,
            channel: "WECHAT_CHANGE",
            eligibleAt: now - 30 * 3_600_000,
            outOrderNo: `settle_${orderSeed.orderId}`,
            ownerFeeFen: 500,
            ownerPayFen: amountFen + 500,
            platformRevenueFen: 500,
            sitterFeeFen: 0,
            sitterPayoutFen: amountFen,
            status: "PROCESSING",
            taskId: orderSeed.taskId,
            updatedAt: now,
          }),
        );
        const withdrawalId = await ctx.db.insert("withdrawalRequests", {
          amountFen,
          channel: "WECHAT_CHANGE",
          channelOrderId: "",
          feeFen: 0,
          netAmountFen: amountFen,
          note: "",
          processedAt: null,
          settlementIds: [settlementId],
          sitterId: orderSeed.sitter.userId,
          status: "PENDING",
          updatedAt: now,
        });
        await ctx.db.patch("settlementRecords", settlementId, {
          withdrawalId,
        });

        return {
          ...orderSeed,
          settlementId,
          withdrawalId,
        };
      });
    };

    const wdSuccess = await seedWithdrawalScenario(200_000);
    await t.run(async (ctx) => {
      await ctx.db.insert("identityVerifications", {
        bizToken: "",
        consentVersion: "2026-01",
        faceVerifyUrl: "",
        idNumber: "11010519491231002X",
        idNumberMask: "1101**********002X",
        provider: "MANUAL_REVIEW",
        realName: "李实名",
        reviewedAt: now,
        reviewedBy: "admin",
        reviewNote: "已核验",
        status: "VERIFIED",
        submittedAt: now,
        updatedAt: now,
        userId: wdSuccess.sitter.userId,
        verifiedAt: now,
      });
    });
    fetchSpy.mockImplementationOnce((_url, init) => {
      const reqBody = parseFetchBody<{
        out_bill_no: string;
        user_name?: string;
      }>(init?.body);
      expect(reqBody.user_name).toBeTruthy();
      return Promise.resolve(
        buildSignedWeChatResponse(
          platform.privateKey,
          {
            out_bill_no: reqBody.out_bill_no,
            package_info: "pkg_live_001",
            state: "WAIT_USER_CONFIRM",
            transfer_amount: 200_000,
            transfer_bill_no: "wx_tb_live_001",
          },
          nowSec,
        ),
      );
    });

    const approvedWd = await asAdmin.action(
      api.marketplace.admin.approveWithdrawal,
      {
        id: wdSuccess.withdrawalId,
        note: "审核通过发薪",
      },
    );
    expect(approvedWd.status).toBe("WAIT_USER_CONFIRM");
    expect(approvedWd.wechatTransferBillNo).toBe("wx_tb_live_001");
    expect(approvedWd.outBillNo).toBeTruthy();

    const sitterEarnings = await t.query(
      internal.marketplace.ops.getStudentEarnings,
      {
        now,
        studentId: wdSuccess.sitter.userId,
      },
    );
    expect(sitterEarnings.withdrawals[0]?.claimParams).toEqual({
      appId: APP_ID,
      mchId: MCH_ID,
      packageInfo: "pkg_live_001",
    });

    const transferHook = buildSignedWebhook(
      platform.privateKey,
      "MCHTRANSFER.BILL.FINISHED",
      {
        mch_id: MCH_ID,
        openid: wdSuccess.sitter.openId,
        out_bill_no: approvedWd.outBillNo,
        state: "SUCCESS",
        transfer_amount: 200_000,
        transfer_bill_no: "wx_tb_live_001",
        update_time: new Date(now + 5000).toISOString(),
      },
      nowSec,
      "mch_payment",
    );
    expect(
      await t.action(
        internal.payments.node.handleTransferNotification,
        transferHook,
      ),
    ).toEqual({ handled: true });

    const paidView = await t.action(
      internal.payments.node.syncWithdrawalForSitter,
      {
        sitterId: wdSuccess.sitter.userId,
        withdrawalId: wdSuccess.withdrawalId,
      },
    );
    expect(paidView.status).toBe("PAID");
    expect(paidView.claimParams).toBeUndefined();

    await expect(
      t.action(internal.payments.node.syncWithdrawalForSitter, {
        sitterId: wdSuccess.owner.userId,
        withdrawalId: wdSuccess.withdrawalId,
      }),
    ).rejects.toThrow();

    const wdCancel = await seedWithdrawalScenario(6500);
    fetchSpy.mockImplementationOnce((_url, init) => {
      const reqBody = parseFetchBody<{ out_bill_no: string }>(init?.body);
      return Promise.resolve(
        buildSignedWeChatResponse(
          platform.privateKey,
          {
            out_bill_no: reqBody.out_bill_no,
            package_info: "pkg_cancel_001",
            state: "WAIT_USER_CONFIRM",
            transfer_amount: 6500,
            transfer_bill_no: "wx_tb_cancel_001",
          },
          nowSec,
        ),
      );
    });
    const waitCancelWd = await asAdmin.action(
      api.marketplace.admin.approveWithdrawal,
      { id: wdCancel.withdrawalId },
    );
    fetchSpy.mockResolvedValueOnce(
      buildSignedWeChatResponse(
        platform.privateKey,
        {
          out_bill_no: waitCancelWd.outBillNo,
          state: "CANCELING",
          transfer_bill_no: "wx_tb_cancel_001",
        },
        nowSec,
      ),
    );
    const cancelingWd = await asAdmin.action(
      api.marketplace.admin.cancelWithdrawal,
      {
        id: wdCancel.withdrawalId,
        reason: "信息有误撤销",
      },
    );
    expect(cancelingWd.transferState).toBe("CANCELING");

    fetchSpy.mockResolvedValueOnce(
      buildSignedWeChatResponse(
        platform.privateKey,
        {
          fail_reason: "商户主动撤销",
          out_bill_no: waitCancelWd.outBillNo,
          state: "CANCELLED",
          transfer_amount: 6500,
          transfer_bill_no: "wx_tb_cancel_001",
        },
        nowSec,
      ),
    );
    const cancelledWd = await asAdmin.action(
      api.marketplace.admin.syncWithdrawal,
      { id: wdCancel.withdrawalId },
    );
    expect(cancelledWd.status).toBe("CANCELLED");

    const releasedAfterCancel = await t.run(
      async (ctx) =>
        await ctx.db.get("settlementRecords", wdCancel.settlementId),
    );
    expect(releasedAfterCancel).toMatchObject({
      status: "ELIGIBLE",
      withdrawalId: null,
    });

    const wd4xx = await seedWithdrawalScenario(5500);
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ code: "NOT_ENOUGH", message: "运营账户余额不足" }),
        { status: 403 },
      ),
    );
    await expect(
      asAdmin.action(api.marketplace.admin.approveWithdrawal, {
        id: wd4xx.withdrawalId,
      }),
    ).rejects.toThrow();

    const wd4xxDoc = await t.run(async (ctx) => ({
      settlement: await ctx.db.get("settlementRecords", wd4xx.settlementId),
      withdrawal: await ctx.db.get("withdrawalRequests", wd4xx.withdrawalId),
    }));
    expect(wd4xxDoc.withdrawal?.status).toBe("FAILED");
    expect(wd4xxDoc.withdrawal?.transferFailReason).toContain(
      "运营账户余额不足",
    );
    expect(wd4xxDoc.settlement).toMatchObject({
      status: "ELIGIBLE",
      withdrawalId: null,
    });

    const wd5xx = await seedWithdrawalScenario(5600);
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ code: "SYSTEM_ERROR", message: "upstream timeout" }),
        { status: 500 },
      ),
    );
    await expect(
      asAdmin.action(api.marketplace.admin.approveWithdrawal, {
        id: wd5xx.withdrawalId,
      }),
    ).rejects.toThrow();

    const wd5xxDoc = await t.run(
      async (ctx) => await ctx.db.get("withdrawalRequests", wd5xx.withdrawalId),
    );
    expect(wd5xxDoc?.status).toBe("PROCESSING");

    const wdMaintWait = await seedWithdrawalScenario(5700);
    fetchSpy.mockImplementationOnce((_url, init) => {
      const reqBody = parseFetchBody<{ out_bill_no: string }>(init?.body);
      return Promise.resolve(
        buildSignedWeChatResponse(
          platform.privateKey,
          {
            out_bill_no: reqBody.out_bill_no,
            package_info: "pkg_maint_001",
            state: "WAIT_USER_CONFIRM",
            transfer_amount: 5700,
            transfer_bill_no: "wx_tb_maint_001",
          },
          nowSec,
        ),
      );
    });
    const wdMaintWaitRes = await asAdmin.action(
      api.marketplace.admin.approveWithdrawal,
      { id: wdMaintWait.withdrawalId },
    );

    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ code: "NOT_EXIST", message: "transfer missing" }),
        { status: 404 },
      ),
    );
    fetchSpy.mockResolvedValueOnce(
      buildSignedWeChatResponse(
        platform.privateKey,
        {
          mch_id: MCH_ID,
          openid: wdMaintWait.sitter.openId,
          out_bill_no: wdMaintWaitRes.outBillNo,
          state: "SUCCESS",
          transfer_amount: 5700,
          transfer_bill_no: "wx_tb_maint_001",
        },
        nowSec,
      ),
    );

    const maintTransferWithinGrace = await runReconcileBatch(t, {
      batchSize: 10,
    });
    expect(maintTransferWithinGrace.reconciledTransfers).toBe(1);

    const wdWithinGrace = await t.run(async (ctx) => ({
      paidWd: await ctx.db.get("withdrawalRequests", wdMaintWait.withdrawalId),
      pendingWd: await ctx.db.get("withdrawalRequests", wd5xx.withdrawalId),
    }));
    expect(wdWithinGrace.pendingWd?.status).toBe("PROCESSING");
    expect(wdWithinGrace.paidWd?.status).toBe("PAID");

    await t.run(async (ctx) => {
      await ctx.db.patch("withdrawalRequests", wd5xx.withdrawalId, {
        updatedAt: now - 10 * 60 * 1000,
      });
    });
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ code: "NOT_EXIST", message: "transfer missing" }),
        { status: 404 },
      ),
    );
    const maintTransferAfterGrace = await runReconcileBatch(t, {
      batchSize: 10,
    });
    expect(maintTransferAfterGrace.reconciledTransfers).toBe(1);

    const wdAfterGrace = await t.run(async (ctx) => ({
      failedWd: await ctx.db.get("withdrawalRequests", wd5xx.withdrawalId),
      settlement: await ctx.db.get("settlementRecords", wd5xx.settlementId),
    }));
    expect(wdAfterGrace.failedWd?.status).toBe("FAILED");
    expect(wdAfterGrace.settlement).toMatchObject({
      status: "ELIGIBLE",
      withdrawalId: null,
    });

    const refundSeed = await seedNodePaymentOrder(t, now);
    const refundAttempt = await t.mutation(
      internal.payments.ops.preparePayment,
      {
        now,
        orderId: refundSeed.orderId,
        ownerId: refundSeed.owner.userId,
      },
    );
    await t.mutation(internal.payments.ops.applyPaymentNotice, {
      amountFen: refundSeed.amountFen,
      now: now + 1000,
      outTradeNo: refundAttempt.outTradeNo,
      successAt: now + 1000,
      tradeState: "SUCCESS",
      transactionId: "wx_tx_admin_refund_real",
    });
    const refundReq = await t.mutation(internal.payments.ops.requestRefund, {
      now: now + 2000,
      orderId: refundSeed.orderId,
      ownerId: refundSeed.owner.userId,
      reason: "真实微信退款闭环测试",
    });
    fetchSpy.mockResolvedValueOnce(
      buildSignedWeChatResponse(
        platform.privateKey,
        {
          amount: { refund: refundSeed.amountFen, total: refundSeed.amountFen },
          out_refund_no: refundReq.outRefundNo,
          refund_id: "wx_ref_admin_real_1",
          status: "PROCESSING",
        },
        nowSec,
      ),
    );
    const realApprovedRefund = await asAdmin.action(
      api.orders.admin.approveRefund,
      { id: refundReq.id },
    );
    expect(realApprovedRefund).toMatchObject({
      _id: refundReq.id,
      status: "PROCESSING",
    });
  });

  test("blocks double-payout race, enforces strict mchid/amount/openId verification, and keeps NOTPAY/USERPAYING orders from expiring", async () => {
    vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3210");
    const { merchant, platform } = makeKeyMaterial();
    const now = Date.now();
    const nowSec = Math.floor(now / 1000);
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);

    stubWeChatPayActionEnv(merchant.privateKey, platform.publicKey);
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {
      return;
    });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {
      return;
    });

    const directFetch = vi.fn<typeof fetch>();
    const client = createWeChatPayClient(
      {
        apiBaseUrl: "https://wechat.test",
        apiV3Key: API_V3_KEY,
        appId: APP_ID,
        mchId: MCH_ID,
        merchantPrivateKeyPem: merchant.privateKey,
        merchantSerialNo: MERCHANT_SERIAL,
        paymentNotifyUrl: "https://example.com/notify",
        platformPublicKeyPem: platform.publicKey,
        platformSerialNo: PLATFORM_SERIAL,
        refundNotifyUrl: "https://example.com/refund",
        transferNotifyUrl: "https://example.com/transfer",
      },
      {
        fetchFn: directFetch,
        nonceFn: () => "strictmchnonce01",
        nowFn: () => nowSec * 1000,
      },
    );

    const missingMchRefundHook = buildSignedWebhook(
      platform.privateKey,
      "REFUND.SUCCESS",
      {
        amount: { refund: 5000 },
        out_refund_no: "zooR_missing_mch",
        refund_id: "wx_ref_no_mch",
        refund_status: "SUCCESS",
      },
      nowSec,
      "refund",
    );
    expect(() =>
      client.parseRefundNotification(
        missingMchRefundHook.headers,
        missingMchRefundHook.rawBody,
      ),
    ).toThrow("refund notification is for another merchant");

    const missingMchTransferHook = buildSignedWebhook(
      platform.privateKey,
      "MCHTRANSFER.BILL.FINISHED",
      {
        openid: "wx_open_1",
        out_bill_no: "W_missing_mch",
        state: "SUCCESS",
        transfer_amount: 5000,
        transfer_bill_no: "wx_tb_no_mch",
      },
      nowSec,
      "mch_payment",
    );
    expect(() =>
      client.parseTransferNotification(
        missingMchTransferHook.headers,
        missingMchTransferHook.rawBody,
      ),
    ).toThrow("transfer notification is for another merchant");

    directFetch.mockResolvedValueOnce(
      buildSignedWeChatResponse(
        platform.privateKey,
        {
          mch_id: "9999999999",
          out_bill_no: "W_query_bad_mch",
          state: "SUCCESS",
          transfer_amount: 5000,
        },
        nowSec,
      ),
    );
    await expect(client.queryTransfer("W_query_bad_mch")).rejects.toThrow(
      "wechat transfer query returned another merchant",
    );

    const raceOrder = await seedNodePaymentOrder(t, now);
    const raceWd = await t.run(async (ctx) => {
      await ctx.db.patch("orders", raceOrder.orderId, { status: "COMPLETED" });
      await ctx.db.patch("tasks", raceOrder.taskId, { status: "COMPLETED" });
      const settlementId = await ctx.db.insert(
        "settlementRecords",
        makeSettlementDoc(raceOrder.orderId, raceOrder.sitter.userId, {
          baseAmountFen: 6000,
          channel: "WECHAT_CHANGE",
          eligibleAt: now - 30 * 3_600_000,
          outOrderNo: `settle_race_${raceOrder.orderId}`,
          ownerFeeFen: 360,
          ownerPayFen: 6360,
          platformRevenueFen: 360,
          sitterFeeFen: 0,
          sitterPayoutFen: 6000,
          status: "PROCESSING",
          taskId: raceOrder.taskId,
          updatedAt: now - 30 * 60 * 1000,
        }),
      );
      const withdrawalId = await ctx.db.insert("withdrawalRequests", {
        amountFen: 6000,
        channel: "WECHAT_CHANGE",
        channelOrderId: "",
        feeFen: 0,
        netAmountFen: 6000,
        note: "",
        outBillNo: "W_sitter_sync_race_1",
        processedAt: null,
        settlementIds: [settlementId],
        sitterId: raceOrder.sitter.userId,
        status: "PROCESSING",
        updatedAt: now - 30 * 60 * 1000,
      });
      await ctx.db.patch("settlementRecords", settlementId, { withdrawalId });

      return { settlementId, withdrawalId };
    });

    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ code: "NOT_FOUND", message: "in-flight create" }),
        { status: 404 },
      ),
    );
    const sitterSyncResult = await t.action(
      internal.payments.node.syncWithdrawalForSitter,
      {
        sitterId: raceOrder.sitter.userId,
        withdrawalId: raceWd.withdrawalId,
      },
    );
    expect(sitterSyncResult.status).toBe("PROCESSING");

    const postSitterSync = await t.run(async (ctx) => ({
      settlement: await ctx.db.get("settlementRecords", raceWd.settlementId),
      withdrawal: await ctx.db.get("withdrawalRequests", raceWd.withdrawalId),
    }));
    expect(postSitterSync.withdrawal?.status).toBe("PROCESSING");
    expect(postSitterSync.settlement?.status).toBe("PROCESSING");
    expect(postSitterSync.settlement?.withdrawalId).toBe(raceWd.withdrawalId);

    await t.run(async (ctx) => {
      await ctx.db.patch("withdrawalRequests", raceWd.withdrawalId, {
        updatedAt: now,
      });
    });
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ code: "NOT_FOUND", message: "in-flight create" }),
        { status: 404 },
      ),
    );
    const adminSyncWithinGrace = await asAdmin.action(
      api.marketplace.admin.syncWithdrawal,
      { id: raceWd.withdrawalId },
    );
    expect(adminSyncWithinGrace.status).toBe("PROCESSING");

    const wrongAmountHook = buildSignedWebhook(
      platform.privateKey,
      "MCHTRANSFER.BILL.FINISHED",
      {
        mch_id: MCH_ID,
        openid: raceOrder.sitter.openId,
        out_bill_no: "W_sitter_sync_race_1",
        state: "SUCCESS",
        transfer_amount: 5999,
        transfer_bill_no: "wx_tb_bad_amt",
      },
      nowSec,
      "mch_payment",
    );
    await expect(
      t.action(
        internal.payments.node.handleTransferNotification,
        wrongAmountHook,
      ),
    ).rejects.toMatchObject({ data: { code: "NOTIFICATION_FAILED" } });

    const missingOpenIdHook = buildSignedWebhook(
      platform.privateKey,
      "MCHTRANSFER.BILL.FINISHED",
      {
        mch_id: MCH_ID,
        out_bill_no: "W_sitter_sync_race_1",
        state: "SUCCESS",
        transfer_amount: 6000,
        transfer_bill_no: "wx_tb_no_openid",
      },
      nowSec,
      "mch_payment",
    );
    await expect(
      t.action(
        internal.payments.node.handleTransferNotification,
        missingOpenIdHook,
      ),
    ).rejects.toMatchObject({ data: { code: "NOTIFICATION_FAILED" } });

    await t.run(async (ctx) => {
      await ctx.db.patch("withdrawalRequests", raceWd.withdrawalId, {
        status: "FAILED",
      });
    });
    const conflictSuccessHook = buildSignedWebhook(
      platform.privateKey,
      "MCHTRANSFER.BILL.FINISHED",
      {
        mch_id: MCH_ID,
        openid: raceOrder.sitter.openId,
        out_bill_no: "W_sitter_sync_race_1",
        state: "SUCCESS",
        transfer_amount: 6000,
        transfer_bill_no: "wx_tb_double_payout_alarm",
      },
      nowSec,
      "mch_payment",
    );
    await expect(
      t.action(
        internal.payments.node.handleTransferNotification,
        conflictSuccessHook,
      ),
    ).rejects.toMatchObject({ data: { code: "NOTIFICATION_FAILED" } });
    expect(errorSpy).toHaveBeenCalled();

    const notPayOrder = await seedNodePaymentOrder(t, now, -5000);
    const notPayAttempt = await t.mutation(
      internal.payments.ops.preparePayment,
      {
        now: now - 10_000,
        orderId: notPayOrder.orderId,
        ownerId: notPayOrder.owner.userId,
      },
    );
    fetchSpy
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: "SYSTEM_ERROR", message: "err" }), {
          status: 500,
        }),
      )
      .mockResolvedValueOnce(
        buildSignedWeChatResponse(
          platform.privateKey,
          {
            amount: { total: notPayOrder.amountFen },
            appid: APP_ID,
            mchid: MCH_ID,
            out_trade_no: notPayAttempt.outTradeNo,
            trade_state: "NOTPAY",
          },
          nowSec,
        ),
      );
    const notPayReconcile = await t.action(
      internal.payments.node.reconcileExpiredPendingPayment,
      {
        orderId: notPayOrder.orderId,
        outTradeNo: notPayAttempt.outTradeNo,
        taskId: notPayOrder.taskId,
      },
    );
    expect(notPayReconcile).toEqual({
      expired: false,
      latePaymentApplied: false,
    });
    expect(
      (
        await t.run(
          async (ctx) => await ctx.db.get("orders", notPayOrder.orderId),
        )
      )?.status,
    ).toBe("UNPAID");

    fetchSpy
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ code: "USERPAYING", message: "paying" }),
          { status: 400 },
        ),
      )
      .mockResolvedValueOnce(
        buildSignedWeChatResponse(
          platform.privateKey,
          {
            amount: { total: notPayOrder.amountFen },
            appid: APP_ID,
            mchid: MCH_ID,
            out_trade_no: notPayAttempt.outTradeNo,
            trade_state: "USERPAYING",
          },
          nowSec,
        ),
      );
    const userPayingReconcile = await t.action(
      internal.payments.node.reconcileExpiredPendingPayment,
      {
        orderId: notPayOrder.orderId,
        outTradeNo: notPayAttempt.outTradeNo,
        taskId: notPayOrder.taskId,
      },
    );
    expect(userPayingReconcile).toEqual({
      expired: false,
      latePaymentApplied: false,
    });
    expect(warnSpy).toHaveBeenCalled();

    fetchSpy
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: "SYSTEM_ERROR", message: "err" }), {
          status: 500,
        }),
      )
      .mockResolvedValueOnce(
        buildSignedWeChatResponse(
          platform.privateKey,
          {
            amount: { total: notPayOrder.amountFen },
            appid: APP_ID,
            mchid: MCH_ID,
            out_trade_no: notPayAttempt.outTradeNo,
            trade_state: "CLOSED",
          },
          nowSec,
        ),
      );
    const closedStateReconcile = await t.action(
      internal.payments.node.reconcileExpiredPendingPayment,
      {
        orderId: notPayOrder.orderId,
        outTradeNo: notPayAttempt.outTradeNo,
        taskId: notPayOrder.taskId,
      },
    );
    expect(closedStateReconcile).toEqual({
      expired: true,
      latePaymentApplied: false,
    });

    const orderClosedErrOrder = await seedNodePaymentOrder(t, now, -5000);
    const orderClosedErrAttempt = await t.mutation(
      internal.payments.ops.preparePayment,
      {
        now: now - 10_000,
        orderId: orderClosedErrOrder.orderId,
        ownerId: orderClosedErrOrder.owner.userId,
      },
    );
    fetchSpy
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ code: "ORDERCLOSED", message: "already closed" }),
          { status: 400 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ code: "SYSTEM_ERROR", message: "query timeout" }),
          { status: 500 },
        ),
      );
    const orderClosedReconcile = await t.action(
      internal.payments.node.reconcileExpiredPendingPayment,
      {
        orderId: orderClosedErrOrder.orderId,
        outTradeNo: orderClosedErrAttempt.outTradeNo,
        taskId: orderClosedErrOrder.taskId,
      },
    );
    expect(orderClosedReconcile).toEqual({
      expired: true,
      latePaymentApplied: false,
    });
  });

  test("executes per-item Workpool reconciliation actions with and without WeChat Pay config", async () => {
    const { merchant, platform } = makeKeyMaterial();
    const now = Date.now();
    const nowSec = Math.floor(now / 1000);
    const t = createTestConvex();

    const unconfiguredExpired = await seedNodePaymentOrder(t, now, -5000);
    const unconfiguredResult = await t.action(
      internal.payments.node.reconcileExpiredPendingPayment,
      {
        orderId: unconfiguredExpired.orderId,
        outTradeNo: "",
        taskId: unconfiguredExpired.taskId,
      },
    );
    expect(unconfiguredResult).toEqual({
      expired: true,
      latePaymentApplied: false,
    });

    const refundSeed = await seedNodePaymentOrder(t, now);
    const attempt = await t.mutation(internal.payments.ops.preparePayment, {
      now,
      orderId: refundSeed.orderId,
      ownerId: refundSeed.owner.userId,
    });
    await t.mutation(internal.payments.ops.applyPaymentNotice, {
      amountFen: refundSeed.amountFen,
      now: now + 500,
      outTradeNo: attempt.outTradeNo,
      successAt: now + 500,
      tradeState: "SUCCESS",
      transactionId: "wx_tx_workpool_item",
    });
    stubWeChatPayActionEnv(merchant.privateKey, platform.publicKey);
    const refundReq = await t.mutation(internal.payments.ops.requestRefund, {
      now: now + 600,
      orderId: refundSeed.orderId,
      ownerId: refundSeed.owner.userId,
    });
    await t.mutation(internal.payments.ops.startRefund, {
      actor: "admin",
      id: refundReq.id,
    });

    const wdId = await t.run(async (ctx) => {
      return await ctx.db.insert("withdrawalRequests", {
        amountFen: 5000,
        channel: "WECHAT_CHANGE",
        channelOrderId: "",
        feeFen: 0,
        netAmountFen: 5000,
        note: "",
        outBillNo: "W_workpool_item_1",
        processedAt: null,
        settlementIds: [],
        sitterId: refundSeed.sitter.userId,
        status: "PROCESSING",
        updatedAt: now,
      });
    });

    vi.unstubAllEnvs();
    expect(
      await t.action(internal.payments.node.reconcileProcessingRefund, {
        amountFen: refundSeed.amountFen,
        outRefundNo: refundReq.outRefundNo,
        outTradeNo: attempt.outTradeNo,
        reason: refundReq.reason,
        refundId: refundReq.id,
        totalFen: refundSeed.amountFen,
      }),
    ).toEqual({ reconciled: false });
    expect(
      await t.action(internal.payments.node.reconcileInFlightTransfer, {
        amountFen: 5000,
        outBillNo: "W_workpool_item_1",
        status: "PROCESSING",
        withdrawalId: wdId,
      }),
    ).toEqual({ reconciled: false });

    stubWeChatPayActionEnv(merchant.privateKey, platform.publicKey);
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    fetchSpy.mockResolvedValueOnce(
      buildSignedWeChatResponse(
        platform.privateKey,
        {
          amount: { refund: refundSeed.amountFen, total: refundSeed.amountFen },
          out_refund_no: refundReq.outRefundNo,
          refund_id: "wx_ref_workpool_ok",
          status: "SUCCESS",
          success_time: new Date(now + 1000).toISOString(),
        },
        nowSec,
      ),
    );
    expect(
      await t.action(internal.payments.node.reconcileProcessingRefund, {
        amountFen: refundSeed.amountFen,
        outRefundNo: refundReq.outRefundNo,
        outTradeNo: attempt.outTradeNo,
        reason: refundReq.reason,
        refundId: refundReq.id,
        totalFen: refundSeed.amountFen,
      }),
    ).toEqual({ reconciled: true });

    fetchSpy.mockResolvedValueOnce(
      buildSignedWeChatResponse(
        platform.privateKey,
        {
          mch_id: MCH_ID,
          openid: refundSeed.sitter.openId,
          out_bill_no: "W_workpool_item_1",
          state: "SUCCESS",
          transfer_amount: 5000,
          transfer_bill_no: "wx_tb_workpool_ok",
        },
        nowSec,
      ),
    );
    expect(
      await t.action(internal.payments.node.reconcileInFlightTransfer, {
        amountFen: 5000,
        outBillNo: "W_workpool_item_1",
        status: "PROCESSING",
        withdrawalId: wdId,
      }),
    ).toEqual({ reconciled: true });
  });

  test("enforces Wave 2 payment/refund/transfer safety: createChallenge conflict, 429/409 non-auto-fail, strict integer amounts, atomic refund webhook, and cancel audit/rollback", async () => {
    vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3210");
    const { merchant, platform } = makeKeyMaterial();
    const now = Date.now();
    const nowSec = Math.floor(now / 1000);
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);
    stubWeChatPayActionEnv(merchant.privateKey, platform.publicKey);
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {
      return;
    });

    const directFetch = vi.fn<typeof fetch>();
    const client = createWeChatPayClient(
      {
        apiBaseUrl: "https://wechat.test",
        apiV3Key: API_V3_KEY,
        appId: APP_ID,
        mchId: MCH_ID,
        merchantPrivateKeyPem: merchant.privateKey,
        merchantSerialNo: MERCHANT_SERIAL,
        paymentNotifyUrl: "https://example.com/notify",
        platformPublicKeyPem: platform.publicKey,
        platformSerialNo: PLATFORM_SERIAL,
        refundNotifyUrl: "https://example.com/refund",
        transferNotifyUrl: "https://example.com/transfer",
      },
      {
        fetchFn: directFetch,
        nonceFn: () => "strictnonce12345",
        nowFn: () => nowSec * 1000,
      },
    );

    directFetch.mockResolvedValueOnce(
      buildSignedWeChatResponse(
        platform.privateKey,
        {
          amount: { refund: 4500.5, total: 4500 },
          out_refund_no: "zooR_frac",
          refund_id: "r_frac",
          status: "SUCCESS",
        },
        nowSec,
      ),
    );
    await expect(
      client.createRefund({
        outRefundNo: "zooR_frac",
        outTradeNo: "zoo_1",
        reason: "test",
        refundFen: 4500,
        totalFen: 4500,
      }),
    ).rejects.toThrow();

    directFetch.mockResolvedValueOnce(
      buildSignedWeChatResponse(
        platform.privateKey,
        {
          out_refund_no: "zooR_missing_amt",
          refund_id: "r_missing",
          status: "SUCCESS",
        },
        nowSec,
      ),
    );
    await expect(
      client.createRefund({
        outRefundNo: "zooR_missing_amt",
        outTradeNo: "zoo_1",
        reason: "test",
        refundFen: 4500,
        totalFen: 4500,
      }),
    ).rejects.toThrow("mismatched refund amount");

    directFetch.mockResolvedValueOnce(
      buildSignedWeChatResponse(
        platform.privateKey,
        {
          out_bill_no: "W_mismatch_1",
          state: "WAIT_USER_CONFIRM",
          transfer_amount: 4999,
          transfer_bill_no: "wx_tb_mismatch",
        },
        nowSec,
      ),
    );
    await expect(
      client.createTransfer({
        amountFen: 5000,
        openId: "wx_open_1",
        outBillNo: "W_mismatch_1",
        remark: "test",
      }),
    ).rejects.toThrow("mismatched transfer_amount");

    const raceChallengeSeed = await seedNodePaymentOrder(t, now);
    fetchSpy.mockImplementationOnce(async () => {
      await t.run(async (ctx) => {
        const payment = await ctx.db
          .query("payments")
          .withIndex("by_order_id", (q) =>
            q.eq("orderId", raceChallengeSeed.orderId),
          )
          .first();

        if (payment !== null) {
          await ctx.db.patch("payments", payment._id, { status: "CLOSED" });
        }
      });

      return buildSignedWeChatResponse(
        platform.privateKey,
        { prepay_id: "prepay_stale_race" },
        nowSec,
      );
    });
    await expect(
      t.action(internal.payments.node.createChallenge, {
        orderId: raceChallengeSeed.orderId,
        ownerId: raceChallengeSeed.owner.userId,
      }),
    ).rejects.toMatchObject({
      data: { code: "CONFLICT" },
    });

    const refundRetrySeed = await seedNodePaymentOrder(t, now);
    const refundRetryAttempt = await t.mutation(
      internal.payments.ops.preparePayment,
      {
        now,
        orderId: refundRetrySeed.orderId,
        ownerId: refundRetrySeed.owner.userId,
      },
    );
    await t.mutation(internal.payments.ops.applyPaymentNotice, {
      amountFen: refundRetrySeed.amountFen,
      now: now + 500,
      outTradeNo: refundRetryAttempt.outTradeNo,
      successAt: now + 500,
      tradeState: "SUCCESS",
      transactionId: "wx_tx_retry_429",
    });
    const refund429 = await t.mutation(internal.payments.ops.requestRefund, {
      now: now + 1000,
      orderId: refundRetrySeed.orderId,
      ownerId: refundRetrySeed.owner.userId,
    });

    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ code: "FREQUENCY_LIMITED", message: "rate limited" }),
        { status: 429 },
      ),
    );
    await expect(
      t.action(internal.payments.node.approveRefund, {
        refundId: refund429.id,
        reviewer: "admin",
      }),
    ).rejects.toThrow();

    const refundDocAfter429 = await t.run(
      async (ctx) => await ctx.db.get("refunds", refund429.id),
    );
    expect(refundDocAfter429?.status).toBe("PROCESSING");

    fetchSpy.mockResolvedValueOnce(
      buildSignedWeChatResponse(
        platform.privateKey,
        {
          out_refund_no: refund429.outRefundNo,
          refund_id: "wx_ref_zero_amt",
          status: "SUCCESS",
        },
        nowSec,
      ),
    );
    expect(
      await t.action(internal.payments.node.reconcileProcessingRefund, {
        amountFen: refundRetrySeed.amountFen,
        outRefundNo: refund429.outRefundNo,
        outTradeNo: refundRetryAttempt.outTradeNo,
        reason: refund429.reason,
        refundId: refund429.id,
        totalFen: refundRetrySeed.amountFen,
      }),
    ).toEqual({ reconciled: false });

    const refundHook = buildSignedWebhook(
      platform.privateKey,
      "REFUND.SUCCESS",
      {
        amount: { refund: refundRetrySeed.amountFen },
        mchid: MCH_ID,
        out_refund_no: refund429.outRefundNo,
        refund_id: "wx_ref_atomic_hook",
        refund_status: "SUCCESS",
        success_time: new Date(now + 2000).toISOString(),
      },
      nowSec,
      "refund",
    );
    expect(
      await t.action(
        internal.payments.node.handleRefundNotification,
        refundHook,
      ),
    ).toEqual({ handled: true });

    const wd409Seed = await seedNodePaymentOrder(t, now);
    const wd409Id = await t.run(async (ctx) => {
      await ctx.db.patch("orders", wd409Seed.orderId, { status: "COMPLETED" });
      await ctx.db.patch("tasks", wd409Seed.taskId, { status: "COMPLETED" });
      const sid = await ctx.db.insert(
        "settlementRecords",
        makeSettlementDoc(wd409Seed.orderId, wd409Seed.sitter.userId, {
          baseAmountFen: 5000,
          channel: "WECHAT_CHANGE",
          eligibleAt: now - 30 * 3_600_000,
          outOrderNo: `settle_409_${wd409Seed.orderId}`,
          ownerFeeFen: 300,
          ownerPayFen: 5300,
          platformRevenueFen: 300,
          sitterFeeFen: 0,
          sitterPayoutFen: 5000,
          status: "PROCESSING",
          taskId: wd409Seed.taskId,
          updatedAt: now,
        }),
      );
      const wid = await ctx.db.insert("withdrawalRequests", {
        amountFen: 5000,
        channel: "WECHAT_CHANGE",
        channelOrderId: "",
        feeFen: 0,
        netAmountFen: 5000,
        note: "原备注",
        processedAt: null,
        settlementIds: [sid],
        sitterId: wd409Seed.sitter.userId,
        status: "PENDING",
        updatedAt: now,
      });
      await ctx.db.patch("settlementRecords", sid, { withdrawalId: wid });

      return wid;
    });

    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ code: "ALREADY_EXISTS", message: "conflict" }),
        { status: 409 },
      ),
    );
    await expect(
      asAdmin.action(api.marketplace.admin.approveWithdrawal, {
        id: wd409Id,
      }),
    ).rejects.toThrow();

    const wdAfter409 = await t.run(
      async (ctx) => await ctx.db.get("withdrawalRequests", wd409Id),
    );
    expect(wdAfter409?.status).toBe("PROCESSING");

    await t.mutation(internal.marketplace.ops.applyWithdrawalTransferResult, {
      amountFen: 5000,
      now: now + 1000,
      outBillNo: wdAfter409?.outBillNo ?? "",
      packageInfo: "pkg_cancel_test_409",
      state: "WAIT_USER_CONFIRM",
      transferBillNo: "wx_tb_cancel_test_409",
      withdrawalId: wd409Id,
    });

    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ code: "INVALID_REQUEST", message: "cannot cancel" }),
        { status: 400 },
      ),
    );
    await expect(
      asAdmin.action(api.marketplace.admin.cancelWithdrawal, {
        id: wd409Id,
        reason: "无效撤销",
      }),
    ).rejects.toThrow();

    const afterRejectedCancel = await t.run(async (ctx) => ({
      audits: await ctx.db
        .query("adminAuditLogs")
        .withIndex("by_action", (q) => q.eq("action", "WITHDRAWAL_CANCEL"))
        .take(10),
      withdrawal: await ctx.db.get("withdrawalRequests", wd409Id),
    }));
    expect(afterRejectedCancel.withdrawal?.transferState).toBe(
      "WAIT_USER_CONFIRM",
    );
    expect(afterRejectedCancel.withdrawal?.note).toBe("原备注");
    expect(
      afterRejectedCancel.audits.some((a) => a.resourceId === wd409Id),
    ).toBe(false);

    fetchSpy.mockResolvedValueOnce(
      buildSignedWeChatResponse(
        platform.privateKey,
        {
          out_bill_no: wdAfter409?.outBillNo ?? "",
          state: "CANCELING",
          transfer_bill_no: "wx_tb_cancel_audit",
        },
        nowSec,
      ),
    );
    const acceptedCancel = await asAdmin.action(
      api.marketplace.admin.cancelWithdrawal,
      {
        id: wd409Id,
        reason: "确认撤销打款",
      },
    );
    expect(acceptedCancel.transferState).toBe("CANCELING");
    const cancelAudits = await t.run(
      async (ctx) =>
        await ctx.db
          .query("adminAuditLogs")
          .withIndex("by_action", (q) => q.eq("action", "WITHDRAWAL_CANCEL"))
          .take(10),
    );
    expect(cancelAudits.some((a) => a.resourceId === wd409Id)).toBe(true);
    expect(errorSpy).toHaveBeenCalled();
  });

  test("supports Wave 3 zero-downtime platform key rotation, upfront Content-Length guard, required transferNotifyUrl, and enqueueReconcileMaintenance", async () => {
    const { merchant, platform: primaryPlatform } = makeKeyMaterial();
    const { platform: secondaryPlatform } = makeKeyMaterial();
    const secondarySerial = "PUB_KEY_ID_SECONDARY";
    const now = Date.now();
    const nowSec = Math.floor(now / 1000);

    stubWeChatPayActionEnv(
      merchant.privateKey.replaceAll("\n", "\\n"),
      primaryPlatform.publicKey.replaceAll("\n", "\\n"),
    );

    vi.stubEnv("WECHAT_PAY_PLATFORM_SECONDARY_SERIAL_NO", secondarySerial);
    const partialSecondaryConfig = resolveWeChatPayConfigFromEnv();
    expect(partialSecondaryConfig).not.toBeNull();
    expect(partialSecondaryConfig?.platformSecondarySerialNo).toBeUndefined();
    expect(
      partialSecondaryConfig?.platformSecondaryPublicKeyPem,
    ).toBeUndefined();

    vi.stubEnv(
      "WECHAT_PAY_PLATFORM_SECONDARY_PUBLIC_KEY_PEM",
      secondaryPlatform.publicKey.replaceAll("\n", "\\n"),
    );
    const rotatedConfig = resolveWeChatPayConfigFromEnv();
    expect(rotatedConfig?.platformSecondarySerialNo).toBe(secondarySerial);
    expect(rotatedConfig?.platformSecondaryPublicKeyPem).toContain(
      "BEGIN PUBLIC KEY",
    );
    expect(rotatedConfig?.transferNotifyUrl).toBe(
      "https://site.homepet.cn/v1/transfers/wechat/notify",
    );

    vi.stubEnv("CONVEX_SITE_URL", "");
    vi.stubEnv("WECHAT_PAY_NOTIFY_URL", "not-a-valid-url");
    vi.stubEnv("WECHAT_REFUND_NOTIFY_URL", "https://pay.example/refund");
    vi.stubEnv("WECHAT_TRANSFER_NOTIFY_URL", "");
    expect(resolveWeChatPayConfigFromEnv()).toBeNull();

    vi.stubEnv("WECHAT_TRANSFER_NOTIFY_URL", "https://pay.example/transfer");
    expect(resolveWeChatPayConfigFromEnv()?.transferNotifyUrl).toBe(
      "https://pay.example/transfer",
    );

    const baseConfig = {
      apiBaseUrl: "https://wechat.test",
      apiV3Key: API_V3_KEY,
      appId: APP_ID,
      mchId: MCH_ID,
      merchantPrivateKeyPem: merchant.privateKey,
      merchantSerialNo: MERCHANT_SERIAL,
      paymentNotifyUrl: "https://example.com/notify",
      platformPublicKeyPem: primaryPlatform.publicKey,
      platformSerialNo: PLATFORM_SERIAL,
      refundNotifyUrl: "https://example.com/refund",
    };

    expect(() =>
      createWeChatPayClient({
        ...baseConfig,
        platformSecondarySerialNo: secondarySerial,
      }),
    ).toThrow(
      "platform secondary serial and public key must both be configured",
    );

    expect(() =>
      createWeChatPayClient({
        ...baseConfig,
        platformSecondaryPublicKeyPem: secondaryPlatform.publicKey,
      }),
    ).toThrow(
      "platform secondary serial and public key must both be configured",
    );

    const fetchMock = vi.fn<typeof fetch>();
    const sameSerialClient = createWeChatPayClient(
      {
        ...baseConfig,
        platformSecondaryPublicKeyPem: secondaryPlatform.publicKey,
        platformSecondarySerialNo: PLATFORM_SERIAL.toLowerCase(),
      },
      {
        fetchFn: fetchMock,
        nonceFn: () => "rotatenonce00001",
        nowFn: () => nowSec * 1000,
      },
    );
    const sameSerialPrimaryHook = buildSignedWebhook(
      primaryPlatform.privateKey,
      "TRANSACTION.SUCCESS",
      {
        amount: { total: 4500 },
        appid: APP_ID,
        mchid: MCH_ID,
        out_trade_no: "zoo_same_serial",
        success_time: new Date(now).toISOString(),
        trade_state: "SUCCESS",
        transaction_id: "tx_same_serial",
      },
      nowSec,
      "transaction",
      PLATFORM_SERIAL,
    );
    expect(
      sameSerialClient.parsePaymentNotification(
        sameSerialPrimaryHook.headers,
        sameSerialPrimaryHook.rawBody,
      ).notice.transactionId,
    ).toBe("tx_same_serial");

    const rotatedClient = createWeChatPayClient(
      {
        ...baseConfig,
        platformSecondaryPublicKeyPem: secondaryPlatform.publicKey,
        platformSecondarySerialNo: secondarySerial,
      },
      {
        fetchFn: fetchMock,
        nonceFn: () => "rotatenonce00002",
        nowFn: () => nowSec * 1000,
      },
    );

    fetchMock.mockResolvedValueOnce(
      buildSignedWeChatResponse(
        secondaryPlatform.privateKey,
        {
          amount: { total: 4500 },
          appid: APP_ID,
          mchid: MCH_ID,
          out_trade_no: "zoo_rot_resp_1",
          success_time: new Date(now).toISOString(),
          trade_state: "SUCCESS",
          transaction_id: "tx_rot_resp_1",
        },
        nowSec,
        secondarySerial.toLowerCase(),
      ),
    );
    const secondarySignedResp =
      await rotatedClient.queryPayment("zoo_rot_resp_1");
    expect(secondarySignedResp.transactionId).toBe("tx_rot_resp_1");

    const secondaryPaymentHook = buildSignedWebhook(
      secondaryPlatform.privateKey,
      "TRANSACTION.SUCCESS",
      {
        amount: { total: 4500 },
        appid: APP_ID,
        mchid: MCH_ID,
        out_trade_no: "zoo_rot_hook_1",
        success_time: new Date(now).toISOString(),
        trade_state: "SUCCESS",
        transaction_id: "tx_rot_hook_1",
      },
      nowSec,
      "transaction",
      secondarySerial,
    );
    expect(
      rotatedClient.parsePaymentNotification(
        secondaryPaymentHook.headers,
        secondaryPaymentHook.rawBody,
      ).notice.transactionId,
    ).toBe("tx_rot_hook_1");

    const secondaryRefundHook = buildSignedWebhook(
      secondaryPlatform.privateKey,
      "REFUND.SUCCESS",
      {
        amount: { refund: 4500 },
        mchid: MCH_ID,
        out_refund_no: "zooR_rot_hook_1",
        refund_id: "wx_ref_rot_1",
        refund_status: "SUCCESS",
        success_time: new Date(now).toISOString(),
      },
      nowSec,
      "refund",
      secondarySerial,
    );
    expect(
      rotatedClient.parseRefundNotification(
        secondaryRefundHook.headers,
        secondaryRefundHook.rawBody,
      ).notice.wechatRefundId,
    ).toBe("wx_ref_rot_1");

    const secondaryTransferHook = buildSignedWebhook(
      secondaryPlatform.privateKey,
      "MCHTRANSFER.BILL.FINISHED",
      {
        mch_id: MCH_ID,
        openid: "wx_open_rot",
        out_bill_no: "W_rot_1",
        state: "SUCCESS",
        transfer_amount: 5000,
        transfer_bill_no: "wx_tb_rot_1",
      },
      nowSec,
      "mchtransfer",
      secondarySerial,
    );
    expect(
      rotatedClient.parseTransferNotification(
        secondaryTransferHook.headers,
        secondaryTransferHook.rawBody,
      ).notice.transferBillNo,
    ).toBe("wx_tb_rot_1");

    const mismatchedSerialHook = buildSignedWebhook(
      primaryPlatform.privateKey,
      "TRANSACTION.SUCCESS",
      {
        amount: { total: 4500 },
        appid: APP_ID,
        mchid: MCH_ID,
        out_trade_no: "zoo_rot_bad",
        trade_state: "SUCCESS",
        transaction_id: "tx_rot_bad",
      },
      nowSec,
      "transaction",
      secondarySerial,
    );
    expect(() =>
      rotatedClient.parsePaymentNotification(
        mismatchedSerialHook.headers,
        mismatchedSerialHook.rawBody,
      ),
    ).toThrow("invalid wechat pay notification signature");

    const oversizedResp = new Response("{}", {
      headers: {
        "Content-Length": String(2 * 1024 * 1024 + 1),
        "Content-Type": "application/json",
      },
      status: 200,
    });
    const textSpy = vi.spyOn(oversizedResp, "text");
    fetchMock.mockResolvedValueOnce(oversizedResp);
    await expect(rotatedClient.queryPayment("zoo_oversized")).rejects.toThrow(
      "wechat pay response exceeded 2 MiB limit",
    );
    expect(textSpy).not.toHaveBeenCalled();

    const noTransferNotifyClient = createWeChatPayClient(
      {
        ...baseConfig,
        paymentNotifyUrl: "not-a-valid-url",
        transferNotifyUrl: "",
      },
      {
        fetchFn: fetchMock,
        nonceFn: () => "rotatenonce00003",
        nowFn: () => nowSec * 1000,
      },
    );
    await expect(
      noTransferNotifyClient.createTransfer({
        amountFen: 5000,
        openId: "wx_open_1",
        outBillNo: "W_no_notify",
        remark: "test",
      }),
    ).rejects.toThrow("wechat transfer notify_url is required");

    vi.useFakeTimers();
    vi.setSystemTime(now);
    stubWeChatPayActionEnv(merchant.privateKey, primaryPlatform.publicKey);
    const t = createTestConvex();
    const expiredSeed = await seedNodePaymentOrder(t, now, -5000);
    await t.mutation(internal.payments.ops.preparePayment, {
      now: now - 10_000,
      orderId: expiredSeed.orderId,
      ownerId: expiredSeed.owner.userId,
    });
    const enqueued = await t.mutation(
      internal.payments.ops.enqueueReconcileMaintenance,
      { batchSize: 10 },
    );
    expect(enqueued).toEqual({
      enqueuedExpiredPayments: 1,
      enqueuedRefunds: 0,
      enqueuedTransfers: 0,
    });
    await t.run(async (ctx) => {
      await cancelAllWorkpools(ctx);
    });
  });

  test("covers syncWithdrawal, syncWithdrawalForSitter, transfer webhook, and late payment webhook branches", async () => {
    const { merchant, platform } = makeKeyMaterial();
    const now = Date.now();
    const nowSec = Math.floor(now / 1000);
    const t = createTestConvex();
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {
      return;
    });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {
      return;
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    stubWeChatPayActionEnv(merchant.privateKey, platform.publicKey);

    const sitter = await createTestUserSession(t, {
      now,
      user: { openId: "wx_sitter_sync_branch", ownerVerified: true },
    });
    const owner = await createTestUserSession(t, {
      now,
      user: { openId: "wx_owner_sync_branch" },
    });

    const { paidWdId, procWdId } = await t.run(async (ctx) => {
      const paid = await ctx.db.insert("withdrawalRequests", {
        amountFen: 5000,
        channel: "WECHAT_CHANGE",
        channelOrderId: "wx_tb_paid_skip",
        feeFen: 0,
        netAmountFen: 5000,
        note: "",
        outBillNo: "W_paid_skip",
        processedAt: now,
        settlementIds: [],
        sitterId: sitter.userId,
        status: "PAID",
        updatedAt: now,
      });
      const proc = await ctx.db.insert("withdrawalRequests", {
        amountFen: 5000,
        channel: "WECHAT_CHANGE",
        channelOrderId: "",
        feeFen: 0,
        netAmountFen: 5000,
        note: "",
        outBillNo: "W_proc_branch",
        processedAt: null,
        settlementIds: [],
        sitterId: sitter.userId,
        status: "PROCESSING",
        updatedAt: now,
      });

      return { paidWdId: paid, procWdId: proc };
    });

    const skippedSync = await t.action(internal.payments.node.syncWithdrawal, {
      withdrawalId: paidWdId,
    });
    expect(skippedSync.status).toBe("PAID");
    expect(fetchSpy).not.toHaveBeenCalled();

    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ code: "SYSTEM_ERROR", message: "upstream down" }),
        { status: 500 },
      ),
    );
    await expect(
      t.action(internal.payments.node.syncWithdrawal, {
        withdrawalId: procWdId,
      }),
    ).rejects.toMatchObject({ data: { code: "WECHAT_PAY_FAILED" } });

    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ code: "SYSTEM_ERROR", message: "upstream down" }),
        { status: 500 },
      ),
    );
    const failedReconcile = await t.action(
      internal.payments.node.reconcileInFlightTransfer,
      {
        amountFen: 5000,
        outBillNo: "W_proc_branch",
        status: "PROCESSING",
        withdrawalId: procWdId,
      },
    );
    expect(failedReconcile).toEqual({ reconciled: false });
    expect(warnSpy).toHaveBeenCalled();

    fetchSpy.mockResolvedValueOnce(
      buildSignedWeChatResponse(
        platform.privateKey,
        {
          mch_id: MCH_ID,
          openid: sitter.openId,
          out_bill_no: "W_proc_branch",
          state: "",
          transfer_amount: 5000,
        },
        nowSec,
      ),
    );
    const emptyStateReconcile = await t.action(
      internal.payments.node.reconcileInFlightTransfer,
      {
        amountFen: 5000,
        outBillNo: "W_proc_branch",
        status: "PROCESSING",
        withdrawalId: procWdId,
      },
    );
    expect(emptyStateReconcile).toEqual({ reconciled: false });

    fetchSpy.mockResolvedValueOnce(
      buildSignedWeChatResponse(
        platform.privateKey,
        {
          mch_id: MCH_ID,
          openid: sitter.openId,
          out_bill_no: "W_proc_branch",
          state: "UNKNOWN_TRANSFER_STATE",
          transfer_amount: 5000,
        },
        nowSec,
      ),
    );
    await expect(
      t.action(internal.payments.node.syncWithdrawal, {
        withdrawalId: procWdId,
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION_ERROR" } });

    fetchSpy.mockResolvedValueOnce(
      buildSignedWeChatResponse(
        platform.privateKey,
        {
          mch_id: MCH_ID,
          openid: sitter.openId,
          out_bill_no: "W_proc_branch",
          state: "UNKNOWN_TRANSFER_STATE",
          transfer_amount: 5000,
        },
        nowSec,
      ),
    );
    const badStateReconcile = await t.action(
      internal.payments.node.reconcileInFlightTransfer,
      {
        amountFen: 5000,
        outBillNo: "W_proc_branch",
        status: "PROCESSING",
        withdrawalId: procWdId,
      },
    );
    expect(badStateReconcile).toEqual({ reconciled: false });

    fetchSpy.mockResolvedValueOnce(
      buildSignedWeChatResponse(
        platform.privateKey,
        {
          mch_id: MCH_ID,
          openid: sitter.openId,
          out_bill_no: "W_proc_branch",
          package_info: "pkg_sitter_sync_ok",
          state: "WAIT_USER_CONFIRM",
          transfer_amount: 5000,
          transfer_bill_no: "wx_tb_sitter_sync",
        },
        nowSec,
      ),
    );
    const sitterSynced = await t.action(
      internal.payments.node.syncWithdrawalForSitter,
      {
        sitterId: sitter.userId,
        withdrawalId: procWdId,
      },
    );
    expect(sitterSynced.status).toBe("WAIT_USER_CONFIRM");

    await expect(
      t.action(internal.payments.node.handleTransferNotification, {
        headers: {
          nonce: "",
          serial: "",
          signature: "",
          timestamp: "",
        },
        rawBody: "{}",
      }),
    ).rejects.toMatchObject({ data: { code: "INVALID_NOTIFICATION" } });

    const ignoredTransferHook = buildSignedWebhook(
      platform.privateKey,
      "OTHER.EVENT",
      {
        mch_id: MCH_ID,
        openid: sitter.openId,
        out_bill_no: "W_proc_branch",
        state: "SUCCESS",
        transfer_amount: 5000,
      },
      nowSec,
      "mchtransfer",
    );
    const ignoredTransferRes = await t.action(
      internal.payments.node.handleTransferNotification,
      ignoredTransferHook,
    );
    expect(ignoredTransferRes).toEqual({ handled: false });

    const lateOrderSeed = await seedNodePaymentOrder(t, now, -5000);
    const lateAttempt = await t.mutation(internal.payments.ops.preparePayment, {
      now: now - 10_000,
      orderId: lateOrderSeed.orderId,
      ownerId: lateOrderSeed.owner.userId,
    });
    const latePayHook = buildSignedWebhook(
      platform.privateKey,
      "TRANSACTION.SUCCESS",
      {
        amount: { total: lateOrderSeed.amountFen },
        appid: APP_ID,
        mchid: MCH_ID,
        out_trade_no: lateAttempt.outTradeNo,
        success_time: new Date(now).toISOString(),
        trade_state: "SUCCESS",
        transaction_id: "wx_tx_late_hook_warn",
      },
      nowSec,
      "transaction",
    );
    const latePayHookRes = await t.action(
      internal.payments.node.handlePaymentNotification,
      latePayHook,
    );
    expect(latePayHookRes).toEqual({ handled: true, late: true });

    const unconfiguredSyncResult = await (async () => {
      vi.unstubAllEnvs();

      return await t.action(internal.payments.node.syncWithdrawalForSitter, {
        sitterId: sitter.userId,
        withdrawalId: procWdId,
      });
    })();
    expect(unconfiguredSyncResult.status).toBe("WAIT_USER_CONFIRM");
    expect(owner.userId).toBeTruthy();
    expect(errorSpy).toHaveBeenCalled();
  });
});
