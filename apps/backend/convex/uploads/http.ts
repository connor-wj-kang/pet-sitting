import type { Context } from "hono";

import type { AuthenticatedApiEnv } from "../lib/http";
import type { AllowedUploadMimeType, AllowedVideoMimeType } from "../lib/media";

import { internal } from "../_generated/api";
import {
  CONTENT_VIOLATION_MESSAGE,
  isDeliverableWeChatOpenId,
  isWeChatContentSecurityEnabled,
  parseContentScene,
} from "../lib/contentSecurity";
import { createAppError } from "../lib/errors";
import {
  createDomainRouter,
  okData,
  parseContentLengthHeader,
  requireUserMiddleware,
} from "../lib/http";
import {
  detectImageMimeType,
  detectVideoMimeType,
  extensionForMimeType,
  MAX_UPLOAD_BYTES,
  MAX_VIDEO_UPLOAD_BYTES,
  STORAGE_REF_PREFIX,
} from "../lib/media";

type UploadKindConfig = {
  checkImageSecurity: boolean;
  detectMimeType: (
    bytes: Uint8Array,
  ) => AllowedUploadMimeType | AllowedVideoMimeType | null;
  emptyMessage: string;
  maxBytes: number;
  maxRequestBytes: number;
  oversizeMessage: string;
  unsupportedMessage: string;
};

const MAGIC_BYTE_SNIFF_BYTES = 32;
const MAX_UPLOAD_MULTIPART_OVERHEAD_BYTES = 64 * 1024;

export const MAX_UPLOAD_REQUEST_BYTES =
  MAX_UPLOAD_BYTES + MAX_UPLOAD_MULTIPART_OVERHEAD_BYTES;

export const MAX_VIDEO_UPLOAD_REQUEST_BYTES =
  MAX_VIDEO_UPLOAD_BYTES + MAX_UPLOAD_MULTIPART_OVERHEAD_BYTES;

const handleMediaUpload = async (
  c: Context<AuthenticatedApiEnv>,
  config: UploadKindConfig,
): Promise<Response> => {
  const user = c.var.currentUser;
  const contentLength = parseContentLengthHeader(
    c.req.header("content-length"),
  );

  if (contentLength !== null && contentLength > config.maxRequestBytes) {
    throw createAppError("UPLOAD_ERROR", config.oversizeMessage);
  }

  let formData: FormData;

  try {
    formData = await c.req.formData();
  } catch (error) {
    console.error("Failed to parse upload multipart form data:", error);
    throw createAppError("UPLOAD_ERROR", "上传表单解析失败");
  }

  const file = formData.get("file");

  if (!(file instanceof Blob) || file.size === 0) {
    throw createAppError("UPLOAD_ERROR", config.emptyMessage);
  }

  if (file.size > config.maxBytes) {
    throw createAppError("UPLOAD_ERROR", config.oversizeMessage);
  }

  const headerBytes = new Uint8Array(
    await file.slice(0, MAGIC_BYTE_SNIFF_BYTES).arrayBuffer(),
  );
  const mimeType = config.detectMimeType(headerBytes);

  if (mimeType === null) {
    throw createAppError("UPLOAD_ERROR", config.unsupportedMessage);
  }

  await c.env.runMutation(internal.uploads.ops.reserveUploadQuota, {
    ownerId: user._id,
  });

  const blobToStore =
    file.type === mimeType ? file : file.slice(0, file.size, mimeType);
  const storageId = await c.env.storage.store(blobToStore);
  const originalName =
    "name" in file && typeof file.name === "string" ? file.name : "";
  const filename = `${storageId}${extensionForMimeType(mimeType)}`;
  const rawSceneField = formData.get("scene");
  const scene = parseContentScene(
    typeof rawSceneField === "string" ? rawSceneField : c.req.query("scene"),
  );
  const shouldCheckImageSecurity =
    config.checkImageSecurity &&
    isWeChatContentSecurityEnabled() &&
    isDeliverableWeChatOpenId(user.openId);

  if (shouldCheckImageSecurity) {
    let syncVerdict: "PASS" | "RISKY" | "SKIPPED" = "SKIPPED";

    try {
      const checked = await c.env.runAction(
        internal.wechat.actions.checkImageContentSync,
        {
          filename,
          mimeType,
          storageId,
        },
      );
      syncVerdict = checked.verdict;
    } catch (error) {
      console.warn(
        "Image sync content security check skipped due to error:",
        error instanceof Error ? error.message : String(error),
      );
    }

    if (syncVerdict === "RISKY") {
      await c.env.storage.delete(storageId);
      throw createAppError("VALIDATION_ERROR", CONTENT_VIOLATION_MESSAGE);
    }
  }

  try {
    await c.env.runMutation(internal.uploads.ops.recordUpload, {
      mimeType,
      originalName,
      ownerId: user._id,
      sizeBytes: file.size,
      storageId,
    });
  } catch (error) {
    await c.env.storage.delete(storageId);
    throw error;
  }

  const url = (await c.env.storage.getUrl(storageId)) ?? "";

  if (shouldCheckImageSecurity && url.length > 0) {
    try {
      const submitted = await c.env.runAction(
        internal.wechat.actions.submitImageCheckAsync,
        {
          mediaUrl: url,
          openId: user.openId.trim(),
          scene,
        },
      );

      if (submitted.ok && submitted.traceId.length > 0) {
        await c.env.runMutation(
          internal.uploads.ops.markUploadSecuritySubmitted,
          {
            ownerId: user._id,
            storageId,
            traceId: submitted.traceId,
          },
        );
      }
    } catch (error) {
      console.warn(
        "Image async content security submission skipped due to error:",
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  return okData(
    c,
    {
      filename,
      mimeType,
      path: `${STORAGE_REF_PREFIX}${storageId}`,
      size: file.size,
      storageId,
      url,
    },
    200,
  );
};

export const uploadsHttp = createDomainRouter();

uploadsHttp.post("/", requireUserMiddleware, async (c) => {
  return await handleMediaUpload(c, {
    checkImageSecurity: true,
    detectMimeType: detectImageMimeType,
    emptyMessage: "请选择需要上传的图片",
    maxBytes: MAX_UPLOAD_BYTES,
    maxRequestBytes: MAX_UPLOAD_REQUEST_BYTES,
    oversizeMessage: "图片不能超过 8MB",
    unsupportedMessage: "仅支持 JPG、PNG、WebP、GIF 图片",
  });
});

uploadsHttp.post("/video", requireUserMiddleware, async (c) => {
  return await handleMediaUpload(c, {
    checkImageSecurity: false,
    detectMimeType: detectVideoMimeType,
    emptyMessage: "请选择需要上传的介绍视频",
    maxBytes: MAX_VIDEO_UPLOAD_BYTES,
    maxRequestBytes: MAX_VIDEO_UPLOAD_REQUEST_BYTES,
    oversizeMessage: "视频不能超过 20MB",
    unsupportedMessage: "仅支持 MP4 或 MOV 格式的 30 秒以内视频",
  });
});
