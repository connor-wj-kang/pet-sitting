"use node";

import type { KeyObject } from "node:crypto";

import { v } from "convex/values";
import {
  constants,
  createDecipheriv,
  createPrivateKey,
  createPublicKey,
  randomBytes,
  sign,
  verify,
  X509Certificate,
} from "node:crypto";

import type { ActionCtx } from "../_generated/server";
import type {
  PaymentAttempt,
  PaymentChallenge,
  PaymentParams,
  PaymentSyncOrderView,
  RefundView,
} from "./model";

import { internal } from "../_generated/api";
import { env, internalAction } from "../_generated/server";
import { createAppError, parseAppError } from "../lib/errors";
import { getShanghaiDateParts } from "../lib/time";
import {
  paymentChallengeValidator,
  paymentSyncOrderViewValidator,
  refundViewValidator,
} from "./model";

const DEFAULT_WECHAT_PAY_API_BASE_URL = "https://api.mch.weixin.qq.com";
const WECHAT_PAY_HTTP_TIMEOUT_MS = 10_000;
const MAX_NOTIFICATION_SKEW_SECONDS = 300;
const GCM_AUTH_TAG_LENGTH = 16;
const GCM_NONCE_LENGTH = 12;
const API_V3_KEY_LENGTH = 32;
const NONCE_BYTES = 16;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const WECHAT_TRADE_FAILED_STATES = new Set(["CLOSED", "PAYERROR", "REVOKED"]);
const ORDER_NOT_EXIST_CODES = new Set(["ORDER_NOT_EXIST", "ORDER_NOT_EXISTS"]);
const REFUND_NOT_EXIST_CODES = new Set([
  "RESOURCE_NOT_EXISTS",
  "RESOURCE_NOT_FOUND",
]);

export const wechatWebhookHeadersValidator = v.object({
  nonce: v.string(),
  serial: v.string(),
  signature: v.string(),
  timestamp: v.string(),
});

export type WeChatPayConfig = {
  apiBaseUrl?: string;
  apiV3Key: string;
  appId: string;
  mchId: string;
  merchantPrivateKeyPem: string;
  merchantSerialNo: string;
  paymentNotifyUrl: string;
  platformPublicKeyPem: string;
  platformSerialNo: string;
  refundNotifyUrl: string;
};

export type WeChatPaymentEvent = {
  eventType: string;
  notice: WeChatPaymentNotice;
};

export type WeChatPaymentNotice = {
  amountFen: number;
  appId: string;
  mchId: string;
  outTradeNo: string;
  successAt: null | number;
  tradeState: string;
  transactionId: string;
};

export type WeChatRefundEvent = {
  eventType: string;
  notice: WeChatRefundNotice;
};

export type WeChatRefundNotice = {
  amountFen: number;
  outRefundNo: string;
  status: string;
  successAt: null | number;
  wechatRefundId: string;
};

export type WeChatRefundRequest = {
  outRefundNo: string;
  outTradeNo: string;
  reason: string;
  refundFen: number;
  totalFen: number;
};

export type WeChatWebhookHeaders = {
  nonce: string;
  serial: string;
  signature: string;
  timestamp: string;
};

export class WeChatPayApiError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(statusCode: number, code: string, message: string) {
    super(`wechat pay ${String(statusCode)} ${code}: ${message}`);
    this.name = "WeChatPayApiError";
    this.statusCode = statusCode;
    this.code = code;
  }

  isCode(...codes: string[]): boolean {
    const upper = this.code.toUpperCase();

    return codes.some((candidate) => candidate.toUpperCase() === upper);
  }
}

export const isWeChatOrderNotExistError = (error: unknown): boolean => {
  return (
    error instanceof WeChatPayApiError &&
    ORDER_NOT_EXIST_CODES.has(error.code.toUpperCase())
  );
};

export const isWeChatRefundNotExistError = (error: unknown): boolean => {
  return (
    error instanceof WeChatPayApiError &&
    REFUND_NOT_EXIST_CODES.has(error.code.toUpperCase())
  );
};

export const isWeChatOrderPaidError = (error: unknown): boolean => {
  return error instanceof WeChatPayApiError && error.isCode("ORDERPAID");
};

const normalizePem = (raw: string): string => {
  return raw.replaceAll("\\n", "\n").trim();
};

export const parseWeChatPayPrivateKey = (pem: string): KeyObject => {
  const normalized = normalizePem(pem);

  if (normalized.length === 0) {
    throw new Error("merchant private key PEM is empty");
  }

  const key = createPrivateKey(normalized);

  if (key.asymmetricKeyType !== "rsa") {
    throw new Error("merchant private key is not RSA");
  }

  return key;
};

export const parseWeChatPayPublicKey = (pem: string): KeyObject => {
  const normalized = normalizePem(pem);

  if (normalized.length === 0) {
    throw new Error("platform public key PEM is empty");
  }

  const key = normalized.includes("BEGIN CERTIFICATE")
    ? new X509Certificate(normalized).publicKey
    : createPublicKey(normalized);

  if (key.asymmetricKeyType !== "rsa") {
    throw new Error("platform public key is not RSA");
  }

  return key;
};

export const formatShanghaiRfc3339 = (ms: number): string => {
  const parts = getShanghaiDateParts(ms);
  const pad2 = (value: number): string => String(value).padStart(2, "0");

  return `${String(parts.year)}-${pad2(parts.month)}-${pad2(parts.day)}T${pad2(parts.hour)}:${pad2(parts.minute)}:${pad2(parts.second)}+08:00`;
};

export const parseWeChatTime = (value: string | undefined): null | number => {
  const trimmed = (value ?? "").trim();

  if (trimmed.length === 0) {
    return null;
  }

  const parsed = Date.parse(trimmed);

  return Number.isFinite(parsed) ? parsed : null;
};

const signRsaSha256 = (privateKey: KeyObject, message: string): string => {
  return sign("sha256", Buffer.from(message, "utf8"), {
    key: privateKey,
    padding: constants.RSA_PKCS1_PADDING,
  }).toString("base64");
};

const verifyRsaSha256 = (
  publicKey: KeyObject,
  message: string,
  signatureBase64: string,
): boolean => {
  const trimmed = signatureBase64.trim();

  if (trimmed.length === 0) {
    return false;
  }

  const signatureBytes = Buffer.from(trimmed, "base64");

  if (signatureBytes.length === 0) {
    return false;
  }

  return verify(
    "sha256",
    Buffer.from(message, "utf8"),
    {
      key: publicKey,
      padding: constants.RSA_PKCS1_PADDING,
    },
    signatureBytes,
  );
};

export const decryptWeChatResource = (
  apiV3Key: Buffer,
  nonce: string,
  ciphertext: string,
  associatedData: string,
): string => {
  const nonceBytes = Buffer.from(nonce, "utf8");

  if (nonceBytes.length !== GCM_NONCE_LENGTH) {
    throw new Error("invalid notification nonce");
  }

  const rawCiphertext = Buffer.from(ciphertext, "base64");

  if (rawCiphertext.length < GCM_AUTH_TAG_LENGTH) {
    throw new Error("invalid notification ciphertext");
  }

  const encrypted = rawCiphertext.subarray(
    0,
    rawCiphertext.length - GCM_AUTH_TAG_LENGTH,
  );
  const authTag = rawCiphertext.subarray(
    rawCiphertext.length - GCM_AUTH_TAG_LENGTH,
  );
  const decipher = createDecipheriv("aes-256-gcm", apiV3Key, nonceBytes);

  decipher.setAAD(Buffer.from(associatedData, "utf8"));
  decipher.setAuthTag(authTag);

  const plaintext = Buffer.concat([
    decipher.update(encrypted),
    decipher.final(),
  ]);

  return plaintext.toString("utf8");
};

const isJsonObject = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

const readStringField = (obj: Record<string, unknown>, key: string): string => {
  const value = obj[key];

  return typeof value === "string" ? value : "";
};

const readNumberField = (obj: Record<string, unknown>, key: string): number => {
  const value = obj[key];

  return typeof value === "number" && Number.isFinite(value) ? value : 0;
};

const readObjectField = (
  obj: Record<string, unknown>,
  key: string,
): Record<string, unknown> => {
  const value = obj[key];

  return isJsonObject(value) ? value : {};
};

const readTrimmedEnv = (value: string | undefined): string => {
  return (value ?? "").trim();
};

export const resolveWeChatPayConfigFromEnv = (): null | WeChatPayConfig => {
  const appId = readTrimmedEnv(env.WECHAT_APP_ID);
  const mchId = readTrimmedEnv(env.WECHAT_MCH_ID);
  const merchantSerialNo = readTrimmedEnv(env.WECHAT_PAY_SERIAL_NO);
  const apiV3Key = env.WECHAT_PAY_API_V3_KEY ?? "";
  const merchantPrivateKeyPem = readTrimmedEnv(env.WECHAT_PAY_PRIVATE_KEY_PEM);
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

  if (
    appId.length === 0 ||
    mchId.length === 0 ||
    merchantSerialNo.length === 0 ||
    Buffer.byteLength(apiV3Key, "utf8") !== API_V3_KEY_LENGTH ||
    merchantPrivateKeyPem.length === 0 ||
    platformPublicKeyPem.length === 0 ||
    platformSerialNo.length === 0 ||
    paymentNotifyUrl.length === 0 ||
    refundNotifyUrl.length === 0
  ) {
    return null;
  }

  return {
    apiBaseUrl: (env.WECHAT_PAY_API_BASE_URL ?? "").trim() || undefined,
    apiV3Key,
    appId,
    mchId,
    merchantPrivateKeyPem,
    merchantSerialNo,
    paymentNotifyUrl,
    platformPublicKeyPem,
    platformSerialNo,
    refundNotifyUrl,
  };
};

export type WeChatPayClient = {
  closePayment: (outTradeNo: string) => Promise<void>;
  createJsapi: (attempt: PaymentAttempt) => Promise<PaymentParams>;
  createRefund: (request: WeChatRefundRequest) => Promise<WeChatRefundNotice>;
  parsePaymentNotification: (
    headers: WeChatWebhookHeaders,
    rawBody: string,
  ) => WeChatPaymentEvent;
  parseRefundNotification: (
    headers: WeChatWebhookHeaders,
    rawBody: string,
  ) => WeChatRefundEvent;
  queryPayment: (outTradeNo: string) => Promise<WeChatPaymentNotice>;
  queryRefund: (outRefundNo: string) => Promise<WeChatRefundNotice>;
};

export const createWeChatPayClient = (
  config: WeChatPayConfig,
  deps: {
    fetchFn?: typeof fetch;
    nonceFn?: () => string;
    nowFn?: () => number;
  } = {},
): WeChatPayClient => {
  const appId = config.appId.trim();
  const mchId = config.mchId.trim();
  const merchantSerialNo = config.merchantSerialNo.trim();
  const platformSerialNo = config.platformSerialNo.trim();
  const paymentNotifyUrl = config.paymentNotifyUrl.trim();
  const refundNotifyUrl = config.refundNotifyUrl.trim();
  const apiBaseUrl = (
    config.apiBaseUrl?.trim() || DEFAULT_WECHAT_PAY_API_BASE_URL
  ).replace(/\/+$/, "");

  const apiV3KeyBytes = Buffer.from(config.apiV3Key, "utf8");

  if (apiV3KeyBytes.length !== API_V3_KEY_LENGTH) {
    throw new Error("WECHAT_PAY_API_V3_KEY must be exactly 32 bytes");
  }

  const merchantPrivateKey = parseWeChatPayPrivateKey(
    config.merchantPrivateKeyPem,
  );
  const platformPublicKey = parseWeChatPayPublicKey(
    config.platformPublicKeyPem,
  );
  const fetchFn = deps.fetchFn ?? fetch;
  const nowFn = deps.nowFn ?? (() => Date.now());
  const nonceFn =
    deps.nonceFn ?? (() => randomBytes(NONCE_BYTES).toString("hex"));

  const verifyHeadersAndSignature = (
    headers: WeChatWebhookHeaders,
    rawBody: string,
    contextLabel: string,
  ): void => {
    const timestamp = headers.timestamp.trim();
    const nonce = headers.nonce.trim();
    const signature = headers.signature.trim();
    const serial = headers.serial.trim();

    if (
      timestamp.length === 0 ||
      nonce.length === 0 ||
      signature.length === 0 ||
      serial.length === 0
    ) {
      throw new Error(`missing wechat pay ${contextLabel} signature headers`);
    }

    if (serial.toLowerCase() !== platformSerialNo.toLowerCase()) {
      throw new Error(`unexpected wechat pay platform serial: ${serial}`);
    }

    if (!/^-?\d+$/.test(timestamp)) {
      throw new Error(`invalid wechat pay ${contextLabel} timestamp`);
    }

    const unixSeconds = Number.parseInt(timestamp, 10);
    const nowSeconds = Math.floor(nowFn() / 1000);

    if (Math.abs(nowSeconds - unixSeconds) > MAX_NOTIFICATION_SKEW_SECONDS) {
      throw new Error(
        `wechat pay ${contextLabel} timestamp is outside the allowed window`,
      );
    }

    const message = `${timestamp}\n${nonce}\n${rawBody}\n`;

    if (!verifyRsaSha256(platformPublicKey, message, signature)) {
      throw new Error(`invalid wechat pay ${contextLabel} signature`);
    }
  };

  const buildAuthorizationHeader = (
    method: string,
    canonicalPath: string,
    bodyText: string,
  ): string => {
    const timestamp = String(Math.floor(nowFn() / 1000));
    const nonce = nonceFn();
    const message = `${method}\n${canonicalPath}\n${timestamp}\n${nonce}\n${bodyText}\n`;
    const signature = signRsaSha256(merchantPrivateKey, message);

    return `WECHATPAY2-SHA256-RSA2048 mchid="${mchId}",nonce_str="${nonce}",signature="${signature}",timestamp="${timestamp}",serial_no="${merchantSerialNo}"`;
  };

  const requestJson = async (
    method: "GET" | "POST",
    canonicalPath: string,
    body?: Record<string, unknown>,
    expectJson = true,
  ): Promise<Record<string, unknown>> => {
    const bodyText = body !== undefined ? JSON.stringify(body) : "";
    const headers: Record<string, string> = {
      Accept: "application/json",
      Authorization: buildAuthorizationHeader(method, canonicalPath, bodyText),
      "User-Agent": "pet-sitting-convex/1.0",
    };

    if (body !== undefined) {
      headers["Content-Type"] = "application/json; charset=utf-8";
    }

    const response = await fetchFn(`${apiBaseUrl}${canonicalPath}`, {
      ...(body !== undefined ? { body: bodyText } : {}),
      headers,
      method,
      signal: AbortSignal.timeout(WECHAT_PAY_HTTP_TIMEOUT_MS),
    });
    const rawResponseText = await response.text();

    if (Buffer.byteLength(rawResponseText, "utf8") > MAX_RESPONSE_BYTES) {
      throw new Error("wechat pay response exceeded 2 MiB limit");
    }

    if (response.status < 200 || response.status >= 300) {
      let code = "";
      let message = response.statusText || "HTTP error";

      try {
        const parsedError: unknown = JSON.parse(rawResponseText);

        if (isJsonObject(parsedError)) {
          code = readStringField(parsedError, "code");
          const parsedMessage = readStringField(parsedError, "message");

          if (parsedMessage.length > 0) {
            message = parsedMessage;
          }
        }
      } catch {
        message = response.statusText || "HTTP error";
      }

      throw new WeChatPayApiError(response.status, code, message);
    }

    if (!expectJson || rawResponseText.length === 0) {
      return {};
    }

    verifyHeadersAndSignature(
      {
        nonce: response.headers.get("wechatpay-nonce") ?? "",
        serial: response.headers.get("wechatpay-serial") ?? "",
        signature: response.headers.get("wechatpay-signature") ?? "",
        timestamp: response.headers.get("wechatpay-timestamp") ?? "",
      },
      rawResponseText,
      "response",
    );

    const parsed: unknown = JSON.parse(rawResponseText);

    if (!isJsonObject(parsed)) {
      throw new Error("wechat pay response is not a JSON object");
    }

    return parsed;
  };

  const decodeNotification = (
    headers: WeChatWebhookHeaders,
    rawBody: string,
  ): { eventType: string; payload: Record<string, unknown> } => {
    verifyHeadersAndSignature(headers, rawBody, "notification");

    const parsedEnvelope: unknown = JSON.parse(rawBody);

    if (!isJsonObject(parsedEnvelope)) {
      throw new Error("notification envelope is not a JSON object");
    }

    const eventType = readStringField(parsedEnvelope, "event_type");
    const resource = readObjectField(parsedEnvelope, "resource");
    const algorithm = readStringField(resource, "algorithm");

    if (algorithm !== "AEAD_AES_256_GCM") {
      throw new Error(`unsupported notification algorithm: ${algorithm}`);
    }

    const plaintext = decryptWeChatResource(
      apiV3KeyBytes,
      readStringField(resource, "nonce"),
      readStringField(resource, "ciphertext"),
      readStringField(resource, "associated_data"),
    );
    const parsedPayload: unknown = JSON.parse(plaintext);

    if (!isJsonObject(parsedPayload)) {
      throw new Error("decrypted notification payload is not a JSON object");
    }

    return {
      eventType,
      payload: parsedPayload,
    };
  };

  const parseRefundObject = (
    payload: Record<string, unknown>,
  ): WeChatRefundNotice => {
    const amountObj = readObjectField(payload, "amount");

    return {
      amountFen: Math.trunc(readNumberField(amountObj, "refund")),
      outRefundNo: readStringField(payload, "out_refund_no"),
      status: readStringField(payload, "status"),
      successAt: parseWeChatTime(readStringField(payload, "success_time")),
      wechatRefundId: readStringField(payload, "refund_id"),
    };
  };

  return {
    closePayment: async (outTradeNo: string): Promise<void> => {
      const canonicalPath = `/v3/pay/transactions/out-trade-no/${encodeURIComponent(outTradeNo)}/close`;

      await requestJson("POST", canonicalPath, { mchid: mchId }, false);
    },

    createJsapi: async (attempt: PaymentAttempt): Promise<PaymentParams> => {
      if (attempt.amountFen <= 0) {
        throw new Error("payment amount must be positive");
      }

      const response = await requestJson("POST", "/v3/pay/transactions/jsapi", {
        amount: {
          currency: "CNY",
          total: attempt.amountFen,
        },
        appid: appId,
        description: attempt.description,
        mchid: mchId,
        notify_url: paymentNotifyUrl,
        out_trade_no: attempt.outTradeNo,
        payer: {
          openid: attempt.payerOpenId,
        },
        time_expire: formatShanghaiRfc3339(attempt.expireAt),
      });
      const prepayId = readStringField(response, "prepay_id");

      if (prepayId.length === 0) {
        throw new Error("wechat pay returned an empty prepay_id");
      }

      const timeStamp = String(Math.floor(nowFn() / 1000));
      const nonceStr = nonceFn();
      const packageValue = `prepay_id=${prepayId}`;
      const paySignMessage = `${appId}\n${timeStamp}\n${nonceStr}\n${packageValue}\n`;
      const paySign = signRsaSha256(merchantPrivateKey, paySignMessage);

      return {
        nonceStr,
        package: packageValue,
        paySign,
        signType: "RSA",
        timeStamp,
      };
    },

    createRefund: async (
      request: WeChatRefundRequest,
    ): Promise<WeChatRefundNotice> => {
      if (
        request.refundFen <= 0 ||
        request.totalFen <= 0 ||
        request.refundFen > request.totalFen
      ) {
        throw new Error("invalid refund amount");
      }

      const payload = await requestJson("POST", "/v3/refund/domestic/refunds", {
        amount: {
          currency: "CNY",
          refund: request.refundFen,
          total: request.totalFen,
        },
        notify_url: refundNotifyUrl,
        out_refund_no: request.outRefundNo,
        out_trade_no: request.outTradeNo,
        reason: request.reason,
      });
      const notice = parseRefundObject(payload);
      const resolvedOutRefundNo = notice.outRefundNo || request.outRefundNo;

      if (resolvedOutRefundNo !== request.outRefundNo) {
        throw new Error("wechat refund returned another out_refund_no");
      }

      return {
        ...notice,
        amountFen: notice.amountFen > 0 ? notice.amountFen : request.refundFen,
        outRefundNo: resolvedOutRefundNo,
      };
    },

    parsePaymentNotification: (
      headers: WeChatWebhookHeaders,
      rawBody: string,
    ): WeChatPaymentEvent => {
      const { eventType, payload } = decodeNotification(headers, rawBody);
      const respAppId = readStringField(payload, "appid");
      const respMchId = readStringField(payload, "mchid");

      if (respAppId !== appId || respMchId !== mchId) {
        throw new Error("payment notification is for another merchant");
      }

      const amountObj = readObjectField(payload, "amount");

      return {
        eventType,
        notice: {
          amountFen: Math.trunc(readNumberField(amountObj, "total")),
          appId: respAppId,
          mchId: respMchId,
          outTradeNo: readStringField(payload, "out_trade_no"),
          successAt: parseWeChatTime(readStringField(payload, "success_time")),
          tradeState: readStringField(payload, "trade_state"),
          transactionId: readStringField(payload, "transaction_id"),
        },
      };
    },

    parseRefundNotification: (
      headers: WeChatWebhookHeaders,
      rawBody: string,
    ): WeChatRefundEvent => {
      const { eventType, payload } = decodeNotification(headers, rawBody);
      const respMchId = readStringField(payload, "mchid");

      if (respMchId.length > 0 && respMchId !== mchId) {
        throw new Error("refund notification is for another merchant");
      }

      const amountObj = readObjectField(payload, "amount");

      return {
        eventType,
        notice: {
          amountFen: Math.trunc(readNumberField(amountObj, "refund")),
          outRefundNo: readStringField(payload, "out_refund_no"),
          status: readStringField(payload, "refund_status"),
          successAt: parseWeChatTime(readStringField(payload, "success_time")),
          wechatRefundId: readStringField(payload, "refund_id"),
        },
      };
    },

    queryPayment: async (outTradeNo: string): Promise<WeChatPaymentNotice> => {
      const canonicalPath = `/v3/pay/transactions/out-trade-no/${encodeURIComponent(outTradeNo)}?mchid=${encodeURIComponent(mchId)}`;
      const payload = await requestJson("GET", canonicalPath);
      const respAppId = readStringField(payload, "appid");
      const respMchId = readStringField(payload, "mchid");
      const respOutTradeNo = readStringField(payload, "out_trade_no");

      if (respAppId !== appId || respMchId !== mchId) {
        throw new Error("wechat payment query returned another merchant");
      }

      if (respOutTradeNo !== outTradeNo) {
        throw new Error("wechat payment query returned another out_trade_no");
      }

      const amountObj = readObjectField(payload, "amount");

      return {
        amountFen: Math.trunc(readNumberField(amountObj, "total")),
        appId: respAppId,
        mchId: respMchId,
        outTradeNo: respOutTradeNo,
        successAt: parseWeChatTime(readStringField(payload, "success_time")),
        tradeState: readStringField(payload, "trade_state"),
        transactionId: readStringField(payload, "transaction_id"),
      };
    },

    queryRefund: async (outRefundNo: string): Promise<WeChatRefundNotice> => {
      const canonicalPath = `/v3/refund/domestic/refunds/${encodeURIComponent(outRefundNo)}`;
      const payload = await requestJson("GET", canonicalPath);
      const notice = parseRefundObject(payload);

      if (notice.outRefundNo.length > 0 && notice.outRefundNo !== outRefundNo) {
        throw new Error("wechat refund query returned another out_refund_no");
      }

      return notice;
    },
  };
};

const requireConfiguredWeChatClient = (): WeChatPayClient => {
  const config = resolveWeChatPayConfigFromEnv();

  if (config === null) {
    throw createAppError(
      "PAYMENT_NOT_CONFIGURED",
      "微信支付尚未配置，请联系平台管理员",
    );
  }

  try {
    return createWeChatPayClient(config);
  } catch (error) {
    console.error("invalid wechat pay configuration:", error);
    throw createAppError(
      "PAYMENT_NOT_CONFIGURED",
      "微信支付尚未配置，请联系平台管理员",
    );
  }
};

const getOptionalWeChatClient = (): null | WeChatPayClient => {
  const config = resolveWeChatPayConfigFromEnv();

  if (config === null) {
    return null;
  }

  try {
    return createWeChatPayClient(config);
  } catch (error) {
    console.error("invalid wechat pay configuration:", error);

    return null;
  }
};

const wrapWeChatError = (error: unknown, operation: string): never => {
  if (parseAppError(error) !== null) {
    throw error;
  }

  console.error(`wechat payment ${operation} failed:`, error);
  throw createAppError(
    "WECHAT_PAY_FAILED",
    "微信支付服务暂时不可用，请稍后重试",
  );
};

export const createChallenge = internalAction({
  args: {
    orderId: v.string(),
    ownerId: v.id("users"),
  },
  handler: async (ctx, args): Promise<PaymentChallenge> => {
    const client = requireConfiguredWeChatClient();
    const now = Date.now();
    const attempt: PaymentAttempt = await ctx.runMutation(
      internal.payments.ops.preparePayment,
      {
        now,
        orderId: args.orderId,
        ownerId: args.ownerId,
      },
    );

    let params: PaymentParams;

    try {
      params = await client.createJsapi(attempt);
    } catch (error) {
      await ctx.runMutation(internal.payments.ops.markPaymentFailed, {
        message: "微信支付预下单失败",
        now: Date.now(),
        paymentId: attempt.paymentId,
      });

      return wrapWeChatError(error, "createChallenge");
    }

    const prepayId = params.package.startsWith("prepay_id=")
      ? params.package.slice("prepay_id=".length)
      : params.package;

    await ctx.runMutation(internal.payments.ops.markPaymentPrepared, {
      now: Date.now(),
      paymentId: attempt.paymentId,
      prepayId,
    });

    return {
      orderId: attempt.orderId,
      outTradeNo: attempt.outTradeNo,
      params,
      paymentId: attempt.paymentId,
    };
  },
  returns: paymentChallengeValidator,
});

export const syncPayment = internalAction({
  args: {
    orderId: v.string(),
    ownerId: v.id("users"),
    paymentId: v.string(),
  },
  handler: async (ctx, args): Promise<PaymentSyncOrderView> => {
    const client = requireConfiguredWeChatClient();
    const ref = await ctx.runQuery(internal.payments.ops.getPaymentForOwner, {
      orderId: args.orderId,
      ownerId: args.ownerId,
      paymentId: args.paymentId,
    });

    if (
      ref.status !== "PAID" &&
      ref.status !== "PAID_LATE" &&
      ref.status !== "CLOSED"
    ) {
      let notice: WeChatPaymentNotice;

      try {
        notice = await client.queryPayment(ref.outTradeNo);
      } catch (error) {
        return wrapWeChatError(error, "syncPayment");
      }

      if (notice.tradeState === "SUCCESS") {
        await ctx.runMutation(internal.payments.ops.applyPaymentNotice, {
          amountFen: notice.amountFen,
          now: Date.now(),
          outTradeNo: notice.outTradeNo,
          successAt: notice.successAt,
          tradeState: notice.tradeState,
          transactionId: notice.transactionId,
        });
      } else if (WECHAT_TRADE_FAILED_STATES.has(notice.tradeState)) {
        await ctx.runMutation(internal.payments.ops.markPaymentFailed, {
          allowPrepared: true,
          message: `微信支付状态：${notice.tradeState}`,
          now: Date.now(),
          paymentId: ref.paymentId,
        });
      }
    }

    return await ctx.runQuery(internal.payments.ops.getPaymentSyncView, {
      orderId: ref.orderId,
      ownerId: args.ownerId,
      paymentId: ref.paymentId,
    });
  },
  returns: paymentSyncOrderViewValidator,
});

export const approveRefund = internalAction({
  args: {
    refundId: v.id("refunds"),
    reviewer: v.string(),
  },
  handler: async (ctx, args): Promise<RefundView> => {
    const client = requireConfiguredWeChatClient();
    const started = await ctx.runMutation(internal.orders.ops.startRefund, {
      actor: args.reviewer,
      id: args.refundId,
    });

    let notice: WeChatRefundNotice;

    try {
      notice = await client.createRefund({
        outRefundNo: started.refund.outRefundNo,
        outTradeNo: started.outTradeNo,
        reason: started.refund.reason,
        refundFen: started.refund.amountFen,
        totalFen: started.refund.totalFen,
      });
    } catch (error) {
      if (
        error instanceof WeChatPayApiError &&
        error.statusCode >= 400 &&
        error.statusCode < 500
      ) {
        await ctx.runMutation(internal.orders.ops.failRefund, {
          errorMessage: error.message,
          id: args.refundId,
        });
      } else {
        console.error("wechat refund result is uncertain:", error);
      }

      return wrapWeChatError(error, "approveRefund");
    }

    const amountFen =
      notice.amountFen > 0 ? notice.amountFen : started.refund.amountFen;
    const status = notice.status.trim().toUpperCase() || "PROCESSING";

    return await ctx.runMutation(internal.payments.ops.applyRefundResult, {
      amountFen,
      now: Date.now(),
      refundId: args.refundId,
      status,
      successAt: notice.successAt,
      wechatRefundId: notice.wechatRefundId,
    });
  },
  returns: refundViewValidator,
});

export const handlePaymentNotification = internalAction({
  args: {
    headers: wechatWebhookHeadersValidator,
    rawBody: v.string(),
  },
  handler: async (ctx, args): Promise<{ handled: boolean; late: boolean }> => {
    const client = requireConfiguredWeChatClient();
    let event: WeChatPaymentEvent;

    try {
      event = client.parsePaymentNotification(args.headers, args.rawBody);
    } catch {
      throw createAppError("INVALID_NOTIFICATION", "微信支付回调验签失败");
    }

    if (
      event.eventType !== "TRANSACTION.SUCCESS" ||
      event.notice.tradeState !== "SUCCESS"
    ) {
      return { handled: false, late: false };
    }

    try {
      const applied = await ctx.runMutation(
        internal.payments.ops.applyPaymentNotice,
        {
          amountFen: event.notice.amountFen,
          now: Date.now(),
          outTradeNo: event.notice.outTradeNo,
          successAt: event.notice.successAt,
          tradeState: event.notice.tradeState,
          transactionId: event.notice.transactionId,
        },
      );

      if (applied.late) {
        console.warn(
          "late wechat payment converted to refund:",
          event.notice.outTradeNo,
        );
      }

      return { handled: true, late: applied.late };
    } catch (error) {
      console.error("handle wechat payment notification failed:", error);
      throw createAppError("NOTIFICATION_FAILED", "回调处理失败");
    }
  },
  returns: v.object({
    handled: v.boolean(),
    late: v.boolean(),
  }),
});

export const handleRefundNotification = internalAction({
  args: {
    headers: wechatWebhookHeadersValidator,
    rawBody: v.string(),
  },
  handler: async (ctx, args): Promise<{ handled: boolean }> => {
    const client = requireConfiguredWeChatClient();
    let event: WeChatRefundEvent;

    try {
      event = client.parseRefundNotification(args.headers, args.rawBody);
    } catch {
      throw createAppError("INVALID_NOTIFICATION", "微信支付回调验签失败");
    }

    if (
      !event.eventType.startsWith("REFUND.") ||
      event.notice.outRefundNo.trim().length === 0
    ) {
      return { handled: false };
    }

    const normalizedStatus = event.notice.status.trim().toUpperCase();

    if (normalizedStatus.length === 0) {
      return { handled: false };
    }

    try {
      const refund = await ctx.runQuery(
        internal.payments.ops.getRefundByOutRefundNo,
        {
          outRefundNo: event.notice.outRefundNo,
        },
      );

      if (refund === null) {
        throw new Error(`refund not found: ${event.notice.outRefundNo}`);
      }

      await ctx.runMutation(internal.payments.ops.applyRefundResult, {
        amountFen: event.notice.amountFen,
        now: Date.now(),
        refundId: refund.id,
        status: normalizedStatus,
        successAt: event.notice.successAt,
        wechatRefundId: event.notice.wechatRefundId,
      });

      return { handled: true };
    } catch (error) {
      console.error("handle wechat refund notification failed:", error);
      throw createAppError("NOTIFICATION_FAILED", "回调处理失败");
    }
  },
  returns: v.object({
    handled: v.boolean(),
  }),
});

const closePaymentOnWeChat = async (
  ctx: ActionCtx,
  client: WeChatPayClient,
  outTradeNo: string,
): Promise<{ closed: boolean; latePaymentApplied: boolean }> => {
  try {
    await client.closePayment(outTradeNo);

    return { closed: true, latePaymentApplied: false };
  } catch (closeError) {
    if (isWeChatOrderPaidError(closeError)) {
      try {
        const notice = await client.queryPayment(outTradeNo);

        if (notice.tradeState === "SUCCESS") {
          await ctx.runMutation(internal.payments.ops.applyPaymentNotice, {
            amountFen: notice.amountFen,
            now: Date.now(),
            outTradeNo: notice.outTradeNo,
            successAt: notice.successAt,
            tradeState: notice.tradeState,
            transactionId: notice.transactionId,
          });

          return { closed: false, latePaymentApplied: true };
        }
      } catch (applyError) {
        console.error(
          "apply payment discovered while closing order:",
          outTradeNo,
          applyError,
        );
      }
    }

    console.warn("close wechat payment order failed:", outTradeNo, closeError);

    return { closed: false, latePaymentApplied: false };
  }
};

export const closeOrderPayment = internalAction({
  args: {
    orderId: v.id("orders"),
    outTradeNo: v.optional(v.string()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ closed: boolean; latePaymentApplied: boolean }> => {
    const client = getOptionalWeChatClient();

    if (client === null) {
      return { closed: false, latePaymentApplied: false };
    }

    const outTradeNo =
      (args.outTradeNo ?? "").trim() ||
      ((await ctx.runQuery(internal.payments.ops.getPaymentOutTradeNoForOrder, {
        orderId: args.orderId,
      })) ??
        "");

    if (outTradeNo.length === 0) {
      return { closed: false, latePaymentApplied: false };
    }

    return await closePaymentOnWeChat(ctx, client, outTradeNo);
  },
  returns: v.object({
    closed: v.boolean(),
    latePaymentApplied: v.boolean(),
  }),
});

export const runMaintenance = internalAction({
  args: {
    batchSize: v.optional(v.number()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    expiredCount: number;
    latePaymentsApplied: number;
    reconciledRefunds: number;
  }> => {
    const client = getOptionalWeChatClient();
    const limit = args.batchSize ?? 50;
    const now = Date.now();
    let expiredCount = 0;
    let latePaymentsApplied = 0;
    let reconciledRefunds = 0;

    const expiredCandidates = await ctx.runQuery(
      internal.payments.ops.listExpiredPendingPayments,
      {
        limit,
        now,
      },
    );

    for (const candidate of expiredCandidates) {
      let shouldExpire = true;

      if (client !== null && candidate.outTradeNo.length > 0) {
        try {
          await client.closePayment(candidate.outTradeNo);
        } catch (closeError) {
          let notice: null | WeChatPaymentNotice = null;
          let queryFailed = false;

          try {
            notice = await client.queryPayment(candidate.outTradeNo);
          } catch {
            queryFailed = true;
          }

          if (notice !== null && notice.tradeState === "SUCCESS") {
            shouldExpire = false;

            try {
              await ctx.runMutation(internal.payments.ops.applyPaymentNotice, {
                amountFen: notice.amountFen,
                now: Date.now(),
                outTradeNo: notice.outTradeNo,
                successAt: notice.successAt,
                tradeState: notice.tradeState,
                transactionId: notice.transactionId,
              });
              latePaymentsApplied += 1;
            } catch (applyError) {
              console.error(
                "apply late payment during expiry failed:",
                candidate.orderId,
                applyError,
              );
            }
          } else if (queryFailed && !isWeChatOrderNotExistError(closeError)) {
            console.warn(
              "skip expiring payment because close result is uncertain:",
              candidate.orderId,
              closeError,
            );
            shouldExpire = false;
          }
        }
      }

      if (shouldExpire) {
        try {
          const expired = await ctx.runMutation(
            internal.payments.ops.expirePendingPayment,
            {
              now: Date.now(),
              orderId: candidate.orderId,
            },
          );

          if (expired) {
            expiredCount += 1;
          }
        } catch (expireError) {
          console.error(
            "expire pending payment failed:",
            candidate.orderId,
            expireError,
          );
        }
      }
    }

    if (client !== null) {
      const processingRefunds = await ctx.runQuery(
        internal.payments.ops.listProcessingRefunds,
        {
          limit,
        },
      );

      for (const refund of processingRefunds) {
        let notice: null | WeChatRefundNotice = null;

        try {
          notice = await client.queryRefund(refund.outRefundNo);
        } catch (queryError) {
          if (isWeChatRefundNotExistError(queryError)) {
            try {
              notice = await client.createRefund({
                outRefundNo: refund.outRefundNo,
                outTradeNo: refund.outTradeNo,
                reason: refund.reason,
                refundFen: refund.amountFen,
                totalFen: refund.totalFen,
              });
            } catch (createError) {
              console.warn(
                "re-create missing processing refund failed:",
                refund.refundId,
                createError,
              );
            }
          } else {
            console.warn(
              "query processing refund failed:",
              refund.refundId,
              queryError,
            );
          }
        }

        if (notice !== null && notice.status.trim().length > 0) {
          const amountFen =
            notice.amountFen > 0 ? notice.amountFen : refund.amountFen;

          try {
            await ctx.runMutation(internal.payments.ops.applyRefundResult, {
              amountFen,
              now: Date.now(),
              refundId: refund.refundId,
              status: notice.status,
              successAt: notice.successAt,
              wechatRefundId: notice.wechatRefundId,
            });
            reconciledRefunds += 1;
          } catch (applyError) {
            console.error(
              "apply queried refund failed:",
              refund.refundId,
              notice.status,
              applyError,
            );
          }
        }
      }
    }

    return {
      expiredCount,
      latePaymentsApplied,
      reconciledRefunds,
    };
  },
  returns: v.object({
    expiredCount: v.number(),
    latePaymentsApplied: v.number(),
    reconciledRefunds: v.number(),
  }),
});
