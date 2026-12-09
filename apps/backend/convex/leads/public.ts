import { v } from "convex/values";

import { createAppError } from "../lib/errors";
import { mutation } from "../lib/functions";
import { rateLimiter } from "../lib/rateLimit";
import { validateCreateLeadInput } from "./model";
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
    const { ok } = await rateLimiter.limit(ctx, "leadCreateByPhone", {
      key: input.phone,
    });

    if (!ok) {
      throw createAppError(
        "RATE_LIMITED",
        "该手机号近期已提交过申请，请等待运营联系",
      );
    }

    const id = await ctx.db.insert("leads", {
      adminNote: "",
      community: input.community,
      contactedAt: null,
      name: input.name,
      note: input.note,
      phone: input.phone,
      role: input.role,
      source: input.source,
      status: "NEW",
      updatedAt: Date.now(),
    });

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
