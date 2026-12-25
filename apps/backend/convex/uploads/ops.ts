import { v } from "convex/values";

import { internal } from "../_generated/api";
import { internalQuery } from "../_generated/server";
import { createAppError } from "../lib/errors";
import { internalMutation } from "../lib/functions";
import { rateLimiter } from "../lib/rateLimit";
import { truncateChars } from "../lib/text";
import {
  handleUploadSecurityResultTx,
  markUploadSecuritySubmittedTx,
  pruneOrphanUploadsBatchTx,
} from "./model";
import { uploadSecurityStatusValidator } from "./schema";

const MAX_ORIGINAL_NAME_CHARS = 128;

export const checkUploadQuota = internalQuery({
  args: {
    ownerId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const status = await rateLimiter.check(ctx, "uploadDaily", {
      key: args.ownerId,
    });

    return {
      ok: status.ok,
      retryAfter: status.retryAfter,
    };
  },
  returns: v.object({
    ok: v.boolean(),
    retryAfter: v.optional(v.number()),
  }),
});

export const reserveUploadQuota = internalMutation({
  args: {
    ownerId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const user = await ctx.db.get("users", args.ownerId);

    if (!user) {
      throw createAppError("UNAUTHORIZED", "用户不存在");
    }

    if (user.accountStatus === "DISABLED") {
      throw createAppError("FORBIDDEN", "账号已被停用，请联系平台客服");
    }

    const limit = await rateLimiter.limit(ctx, "uploadDaily", {
      key: args.ownerId,
    });

    if (!limit.ok) {
      throw createAppError(
        "RATE_LIMITED",
        "今日图片上传次数已达上限，请明天再试",
      );
    }

    return null;
  },
  returns: v.null(),
});

export const recordUpload = internalMutation({
  args: {
    mimeType: v.string(),
    originalName: v.string(),
    ownerId: v.id("users"),
    sizeBytes: v.number(),
    storageId: v.id("_storage"),
  },
  handler: async (ctx, args) => {
    const user = await ctx.db.get("users", args.ownerId);

    if (!user) {
      throw createAppError("UNAUTHORIZED", "用户不存在");
    }

    if (user.accountStatus === "DISABLED") {
      throw createAppError("FORBIDDEN", "账号已被停用，请联系平台客服");
    }

    const uploadId = await ctx.db.insert("uploads", {
      linkedAt: null,
      mimeType: args.mimeType,
      originalName: truncateChars(
        args.originalName.trim(),
        MAX_ORIGINAL_NAME_CHARS,
      ),
      ownerId: args.ownerId,
      sizeBytes: args.sizeBytes,
      storageId: args.storageId,
    });

    return { uploadId };
  },
  returns: v.object({
    uploadId: v.id("uploads"),
  }),
});

export const pruneOrphanUploads = internalMutation({
  args: {
    batchSize: v.optional(v.number()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ deleted: number; hasMore: boolean }> => {
    const result = await pruneOrphanUploadsBatchTx(ctx, {
      batchSize: args.batchSize,
      now: Date.now(),
    });

    if (result.hasMore) {
      await ctx.scheduler.runAfter(0, internal.uploads.ops.pruneOrphanUploads, {
        batchSize: result.batchSize,
      });
    }

    return {
      deleted: result.deleted,
      hasMore: result.hasMore,
    };
  },
  returns: v.object({
    deleted: v.number(),
    hasMore: v.boolean(),
  }),
});

export const markUploadSecuritySubmitted = internalMutation({
  args: {
    ownerId: v.id("users"),
    storageId: v.id("_storage"),
    traceId: v.string(),
  },
  handler: async (ctx, args) => {
    return await markUploadSecuritySubmittedTx(ctx, args);
  },
  returns: v.boolean(),
});

export const handleUploadSecurityResult = internalMutation({
  args: {
    traceId: v.string(),
    verdict: v.union(
      v.literal("PASS"),
      v.literal("REVIEW"),
      v.literal("RISKY"),
      v.literal("UNKNOWN"),
    ),
  },
  handler: async (ctx, args) => {
    return await handleUploadSecurityResultTx(ctx, args);
  },
  returns: v.object({
    handled: v.boolean(),
    securityStatus: v.union(uploadSecurityStatusValidator, v.null()),
  }),
});
