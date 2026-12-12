"use node";

import { v } from "convex/values";

import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import type { SubscribeMessagePayload } from "./model";

import { internal } from "../_generated/api";
import { env, internalAction } from "../_generated/server";

export type WeChatMiniProgramState = "developer" | "formal" | "trial";

export type WeChatSubscribeConfig = {
  apiBaseUrl: string;
  appId: string;
  appSecret: string;
  miniprogramState: WeChatMiniProgramState;
};

type FetchLike = typeof fetch;

const DEFAULT_WECHAT_API_BASE_URL = "https://api.weixin.qq.com";
const WECHAT_TOKEN_CACHE_KEY = "miniprogram";
const WECHAT_HTTP_TIMEOUT_MS = 8000;
const SUBSCRIBE_SEND_PATH = "/cgi-bin/message/subscribe/send";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const readStringField = (obj: Record<string, unknown>, key: string): string => {
  const value = obj[key];

  return typeof value === "string" ? value.trim() : "";
};

const readIntField = (obj: Record<string, unknown>, key: string): number => {
  const value = obj[key];

  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.trunc(value);
  }

  return 0;
};

const normalizeMiniProgramState = (
  raw: string | undefined,
): WeChatMiniProgramState => {
  const normalized = (raw ?? "").trim().toLowerCase();

  if (normalized === "developer" || normalized === "trial") {
    return normalized;
  }

  return "formal";
};

export const parseWeChatSubscribeConfig = (source: {
  WECHAT_APP_ID?: string;
  WECHAT_APP_SECRET?: string;
  WECHAT_CONTENT_SECURITY_API_BASE_URL?: string;
  WECHAT_MINIPROGRAM_STATE?: string;
  WECHAT_SUBSCRIBE_API_BASE_URL?: string;
}): null | WeChatSubscribeConfig => {
  const appId = (source.WECHAT_APP_ID ?? "").trim();
  const appSecret = (source.WECHAT_APP_SECRET ?? "").trim();

  if (appId.length === 0 || appSecret.length === 0) {
    return null;
  }

  const rawBaseUrl = (
    source.WECHAT_SUBSCRIBE_API_BASE_URL ??
    source.WECHAT_CONTENT_SECURITY_API_BASE_URL ??
    ""
  ).trim();
  const apiBaseUrl = (
    rawBaseUrl.length > 0 ? rawBaseUrl : DEFAULT_WECHAT_API_BASE_URL
  ).replace(/\/+$/u, "");

  return {
    apiBaseUrl,
    appId,
    appSecret,
    miniprogramState: normalizeMiniProgramState(
      source.WECHAT_MINIPROGRAM_STATE,
    ),
  };
};

const fetchWithTimeout = async (
  fetchFn: FetchLike,
  url: string,
  init: RequestInit,
): Promise<Response> => {
  return await fetchFn(url, {
    ...init,
    signal: AbortSignal.timeout(WECHAT_HTTP_TIMEOUT_MS),
  });
};

export const getWeChatSubscribeAccessToken = async (
  ctx: Pick<ActionCtx, "runMutation" | "runQuery">,
  config: WeChatSubscribeConfig,
  nowMs: number,
  fetchFn: FetchLike = fetch,
): Promise<string> => {
  const cached: null | { accessToken: string; expiresAt: number } =
    await ctx.runQuery(internal.community.ops.getCachedWeChatToken, {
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
  const response = await fetchWithTimeout(
    fetchFn,
    `${config.apiBaseUrl}/cgi-bin/token?${query.toString()}`,
    { method: "GET" },
  );

  if (!response.ok) {
    throw new Error(
      `wechat access token returned HTTP ${String(response.status)}`,
    );
  }

  const parsed: unknown = await response.json();

  if (!isRecord(parsed)) {
    throw new Error("decode wechat access token: response is not an object");
  }

  const accessToken = readStringField(parsed, "access_token");

  if (accessToken.length === 0) {
    const errcode = readIntField(parsed, "errcode");
    const errmsg = readStringField(parsed, "errmsg");

    throw new Error(`wechat access token failed: ${String(errcode)} ${errmsg}`);
  }

  const rawExpiresIn = readIntField(parsed, "expires_in");
  const expiresInSec = rawExpiresIn > 0 ? rawExpiresIn : 7200;

  await ctx.runMutation(internal.community.ops.upsertWeChatToken, {
    accessToken,
    expiresAt: nowMs + expiresInSec * 1000,
    key: WECHAT_TOKEN_CACHE_KEY,
    now: nowMs,
  });

  return accessToken;
};

export const sendWeChatSubscribeMessage = async (
  ctx: Pick<ActionCtx, "runMutation" | "runQuery">,
  config: WeChatSubscribeConfig,
  params: {
    openId: string;
    page: string;
    payload: SubscribeMessagePayload;
    templateId: string;
  },
  nowMs: number,
  fetchFn: FetchLike = fetch,
): Promise<{ errcode: number; errmsg: string }> => {
  const body = JSON.stringify({
    data: params.payload,
    lang: "zh_CN",
    miniprogram_state: config.miniprogramState,
    page: params.page,
    template_id: params.templateId,
    touser: params.openId,
  });

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const token = await getWeChatSubscribeAccessToken(
      ctx,
      config,
      nowMs,
      fetchFn,
    );
    const endpoint = `${config.apiBaseUrl}${SUBSCRIBE_SEND_PATH}?access_token=${encodeURIComponent(token)}`;
    const response = await fetchWithTimeout(fetchFn, endpoint, {
      body,
      headers: {
        "Content-Type": "application/json",
      },
      method: "POST",
    });

    if (!response.ok) {
      throw new Error(
        `wechat subscribe send returned HTTP ${String(response.status)}`,
      );
    }

    const parsed: unknown = await response.json();

    if (!isRecord(parsed)) {
      throw new Error(
        "decode wechat subscribe response: payload is not an object",
      );
    }

    const errcode = readIntField(parsed, "errcode");
    const errmsg = readStringField(parsed, "errmsg");

    if (
      attempt === 0 &&
      (errcode === 40001 || errcode === 42001 || errcode === 40014)
    ) {
      await ctx.runMutation(internal.community.ops.invalidateWeChatToken, {
        accessToken: token,
        key: WECHAT_TOKEN_CACHE_KEY,
      });
      continue;
    }

    return { errcode, errmsg };
  }

  throw new Error("wechat subscribe access token was rejected");
};

const isRetryableWeChatErrcode = (errcode: number): boolean =>
  errcode === -1 || errcode === 45009;

const isNonDeliverableOpenId = (openId: string): boolean => {
  const trimmed = openId.trim();

  return trimmed.length === 0 || trimmed.startsWith("dev:");
};

export const runDeliverSubscribeMessage = async (
  ctx: Pick<ActionCtx, "runMutation" | "runQuery">,
  params: {
    config: null | WeChatSubscribeConfig;
    deliveryId: Id<"notificationDeliveries">;
    fetchFn?: FetchLike;
    nowMs: number;
  },
): Promise<{
  errcode: number;
  errmsg: string;
  status: "FAILED" | "SENT" | "SKIPPED";
}> => {
  const delivery = await ctx.runQuery(
    internal.notifications.ops.getDeliveryForSend,
    {
      deliveryId: params.deliveryId,
    },
  );

  if (delivery === null) {
    return {
      errcode: 0,
      errmsg: "delivery record not found",
      status: "SKIPPED",
    };
  }

  if (delivery.status === "SENT" || delivery.status === "SKIPPED") {
    return {
      errcode: 0,
      errmsg: "already finalized",
      status: delivery.status,
    };
  }

  if (params.config === null) {
    await ctx.runMutation(internal.notifications.ops.markDeliveryResult, {
      deliveryId: params.deliveryId,
      errcode: 0,
      errmsg: "wechat subscribe credentials not configured",
      now: params.nowMs,
      resetUserQuota: false,
      status: "SKIPPED",
    });

    return {
      errcode: 0,
      errmsg: "wechat subscribe credentials not configured",
      status: "SKIPPED",
    };
  }

  if (isNonDeliverableOpenId(delivery.openId)) {
    await ctx.runMutation(internal.notifications.ops.markDeliveryResult, {
      deliveryId: params.deliveryId,
      errcode: 0,
      errmsg: "recipient has dev or empty openId",
      now: params.nowMs,
      resetUserQuota: false,
      status: "SKIPPED",
    });

    return {
      errcode: 0,
      errmsg: "recipient has dev or empty openId",
      status: "SKIPPED",
    };
  }

  let response: { errcode: number; errmsg: string };

  try {
    response = await sendWeChatSubscribeMessage(
      ctx,
      params.config,
      {
        openId: delivery.openId,
        page: delivery.page,
        payload: delivery.payload,
        templateId: delivery.templateId,
      },
      params.nowMs,
      params.fetchFn ?? fetch,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    await ctx.runMutation(internal.notifications.ops.markDeliveryResult, {
      deliveryId: params.deliveryId,
      errcode: -1,
      errmsg: message,
      now: params.nowMs,
      resetUserQuota: false,
      status: "FAILED",
    });
    throw error;
  }

  if (response.errcode === 0) {
    await ctx.runMutation(internal.notifications.ops.markDeliveryResult, {
      deliveryId: params.deliveryId,
      errcode: 0,
      errmsg: response.errmsg || "ok",
      now: params.nowMs,
      resetUserQuota: false,
      status: "SENT",
    });

    return {
      errcode: 0,
      errmsg: response.errmsg || "ok",
      status: "SENT",
    };
  }

  if (response.errcode === 43101) {
    await ctx.runMutation(internal.notifications.ops.markDeliveryResult, {
      deliveryId: params.deliveryId,
      errcode: response.errcode,
      errmsg: response.errmsg || "user refuse to accept the msg",
      now: params.nowMs,
      resetUserQuota: true,
      status: "SKIPPED",
    });

    return {
      errcode: response.errcode,
      errmsg: response.errmsg || "user refuse to accept the msg",
      status: "SKIPPED",
    };
  }

  await ctx.runMutation(internal.notifications.ops.markDeliveryResult, {
    deliveryId: params.deliveryId,
    errcode: response.errcode,
    errmsg: response.errmsg || "wechat subscribe send failed",
    now: params.nowMs,
    resetUserQuota: false,
    status: "FAILED",
  });

  if (isRetryableWeChatErrcode(response.errcode)) {
    throw new Error(
      `wechat subscribe retryable error ${String(response.errcode)}: ${response.errmsg}`,
    );
  }

  return {
    errcode: response.errcode,
    errmsg: response.errmsg || "wechat subscribe send failed",
    status: "FAILED",
  };
};

export const deliverSubscribeMessage = internalAction({
  args: {
    deliveryId: v.id("notificationDeliveries"),
  },
  handler: async (ctx, args) => {
    const config = parseWeChatSubscribeConfig({
      WECHAT_APP_ID: env.WECHAT_APP_ID,
      WECHAT_APP_SECRET: env.WECHAT_APP_SECRET,
      WECHAT_CONTENT_SECURITY_API_BASE_URL:
        env.WECHAT_CONTENT_SECURITY_API_BASE_URL,
      WECHAT_MINIPROGRAM_STATE: env.WECHAT_MINIPROGRAM_STATE,
      WECHAT_SUBSCRIBE_API_BASE_URL: env.WECHAT_SUBSCRIBE_API_BASE_URL,
    });

    return await runDeliverSubscribeMessage(ctx, {
      config,
      deliveryId: args.deliveryId,
      nowMs: Date.now(),
    });
  },
  returns: v.object({
    errcode: v.number(),
    errmsg: v.string(),
    status: v.union(
      v.literal("FAILED"),
      v.literal("SENT"),
      v.literal("SKIPPED"),
    ),
  }),
});
