import { randomBytes } from "node:crypto";

import type { PaymentAttempt, PaymentParams } from "../model";
import type {
  WeChatPayClient,
  WeChatPayConfig,
  WeChatPaymentEvent,
  WeChatPaymentNotice,
  WeChatRefundEvent,
  WeChatRefundNotice,
  WeChatRefundRequest,
  WeChatTransferEvent,
  WeChatTransferNotice,
  WeChatTransferRequest,
  WeChatWebhookHeaders,
} from "./types";

import { env } from "../../_generated/server";
import { createAppError, parseAppError } from "../../lib/errors";
import { truncateChars } from "../../lib/text";
import {
  decryptWeChatResource,
  encryptWeChatSensitiveField,
  formatShanghaiRfc3339,
  parseWeChatPayPrivateKey,
  parseWeChatPayPublicKey,
  parseWeChatTime,
  signRsaSha256,
  verifyRsaSha256,
} from "./crypto.node";
import { WeChatPayApiError } from "./types";

const API_V3_KEY_LENGTH = 32;
const DEFAULT_TRANSFER_REMARK = "上门宠物照护劳务报酬结算";
const DEFAULT_WECHAT_PAY_API_BASE_URL = "https://api.mch.weixin.qq.com";
const MAX_NOTIFICATION_SKEW_SECONDS = 300;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_TRANSFER_REMARK_CHARS = 32;
const MIN_TRANSFER_AMOUNT_FEN = 30;
const NONCE_BYTES = 16;
const TRANSFER_SCENE_ID_COMMISSION = "1005";
const TRANSFER_SCENE_REPORT_INFOS = [
  {
    info_content: "上门宠物照护师",
    info_type: "岗位类型",
  },
  {
    info_content: "上门喂宠遛宠服务劳务报酬结算",
    info_type: "报酬说明",
  },
] as const;
const TRANSFER_USER_NAME_THRESHOLD_FEN = 200_000;
const TRANSFER_USER_RECV_PERCEPTION = "劳务报酬";
const WECHAT_PAY_HTTP_TIMEOUT_MS = 10_000;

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

const deriveTransferNotifyUrl = (
  siteUrl: string,
  paymentNotifyUrl: string,
): string => {
  if (siteUrl.length > 0) {
    return `${siteUrl}/v1/transfers/wechat/notify`;
  }

  try {
    return `${new URL(paymentNotifyUrl).origin}/v1/transfers/wechat/notify`;
  } catch {
    return "";
  }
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
  const transferNotifyUrl =
    readTrimmedEnv(env.WECHAT_TRANSFER_NOTIFY_URL) ||
    deriveTransferNotifyUrl(siteUrl, paymentNotifyUrl);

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
    ...(transferNotifyUrl.length > 0 ? { transferNotifyUrl } : {}),
  };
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
  const transferNotifyUrl =
    (config.transferNotifyUrl ?? "").trim() ||
    deriveTransferNotifyUrl("", paymentNotifyUrl);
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
    extraHeaders?: Record<string, string>,
  ): Promise<Record<string, unknown>> => {
    const bodyText = body !== undefined ? JSON.stringify(body) : "";
    const headers: Record<string, string> = {
      Accept: "application/json",
      Authorization: buildAuthorizationHeader(method, canonicalPath, bodyText),
      "User-Agent": "pet-sitting-convex/1.0",
      ...extraHeaders,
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

  const parseTransferObject = (
    payload: Record<string, unknown>,
  ): WeChatTransferNotice => {
    return {
      amountFen: Math.trunc(readNumberField(payload, "transfer_amount")),
      failReason: readStringField(payload, "fail_reason"),
      mchId: readStringField(payload, "mch_id"),
      openId: readStringField(payload, "openid"),
      outBillNo: readStringField(payload, "out_bill_no"),
      packageInfo: readStringField(payload, "package_info"),
      state: readStringField(payload, "state"),
      transferBillNo: readStringField(payload, "transfer_bill_no"),
      updateTime: parseWeChatTime(
        readStringField(payload, "update_time") ||
          readStringField(payload, "create_time"),
      ),
    };
  };

  return {
    cancelTransfer: async (
      outBillNo: string,
    ): Promise<WeChatTransferNotice> => {
      const canonicalPath = `/v3/fund-app/mch-transfer/transfer-bills/out-bill-no/${encodeURIComponent(outBillNo)}/cancel`;
      const payload = await requestJson("POST", canonicalPath);
      const notice = parseTransferObject(payload);

      if (notice.outBillNo.length > 0 && notice.outBillNo !== outBillNo) {
        throw new Error("wechat transfer cancel returned another out_bill_no");
      }

      return {
        ...notice,
        outBillNo: notice.outBillNo || outBillNo,
      };
    },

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

    createTransfer: async (
      request: WeChatTransferRequest,
    ): Promise<WeChatTransferNotice> => {
      if (
        !Number.isInteger(request.amountFen) ||
        request.amountFen < MIN_TRANSFER_AMOUNT_FEN
      ) {
        throw new Error("invalid transfer amount");
      }

      const outBillNo = request.outBillNo.trim();
      const openId = request.openId.trim();

      if (outBillNo.length === 0 || openId.length === 0) {
        throw new Error("transfer outBillNo and openId are required");
      }

      const trimmedUserName = (request.userName ?? "").trim();

      if (
        request.amountFen >= TRANSFER_USER_NAME_THRESHOLD_FEN &&
        trimmedUserName.length === 0
      ) {
        throw createAppError(
          "CONFLICT",
          "单笔提现满 2000 元须核验实名姓名，当前缺少实名认证姓名",
        );
      }

      const encryptedUserName =
        request.amountFen >= TRANSFER_USER_NAME_THRESHOLD_FEN
          ? encryptWeChatSensitiveField(platformPublicKey, trimmedUserName)
          : undefined;
      const remark = truncateChars(
        request.remark.trim() || DEFAULT_TRANSFER_REMARK,
        MAX_TRANSFER_REMARK_CHARS,
      );
      const payload = await requestJson(
        "POST",
        "/v3/fund-app/mch-transfer/transfer-bills",
        {
          appid: appId,
          ...(transferNotifyUrl.length > 0
            ? { notify_url: transferNotifyUrl }
            : {}),
          openid: openId,
          out_bill_no: outBillNo,
          transfer_amount: request.amountFen,
          transfer_remark: remark,
          transfer_scene_id: TRANSFER_SCENE_ID_COMMISSION,
          transfer_scene_report_infos: TRANSFER_SCENE_REPORT_INFOS,
          ...(encryptedUserName !== undefined
            ? { user_name: encryptedUserName }
            : {}),
          user_recv_perception: TRANSFER_USER_RECV_PERCEPTION,
        },
        true,
        encryptedUserName !== undefined
          ? { "Wechatpay-Serial": platformSerialNo }
          : undefined,
      );
      const notice = parseTransferObject(payload);
      const resolvedOutBillNo = notice.outBillNo || outBillNo;

      if (resolvedOutBillNo !== outBillNo) {
        throw new Error("wechat transfer returned another out_bill_no");
      }

      return {
        ...notice,
        amountFen: notice.amountFen > 0 ? notice.amountFen : request.amountFen,
        openId: notice.openId || openId,
        outBillNo: resolvedOutBillNo,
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

    parseTransferNotification: (
      headers: WeChatWebhookHeaders,
      rawBody: string,
    ): WeChatTransferEvent => {
      const { eventType, payload } = decodeNotification(headers, rawBody);
      const notice = parseTransferObject(payload);

      if (notice.mchId.length > 0 && notice.mchId !== mchId) {
        throw new Error("transfer notification is for another merchant");
      }

      return {
        eventType,
        notice,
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

    queryTransfer: async (outBillNo: string): Promise<WeChatTransferNotice> => {
      const canonicalPath = `/v3/fund-app/mch-transfer/transfer-bills/out-bill-no/${encodeURIComponent(outBillNo)}`;
      const payload = await requestJson("GET", canonicalPath);
      const notice = parseTransferObject(payload);

      if (notice.outBillNo.length > 0 && notice.outBillNo !== outBillNo) {
        throw new Error("wechat transfer query returned another out_bill_no");
      }

      return {
        ...notice,
        outBillNo: notice.outBillNo || outBillNo,
      };
    },
  };
};

export const requireConfiguredWeChatClient = (): WeChatPayClient => {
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

export const getOptionalWeChatClient = (): null | WeChatPayClient => {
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

export const wrapWeChatError = (error: unknown, operation: string): never => {
  if (parseAppError(error) !== null) {
    throw error;
  }

  console.error(`wechat payment ${operation} failed:`, error);
  throw createAppError(
    "WECHAT_PAY_FAILED",
    "微信支付服务暂时不可用，请稍后重试",
  );
};
