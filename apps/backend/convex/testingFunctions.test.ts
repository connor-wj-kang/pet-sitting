import { afterEach, describe, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import { createTestConvex, signUpTestAdmin } from "./test.setup";

describe("testingFunctions", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test("rejects testing mutations outside IS_TEST environment", async () => {
    vi.stubEnv("IS_TEST", "false");
    const t = createTestConvex();

    await expect(t.mutation(api.testingFunctions.clearAll, {})).rejects.toThrow(
      "Calling a test-only function outside of a test environment",
    );
  });

  test("seeds scenario records with aggregates and clears all tables and auth state", async () => {
    vi.stubEnv("IS_TEST", "true");
    const t = createTestConvex();

    const { asAdmin } = await signUpTestAdmin(t);
    const seeded = await t.mutation(api.testingFunctions.seedAdminScenario, {});

    expect(seeded.ownerId).toBeTruthy();
    expect(seeded.studentId).toBeTruthy();

    const overviewBefore = await asAdmin.query(api.overview.admin.get, {
      dayStartMs: 0,
    });

    expect(overviewBefore.users).toBe(2);
    expect(overviewBefore.verifiedStudents).toBe(1);
    expect(overviewBefore.pendingVerifications).toBe(1);
    expect(overviewBefore.pendingIdentities).toBe(1);
    expect(overviewBefore.pendingRefunds).toBe(1);
    expect(overviewBefore.pendingCommunity).toBe(1);
    expect(overviewBefore.openDisputes).toBe(1);
    expect(overviewBefore.eligibleSettlements).toBe(1);
    expect(overviewBefore.pendingWithdrawals).toBe(1);

    await t.run(async (ctx) => {
      await ctx.storage.store(new Blob(["test"]));
    });

    await t.mutation(api.testingFunctions.clearAll, {});

    const bootstrapAfter = await t.query(
      api.adminAuth.public.bootstrapStatus,
      {},
    );

    expect(bootstrapAfter).toEqual({ needsSetup: true });

    const oldSessionAfterClear = await asAdmin.query(
      api.adminAuth.admin.me,
      {},
    );

    expect(oldSessionAfterClear).toBeNull();

    const { asAdmin: freshAdmin } = await signUpTestAdmin(t, {
      password: "NewStr0ng!AdminPass2027",
      username: "admin",
    });
    const overviewAfter = await freshAdmin.query(api.overview.admin.get, {
      dayStartMs: 0,
    });

    expect(overviewAfter.users).toBe(0);
    expect(overviewAfter.pendingRefunds).toBe(0);
  });
});
