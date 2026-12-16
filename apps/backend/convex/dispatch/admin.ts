import { v } from "convex/values";

import { adminQuery } from "../lib/functions";
import { compareAdminDispatch, dispatchComparisonValidator } from "./model";

export const compare = adminQuery({
  args: {
    asOfMs: v.number(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    return await compareAdminDispatch(ctx, args);
  },
  returns: dispatchComparisonValidator,
});
