import { describe, expect, test } from "vitest";

import { api } from "./_generated/api";
import { createTestConvex } from "./test.setup";

describe("health.check", () => {
  test("returns ok status", async () => {
    const t = createTestConvex();

    const result = await t.query(api.health.check, {});

    expect(result).toEqual({ status: "ok" });
  });
});
