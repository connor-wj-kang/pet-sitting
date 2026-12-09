import { afterEach, describe, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import { createTestConvex } from "./test.setup";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("testingFunctions.clearAll", () => {
  test("rejects execution when IS_TEST is unset", async () => {
    vi.stubEnv("IS_TEST", "");
    const t = createTestConvex();

    await expect(t.mutation(api.testingFunctions.clearAll, {})).rejects.toThrow(
      "Calling a test-only function outside of a test environment",
    );
  });

  test("rejects execution when IS_TEST is not true", async () => {
    vi.stubEnv("IS_TEST", "false");
    const t = createTestConvex();

    await expect(t.mutation(api.testingFunctions.clearAll, {})).rejects.toThrow(
      "Calling a test-only function outside of a test environment",
    );
  });

  test("clears leads and aggregate stats when IS_TEST is true", async () => {
    vi.stubEnv("IS_TEST", "true");
    const t = createTestConvex();

    await t.mutation(api.leads.public.create, {
      name: "张女士",
      phone: "13800138000",
      role: "owner",
    });

    expect((await t.query(api.leads.admin.stats, {})).total).toBe(1);

    const result = await t.mutation(api.testingFunctions.clearAll, {});

    expect(result).toBeNull();
    expect(await t.query(api.leads.admin.stats, {})).toEqual({
      closed: 0,
      contacted: 0,
      new: 0,
      owner: 0,
      student: 0,
      total: 0,
    });
  });
});
