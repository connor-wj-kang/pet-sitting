import { v } from "convex/values";

import { components } from "../_generated/api";
import { query } from "../_generated/server";
import { recordAuditLog } from "../lib/audit";
import { getOptionalAdmin } from "../lib/auth";
import { createAppError } from "../lib/errors";
import { adminQuery, superAdminMutation } from "../lib/functions";
import { charLength } from "../lib/text";
import {
  adminAccountRoleValidator,
  adminAccountStatusValidator,
} from "./schema";

const MAX_DISPLAY_NAME_LENGTH = 40;
const MIN_OPERATOR_PASSWORD_LENGTH = 8;

const adminProfileValidator = v.object({
  createdAt: v.number(),
  displayName: v.string(),
  id: v.id("adminAccounts"),
  lastSignInAt: v.union(v.number(), v.null()),
  role: adminAccountRoleValidator,
  status: adminAccountStatusValidator,
  username: v.string(),
});

export const me = query({
  args: {},
  handler: async (ctx) => {
    const admin = await getOptionalAdmin(ctx);

    if (!admin) {
      return null;
    }

    return {
      createdAt: admin.account._creationTime,
      displayName: admin.account.displayName,
      id: admin.userId,
      lastSignInAt: admin.account.lastSignInAt,
      role: admin.account.role,
      status: admin.account.status,
      username: admin.actor,
    };
  },
  returns: v.union(adminProfileValidator, v.null()),
});

export const listAccounts = adminQuery({
  args: {},
  handler: async (ctx) => {
    const accounts = await ctx.db.query("adminAccounts").order("desc").take(50);

    return await Promise.all(
      accounts.map(async (account) => {
        const username =
          account.username !== undefined && account.username.length > 0
            ? account.username
            : await ctx.runQuery(components.authUsername.public.getUsername, {
                userId: account._id,
              });

        return {
          createdAt: account._creationTime,
          displayName: account.displayName,
          id: account._id,
          lastSignInAt: account.lastSignInAt,
          role: account.role,
          status: account.status,
          username: username ?? account.displayName,
        };
      }),
    );
  },
  returns: v.array(adminProfileValidator),
});

export const createOperator = superAdminMutation({
  args: {
    displayName: v.string(),
    password: v.string(),
    role: adminAccountRoleValidator,
    username: v.string(),
  },
  handler: async (ctx, args) => {
    const displayName = args.displayName.trim();

    if (
      displayName.length === 0 ||
      charLength(displayName) > MAX_DISPLAY_NAME_LENGTH
    ) {
      throw createAppError("VALIDATION_ERROR", "请填写显示名称（40字以内）");
    }

    const normalizedUsername = args.username.trim();
    const now = Date.now();
    const accountId = await ctx.db.insert("adminAccounts", {
      displayName,
      lastSignInAt: null,
      role: args.role,
      status: "ACTIVE",
      updatedAt: now,
      username: normalizedUsername,
    });

    const usernameResult = await ctx.runMutation(
      components.authUsername.public.setUsername,
      {
        userId: accountId,
        username: args.username,
      },
    );

    if (!usernameResult.success) {
      throw createAppError(
        "VALIDATION_ERROR",
        `用户名无效或已被占用（${usernameResult.userError.error}）`,
      );
    }

    const passwordResult = await ctx.runMutation(
      components.authPassword.public._internal_dangerous_setPassword,
      {
        minimumLength: MIN_OPERATOR_PASSWORD_LENGTH,
        password: args.password,
        userId: accountId,
      },
    );

    if (!passwordResult.success) {
      throw createAppError(
        "VALIDATION_ERROR",
        `密码不符合安全要求（${passwordResult.userError.error}）`,
      );
    }

    await ctx.runMutation(components.auth.public.markUserIdCreated, {
      userId: accountId,
    });

    await recordAuditLog(ctx, {
      action: "ADMIN_ACCOUNT_STATUS_UPDATED",
      actor: ctx.admin.actor,
      detail: `创建管理员账号 ${normalizedUsername}（${args.role}）`,
      resourceId: accountId,
      resourceType: "admin_account",
    });

    return {
      createdAt: now,
      displayName,
      id: accountId,
      lastSignInAt: null,
      role: args.role,
      status: "ACTIVE" as const,
      username: normalizedUsername,
    };
  },
  returns: adminProfileValidator,
});

export const updateAccountStatus = superAdminMutation({
  args: {
    id: v.id("adminAccounts"),
    status: adminAccountStatusValidator,
  },
  handler: async (ctx, args) => {
    if (args.id === ctx.admin.userId && args.status === "DISABLED") {
      throw createAppError("CONFLICT", "不能停用当前登录的管理员账号");
    }

    const target = await ctx.db.get("adminAccounts", args.id);

    if (!target) {
      throw createAppError("NOT_FOUND", "管理员账号不存在");
    }

    const now = Date.now();

    if (target.status !== args.status) {
      await ctx.db.patch("adminAccounts", target._id, {
        status: args.status,
        updatedAt: now,
      });

      if (args.status === "DISABLED") {
        const sessions = await ctx.runQuery(
          components.auth.public.listSessions,
          { userId: target._id },
        );

        if (sessions.length > 0) {
          await ctx.runMutation(components.auth.public.revokeSessions, {
            sessionIds: sessions.map((session) => session.sessionId),
          });
        }
      }

      await recordAuditLog(ctx, {
        action: "ADMIN_ACCOUNT_STATUS_UPDATED",
        actor: ctx.admin.actor,
        detail: `账号状态变更为 ${args.status}`,
        resourceId: target._id,
        resourceType: "admin_account",
      });
    }

    const username =
      target.username !== undefined && target.username.length > 0
        ? target.username
        : await ctx.runQuery(components.authUsername.public.getUsername, {
            userId: target._id,
          });

    return {
      createdAt: target._creationTime,
      displayName: target.displayName,
      id: target._id,
      lastSignInAt: target.lastSignInAt,
      role: target.role,
      status: args.status,
      username: username ?? target.displayName,
    };
  },
  returns: adminProfileValidator,
});
