import { v } from "convex/values";

import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import type { FetchLike } from "../wechat/client";
import type { SubscribeMessagePayload } from "./model";

import { internal } from "../_generated/api";
import { env, internalAction } from "../_generated/server";
import {
  callWeChatApiWithTokenRetry,
  DEFAULT_WECHAT_API_BASE_URL,
  readWeChatIntField,
  readWeChatStringField,
} from "../wechat/client";

export type WeChatMiniProgramState = "developer" | "formal" | "trial";

export type WeChatSubscribeConfig = {
  apiBaseUrl: string;
  appId: string;
  appSecret: string;
  miniprogramState: WeChatMiniProgramState;
};

const SUBSCRIBE_SEND_PATH = "/cgi-bin/message/subscribe/send";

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
  const parsed = await callWeChatApiWithTokenRetry(
    ctx,
    config,
    {
      errorLabel: "wechat subscribe",
      httpErrorLabel: "wechat subscribe send",
      path: SUBSCRIBE_SEND_PATH,
      payload: {
        data: params.payload,
        lang: "zh_CN",
        miniprogram_state: config.miniprogramState,
        page: params.page,
        template_id: params.templateId,
        touser: params.openId,
      },
    },
    nowMs,
    fetchFn,
  );

  return {
    errcode: readWeChatIntField(parsed, ["errcode"]),
    errmsg: readWeChatStringField(parsed, ["errmsg"]),
  };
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
