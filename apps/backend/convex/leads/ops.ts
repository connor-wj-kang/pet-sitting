import { v } from "convex/values";

import { internal } from "../_generated/api";
import { internalMutation } from "../lib/functions";
import { leadsAggregate } from "../lib/triggers";
import { BACKFILL_BATCH_SIZE } from "./model";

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
      await ctx.scheduler.runAfter(0, internal.leads.ops.backfillStats, {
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
