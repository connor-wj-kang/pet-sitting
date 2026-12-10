import { v } from "convex/values";

import { internal } from "../_generated/api";
import { internalMutation } from "../lib/functions";
import {
  expireOverdueResultValidator,
  expireOverdueStudentVerifications,
} from "./model";

export const expireOverdue = internalMutation({
  args: {
    batchSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const result = await expireOverdueStudentVerifications(
      ctx,
      Date.now(),
      args.batchSize,
    );

    if (result.hasMore) {
      await ctx.scheduler.runAfter(
        0,
        internal.verifications.ops.expireOverdue,
        {
          batchSize: args.batchSize,
        },
      );
    }

    return result;
  },
  returns: expireOverdueResultValidator,
});
