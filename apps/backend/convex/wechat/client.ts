import type { ActionCtx } from "../_generated/server";

import { internal } from "../_generated/api";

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

export const isWeChatRecord = (
  value: unknown,
): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

export const readWeChatStringField = (
  record: Record<string, unknown>,
  keys: readonly string[],
): string => {
  for (const key of keys) {
    const raw = record[key];

    if (typeof raw === "string") {
      return raw.trim();
    }

    if (typeof raw === "number" && Number.isFinite(raw)) {
      return String(raw);
    }
  }

  return "";
};

export const readWeChatIntField = (
  record: Record<string, unknown>,
  keys: readonly string[],
): number => {
  for (const key of keys) {
    const raw = record[key];

    if (typeof raw === "number" && Number.isFinite(raw)) {
      return Math.trunc(raw);
    }

    if (typeof raw === "string" && raw.trim().length > 0) {
      const parsed = Number.parseInt(raw.trim(), 10);

      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }

  return 0;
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
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    return await fetchFn(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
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

  const parsed: unknown = await response.json();

  if (!isWeChatRecord(parsed)) {
    throw new Error("decode wechat access token: response is not an object");
  }

  const accessToken = readWeChatStringField(parsed, ["access_token"]);

  if (accessToken.length === 0) {
    const errcode = readWeChatIntField(parsed, ["errcode"]);
    const errmsg = readWeChatStringField(parsed, ["errmsg"]);

    throw new Error(`wechat access token failed: ${String(errcode)} ${errmsg}`);
  }

  const rawExpiresIn = readWeChatIntField(parsed, ["expires_in"]);
  const expiresInSec =
    rawExpiresIn > 0 ? rawExpiresIn : DEFAULT_TOKEN_EXPIRES_IN_SEC;

  await ctx.runMutation(internal.wechat.ops.upsertWeChatToken, {
    accessToken,
    expiresAt: nowMs + expiresInSec * 1000,
    key: WECHAT_TOKEN_CACHE_KEY,
    now: nowMs,
  });

  return accessToken;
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

    const parsed: unknown = await response.json();

    if (!isWeChatRecord(parsed)) {
      throw new Error(
        `decode ${options.errorLabel} response: payload is not an object`,
      );
    }

    return parsed;
  };

  const firstToken = await getWeChatAccessToken(
    ctx,
    config,
    nowMs,
    fetchFn,
    timeoutMs,
  );
  const firstResponse = await postOnce(firstToken);
  const errcode = readWeChatIntField(firstResponse, ["errcode"]);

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
