import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalMutation, query } from "./_generated/server";
import { leadsAggregate, mutation } from "./functions";
import {
  BACKFILL_BATCH_SIZE,
  buildLeadsStream,
  createLeadError,
  getLeadOrThrow,
  getLeadStats,
  LEAD_RESUBMIT_WINDOW_MS,
  leadDocValidator,
  leadStatsValidator,
  validateAdminNote,
  validateCreateLeadInput,
} from "./model/leads";
import { leadRoleValidator, leadStatusValidator } from "./schema";

export const create = mutation({
  args: {
    community: v.optional(v.string()),
    name: v.string(),
    note: v.optional(v.string()),
    phone: v.string(),
    role: leadRoleValidator,
    source: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const input = validateCreateLeadInput(args);
    const now = Date.now();
    const cutoff = now - LEAD_RESUBMIT_WINDOW_MS;

    const recentLead = await ctx.db
      .query("leads")
      .withIndex("by_phone", (q) =>
        q.eq("phone", input.phone).gte("_creationTime", cutoff),
      )
      .first();

    if (recentLead !== null) {
      throw createLeadError(
        "RATE_LIMITED",
        "该手机号近期已提交过申请，请等待运营联系",
      );
    }

    const id = await ctx.db.insert("leads", {
      adminNote: "",
      community: input.community,
      contactedAt: null,
      name: input.name,
      note: input.note,
      phone: input.phone,
      role: input.role,
      source: input.source,
      status: "NEW",
      updatedAt: now,
    });

    return {
      id,
      message: "已收到申请，运营将尽快与您联系",
      status: "NEW" as const,
    };
  },
  returns: v.object({
    id: v.id("leads"),
    message: v.string(),
    status: v.literal("NEW"),
  }),
});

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

export const backfillStats = internalMutation({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const result = await ctx.db.query("leads").paginate({
      cursor: args.cursor ?? null,
      numItems: BACKFILL_BATCH_SIZE,
    });

    for (const doc of result.page) {
      await leadsAggregate.insertIfDoesNotExist(ctx, doc);
    }

    if (!result.isDone) {
      await ctx.scheduler.runAfter(0, internal.leads.backfillStats, {
        cursor: result.continueCursor,
      });
    }

    return {
      isDone: result.isDone,
      processed: result.page.length,
    };
  },
  returns: v.object({
    isDone: v.boolean(),
    processed: v.number(),
  }),
});
