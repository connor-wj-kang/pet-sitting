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

export const getWeChatTokenCacheKey = (appId: string): string => {
  return `${WECHAT_TOKEN_CACHE_KEY}:${appId}`;
};

const parseWeChatJsonObject = async (
  response: Response,
  errorLabel: string,
): Promise<Record<string, unknown>> => {
  const rawText = await response.text();
  let parsedJson: unknown;

  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    throw new Error(`decode ${errorLabel}: response is not valid JSON`);
  }

  const rawRecord = weChatJsonRecordSchema.safeParse(parsedJson);

  if (!rawRecord.success) {
    throw new Error(`decode ${errorLabel}: payload is not an object`);
  }

  return rawRecord.data;
};

export const getWeChatAccessToken = async (
  ctx: Pick<ActionCtx, "runMutation" | "runQuery">,
  config: WeChatClientConfig,
  nowMs: number,
  fetchFn: FetchLike = fetch,
  timeoutMs = WECHAT_HTTP_TIMEOUT_MS,
): Promise<string> => {
  const cacheKey = getWeChatTokenCacheKey(config.appId);
  const cached: null | { accessToken: string; expiresAt: number } =
    await ctx.runQuery(internal.wechat.ops.getCachedWeChatToken, {
      key: cacheKey,
      now: nowMs,
    });

  if (cached !== null) {
    return cached.accessToken;
  }

  const endpoint = `${config.apiBaseUrl}/cgi-bin/stable_token`;
  const response = await fetchWeChatWithTimeout(
    fetchFn,
    endpoint,
    {
      body: JSON.stringify({
        appid: config.appId,
        force_refresh: false,
        grant_type: "client_credential",
        secret: config.appSecret,
      }),
      headers: {
        "Content-Type": "application/json",
      },
      method: "POST",
    },
    timeoutMs,
  );

  if (!response.ok) {
    throw new Error(
      `wechat access token returned HTTP ${String(response.status)}`,
    );
  }

  const rawRecord = await parseWeChatJsonObject(
    response,
    "wechat access token",
  );
  const parsed = weChatAccessTokenResponseSchema.parse(rawRecord);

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
    key: cacheKey,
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
  const cacheKey = getWeChatTokenCacheKey(config.appId);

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

    return await parseWeChatJsonObject(
      response,
      `${options.errorLabel} response`,
    );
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
      key: cacheKey,
    });

    const retryNow = Math.max(nowMs, Date.now());
    const refreshedToken = await getWeChatAccessToken(
      ctx,
      config,
      retryNow,
      fetchFn,
      timeoutMs,
    );

    return await postOnce(refreshedToken);
  }

  return firstResponse;
};

export const callWeChatMultipartApiWithTokenRetry = async (
  ctx: Pick<ActionCtx, "runMutation" | "runQuery">,
  config: WeChatClientConfig,
  options: {
    blob: Blob;
    errorLabel: string;
    fieldName: string;
    filename: string;
    httpErrorLabel?: string;
    path: string;
  },
  nowMs: number,
  fetchFn: FetchLike = fetch,
  timeoutMs = WECHAT_HTTP_TIMEOUT_MS,
): Promise<Record<string, unknown>> => {
  const httpErrorLabel = options.httpErrorLabel ?? options.errorLabel;
  const cacheKey = getWeChatTokenCacheKey(config.appId);

  const postOnce = async (token: string): Promise<Record<string, unknown>> => {
    const endpoint = `${config.apiBaseUrl}${options.path}?access_token=${encodeURIComponent(token)}`;
    const formData = new FormData();
    formData.append(options.fieldName, options.blob, options.filename);
    const response = await fetchWeChatWithTimeout(
      fetchFn,
      endpoint,
      {
        body: formData,
        method: "POST",
      },
      timeoutMs,
    );

    if (!response.ok) {
      throw new Error(
        `${httpErrorLabel} returned HTTP ${String(response.status)}`,
      );
    }

    return await parseWeChatJsonObject(
      response,
      `${options.errorLabel} response`,
    );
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
      key: cacheKey,
    });

    const retryNow = Math.max(nowMs, Date.now());
    const refreshedToken = await getWeChatAccessToken(
      ctx,
      config,
      retryNow,
      fetchFn,
      timeoutMs,
    );

    return await postOnce(refreshedToken);
  }

  return firstResponse;
};
