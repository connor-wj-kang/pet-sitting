import { literals } from "convex-helpers/validators";
import { v } from "convex/values";

import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import type { FetchLike } from "../wechat/client";
import type { SubscribeMessagePayload } from "./model";

import { internal } from "../_generated/api";
import { env, internalAction } from "../_generated/server";
import {
  callWeChatApiWithTokenRetry,
  parseWeChatClientConfig,
  weChatApiStatusSchema,
} from "../wechat/client";
import { isNonDeliverableOpenId } from "./model";

export type WeChatMiniProgramState = "developer" | "formal" | "trial";

export type WeChatSubscribeConfig = {
  apiBaseUrl: string;
  appId: string;
  appSecret: string;
  miniprogramState: WeChatMiniProgramState;
};

type DeliveryOutcome = {
  errcode: number;
  errmsg: string;
  status: "FAILED" | "SENT" | "SKIPPED";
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
  const base = parseWeChatClientConfig({
    apiBaseUrl:
      (source.WECHAT_SUBSCRIBE_API_BASE_URL ?? "").trim() ||
      source.WECHAT_CONTENT_SECURITY_API_BASE_URL,
    appId: source.WECHAT_APP_ID,
    appSecret: source.WECHAT_APP_SECRET,
  });

  if (base === null) {
    return null;
  }

  return {
    ...base,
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

  return weChatApiStatusSchema.parse(parsed);
};

const isRetryableWeChatErrcode = (errcode: number): boolean =>
  errcode === -1 || errcode === 45009;

export const runDeliverSubscribeMessage = async (
  ctx: Pick<ActionCtx, "runMutation" | "runQuery">,
  params: {
    config: null | WeChatSubscribeConfig;
    deliveryId: Id<"notificationDeliveries">;
    fetchFn?: FetchLike;
    nowMs: number;
  },
): Promise<DeliveryOutcome> => {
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

  if (delivery.status !== "QUEUED") {
    return {
      errcode: 0,
      errmsg: "already finalized",
      status: delivery.status,
    };
  }

  const recordAndReturn = async (
    outcome: DeliveryOutcome & {
      refundUserQuota?: boolean;
      resetUserQuota?: boolean;
    },
  ): Promise<DeliveryOutcome> => {
    await ctx.runMutation(internal.notifications.ops.markDeliveryResult, {
      deliveryId: params.deliveryId,
      errcode: outcome.errcode,
      errmsg: outcome.errmsg,
      now: params.nowMs,
      refundUserQuota: outcome.refundUserQuota ?? false,
      resetUserQuota: outcome.resetUserQuota ?? false,
      status: outcome.status,
    });

    return {
      errcode: outcome.errcode,
      errmsg: outcome.errmsg,
      status: outcome.status,
    };
  };

  if (params.config === null) {
    return await recordAndReturn({
      errcode: 0,
      errmsg: "wechat subscribe credentials not configured",
      refundUserQuota: true,
      status: "SKIPPED",
    });
  }

  if (isNonDeliverableOpenId(delivery.openId)) {
    return await recordAndReturn({
      errcode: 0,
      errmsg: "recipient has dev or empty openId",
      refundUserQuota: true,
      status: "SKIPPED",
    });
  }

  const response = await sendWeChatSubscribeMessage(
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

  if (response.errcode === 0) {
    return await recordAndReturn({
      errcode: 0,
      errmsg: response.errmsg || "ok",
      status: "SENT",
    });
  }

  if (response.errcode === 43101) {
    return await recordAndReturn({
      errcode: response.errcode,
      errmsg: response.errmsg || "user refuse to accept the msg",
      resetUserQuota: true,
      status: "SKIPPED",
    });
  }

  if (isRetryableWeChatErrcode(response.errcode)) {
    throw new Error(
      `wechat subscribe retryable error ${String(response.errcode)}: ${response.errmsg}`,
    );
  }

  return await recordAndReturn({
    errcode: response.errcode,
    errmsg: response.errmsg || "wechat subscribe send failed",
    status: "FAILED",
  });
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
    status: literals("FAILED", "SENT", "SKIPPED"),
  }),
});
