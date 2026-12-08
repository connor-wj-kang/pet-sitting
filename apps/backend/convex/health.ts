import { v } from "convex/values";

import { query } from "./_generated/server";

export const check = query({
  args: {},
  handler: async () => {
    return { status: "ok" as const };
  },
  returns: v.object({
    status: v.literal("ok"),
  }),
});
