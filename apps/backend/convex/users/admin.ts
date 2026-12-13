import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";

import { recordAuditLog } from "../lib/audit";
import { createAppError } from "../lib/errors";
import { adminMutation, adminQuery } from "../lib/functions";
import {
  adminUserItemValidator,
  buildUsersStream,
  computeSitterLocationIndexFields,
  getUserOrThrow,
  hydrateAdminUser,
  validateDisableReason,
  validateEarlyBirdQuota,
} from "./model";
import { userAccountStatusValidator, userPrimaryRoleValidator } from "./schema";

export const list = adminQuery({
  args: {
    paginationOpts: paginationOptsValidator,
    search: v.optional(v.string()),
    status: v.optional(userAccountStatusValidator),
  },
  handler: async (ctx, args) => {
    const result = await buildUsersStream(ctx, {
      search: args.search,
      status: args.status,
    }).paginate(args.paginationOpts);

    const page = await Promise.all(
      result.page.map((user) => hydrateAdminUser(ctx, user)),
    );

    return {
      ...result,
      page,
    };
  },
  returns: paginationResultValidator(adminUserItemValidator),
});

export const get = adminQuery({
  args: {
    id: v.id("users"),
  },
  handler: async (ctx, args) => {
    const user = await ctx.db.get("users", args.id);

    if (!user) {
      return null;
    }

    return await hydrateAdminUser(ctx, user);
  },
  returns: v.union(adminUserItemValidator, v.null()),
});

export const updateStatus = adminMutation({
  args: {
    id: v.id("users"),
    reason: v.optional(v.string()),
    status: userAccountStatusValidator,
  },
  handler: async (ctx, args) => {
    const validatedReason = validateDisableReason(args.status, args.reason);
    const existing = await getUserOrThrow(ctx, args.id);
    const now = Date.now();

    if (args.status === "DISABLED") {
      const patch = {
        ...computeSitterLocationIndexFields({
          ...existing,
          accountStatus: "DISABLED",
        }),
        accountStatus: "DISABLED" as const,
        disabledAt: now,
        disabledReason: validatedReason,
        updatedAt: now,
      };

      await ctx.db.patch("users", existing._id, patch);

      for await (const session of ctx.db
        .query("userSessions")
        .withIndex("by_user_id", (q) => q.eq("userId", existing._id))) {
        await ctx.db.delete("userSessions", session._id);
      }

      await recordAuditLog(ctx, {
        action: "USER_DISABLED",
        actor: ctx.admin.actor,
        detail: validatedReason,
        resourceId: existing._id,
        resourceType: "user",
      });

      return await hydrateAdminUser(ctx, {
        ...existing,
        ...patch,
      });
    }

    const patch = {
      ...computeSitterLocationIndexFields({
        ...existing,
        accountStatus: "ACTIVE",
      }),
      accountStatus: "ACTIVE" as const,
      disabledAt: null,
      disabledReason: "",
      updatedAt: now,
    };

    await ctx.db.patch("users", existing._id, patch);

    await recordAuditLog(ctx, {
      action: "USER_ENABLED",
      actor: ctx.admin.actor,
      detail: validatedReason,
      resourceId: existing._id,
      resourceType: "user",
    });

    return await hydrateAdminUser(ctx, {
      ...existing,
      ...patch,
    });
  },
  returns: adminUserItemValidator,
});

export const updateEarlyBird = adminMutation({
  args: {
    enabled: v.boolean(),
    id: v.id("users"),
    quota: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const quota = validateEarlyBirdQuota(args.quota);
    const existing = await getUserOrThrow(ctx, args.id);
    const now = Date.now();
    const patch = {
      earlyBird: args.enabled,
      earlyBirdQuota: quota,
      updatedAt: now,
    };

    await ctx.db.patch("users", existing._id, patch);

    await recordAuditLog(ctx, {
      action: "SITTER_EARLY_BIRD_UPDATED",
      actor: ctx.admin.actor,
      detail: "调整早鸟 0 佣金资格",
      resourceId: existing._id,
      resourceType: "user",
    });

    return await hydrateAdminUser(ctx, {
      ...existing,
      ...patch,
    });
  },
  returns: adminUserItemValidator,
});

export const updateRole = adminMutation({
  args: {
    id: v.id("users"),
    isSitter: v.boolean(),
    primaryRole: userPrimaryRoleValidator,
  },
  handler: async (ctx, args) => {
    if (args.primaryRole === "SITTER" && !args.isSitter) {
      throw createAppError(
        "VALIDATION_ERROR",
        "需先开通宠护师身份，才能将默认端设为宠护师端",
      );
    }

    const existing = await getUserOrThrow(ctx, args.id);
    const now = Date.now();
    const patch = {
      isSitter: args.isSitter,
      primaryRole: args.primaryRole,
      ...(args.isSitter
        ? { sitterRegisteredAt: existing.sitterRegisteredAt ?? now }
        : {}),
      updatedAt: now,
    };

    await ctx.db.patch("users", existing._id, patch);

    await recordAuditLog(ctx, {
      action: "USER_ROLE_UPDATED",
      actor: ctx.admin.actor,
      detail: `默认端：${args.primaryRole === "SITTER" ? "宠护师端" : "宠主端"} · 宠护师身份：${args.isSitter ? "已开通" : "未开通"}`,
      resourceId: existing._id,
      resourceType: "user",
    });

    return await hydrateAdminUser(ctx, {
      ...existing,
      ...patch,
    });
  },
  returns: adminUserItemValidator,
});
