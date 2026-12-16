import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";

import { adminMutation, adminQuery } from "../lib/functions";
import {
  buildLeadsStream,
  getLeadStats,
  leadDocValidator,
  leadStatsValidator,
  removeLeadAdminTx,
  updateLeadAdminTx,
} from "./model";
import { leadRoleValidator, leadStatusValidator } from "./schema";

export const get = adminQuery({
  args: {
    id: v.id("leads"),
  },
  handler: async (ctx, args) => {
    return await ctx.db.get("leads", args.id);
  },
  returns: v.nullable(leadDocValidator),
});

export const list = adminQuery({
  args: {
    paginationOpts: paginationOptsValidator,
    role: v.optional(leadRoleValidator),
    search: v.optional(v.string()),
    status: v.optional(leadStatusValidator),
  },
  handler: async (ctx, args) => {
    return await buildLeadsStream(ctx, {
      role: args.role,
      search: args.search,
      status: args.status,
    }).paginate(args.paginationOpts);
  },
  returns: paginationResultValidator(leadDocValidator),
});

export const stats = adminQuery({
  args: {},
  handler: async (ctx) => {
    return await getLeadStats(ctx);
  },
  returns: leadStatsValidator,
});

export const update = adminMutation({
  args: {
    adminNote: v.optional(v.string()),
    id: v.id("leads"),
    status: v.optional(leadStatusValidator),
  },
  handler: async (ctx, args) => {
    return await updateLeadAdminTx(ctx, {
      ...args,
      actor: ctx.admin.actor,
      now: Date.now(),
    });
  },
  returns: leadDocValidator,
});

export const remove = adminMutation({
  args: {
    id: v.id("leads"),
  },
  handler: async (ctx, args) => {
    return await removeLeadAdminTx(ctx, {
      actor: ctx.admin.actor,
      id: args.id,
    });
  },
  returns: v.object({
    deleted: v.literal(true),
    id: v.id("leads"),
  }),
});
