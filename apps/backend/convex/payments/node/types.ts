import { v } from "convex/values";

import type { PaymentAttempt, PaymentParams } from "../model";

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
