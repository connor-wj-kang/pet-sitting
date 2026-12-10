import { v } from "convex/values";

import { createAppError } from "../lib/errors";
import { internalMutation } from "../lib/functions";

const usernamePasswordMethodValidator = v.object({
  name: v.literal("usernamePassword"),
  profile: v.object({}),
});

export const createAccount = internalMutation({
  args: {
    method: usernamePasswordMethodValidator,
  },
  handler: async (ctx) => {
    const existing = await ctx.db.query("adminAccounts").first();

    if (existing !== null) {
      throw createAppError(
        "FORBIDDEN",
        "管理员公开注册已关闭，请联系超级管理员创建账号",
      );
    }

    const now = Date.now();

    return await ctx.db.insert("adminAccounts", {
      displayName: "超级管理员",
      lastSignInAt: null,
      role: "SUPER_ADMIN",
      status: "ACTIVE",
      updatedAt: now,
    });
  },
  returns: v.id("adminAccounts"),
});

export const onSignIn = internalMutation({
  args: {
    method: usernamePasswordMethodValidator,
    userId: v.id("adminAccounts"),
  },
  handler: async (ctx, args) => {
    const account = await ctx.db.get("adminAccounts", args.userId);

    if (!account || account.status !== "ACTIVE") {
      throw createAppError("FORBIDDEN", "管理员账号已被停用，无法登录");
    }

    const now = Date.now();

    await ctx.db.patch("adminAccounts", args.userId, {
      lastSignInAt: now,
      updatedAt: now,
    });

    return null;
  },
  returns: v.null(),
});
