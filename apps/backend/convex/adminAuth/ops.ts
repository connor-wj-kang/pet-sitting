import { v } from "convex/values";

import { internalQuery } from "../_generated/server";
import { requireAdmin } from "../lib/auth";
import { internalMutation } from "../lib/functions";
import schema from "../schema";
import { createBootstrapAdminAccountTx, recordAdminSignInTx } from "./model";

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
    return await createBootstrapAdminAccountTx(ctx, Date.now());
  },
  returns: v.id("adminAccounts"),
});

export const onSignIn = internalMutation({
  args: {
    method: usernamePasswordMethodValidator,
    userId: v.id("adminAccounts"),
  },
  handler: async (ctx, args) => {
    await recordAdminSignInTx(ctx, {
      now: Date.now(),
      userId: args.userId,
    });

    return null;
  },
  returns: v.null(),
});
