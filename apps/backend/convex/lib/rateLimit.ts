import { DAY, HOUR, MINUTE, RateLimiter } from "@convex-dev/rate-limiter";

import type { MutationCtx } from "../_generated/server";

import { components } from "../_generated/api";

export const rateLimiter = new RateLimiter(components.rateLimiter, {
  adminPiiReveal: {
    capacity: 20,
    kind: "token bucket",
    period: HOUR,
    rate: 30,
  },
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
  faceIdStart: {
    capacity: 5,
    kind: "token bucket",
    period: HOUR,
    rate: 5,
  },
  leadCreateByPhone: {
    capacity: 1,
    kind: "token bucket",
    period: DAY,
    rate: 1,
  },
  leadCreateGlobal: {
    capacity: 60,
    kind: "token bucket",
    period: HOUR,
    rate: 60,
  },
  notificationSubscribe: {
    capacity: 15,
    kind: "token bucket",
    period: HOUR,
    rate: 30,
  },
  orderMessageSend: {
    capacity: 30,
    kind: "token bucket",
    period: MINUTE,
    rate: 60,
  },
  paymentCreate: {
    capacity: 15,
    kind: "token bucket",
    period: MINUTE,
    rate: 20,
  },
  paymentSync: {
    capacity: 20,
    kind: "token bucket",
    period: MINUTE,
    rate: 30,
  },
  studentVerificationSubmit: {
    capacity: 5,
    kind: "token bucket",
    period: DAY,
    rate: 5,
  },
  uploadDaily: {
    kind: "fixed window",
    period: DAY,
    rate: 30,
  },
  wechatLogin: {
    capacity: 20,
    kind: "token bucket",
    period: MINUTE,
    rate: 30,
  },
  withdrawalSync: {
    capacity: 15,
    kind: "token bucket",
    period: MINUTE,
    rate: 20,
  },
});

export const clearAllRateLimits = async (
  ctx: Pick<MutationCtx, "runMutation">,
): Promise<void> => {
  await ctx.runMutation(components.rateLimiter.lib.clearAll, {
    before: Number.MAX_SAFE_INTEGER,
  });
};
