import { DAY, RateLimiter } from "@convex-dev/rate-limiter";

import type { MutationCtx } from "../_generated/server";

import { components } from "../_generated/api";

export const rateLimiter = new RateLimiter(components.rateLimiter, {
  communityPostNewUser: {
    kind: "fixed window",
    period: DAY,
    rate: 3,
  },
  communityPostRegular: {
    kind: "fixed window",
    period: DAY,
    rate: 10,
  },
  leadCreateByPhone: {
    capacity: 1,
    kind: "token bucket",
    period: DAY,
    rate: 1,
  },
  uploadDaily: {
    kind: "fixed window",
    period: DAY,
    rate: 30,
  },
});

export const clearAllRateLimits = async (
  ctx: Pick<MutationCtx, "runMutation">,
): Promise<void> => {
  await ctx.runMutation(components.rateLimiter.lib.clearAll, {
    before: Number.MAX_SAFE_INTEGER,
  });
};
