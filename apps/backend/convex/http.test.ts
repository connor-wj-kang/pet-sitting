import { describe, expect, test } from "vitest";

import { createTestConvex } from "./test.setup";

describe("http router", () => {
  test("serves GET /v1/health via Hono router backed by Convex query", async () => {
    const t = createTestConvex();

    const response = await t.fetch("/v1/health", { method: "GET" });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
  });

  test("returns structured 404 JSON for unknown HTTP routes", async () => {
    const t = createTestConvex();

    const response = await t.fetch("/v1/unknown", { method: "GET" });

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      code: "NOT_FOUND",
      message: "Endpoint not found",
    });
  });
});
