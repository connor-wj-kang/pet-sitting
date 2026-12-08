import type { ConvexTestingHelper } from "convex-helpers/testing";

import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { api as externalApi } from "@/api-spec/api";
import { api } from "@/convex/_generated/api";

import { createBackendTestHelper } from "./helpers";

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
});
