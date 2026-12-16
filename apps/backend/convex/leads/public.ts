import { v } from "convex/values";

import { createAppError } from "../lib/errors";
import { mutation } from "../lib/functions";
import { rateLimiter } from "../lib/rateLimit";
import { insertLeadTx, validateCreateLeadInput } from "./model";
import { leadRoleValidator } from "./schema";

export const create = mutation({
  args: {
    community: v.optional(v.string()),
    name: v.string(),
    note: v.optional(v.string()),
    phone: v.string(),
    role: leadRoleValidator,
    source: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const input = validateCreateLeadInput(args);
    const globalLimit = await rateLimiter.limit(ctx, "leadCreateGlobal");

    if (!globalLimit.ok) {
      throw createAppError("RATE_LIMITED", "当前申请较多，请稍后再试");
    }

    const phoneLimit = await rateLimiter.limit(ctx, "leadCreateByPhone", {
      key: input.phone,
    });

    if (!phoneLimit.ok) {
      throw createAppError(
        "RATE_LIMITED",
        "该手机号近期已提交过申请，请等待运营联系",
      );
    }

    const id = await insertLeadTx(ctx, input, Date.now());

    return {
      id,
      message: "已收到申请，运营将尽快与您联系",
      status: "NEW" as const,
    };
  },
  returns: v.object({
    id: v.id("leads"),
    message: v.string(),
    status: v.literal("NEW"),
  }),
});
