import { v } from "convex/values";

import { adminQuery } from "../lib/functions";
import { adminOverviewValidator, getAdminOverview } from "./model";

export const get = adminQuery({
  args: {
    dayStartMs: v.number(),
  },
  handler: async (ctx, args) => {
    return await getAdminOverview(ctx, args.dayStartMs);
  },
  returns: adminOverviewValidator,
});
