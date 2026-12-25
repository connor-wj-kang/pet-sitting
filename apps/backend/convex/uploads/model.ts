import type { Infer } from "convex/values";

import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { uploadSecurityStatusValidator } from "./schema";

import { CONTENT_VIOLATION_MESSAGE } from "../lib/contentSecurity";
import { clampInt } from "../lib/db";
import { createAppError } from "../lib/errors";
import { parseStorageRef } from "../lib/media";

export type ResolvedMediaRef = {
  fallbackUrl: string;
  storageId: Id<"_storage"> | null;
};

export type ResolvedMediaRefs = {
  imageStorageIds: Id<"_storage">[];
  imageUrls: string[];
};

export type ResolveOwnedStorageOptions = {
  allowAssetPaths?: boolean;
  allowWeChatAvatarUrls?: boolean;
  now?: number;
};

export type UploadSecurityStatus = Infer<typeof uploadSecurityStatusValidator>;

export const ORPHAN_UPLOAD_TTL_MS = 24 * 60 * 60 * 1000;

const ALLOWED_WECHAT_AVATAR_HOSTS = new Set([
  "thirdwx.qlogo.cn",
  "wx.qlogo.cn",
]);
const DEFAULT_PRUNE_BATCH_SIZE = 50;
const MAX_EXTERNAL_AVATAR_URL_LENGTH = 2048;
const MAX_PRUNE_BATCH_SIZE = 100;
const SAFE_ASSET_PATH_PATTERN = /^\/assets\/[A-Za-z0-9._/-]+$/;

const isMutationDb = (
  db: MutationCtx["db"] | QueryCtx["db"],
): db is MutationCtx["db"] => {
  return "patch" in db;
};

const isSafeAssetPath = (value: string): boolean => {
  return (
    SAFE_ASSET_PATH_PATTERN.test(value) &&
    !value.includes("..") &&
    !value.includes("\\")
  );
};

export const isAllowedWeChatAvatarUrl = (value: string): boolean => {
  if (
    value.length === 0 ||
    value.length > MAX_EXTERNAL_AVATAR_URL_LENGTH ||
    /\s/.test(value) ||
    value.includes("\\")
  ) {
    return false;
  }

  let parsed: URL;

  try {
    parsed = new URL(value);
  } catch {
    return false;
  }

  return (
    parsed.protocol === "https:" &&
    parsed.username === "" &&
    parsed.password === "" &&
    parsed.port === "" &&
    ALLOWED_WECHAT_AVATAR_HOSTS.has(parsed.hostname.toLowerCase()) &&
    parsed.pathname.length > 1
  );
};

type UploadDbCtx = Pick<MutationCtx, "db"> | Pick<QueryCtx, "db">;

const verifyUploadOwnership = async (
  ctx: UploadDbCtx,
  storageId: Id<"_storage">,
  ownerId: Id<"users">,
  now?: number,
): Promise<ResolvedMediaRef> => {
  const upload = await ctx.db
    .query("uploads")
    .withIndex("by_storage_id", (q) => q.eq("storageId", storageId))
    .unique();

  if (!upload || upload.ownerId !== ownerId) {
    throw createAppError("FORBIDDEN", "无权使用该图片资源");
  }

  if (upload.securityStatus === "RISKY") {
    throw createAppError("VALIDATION_ERROR", CONTENT_VIOLATION_MESSAGE);
  }

  const storageMeta = await ctx.db.system.get("_storage", storageId);

  if (storageMeta === null) {
    throw createAppError("VALIDATION_ERROR", "图片资源不存在或已失效");
  }

  if (isMutationDb(ctx.db) && upload.linkedAt === null) {
    await ctx.db.patch("uploads", upload._id, {
      linkedAt: now ?? upload._creationTime,
    });
  }

  return { fallbackUrl: "", storageId };
};

export const resolveOwnedStorageId = async (
  ctx: UploadDbCtx,
  rawRef: string,
  ownerId: Id<"users">,
  options?: ResolveOwnedStorageOptions,
): Promise<ResolvedMediaRef> => {
  const trimmed = rawRef.trim();

  if (trimmed.length === 0) {
    return { fallbackUrl: "", storageId: null };
  }

  const candidateId = parseStorageRef(trimmed);

  if (candidateId !== null) {
    const storageId = ctx.db.system.normalizeId("_storage", candidateId);

    if (storageId === null) {
      throw createAppError("VALIDATION_ERROR", "图片标识无效");
    }

    return await verifyUploadOwnership(ctx, storageId, ownerId, options?.now);
  }

  if (options?.allowAssetPaths === true && isSafeAssetPath(trimmed)) {
    return { fallbackUrl: trimmed, storageId: null };
  }

  if (
    options?.allowWeChatAvatarUrls === true &&
    isAllowedWeChatAvatarUrl(trimmed)
  ) {
    return { fallbackUrl: trimmed, storageId: null };
  }

  const bareStorageId = ctx.db.system.normalizeId("_storage", trimmed);

  if (bareStorageId !== null) {
    return await verifyUploadOwnership(
      ctx,
      bareStorageId,
      ownerId,
      options?.now,
    );
  }

  throw createAppError("VALIDATION_ERROR", "图片必须先上传到平台");
};

export const pruneOrphanUploadsBatchTx = async (
  ctx: MutationCtx,
  params: {
    batchSize?: number;
    now: number;
  },
): Promise<{ batchSize: number; deleted: number; hasMore: boolean }> => {
  const batchSize = clampInt(params.batchSize, {
    defaultValue: DEFAULT_PRUNE_BATCH_SIZE,
    max: MAX_PRUNE_BATCH_SIZE,
    min: 1,
  });
  const cutoff = params.now - ORPHAN_UPLOAD_TTL_MS;
  const candidates = await ctx.db
    .query("uploads")
    .withIndex("by_linked_at", (q) =>
      q.eq("linkedAt", null).lt("_creationTime", cutoff),
    )
    .take(batchSize + 1);
  const hasMore = candidates.length > batchSize;
  const batch = hasMore ? candidates.slice(0, batchSize) : candidates;

  for (const upload of batch) {
    const storageMeta = await ctx.db.system.get("_storage", upload.storageId);

    if (storageMeta !== null) {
      await ctx.storage.delete(upload.storageId);
    }

    await ctx.db.delete("uploads", upload._id);
  }

  return {
    batchSize,
    deleted: batch.length,
    hasMore,
  };
};

export const markUploadSecuritySubmittedTx = async (
  ctx: MutationCtx,
  params: {
    ownerId: Id<"users">;
    storageId: Id<"_storage">;
    traceId: string;
  },
): Promise<boolean> => {
  const traceId = params.traceId.trim();

  if (traceId.length === 0) {
    return false;
  }

  const upload = await ctx.db
    .query("uploads")
    .withIndex("by_storage_id", (q) => q.eq("storageId", params.storageId))
    .unique();

  if (upload === null || upload.ownerId !== params.ownerId) {
    return false;
  }

  await ctx.db.patch("uploads", upload._id, {
    securityStatus: "PENDING",
    securityTraceId: traceId,
  });

  return true;
};

export const handleUploadSecurityResultTx = async (
  ctx: MutationCtx,
  params: {
    traceId: string;
    verdict: "PASS" | "REVIEW" | "RISKY" | "UNKNOWN";
  },
): Promise<{
  handled: boolean;
  securityStatus: null | UploadSecurityStatus;
}> => {
  const traceId = params.traceId.trim();

  if (traceId.length === 0) {
    return { handled: false, securityStatus: null };
  }

  const upload = await ctx.db
    .query("uploads")
    .withIndex("by_security_trace_id", (q) => q.eq("securityTraceId", traceId))
    .unique();

  if (upload === null) {
    return { handled: false, securityStatus: null };
  }

  const nextStatus: UploadSecurityStatus =
    params.verdict === "UNKNOWN" ? "ERROR" : params.verdict;

  await ctx.db.patch("uploads", upload._id, {
    securityStatus: nextStatus,
  });

  if (nextStatus === "RISKY") {
    const storageMeta = await ctx.db.system.get("_storage", upload.storageId);

    if (storageMeta !== null) {
      await ctx.storage.delete(upload.storageId);
    }
  }

  return {
    handled: true,
    securityStatus: nextStatus,
  };
};

export const resolveOwnedStorageIds = async (
  ctx: UploadDbCtx,
  rawRefs: readonly string[],
  ownerId: Id<"users">,
  options?: ResolveOwnedStorageOptions,
): Promise<ResolvedMediaRefs> => {
  const resolvedList = await Promise.all(
    rawRefs.map(
      async (rawRef) =>
        await resolveOwnedStorageId(ctx, rawRef, ownerId, options),
    ),
  );
  const imageStorageIds: Id<"_storage">[] = [];
  const imageUrls: string[] = [];
  const seenStorageIds = new Set<string>();
  const seenUrls = new Set<string>();

  for (const resolved of resolvedList) {
    if (resolved.storageId !== null) {
      if (!seenStorageIds.has(resolved.storageId)) {
        seenStorageIds.add(resolved.storageId);
        imageStorageIds.push(resolved.storageId);
      }
    } else if (
      resolved.fallbackUrl.length > 0 &&
      !seenUrls.has(resolved.fallbackUrl)
    ) {
      seenUrls.add(resolved.fallbackUrl);
      imageUrls.push(resolved.fallbackUrl);
    }
  }

  return { imageStorageIds, imageUrls };
};

export const resolveMediaUrl = async (
  ctx: Pick<QueryCtx, "storage">,
  storageId: Id<"_storage"> | null | undefined,
  fallbackUrl?: string,
): Promise<string> => {
  if (storageId !== null && storageId !== undefined) {
    const storageUrl = await ctx.storage.getUrl(storageId);

    if (storageUrl !== null && storageUrl.length > 0) {
      return storageUrl;
    }
  }

  return (fallbackUrl ?? "").trim();
};

export const resolveMediaUrls = async (
  ctx: Pick<QueryCtx, "storage">,
  storageIds: readonly Id<"_storage">[],
  fallbackUrls: readonly string[] = [],
): Promise<string[]> => {
  const storageUrls = await Promise.all(
    storageIds.map(async (storageId) => await ctx.storage.getUrl(storageId)),
  );
  const seen = new Set<string>();
  const resolved: string[] = [];

  for (const url of storageUrls) {
    if (url !== null && url.length > 0 && !seen.has(url)) {
      seen.add(url);
      resolved.push(url);
    }
  }

  for (const rawUrl of fallbackUrls) {
    const trimmed = rawUrl.trim();

    if (trimmed.length > 0 && !seen.has(trimmed)) {
      seen.add(trimmed);
      resolved.push(trimmed);
    }
  }

  return resolved;
};
