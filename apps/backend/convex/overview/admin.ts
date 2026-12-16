import { v } from "convex/values";

import { createAppError } from "../lib/errors";
import { adminQuery } from "../lib/functions";
import { adminOverviewValidator, getAdminOverview } from "./model";

export const get = adminQuery({
  args: {
    dayStartMs: v.number(),
  },
  handler: async (ctx, args) => {
    if (!Number.isFinite(args.dayStartMs)) {
      throw createAppError("VALIDATION_ERROR", "统计日期参数无效");
    }

    return await getAdminOverview(ctx, args.dayStartMs);
  },
  returns: adminOverviewValidator,
});
