import { v } from "convex/values";
import { z } from "zod";

import type { ActionCtx } from "../_generated/server";
import type { FetchLike, WeChatClientConfig } from "./client";

import { env, internalAction } from "../_generated/server";
import {
  callWeChatApiWithTokenRetry,
  callWeChatMultipartApiWithTokenRetry,
  readWeChatAppConfigFromEnv,
  weChatApiStatusSchema,
  weChatIntSchema,
  weChatStringSchema,
} from "./client";

export type ImageSyncVerdict = "PASS" | "RISKY" | "SKIPPED";
export type TextCheckVerdict =
  "ERROR" | "PASS" | "REVIEW" | "RISKY" | "SKIPPED" | "UNKNOWN";

export const MAX_IMG_SEC_CHECK_BYTES = 1024 * 1024;
export const IMG_SEC_CHECK_MIME_TYPES = new Set([
  "image/gif",
  "image/jpeg",
  "image/png",
]);

const WECHAT_RISKY_ERRCODE = 87014;

const weChatMsgSecCheckSchema = z.object({
  errcode: weChatIntSchema,
  errmsg: weChatStringSchema,
  result: z
    .object({
      label: weChatIntSchema,
      suggest: weChatStringSchema,
    })
    .catch({ label: 0, suggest: "" }),
  trace_id: weChatStringSchema,
});

const weChatMediaCheckAsyncSchema = z.object({
  errcode: weChatIntSchema,
  errmsg: weChatStringSchema,
  trace_id: weChatStringSchema,
});

const textVerdictValidator = v.union(
  v.literal("ERROR"),
  v.literal("PASS"),
  v.literal("REVIEW"),
  v.literal("RISKY"),
  v.literal("SKIPPED"),
  v.literal("UNKNOWN"),
);

const imageSyncVerdictValidator = v.union(
  v.literal("PASS"),
  v.literal("RISKY"),
  v.literal("SKIPPED"),
);

const normalizeScene = (scene: number): 1 | 2 | 3 | 4 => {
  if (scene === 1 || scene === 2 || scene === 3 || scene === 4) {
    return scene;
  }

  return 3;
};

const readContentSecurityConfigFromEnv = (): null | WeChatClientConfig => {
  return readWeChatAppConfigFromEnv(env.WECHAT_CONTENT_SECURITY_API_BASE_URL);
};

export const mapSuggestToTextVerdict = (suggest: string): TextCheckVerdict => {
  const normalized = suggest.trim().toLowerCase();

  if (normalized === "pass") {
    return "PASS";
  }

  if (normalized === "review") {
    return "REVIEW";
  }

  if (normalized === "risky") {
    return "RISKY";
  }

  return "UNKNOWN";
};

export const checkWeChatTextContent = async (
  ctx: Pick<ActionCtx, "runMutation" | "runQuery">,
  config: WeChatClientConfig,
  params: {
    content: string;
    openId: string;
    scene: number;
  },
  nowMs: number,
  fetchFn: FetchLike = fetch,
): Promise<{ verdict: TextCheckVerdict }> => {
  const response = weChatMsgSecCheckSchema.parse(
    await callWeChatApiWithTokenRetry(
      ctx,
      config,
      {
        errorLabel: "wechat msg_sec_check",
        path: "/wxa/msg_sec_check",
        payload: {
          content: params.content,
          openid: params.openId,
          scene: normalizeScene(params.scene),
          version: 2,
        },
      },
      nowMs,
      fetchFn,
    ),
  );

  if (response.errcode === WECHAT_RISKY_ERRCODE) {
    return { verdict: "RISKY" };
  }

  if (response.errcode !== 0) {
    throw new Error(
      `wechat msg_sec_check failed: ${String(response.errcode)} ${response.errmsg}`,
    );
  }

  return {
    verdict: mapSuggestToTextVerdict(response.result.suggest),
  };
};

export const checkWeChatImageSync = async (
  ctx: Pick<ActionCtx, "runMutation" | "runQuery">,
  config: WeChatClientConfig,
  params: {
    blob: Blob;
    filename: string;
    mimeType: string;
  },
  nowMs: number,
  fetchFn: FetchLike = fetch,
): Promise<{ verdict: ImageSyncVerdict }> => {
  if (
    !IMG_SEC_CHECK_MIME_TYPES.has(params.mimeType) ||
    params.blob.size === 0 ||
    params.blob.size > MAX_IMG_SEC_CHECK_BYTES
  ) {
    return { verdict: "SKIPPED" };
  }

  const response = weChatApiStatusSchema.parse(
    await callWeChatMultipartApiWithTokenRetry(
      ctx,
      config,
      {
        blob: params.blob,
        errorLabel: "wechat img_sec_check",
        fieldName: "media",
        filename: params.filename,
        path: "/wxa/img_sec_check",
      },
      nowMs,
      fetchFn,
    ),
  );

  if (response.errcode === WECHAT_RISKY_ERRCODE) {
    return { verdict: "RISKY" };
  }

  if (response.errcode === 0) {
    return { verdict: "PASS" };
  }

  throw new Error(
    `wechat img_sec_check failed: ${String(response.errcode)} ${response.errmsg}`,
  );
};

export const submitWeChatMediaAsync = async (
  ctx: Pick<ActionCtx, "runMutation" | "runQuery">,
  config: WeChatClientConfig,
  params: {
    mediaUrl: string;
    openId: string;
    scene: number;
  },
  nowMs: number,
  fetchFn: FetchLike = fetch,
): Promise<{ ok: boolean; traceId: string }> => {
  const response = weChatMediaCheckAsyncSchema.parse(
    await callWeChatApiWithTokenRetry(
      ctx,
      config,
      {
        errorLabel: "wechat media_check_async",
        path: "/wxa/media_check_async",
        payload: {
          media_type: 2,
          media_url: params.mediaUrl,
          openid: params.openId,
          scene: normalizeScene(params.scene),
          version: 2,
        },
      },
      nowMs,
      fetchFn,
    ),
  );

  if (response.errcode !== 0 || response.trace_id.length === 0) {
    throw new Error(
      `wechat media_check_async failed: ${String(response.errcode)} ${response.errmsg}`,
    );
  }

  return {
    ok: true,
    traceId: response.trace_id,
  };
};

export const checkTextContent = internalAction({
  args: {
    content: v.string(),
    openId: v.string(),
    scene: v.number(),
  },
  handler: async (ctx, args): Promise<{ verdict: TextCheckVerdict }> => {
    const config = readContentSecurityConfigFromEnv();
    const content = args.content.trim();
    const openId = args.openId.trim();

    if (config === null || content.length === 0 || openId.length === 0) {
      return { verdict: "SKIPPED" };
    }

    try {
      return await checkWeChatTextContent(
        ctx,
        config,
        {
          content,
          openId,
          scene: args.scene,
        },
        Date.now(),
      );
    } catch (error) {
      console.warn(
        "WeChat msg_sec_check unavailable:",
        error instanceof Error ? error.message : String(error),
      );

      return { verdict: "ERROR" };
    }
  },
  returns: v.object({
    verdict: textVerdictValidator,
  }),
});

export const checkImageContentSync = internalAction({
  args: {
    filename: v.string(),
    mimeType: v.string(),
    storageId: v.id("_storage"),
  },
  handler: async (ctx, args): Promise<{ verdict: ImageSyncVerdict }> => {
    const config = readContentSecurityConfigFromEnv();

    if (config === null || !IMG_SEC_CHECK_MIME_TYPES.has(args.mimeType)) {
      return { verdict: "SKIPPED" };
    }

    const blob = await ctx.storage.get(args.storageId);

    if (
      blob === null ||
      blob.size === 0 ||
      blob.size > MAX_IMG_SEC_CHECK_BYTES
    ) {
      return { verdict: "SKIPPED" };
    }

    try {
      return await checkWeChatImageSync(
        ctx,
        config,
        {
          blob,
          filename: args.filename,
          mimeType: args.mimeType,
        },
        Date.now(),
      );
    } catch (error) {
      console.warn(
        "WeChat img_sec_check unavailable:",
        error instanceof Error ? error.message : String(error),
      );

      return { verdict: "SKIPPED" };
    }
  },
  returns: v.object({
    verdict: imageSyncVerdictValidator,
  }),
});

export const submitImageCheckAsync = internalAction({
  args: {
    mediaUrl: v.string(),
    openId: v.string(),
    scene: v.number(),
  },
  handler: async (ctx, args): Promise<{ ok: boolean; traceId: string }> => {
    const config = readContentSecurityConfigFromEnv();
    const mediaUrl = args.mediaUrl.trim();
    const openId = args.openId.trim();

    if (
      config === null ||
      openId.length === 0 ||
      !/^https?:\/\/\S+$/iu.test(mediaUrl)
    ) {
      return { ok: false, traceId: "" };
    }

    try {
      return await submitWeChatMediaAsync(
        ctx,
        config,
        {
          mediaUrl,
          openId,
          scene: args.scene,
        },
        Date.now(),
      );
    } catch (error) {
      console.warn(
        "WeChat media_check_async submission unavailable:",
        error instanceof Error ? error.message : String(error),
      );

      return { ok: false, traceId: "" };
    }
  },
  returns: v.object({
    ok: v.boolean(),
    traceId: v.string(),
  }),
});
