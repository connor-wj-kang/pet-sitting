import { Workpool } from "@convex-dev/workpool";

import type { MutationCtx } from "../_generated/server";

import { components } from "../_generated/api";

const DEFAULT_WORKPOOL_RETRY = {
  base: 2,
  initialBackoffMs: 1000,
  maxAttempts: 3,
} as const;

export const aiWorkpool = new Workpool(components.aiWorkpool, {
  defaultRetryBehavior: DEFAULT_WORKPOOL_RETRY,
  maxParallelism: 2,
  retryActionsByDefault: true,
});

export const dailyTipsWorkpool = new Workpool(components.dailyTipsWorkpool, {
  defaultRetryBehavior: DEFAULT_WORKPOOL_RETRY,
  maxParallelism: 2,
  retryActionsByDefault: true,
});

export const notificationWorkpool = new Workpool(
  components.notificationWorkpool,
  {
    defaultRetryBehavior: DEFAULT_WORKPOOL_RETRY,
    maxParallelism: 2,
    retryActionsByDefault: true,
  },
);

export const paymentWorkpool = new Workpool(components.paymentWorkpool, {
  defaultRetryBehavior: DEFAULT_WORKPOOL_RETRY,
  maxParallelism: 2,
  retryActionsByDefault: true,
});

export const cancelAllWorkpools = async (ctx: MutationCtx): Promise<void> => {
  await Promise.all([
    aiWorkpool.cancelAll(ctx),
    dailyTipsWorkpool.cancelAll(ctx),
    notificationWorkpool.cancelAll(ctx),
    paymentWorkpool.cancelAll(ctx),
  ]);
};
