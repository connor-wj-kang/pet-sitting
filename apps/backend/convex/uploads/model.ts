import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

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
  allowHttpsUrls?: boolean;
};

const HTTPS_URL_PATTERN = /^https:\/\/\S+$/i;
const SAFE_ASSET_PATH_PATTERN = /^\/assets\/[A-Za-z0-9._/-]+$/;

const isSafeAssetPath = (value: string): boolean => {
  return (
    SAFE_ASSET_PATH_PATTERN.test(value) &&
    !value.includes("..") &&
    !value.includes("\\")
  );
};

const verifyUploadOwnership = async (
  ctx: MutationCtx | QueryCtx,
  storageId: Id<"_storage">,
  ownerId: Id<"users">,
): Promise<ResolvedMediaRef> => {
  const upload = await ctx.db
    .query("uploads")
    .withIndex("by_storage_id", (q) => q.eq("storageId", storageId))
    .unique();

  if (!upload || upload.ownerId !== ownerId) {
    throw createAppError("FORBIDDEN", "无权使用该图片资源");
  }

  return { fallbackUrl: "", storageId };
};

export const resolveOwnedStorageId = async (
  ctx: MutationCtx | QueryCtx,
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

    return await verifyUploadOwnership(ctx, storageId, ownerId);
  }

  if (options?.allowAssetPaths === true && isSafeAssetPath(trimmed)) {
    return { fallbackUrl: trimmed, storageId: null };
  }

  if (options?.allowHttpsUrls === true && HTTPS_URL_PATTERN.test(trimmed)) {
    return { fallbackUrl: trimmed, storageId: null };
  }

  const bareStorageId = ctx.db.system.normalizeId("_storage", trimmed);

  if (bareStorageId !== null) {
    return await verifyUploadOwnership(ctx, bareStorageId, ownerId);
  }

  throw createAppError("VALIDATION_ERROR", "图片必须先上传到平台");
};

export const resolveOwnedStorageIds = async (
  ctx: MutationCtx | QueryCtx,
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
