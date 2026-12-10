import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";

import { query } from "../_generated/server";
import { recordAuditLog } from "../lib/audit";
import { requireAdmin } from "../lib/auth";
import { mutation } from "../lib/functions";
import { userAccountStatusValidator } from "../lib/validators";
import {
  adminUserItemValidator,
  buildUsersStream,
  getUserOrThrow,
  hydrateAdminUser,
  validateDisableReason,
  validateEarlyBirdQuota,
} from "./model";

export const list = query({
  args: {
    paginationOpts: paginationOptsValidator,
    search: v.optional(v.string()),
    status: v.optional(userAccountStatusValidator),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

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

export const get = query({
  args: {
    id: v.id("users"),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    const user = await ctx.db.get("users", args.id);

    if (!user) {
      return null;
    }

    return await hydrateAdminUser(ctx, user);
  },
  returns: v.union(adminUserItemValidator, v.null()),
});

export const updateStatus = mutation({
  args: {
    id: v.id("users"),
    reason: v.optional(v.string()),
    status: userAccountStatusValidator,
  },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    const validatedReason = validateDisableReason(args.status, args.reason);
    const existing = await getUserOrThrow(ctx, args.id);
    const now = Date.now();

    if (args.status === "DISABLED") {
      const patch = {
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
        actor: admin.actor,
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
      accountStatus: "ACTIVE" as const,
      disabledAt: null,
      disabledReason: "",
      updatedAt: now,
    };

    await ctx.db.patch("users", existing._id, patch);

    await recordAuditLog(ctx, {
      action: "USER_ENABLED",
      actor: admin.actor,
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

export const updateEarlyBird = mutation({
  args: {
    enabled: v.boolean(),
    id: v.id("users"),
    quota: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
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
      actor: admin.actor,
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
