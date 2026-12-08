import { ConvexHttpClient } from "convex/browser";
import { describe, expect, test } from "vitest";

import { api as externalApi } from "@/api-spec/api";
import { api } from "@/convex/_generated/api";

const backendUrl =
  process.env.CONVEX_SELF_HOSTED_URL ??
  process.env.CONVEX_URL ??
  "http://127.0.0.1:3210";

describe("health.check (read-only smoke)", () => {
  test("returns ok status from the target Convex backend", async () => {
    const client = new ConvexHttpClient(backendUrl, {
      skipConvexDeploymentUrlCheck: true,
    });

    const result = await client.query(api.health.check, {});
    const externalResult = await client.query(externalApi.health.check, {});

    expect(result).toEqual({ status: "ok" });
    expect(externalResult).toEqual({ status: "ok" });
  });
});
