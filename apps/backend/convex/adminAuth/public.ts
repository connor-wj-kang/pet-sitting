import { v } from "convex/values";

import { query } from "../_generated/server";

export const bootstrapStatus = query({
  args: {},
  handler: async (ctx) => {
    const first = await ctx.db.query("adminAccounts").first();

    return {
      needsSetup: first === null,
    };
  },
  returns: v.object({
    needsSetup: v.boolean(),
  }),
});
