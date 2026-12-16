import { env } from "../../_generated/server";
import { encodeUtf8 } from "../../lib/crypto";

export const WECHAT_API_V3_KEY_BYTES = 32;

export type WeChatPayConfig = {
  apiBaseUrl?: string;
  apiV3Key: string;
  appId: string;
  mchId: string;
  merchantPrivateKeyPem: string;
  merchantSerialNo: string;
  paymentNotifyUrl: string;
  platformPublicKeyPem: string;
  platformSecondaryPublicKeyPem?: string;
  platformSecondarySerialNo?: string;
  platformSerialNo: string;
  refundNotifyUrl: string;
  transferNotifyUrl?: string;
};

const readTrimmedEnv = (value: string | undefined): string => {
  return (value ?? "").trim();
};

export const deriveTransferNotifyUrl = (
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
  const platformSecondaryPublicKeyPem = readTrimmedEnv(
    env.WECHAT_PAY_PLATFORM_SECONDARY_PUBLIC_KEY_PEM,
  );
  const platformSecondarySerialNo = readTrimmedEnv(
    env.WECHAT_PAY_PLATFORM_SECONDARY_SERIAL_NO,
  );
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
    encodeUtf8(apiV3Key).byteLength !== WECHAT_API_V3_KEY_BYTES ||
    merchantPrivateKeyPem.length === 0 ||
    platformPublicKeyPem.length === 0 ||
    platformSerialNo.length === 0 ||
    paymentNotifyUrl.length === 0 ||
    refundNotifyUrl.length === 0 ||
    transferNotifyUrl.length === 0
  ) {
    return null;
  }

  const apiBaseUrl = readTrimmedEnv(env.WECHAT_PAY_API_BASE_URL);
  const hasSecondaryPlatformKey =
    platformSecondaryPublicKeyPem.length > 0 &&
    platformSecondarySerialNo.length > 0;

  return {
    ...(apiBaseUrl.length > 0 ? { apiBaseUrl } : {}),
    apiV3Key,
    appId,
    mchId,
    merchantPrivateKeyPem,
    merchantSerialNo,
    paymentNotifyUrl,
    platformPublicKeyPem,
    ...(hasSecondaryPlatformKey
      ? { platformSecondaryPublicKeyPem, platformSecondarySerialNo }
      : {}),
    platformSerialNo,
    refundNotifyUrl,
    transferNotifyUrl,
  };
};

export const isWeChatPayEnvConfigured = (): boolean => {
  return resolveWeChatPayConfigFromEnv() !== null;
};
