import { describe, expect, test } from "vitest";

import { createTestConvex } from "../test.setup";
import {
  aiWorkpool,
  cancelAllWorkpools,
  dailyTipsWorkpool,
  notificationWorkpool,
  paymentWorkpool,
} from "./workpool";

describe("lib/workpool", () => {
  test("exports configured workpools and cancels pending jobs cleanly", async () => {
    const t = createTestConvex();

    expect(aiWorkpool.options.maxParallelism).toBe(2);
    expect(dailyTipsWorkpool.options.maxParallelism).toBe(2);
    expect(notificationWorkpool.options.maxParallelism).toBe(2);
    expect(paymentWorkpool.options.maxParallelism).toBe(2);

    await t.run(async (ctx) => {
      await cancelAllWorkpools(ctx);
    });
  });
});
