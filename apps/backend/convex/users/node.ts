"use node";

import { v } from "convex/values";
import { z } from "zod";

import { env, internalAction } from "../_generated/server";
import { createAppError } from "../lib/errors";

export type WeChatAuthConfig = {
  allowDevAuth: boolean;
  appId: string;
  appSecret: string;
};

const WECHAT_JSCODE2SESSION_URL =
  "https://api.weixin.qq.com/sns/jscode2session";
const WECHAT_TIMEOUT_MS = 8000;

const jscode2SessionResponseSchema = z.object({
  errcode: z.number().optional(),
  errmsg: z.string().optional(),
  openid: z.string().optional(),
});

export const resolveWeChatLoginOpenId = async (params: {
  code: string;
  config: WeChatAuthConfig;
  deviceId: string;
  fetchFn?: typeof fetch;
}): Promise<string> => {
  const appId = params.config.appId.trim();
  const appSecret = params.config.appSecret.trim();

  if (appId.length > 0 && appSecret.length > 0) {
    const trimmedCode = params.code.trim();

    if (trimmedCode.length === 0) {
      throw createAppError("WECHAT_CODE_REQUIRED", "微信登录凭证不能为空");
    }

    const query = new URLSearchParams({
      appid: appId,
      grant_type: "authorization_code",
      js_code: trimmedCode,
      secret: appSecret,
    });
    const fetchImpl = params.fetchFn ?? fetch;
    let response: Response;

    try {
      response = await fetchImpl(
        `${WECHAT_JSCODE2SESSION_URL}?${query.toString()}`,
        {
          method: "GET",
          signal: AbortSignal.timeout(WECHAT_TIMEOUT_MS),
        },
      );
    } catch {
      throw createAppError("WECHAT_LOGIN_FAILED", "微信登录服务暂时不可用");
    }

    let rawJson: unknown;

    try {
      rawJson = await response.json();
    } catch {
      throw createAppError("WECHAT_LOGIN_FAILED", "微信登录响应无效");
    }

    const parsed = jscode2SessionResponseSchema.safeParse(rawJson);

    if (!parsed.success) {
      throw createAppError("WECHAT_LOGIN_FAILED", "微信登录响应无效");
    }

    const openId = (parsed.data.openid ?? "").trim();

    if (openId.length === 0) {
      throw createAppError(
        "WECHAT_LOGIN_FAILED",
        `微信登录失败：${parsed.data.errmsg ?? "未知错误"}`,
      );
    }

    return openId;
  }

  if (!params.config.allowDevAuth) {
    throw createAppError("AUTH_NOT_CONFIGURED", "微信登录尚未配置");
  }

  const device = params.deviceId.trim() || params.code.trim();

  if (device.length === 0) {
    throw createAppError("DEVICE_ID_REQUIRED", "开发登录需要设备标识");
  }

  return `dev:${device}`;
};

export const resolveLoginOpenId = internalAction({
  args: {
    code: v.string(),
    deviceId: v.string(),
  },
  handler: async (_ctx, args) => {
    const openId = await resolveWeChatLoginOpenId({
      code: args.code,
      config: {
        allowDevAuth: (env.DEV_AUTH ?? "").trim().toLowerCase() === "true",
        appId: env.WECHAT_APP_ID ?? "",
        appSecret: env.WECHAT_APP_SECRET ?? "",
      },
      deviceId: args.deviceId,
    });

    return { openId };
  },
  returns: v.object({
    openId: v.string(),
  }),
});
