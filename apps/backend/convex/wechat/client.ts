import { z } from "zod";

import type { ActionCtx } from "../_generated/server";

import { internal } from "../_generated/api";
import { env } from "../_generated/server";

export type FetchLike = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

export type WeChatClientConfig = {
  apiBaseUrl: string;
  appId: string;
  appSecret: string;
};

export const DEFAULT_WECHAT_API_BASE_URL = "https://api.weixin.qq.com";
export const WECHAT_TOKEN_CACHE_KEY = "miniprogram";
export const WECHAT_HTTP_TIMEOUT_MS = 8_000;

const DEFAULT_TOKEN_EXPIRES_IN_SEC = 7_200;

export const weChatJsonRecordSchema = z.record(z.string(), z.unknown());

export const weChatStringSchema = z
  .union([z.string(), z.number().finite()])
  .transform((value) => String(value).trim())
  .catch("");

export const weChatIntSchema = z
  .union([
    z
      .number()
      .finite()
      .transform((value) => Math.trunc(value)),
    z
      .string()
      .transform((value) => Number.parseInt(value.trim(), 10))
      .refine((value) => Number.isFinite(value)),
  ])
  .catch(0);

export const weChatApiStatusSchema = z.object({
  errcode: weChatIntSchema,
  errmsg: weChatStringSchema,
});

const weChatAccessTokenResponseSchema = z.object({
  access_token: weChatStringSchema,
  errcode: weChatIntSchema,
  errmsg: weChatStringSchema,
  expires_in: weChatIntSchema,
});

export const parseWeChatClientConfig = (source: {
  apiBaseUrl?: string;
  appId?: string;
  appSecret?: string;
}): null | WeChatClientConfig => {
  const appId = (source.appId ?? "").trim();
  const appSecret = (source.appSecret ?? "").trim();

  if (appId.length === 0 || appSecret.length === 0) {
    return null;
  }

  const rawBaseUrl = (source.apiBaseUrl ?? "").trim().replace(/\/+$/u, "");

  return {
    apiBaseUrl:
      rawBaseUrl.length > 0 ? rawBaseUrl : DEFAULT_WECHAT_API_BASE_URL,
    appId,
    appSecret,
  };
};

export const readWeChatAppConfigFromEnv = (
  ...preferredBaseUrls: (string | undefined)[]
): null | WeChatClientConfig => {
  const apiBaseUrl = preferredBaseUrls.find(
    (candidate) => (candidate ?? "").trim().length > 0,
  );

  return parseWeChatClientConfig({
    apiBaseUrl,
    appId: env.WECHAT_APP_ID,
    appSecret: env.WECHAT_APP_SECRET,
  });
};

export const isInvalidWeChatTokenErrcode = (errcode: number): boolean => {
  return errcode === 40001 || errcode === 42001 || errcode === 40014;
};

export const fetchWeChatWithTimeout = async (
  fetchFn: FetchLike,
  url: string,
  init: RequestInit,
  timeoutMs = WECHAT_HTTP_TIMEOUT_MS,
): Promise<Response> => {
  return await fetchFn(url, {
    ...init,
    signal: AbortSignal.timeout(timeoutMs),
  });
};

export const getWeChatAccessToken = async (
  ctx: Pick<ActionCtx, "runMutation" | "runQuery">,
  config: WeChatClientConfig,
  nowMs: number,
  fetchFn: FetchLike = fetch,
  timeoutMs = WECHAT_HTTP_TIMEOUT_MS,
): Promise<string> => {
  const cached: null | { accessToken: string; expiresAt: number } =
    await ctx.runQuery(internal.wechat.ops.getCachedWeChatToken, {
      key: WECHAT_TOKEN_CACHE_KEY,
      now: nowMs,
    });

  if (cached !== null) {
    return cached.accessToken;
  }

  const query = new URLSearchParams({
    appid: config.appId,
    grant_type: "client_credential",
    secret: config.appSecret,
  });
  const endpoint = `${config.apiBaseUrl}/cgi-bin/token?${query.toString()}`;
  const response = await fetchWeChatWithTimeout(
    fetchFn,
    endpoint,
    { method: "GET" },
    timeoutMs,
  );

  if (!response.ok) {
    throw new Error(
      `wechat access token returned HTTP ${String(response.status)}`,
    );
  }

  const rawRecord = weChatJsonRecordSchema.safeParse(await response.json());

  if (!rawRecord.success) {
    throw new Error("decode wechat access token: response is not an object");
  }

  const parsed = weChatAccessTokenResponseSchema.parse(rawRecord.data);

  if (parsed.access_token.length === 0) {
    throw new Error(
      `wechat access token failed: ${String(parsed.errcode)} ${parsed.errmsg}`,
    );
  }

  const expiresInSec =
    parsed.expires_in > 0 ? parsed.expires_in : DEFAULT_TOKEN_EXPIRES_IN_SEC;

  await ctx.runMutation(internal.wechat.ops.upsertWeChatToken, {
    accessToken: parsed.access_token,
    expiresAt: nowMs + expiresInSec * 1000,
    key: WECHAT_TOKEN_CACHE_KEY,
    now: nowMs,
  });

  return parsed.access_token;
};

export const callWeChatApiWithTokenRetry = async (
  ctx: Pick<ActionCtx, "runMutation" | "runQuery">,
  config: WeChatClientConfig,
  options: {
    errorLabel: string;
    httpErrorLabel?: string;
    path: string;
    payload: Record<string, unknown>;
  },
  nowMs: number,
  fetchFn: FetchLike = fetch,
  timeoutMs = WECHAT_HTTP_TIMEOUT_MS,
): Promise<Record<string, unknown>> => {
  const body = JSON.stringify(options.payload);
  const httpErrorLabel = options.httpErrorLabel ?? options.errorLabel;

  const postOnce = async (token: string): Promise<Record<string, unknown>> => {
    const endpoint = `${config.apiBaseUrl}${options.path}?access_token=${encodeURIComponent(token)}`;
    const response = await fetchWeChatWithTimeout(
      fetchFn,
      endpoint,
      {
        body,
        headers: {
          "Content-Type": "application/json",
        },
        method: "POST",
      },
      timeoutMs,
    );

    if (!response.ok) {
      throw new Error(
        `${httpErrorLabel} returned HTTP ${String(response.status)}`,
      );
    }

    const parsed = weChatJsonRecordSchema.safeParse(await response.json());

    if (!parsed.success) {
      throw new Error(
        `decode ${options.errorLabel} response: payload is not an object`,
      );
    }

    return parsed.data;
  };

  const firstToken = await getWeChatAccessToken(
    ctx,
    config,
    nowMs,
    fetchFn,
    timeoutMs,
  );
  const firstResponse = await postOnce(firstToken);
  const { errcode } = weChatApiStatusSchema.parse(firstResponse);

  if (isInvalidWeChatTokenErrcode(errcode)) {
    await ctx.runMutation(internal.wechat.ops.invalidateWeChatToken, {
      accessToken: firstToken,
      key: WECHAT_TOKEN_CACHE_KEY,
    });

    const refreshedToken = await getWeChatAccessToken(
      ctx,
      config,
      nowMs,
      fetchFn,
      timeoutMs,
    );

    return await postOnce(refreshedToken);
  }

  return firstResponse;
};
