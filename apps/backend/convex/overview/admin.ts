import { v } from "convex/values";

import { query } from "../_generated/server";
import { requireAdmin } from "../lib/auth";
import { adminOverviewValidator, getAdminOverview } from "./model";

export const get = query({
  args: {
    dayStartMs: v.number(),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    return await getAdminOverview(ctx, args.dayStartMs);
  },
  returns: adminOverviewValidator,
});
