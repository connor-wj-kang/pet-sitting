import { DAY, RateLimiter } from "@convex-dev/rate-limiter";

import type { MutationCtx } from "../_generated/server";

import { components } from "../_generated/api";

export const rateLimiter = new RateLimiter(components.rateLimiter, {
  leadCreateByPhone: {
    capacity: 1,
    kind: "token bucket",
    period: DAY,
    rate: 1,
  },
});

export const clearAllRateLimits = async (
  ctx: Pick<MutationCtx, "runMutation">,
): Promise<void> => {
  await ctx.runMutation(components.rateLimiter.lib.clearAll, {
    before: Number.MAX_SAFE_INTEGER,
  });
};
