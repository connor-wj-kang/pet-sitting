import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";

import { adminMutation, adminQuery } from "../lib/functions";
import { getConfiguredPiiKeySet } from "../lib/piiCrypto";
import {
  boundLeadsPaginationOpts,
  buildLeadsStream,
  createLeadAdminTx,
  getLeadStats,
  hydrateLead,
  leadStatsValidator,
  leadViewValidator,
  removeLeadAdminTx,
  updateLeadAdminTx,
} from "./model";
import { leadRoleValidator, leadStatusValidator } from "./schema";

export const create = adminMutation({
  args: {
    community: v.optional(v.string()),
    name: v.string(),
    note: v.optional(v.string()),
    phone: v.string(),
    role: leadRoleValidator,
    source: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    return await createLeadAdminTx(ctx, {
      ...args,
      actor: ctx.admin.actor,
      now: Date.now(),
    });
  },
  returns: v.object({
    id: v.id("leads"),
    status: v.literal("NEW"),
  }),
});

export const get = adminQuery({
  args: {
    id: v.id("leads"),
  },
  handler: async (ctx, args) => {
    const [lead, keySet] = await Promise.all([
      ctx.db.get("leads", args.id),
      getConfiguredPiiKeySet(),
    ]);

    if (lead === null) {
      return null;
    }

    return await hydrateLead(lead, keySet);
  },
  returns: v.nullable(leadViewValidator),
});

export const list = adminQuery({
  args: {
    paginationOpts: paginationOptsValidator,
    role: v.optional(leadRoleValidator),
    search: v.optional(v.string()),
    status: v.optional(leadStatusValidator),
  },
  handler: async (ctx, args) => {
    const keySet = await getConfiguredPiiKeySet();
    const leadsStream = await buildLeadsStream(
      ctx,
      {
        role: args.role,
        search: args.search,
        status: args.status,
      },
      keySet,
    );
    const result = await leadsStream.paginate(
      boundLeadsPaginationOpts(args.paginationOpts),
    );
    const page = await Promise.all(
      result.page.map((lead) => hydrateLead(lead, keySet)),
    );

    return {
      ...result,
      page,
    };
  },
  returns: paginationResultValidator(leadViewValidator),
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
  returns: leadViewValidator,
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
