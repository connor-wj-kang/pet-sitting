import { z } from "zod";

import { internal } from "../_generated/api";
import {
  createDomainRouter,
  okData,
  parseJsonBody,
  requireUserMiddleware,
} from "../lib/http";

const MAX_SUBSCRIBE_FIELD_CHARS = 128;
const MAX_SUBSCRIBE_RESULTS_ENTRIES = 10;
const PRINTABLE_ASCII_KEY_PATTERN = /^[ -~]+$/;

const subscribeRequestSchema = z
  .object({
    results: z
      .record(
        z
          .string()
          .max(MAX_SUBSCRIBE_FIELD_CHARS)
          .regex(PRINTABLE_ASCII_KEY_PATTERN, "订阅模板参数无效"),
        z.string().max(MAX_SUBSCRIBE_FIELD_CHARS),
      )
      .refine(
        (results) =>
          Object.keys(results).length <= MAX_SUBSCRIBE_RESULTS_ENTRIES,
        "单次最多提交 10 条订阅结果",
      ),
  })
  .strict();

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
    const body = await parseJsonBody(c, subscribeRequestSchema);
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
