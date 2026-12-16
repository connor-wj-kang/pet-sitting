import { internal } from "../_generated/api";
import { createAppError } from "../lib/errors";
import {
  createDomainRouter,
  okData,
  parseContentLengthHeader,
  requireUserMiddleware,
} from "../lib/http";
import {
  detectImageMimeType,
  extensionForMimeType,
  MAX_UPLOAD_BYTES,
  STORAGE_REF_PREFIX,
} from "../lib/media";

const MAGIC_BYTE_SNIFF_BYTES = 32;
const MAX_UPLOAD_MULTIPART_OVERHEAD_BYTES = 64 * 1024;

export const MAX_UPLOAD_REQUEST_BYTES =
  MAX_UPLOAD_BYTES + MAX_UPLOAD_MULTIPART_OVERHEAD_BYTES;

export const uploadsHttp = createDomainRouter();

uploadsHttp.post("/", requireUserMiddleware, async (c) => {
  const user = c.var.currentUser;
  const contentLength = parseContentLengthHeader(
    c.req.header("content-length"),
  );

  if (contentLength !== null && contentLength > MAX_UPLOAD_REQUEST_BYTES) {
    throw createAppError("UPLOAD_ERROR", "图片不能超过 8MB");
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
    throw createAppError("UPLOAD_ERROR", "请选择需要上传的图片");
  }

  if (file.size > MAX_UPLOAD_BYTES) {
    throw createAppError("UPLOAD_ERROR", "图片不能超过 8MB");
  }

  const headerBytes = new Uint8Array(
    await file.slice(0, MAGIC_BYTE_SNIFF_BYTES).arrayBuffer(),
  );
  const mimeType = detectImageMimeType(headerBytes);

  if (mimeType === null) {
    throw createAppError("UPLOAD_ERROR", "仅支持 JPG、PNG、WebP、GIF 图片");
  }

  await c.env.runMutation(internal.uploads.ops.reserveUploadQuota, {
    ownerId: user._id,
  });

  const blobToStore =
    file.type === mimeType ? file : file.slice(0, file.size, mimeType);
  const storageId = await c.env.storage.store(blobToStore);
  const originalName =
    "name" in file && typeof file.name === "string" ? file.name : "";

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
  const filename = `${storageId}${extensionForMimeType(mimeType)}`;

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
});
