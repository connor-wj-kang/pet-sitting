import { afterEach, describe, expect, test, vi } from "vitest";

import { createTestConvex } from "../test.setup";
import { clearAllRateLimits, rateLimiter } from "./rateLimit";

describe("lib/rateLimit", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("enforces leadCreateGlobal token bucket and clears all limits with clearAllRateLimits", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T00:00:00.000Z"));

    const t = createTestConvex();

    await t.run(async (ctx) => {
      for (let index = 0; index < 60; index += 1) {
        const result = await rateLimiter.limit(ctx, "leadCreateGlobal");
        expect(result.ok).toBe(true);
      }

      const blocked = await rateLimiter.limit(ctx, "leadCreateGlobal");
      expect(blocked.ok).toBe(false);

      const phoneFirst = await rateLimiter.limit(ctx, "leadCreateByPhone", {
        key: "13800138000",
      });
      expect(phoneFirst.ok).toBe(true);

      const phoneBlocked = await rateLimiter.limit(ctx, "leadCreateByPhone", {
        key: "13800138000",
      });
      expect(phoneBlocked.ok).toBe(false);

      await clearAllRateLimits(ctx);

      const afterClearGlobal = await rateLimiter.limit(ctx, "leadCreateGlobal");
      expect(afterClearGlobal.ok).toBe(true);

      const afterClearPhone = await rateLimiter.limit(
        ctx,
        "leadCreateByPhone",
        {
          key: "13800138000",
        },
      );
      expect(afterClearPhone.ok).toBe(true);
    });
  });

  test("enforces per-user notificationSubscribe token bucket and uploadDaily 24h fixed window", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T00:00:00.000Z"));

    const t = createTestConvex();

    await t.run(async (ctx) => {
      for (let index = 0; index < 15; index += 1) {
        const res = await rateLimiter.limit(ctx, "notificationSubscribe", {
          key: "user_a",
        });
        expect(res.ok).toBe(true);
      }

      const blockedSub = await rateLimiter.limit(ctx, "notificationSubscribe", {
        key: "user_a",
      });
      expect(blockedSub.ok).toBe(false);

      const otherUserSub = await rateLimiter.limit(
        ctx,
        "notificationSubscribe",
        {
          key: "user_b",
        },
      );
      expect(otherUserSub.ok).toBe(true);

      for (let index = 0; index < 30; index += 1) {
        const res = await rateLimiter.limit(ctx, "uploadDaily", {
          key: "user_a",
        });
        expect(res.ok).toBe(true);
      }

      const blockedUpload = await rateLimiter.limit(ctx, "uploadDaily", {
        key: "user_a",
      });
      expect(blockedUpload.ok).toBe(false);
    });

    vi.advanceTimersByTime(24 * 60 * 60 * 1000);

    await t.run(async (ctx) => {
      const nextDayUpload = await rateLimiter.limit(ctx, "uploadDaily", {
        key: "user_a",
      });
      expect(nextDayUpload.ok).toBe(true);
    });
  });

  test("enforces all Wave 3 token-bucket rate limits with per-key isolation", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T00:00:00.000Z"));

    const t = createTestConvex();
    const cases = [
      { capacity: 20, name: "wechatLogin" },
      { capacity: 5, name: "faceIdStart" },
      { capacity: 5, name: "studentVerificationSubmit" },
      { capacity: 20, name: "adminPiiReveal" },
      { capacity: 15, name: "paymentCreate" },
      { capacity: 20, name: "paymentSync" },
      { capacity: 15, name: "withdrawalSync" },
      { capacity: 30, name: "orderMessageSend" },
    ] as const;

    await t.run(async (ctx) => {
      for (const { capacity, name } of cases) {
        for (let index = 0; index < capacity; index += 1) {
          const allowed = await rateLimiter.limit(ctx, name, {
            key: `${name}:caller_a`,
          });
          expect(allowed.ok).toBe(true);
        }

        const blocked = await rateLimiter.limit(ctx, name, {
          key: `${name}:caller_a`,
        });
        expect(blocked.ok).toBe(false);

        const isolated = await rateLimiter.limit(ctx, name, {
          key: `${name}:caller_b`,
        });
        expect(isolated.ok).toBe(true);
      }

      await clearAllRateLimits(ctx);

      for (const { name } of cases) {
        const afterClear = await rateLimiter.limit(ctx, name, {
          key: `${name}:caller_a`,
        });
        expect(afterClear.ok).toBe(true);
      }
    });
  });
});
