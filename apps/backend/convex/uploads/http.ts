import { internal } from "../_generated/api";
import { createAppError } from "../lib/errors";
import {
  createDomainRouter,
  getCurrentUser,
  okData,
  requireUserMiddleware,
} from "../lib/http";
import {
  detectImageMimeType,
  extensionForMimeType,
  MAX_UPLOAD_BYTES,
  STORAGE_REF_PREFIX,
} from "../lib/media";

export const uploadsHttp = createDomainRouter();

uploadsHttp.post("/", requireUserMiddleware, async (c) => {
  const user = getCurrentUser(c);
  let formData: FormData;

  try {
    formData = await c.req.formData();
  } catch {
    throw createAppError("UPLOAD_ERROR", "上传表单解析失败");
  }

  const file = formData.get("file");

  if (!(file instanceof Blob) || file.size === 0) {
    throw createAppError("UPLOAD_ERROR", "请选择需要上传的图片");
  }

  if (file.size > MAX_UPLOAD_BYTES) {
    throw createAppError("UPLOAD_ERROR", "图片不能超过 8MB");
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const mimeType = detectImageMimeType(bytes);

  if (mimeType === null) {
    throw createAppError("UPLOAD_ERROR", "仅支持 JPG、PNG、WebP、GIF 图片");
  }

  const now = Date.now();
  const quota = await c.env.runQuery(internal.uploads.ops.checkUploadQuota, {
    now,
    ownerId: user._id,
  });

  if (!quota.ok) {
    throw createAppError(
      "RATE_LIMITED",
      "今日图片上传次数已达上限，请明天再试",
    );
  }

  const storageId = await c.env.storage.store(
    new Blob([bytes], { type: mimeType }),
  );
  const originalName =
    "name" in file && typeof file.name === "string" ? file.name : "";

  try {
    await c.env.runMutation(internal.uploads.ops.recordUpload, {
      mimeType,
      now,
      originalName,
      ownerId: user._id,
      sizeBytes: bytes.byteLength,
      storageId,
    });
  } catch (error) {
    await c.env.storage.delete(storageId);
    throw error;
  }

  const url = (await c.env.storage.getUrl(storageId)) ?? "";
  const filename = `${storageId}${extensionForMimeType(mimeType)}`;

  return okData(
    c,
    {
      filename,
      mimeType,
      path: `${STORAGE_REF_PREFIX}${storageId}`,
      size: bytes.byteLength,
      storageId,
      url,
    },
    200,
  );
});
