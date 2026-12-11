import type { ConvexTestingHelper } from "convex-helpers/testing";

import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { api as externalApi } from "@/api-spec/api";
import { api } from "@/convex/_generated/api";

import { createBackendTestHelper } from "./helpers";
import { getLocalTestSiteUrl } from "./urlGuard";

describe("health.check (local backend)", () => {
  let t: ConvexTestingHelper;

  beforeEach(() => {
    t = createBackendTestHelper();
  });

  afterEach(async () => {
    try {
      await t.mutation(api.testingFunctions.clearAll, {});
    } finally {
      await t.close();
    }
  });

  test("returns ok status from a running Convex backend", async () => {
    const result = await t.query(api.health.check, {});
    const externalResult = await t.query(externalApi.health.check, {});

    expect(result).toEqual({ status: "ok" });
    expect(externalResult).toEqual({ status: "ok" });
  });

  test("serves GET /v1/health, GET /v1/healthz, and structured 404 via Hono HTTP router", async () => {
    const siteUrl = getLocalTestSiteUrl();

    const okResponse = await fetch(`${siteUrl}/v1/health`);
    expect(okResponse.status).toBe(200);
    expect(await okResponse.json()).toEqual({ status: "ok" });

    const healthzResponse = await fetch(`${siteUrl}/v1/healthz`);
    const healthzBody = (await healthzResponse.json()) as {
      status: string;
      time: string;
    };
    expect(healthzResponse.status).toBe(200);
    expect(healthzBody.status).toBe("ok");
    expect(healthzBody.time).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(Object.keys(healthzBody).sort()).toEqual(["status", "time"]);

    const notFoundResponse = await fetch(`${siteUrl}/v1/not-a-route`);
    expect(notFoundResponse.status).toBe(404);
    expect(await notFoundResponse.json()).toEqual({
      error: {
        code: "NOT_FOUND",
        message: "Endpoint not found",
      },
    });
  });
});
