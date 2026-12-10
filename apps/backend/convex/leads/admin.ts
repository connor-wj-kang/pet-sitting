import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";

import { query } from "../_generated/server";
import { recordAuditLog } from "../lib/audit";
import { requireAdmin } from "../lib/auth";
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
    await requireAdmin(ctx);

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
    await requireAdmin(ctx);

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
    await requireAdmin(ctx);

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
    const admin = await requireAdmin(ctx);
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

    const detail =
      nextAdminNote.length > 0
        ? `状态 ${existing.status} -> ${nextStatus}；备注：${nextAdminNote}`
        : `状态 ${existing.status} -> ${nextStatus}`;

    await recordAuditLog(ctx, {
      action: "LEAD_UPDATED",
      actor: admin.actor,
      detail,
      resourceId: existing._id,
      resourceType: "lead",
    });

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
    const admin = await requireAdmin(ctx);
    const existing = await getLeadOrThrow(ctx, args.id);

    await ctx.db.delete("leads", existing._id);

    await recordAuditLog(ctx, {
      action: "LEAD_REMOVED",
      actor: admin.actor,
      detail: `删除线索 ${existing.name}（${existing.role}）`,
      resourceId: existing._id,
      resourceType: "lead",
    });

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
