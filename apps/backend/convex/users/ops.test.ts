import { describe, expect, test } from "vitest";

import { internal } from "../_generated/api";
import { createTestConvex, createTestUserSession } from "../test.setup";

describe("users/ops.authenticate", () => {
  test("authenticates active sessions and rejects blank, unknown, expired, or orphaned tokens", async () => {
    const t = createTestConvex();
    const now = Date.UTC(2026, 11, 10, 12, 0, 0);
    const active = await createTestUserSession(t, {
      now,
      user: {
        name: "王同学",
        ownerVerified: true,
        studentStatus: "VERIFIED",
        studentVerified: true,
        verificationExpiresAt: now + 86_400_000,
      },
    });

    expect(
      await t.query(internal.users.ops.authenticate, {
        now,
        token: "   ",
      }),
    ).toBeNull();

    expect(
      await t.query(internal.users.ops.authenticate, {
        now,
        token: "unknown-token",
      }),
    ).toBeNull();

    const authed = await t.query(internal.users.ops.authenticate, {
      now,
      token: active.token,
    });
    expect(authed).toEqual({
      _id: active.userId,
      accountStatus: "ACTIVE",
      name: "王同学",
      openId: active.openId,
      ownerVerified: true,
      studentStatus: "VERIFIED",
      studentVerified: true,
    });

    const afterVerificationExpiry = await t.query(
      internal.users.ops.authenticate,
      {
        now: now + 2 * 86_400_000,
        token: active.token,
      },
    );
    expect(afterVerificationExpiry?.studentVerified).toBe(false);
    expect(afterVerificationExpiry?.studentStatus).toBe("EXPIRED");

    const expired = await createTestUserSession(t, {
      expiresAt: now - 1000,
      now,
    });
    expect(
      await t.query(internal.users.ops.authenticate, {
        now,
        token: expired.token,
      }),
    ).toBeNull();

    const orphan = await createTestUserSession(t, { now });
    await t.run(async (ctx) => {
      await ctx.db.delete("users", orphan.userId);
    });
    expect(
      await t.query(internal.users.ops.authenticate, {
        now,
        token: orphan.token,
      }),
    ).toBeNull();
  });
});
