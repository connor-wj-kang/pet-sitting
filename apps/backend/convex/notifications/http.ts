import { z } from "zod";

import { internal } from "../_generated/api";
import {
  createDomainRouter,
  okData,
  parseJsonBody,
  requireUserMiddleware,
} from "../lib/http";

const recordSubscriptionsBodySchema = z.object({
  results: z.record(z.string(), z.string()),
});

export const notificationsHttp = createDomainRouter();

notificationsHttp.get(
  "/notifications/subscribe/templates",
  requireUserMiddleware,
  async (c) => {
    const config = await c.env.runQuery(
      internal.notifications.ops.getSubscribeConfig,
      {
        userId: c.var.currentUser._id,
      },
    );

    return okData(c, config);
  },
);

notificationsHttp.post(
  "/notifications/subscribe",
  requireUserMiddleware,
  async (c) => {
    const body = await parseJsonBody(c, recordSubscriptionsBodySchema);
    const result = await c.env.runMutation(
      internal.notifications.ops.recordSubscriptions,
      {
        now: Date.now(),
        results: body.results,
        userId: c.var.currentUser._id,
      },
    );

    return okData(c, result);
  },
);
