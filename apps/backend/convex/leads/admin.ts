import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";

import { query } from "../_generated/server";
import { mutation } from "../lib/functions";
import {
  buildLeadsStream,
  getLeadOrThrow,
  getLeadStats,
  leadDocValidator,
  leadStatsValidator,
  validateAdminNote,
} from "./model";
import { leadRoleValidator, leadStatusValidator } from "./schema";

export const get = query({
  args: {
    id: v.id("leads"),
  },
  handler: async (ctx, args) => {
    return await ctx.db.get("leads", args.id);
  },
  returns: v.union(leadDocValidator, v.null()),
});

export const list = query({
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

export const stats = query({
  args: {},
  handler: async (ctx) => {
    return await getLeadStats(ctx);
  },
  returns: leadStatsValidator,
});

export const update = mutation({
  args: {
    adminNote: v.optional(v.string()),
    id: v.id("leads"),
    status: v.optional(leadStatusValidator),
  },
  handler: async (ctx, args) => {
    const existing = await getLeadOrThrow(ctx, args.id);
    const nextAdminNote =
      args.adminNote !== undefined
        ? validateAdminNote(args.adminNote)
        : existing.adminNote;
    const nextStatus = args.status ?? existing.status;

    if (
      nextAdminNote === existing.adminNote &&
      nextStatus === existing.status
    ) {
      return existing;
    }

    const now = Date.now();
    const patch = {
      adminNote: nextAdminNote,
      contactedAt:
        nextStatus === "CONTACTED" && existing.contactedAt === null
          ? now
          : existing.contactedAt,
      status: nextStatus,
      updatedAt: now,
    };

    await ctx.db.patch("leads", existing._id, patch);

    return {
      ...existing,
      ...patch,
    };
  },
  returns: leadDocValidator,
});

export const remove = mutation({
  args: {
    id: v.id("leads"),
  },
  handler: async (ctx, args) => {
    const existing = await getLeadOrThrow(ctx, args.id);

    await ctx.db.delete("leads", existing._id);

    return {
      deleted: true as const,
      id: existing._id,
    };
  },
  returns: v.object({
    deleted: v.literal(true),
    id: v.id("leads"),
  }),
});
