import { v } from "convex/values";

import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

import { components } from "../_generated/api";
import { query } from "../_generated/server";
import { getOptionalAdmin } from "../lib/auth";
import { adminQuery, superAdminMutation } from "../lib/functions";
import {
  adminProfileValidator,
  createOperatorTx,
  listAdminAccounts,
  toAdminProfile,
  updateAdminAccountStatusTx,
} from "./model";
import {
  adminAccountRoleValidator,
  adminAccountStatusValidator,
} from "./schema";

const makeLookupUsername =
  (ctx: Pick<QueryCtx, "runQuery">) =>
  async (userId: Id<"adminAccounts">): Promise<null | string> => {
    return await ctx.runQuery(components.authUsername.public.getUsername, {
      userId,
    });
  };

export const me = query({
  args: {},
  handler: async (ctx) => {
    const admin = await getOptionalAdmin(ctx);

    if (!admin) {
      return null;
    }

    return toAdminProfile(admin.account, admin.actor);
  },
  returns: v.nullable(adminProfileValidator),
});

export const listAccounts = adminQuery({
  args: {},
  handler: async (ctx) => {
    return await listAdminAccounts(ctx, makeLookupUsername(ctx));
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
    return await createOperatorTx(ctx, {
      actor: ctx.admin.actor,
      displayName: args.displayName,
      markUserIdCreated: async (userId) => {
        await ctx.runMutation(components.auth.public.markUserIdCreated, {
          userId,
        });
      },
      now: Date.now(),
      password: args.password,
      role: args.role,
      setPassword: async (userId, password, minimumLength) => {
        return await ctx.runMutation(
          components.authPassword.public._internal_dangerous_setPassword,
          { minimumLength, password, userId },
        );
      },
      setUsername: async (userId, username) => {
        return await ctx.runMutation(
          components.authUsername.public.setUsername,
          { userId, username },
        );
      },
      username: args.username,
    });
  },
  returns: adminProfileValidator,
});

export const updateAccountStatus = superAdminMutation({
  args: {
    id: v.id("adminAccounts"),
    status: adminAccountStatusValidator,
  },
  handler: async (ctx, args) => {
    return await updateAdminAccountStatusTx(ctx, {
      actor: ctx.admin.actor,
      currentAdminId: ctx.admin.userId,
      id: args.id,
      lookupUsername: makeLookupUsername(ctx),
      now: Date.now(),
      revokeUserSessions: async (userId) => {
        const sessions = await ctx.runQuery(
          components.auth.public.listSessions,
          { userId },
        );

        if (sessions.length > 0) {
          await ctx.runMutation(components.auth.public.revokeSessions, {
            sessionIds: sessions.map((session) => session.sessionId),
          });
        }
      },
      status: args.status,
    });
  },
  returns: adminProfileValidator,
});
