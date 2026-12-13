import { v } from "convex/values";

import { components } from "../_generated/api";
import { internalQuery } from "../_generated/server";
import { requireAdmin } from "../lib/auth";
import { createAppError } from "../lib/errors";
import { internalMutation } from "../lib/functions";
import schema from "../schema";

const adminActorValidator = v.object({
  account: schema.doc("adminAccounts"),
  actor: v.string(),
  userId: v.id("adminAccounts"),
});

const usernamePasswordMethodValidator = v.object({
  name: v.literal("usernamePassword"),
  profile: v.object({}),
});

export const getRequiredAdmin = internalQuery({
  args: {},
  handler: async (ctx) => {
    return await requireAdmin(ctx);
  },
  returns: adminActorValidator,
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

    // WHY: @convex-dev/auth invokes createUser before authUsername.setUsername, so username is backfilled on sign-in or resolved lazily in getOptionalAdmin.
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
    const cachedUsername =
      account.username !== undefined && account.username.length > 0
        ? account.username
        : null;
    const resolvedUsername =
      cachedUsername ??
      (await ctx.runQuery(components.authUsername.public.getUsername, {
        userId: args.userId,
      }));

    await ctx.db.patch("adminAccounts", args.userId, {
      lastSignInAt: now,
      updatedAt: now,
      ...(cachedUsername === null &&
      resolvedUsername !== null &&
      resolvedUsername.length > 0
        ? { username: resolvedUsername }
        : {}),
    });

    return null;
  },
  returns: v.null(),
});
