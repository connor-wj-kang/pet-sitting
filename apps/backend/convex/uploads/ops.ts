import { v } from "convex/values";

import { internalQuery } from "../_generated/server";
import { createAppError } from "../lib/errors";
import { internalMutation } from "../lib/functions";
import { rateLimiter } from "../lib/rateLimit";
import { truncateChars } from "../lib/text";
import { getShanghaiDateString } from "../lib/time";

const MAX_ORIGINAL_NAME_CHARS = 128;

export const checkUploadQuota = internalQuery({
  args: {
    now: v.number(),
    ownerId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const key = `${args.ownerId}:${getShanghaiDateString(args.now)}`;
    const status = await rateLimiter.check(ctx, "uploadDaily", { key });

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

export const recordUpload = internalMutation({
  args: {
    mimeType: v.string(),
    now: v.number(),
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

    const key = `${args.ownerId}:${getShanghaiDateString(args.now)}`;
    const limit = await rateLimiter.limit(ctx, "uploadDaily", { key });

    if (!limit.ok) {
      throw createAppError(
        "RATE_LIMITED",
        "今日图片上传次数已达上限，请明天再试",
      );
    }

    const uploadId = await ctx.db.insert("uploads", {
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
