import { v } from "convex/values";

import { internalQuery } from "../_generated/server";
import { internalMutation } from "../lib/functions";

const WECHAT_TOKEN_SAFETY_MARGIN_MS = 60_000;

export const getCachedWeChatToken = internalQuery({
  args: {
    key: v.string(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("wechatTokens")
      .withIndex("by_key", (q) => q.eq("key", args.key))
      .unique();

    if (
      !existing ||
      existing.accessToken.length === 0 ||
      existing.expiresAt <= args.now + WECHAT_TOKEN_SAFETY_MARGIN_MS
    ) {
      return null;
    }

    return {
      accessToken: existing.accessToken,
      expiresAt: existing.expiresAt,
    };
  },
  returns: v.union(
    v.object({
      accessToken: v.string(),
      expiresAt: v.number(),
    }),
    v.null(),
  ),
});

export const upsertWeChatToken = internalMutation({
  args: {
    accessToken: v.string(),
    expiresAt: v.number(),
    key: v.string(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("wechatTokens")
      .withIndex("by_key", (q) => q.eq("key", args.key))
      .unique();

    if (existing !== null) {
      if (
        existing.accessToken.length > 0 &&
        existing.expiresAt > args.expiresAt
      ) {
        return null;
      }

      await ctx.db.patch("wechatTokens", existing._id, {
        accessToken: args.accessToken,
        expiresAt: args.expiresAt,
        updatedAt: args.now,
      });
    } else {
      await ctx.db.insert("wechatTokens", {
        accessToken: args.accessToken,
        expiresAt: args.expiresAt,
        key: args.key,
        updatedAt: args.now,
      });
    }

    return null;
  },
  returns: v.null(),
});

export const invalidateWeChatToken = internalMutation({
  args: {
    accessToken: v.string(),
    key: v.string(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("wechatTokens")
      .withIndex("by_key", (q) => q.eq("key", args.key))
      .unique();

    if (existing !== null && existing.accessToken === args.accessToken) {
      await ctx.db.delete("wechatTokens", existing._id);
    }

    return null;
  },
  returns: v.null(),
});
