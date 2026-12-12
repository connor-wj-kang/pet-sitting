import { v } from "convex/values";

import { internalQuery } from "../_generated/server";
import { getOwnerHomeData, ownerHomeValidator } from "./model";

export const getOwnerHome = internalQuery({
  args: {
    now: v.number(),
    ownerId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await getOwnerHomeData(ctx, args.ownerId, args.now);
  },
  returns: ownerHomeValidator,
});
