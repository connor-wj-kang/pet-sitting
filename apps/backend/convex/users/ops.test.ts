import { afterEach, describe, expect, test, vi } from "vitest";

import { internal } from "../_generated/api";
import { createPiiKeySet, getConfiguredPiiKeySet } from "../lib/piiCrypto";
import {
  createTestConvex,
  createTestUserSession,
  expectConvexError,
} from "../test.setup";
import {
  getOwnerAddressForUser,
  loadDecryptedOwnerAddressDetail,
  MAX_ACTIVE_SESSIONS_PER_USER,
  upsertOwnerAddressRecordTx,
} from "./model";

describe("users/ops", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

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

  test("caps per-user sessions on login, avoids cross-user expired cleanup, and short-circuits no-op patches", async () => {
    vi.useFakeTimers();
    const baseTime = Date.UTC(2026, 11, 10, 12, 0, 0);
    vi.setSystemTime(baseTime);

    const t = createTestConvex();
    const otherExpired = await createTestUserSession(t, {
      expiresAt: baseTime - 5000,
      now: baseTime,
      user: { name: "其他过期用户" },
    });

    const first = await t.mutation(internal.users.ops.login, {
      avatar: "https://thirdwx.qlogo.cn/mmopen/a.jpg",
      nickname: "高频登录用户",
      now: baseTime,
      openId: "open_session_cap",
      phoneMask: "138****1111",
    });

    const initialUpdatedAt = await t.run(async (ctx) => {
      return (await ctx.db.get("users", first.profile.id))?.updatedAt;
    });
    expect(initialUpdatedAt).toBe(baseTime);

    const tokens: string[] = [first.token];

    for (let idx = 1; idx <= MAX_ACTIVE_SESSIONS_PER_USER + 2; idx += 1) {
      vi.setSystemTime(baseTime + idx * 1000);
      const next = await t.mutation(internal.users.ops.login, {
        avatar: "",
        nickname: "",
        now: baseTime + idx * 1000,
        openId: "open_session_cap",
        phoneMask: "",
      });
      tokens.push(next.token);
    }

    const afterLogins = await t.run(async (ctx) => {
      const user = await ctx.db.get("users", first.profile.id);
      const ownSessions = [];
      for await (const session of ctx.db
        .query("userSessions")
        .withIndex("by_user_id", (q) => q.eq("userId", first.profile.id))) {
        ownSessions.push(session);
      }
      const otherSessions = [];
      for await (const session of ctx.db
        .query("userSessions")
        .withIndex("by_user_id", (q) => q.eq("userId", otherExpired.userId))) {
        otherSessions.push(session);
      }

      return { otherSessions, ownSessions, updatedAt: user?.updatedAt };
    });

    expect(afterLogins.updatedAt).toBe(baseTime);
    expect(afterLogins.ownSessions).toHaveLength(MAX_ACTIVE_SESSIONS_PER_USER);
    expect(afterLogins.otherSessions).toHaveLength(1);

    const oldestAuthed = await t.query(internal.users.ops.authenticate, {
      now: baseTime + 20_000,
      token: tokens[0] ?? "",
    });
    expect(oldestAuthed).toBeNull();

    const newestAuthed = await t.query(internal.users.ops.authenticate, {
      now: baseTime + 20_000,
      token: tokens.at(-1) ?? "",
    });
    expect(newestAuthed?._id).toBe(first.profile.id);

    const noOpProfileTime = baseTime + 60_000;
    await t.mutation(internal.users.ops.updateProfile, {
      name: "高频登录用户",
      now: noOpProfileTime,
      userId: first.profile.id,
    });
    const updatedAtAfterNoOpProfile = await t.run(async (ctx) => {
      return (await ctx.db.get("users", first.profile.id))?.updatedAt;
    });
    expect(updatedAtAfterNoOpProfile).toBe(baseTime);
  });

  test("prunes expired sessions in bounded self-rescheduling batches without touching active sessions", async () => {
    vi.useFakeTimers();
    const now = Date.UTC(2026, 11, 10, 12, 0, 0);
    vi.setSystemTime(now);

    const t = createTestConvex();
    const owner = await createTestUserSession(t, {
      expiresAt: now + 86_400_000,
      now,
    });

    await t.run(async (ctx) => {
      for (let idx = 0; idx < 5; idx += 1) {
        await ctx.db.insert("userSessions", {
          expiresAt: now - 10_000 + idx * 1000,
          tokenHash: `expired_batch_${String(idx)}`,
          userId: owner.userId,
        });
      }
    });

    const firstBatch = await t.mutation(
      internal.users.ops.pruneExpiredSessions,
      { batchSize: 2 },
    );
    expect(firstBatch).toEqual({ deleted: 2, hasMore: true });

    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const remaining = await t.run(async (ctx) => {
      const rows = [];
      for await (const session of ctx.db.query("userSessions")) {
        rows.push(session);
      }

      return rows;
    });
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.expiresAt).toBe(now + 86_400_000);

    const emptyPass = await t.mutation(
      internal.users.ops.pruneExpiredSessions,
      {},
    );
    expect(emptyPass).toEqual({ deleted: 0, hasMore: false });
  });

  test("blocks DISABLED users across user-initiated mutations, validates non-finite maxDogWeightKg, and enforces reserveLoginQuota", async () => {
    const t = createTestConvex();
    const now = Date.UTC(2026, 11, 10, 12, 0, 0);
    const active = await createTestUserSession(t, { now });

    await expectConvexError(
      t.mutation(internal.users.ops.updateSitterProfile, {
        maxDogWeightKg: Number.NaN,
        now,
        userId: active.userId,
      }),
      {
        code: "VALIDATION_ERROR",
        message: "犬重上限必须为有效数字",
      },
    );
    await expectConvexError(
      t.mutation(internal.users.ops.updateSitterProfile, {
        maxDogWeightKg: Number.POSITIVE_INFINITY,
        now,
        userId: active.userId,
      }),
      {
        code: "VALIDATION_ERROR",
        message: "犬重上限必须为有效数字",
      },
    );

    const createdPet = await t.mutation(internal.users.ops.createPet, {
      age: "1岁",
      breed: "英短",
      flags: [],
      image: "",
      name: "糯米",
      note: "",
      now,
      ownerId: active.userId,
      species: "猫",
    });

    await t.run(async (ctx) => {
      await ctx.db.patch("users", active.userId, { accountStatus: "DISABLED" });
    });

    const expectedForbidden = {
      code: "FORBIDDEN",
      message: "账号已被停用，请联系平台客服",
    } as const;

    await expectConvexError(
      t.mutation(internal.users.ops.updateProfile, {
        name: "改名",
        now,
        userId: active.userId,
      }),
      expectedForbidden,
    );
    await expectConvexError(
      t.mutation(internal.users.ops.updateSitterProfile, {
        intro: "简介",
        now,
        userId: active.userId,
      }),
      expectedForbidden,
    );
    await expectConvexError(
      t.mutation(internal.users.ops.registerSitter, {
        now,
        userId: active.userId,
      }),
      expectedForbidden,
    );
    await expectConvexError(
      t.mutation(internal.users.ops.saveOwnerAddress, {
        community: "朗润园",
        detail: "101",
        latitude: 39.99,
        locationName: "朗润园",
        longitude: 116.31,
        now,
        ownerId: active.userId,
      }),
      expectedForbidden,
    );
    await expectConvexError(
      t.mutation(internal.users.ops.createPet, {
        age: "2岁",
        breed: "柯基",
        flags: [],
        image: "",
        name: "豆豆",
        note: "",
        now,
        ownerId: active.userId,
        species: "狗",
      }),
      expectedForbidden,
    );
    await expectConvexError(
      t.mutation(internal.users.ops.updatePet, {
        age: "2岁",
        breed: "英短",
        flags: [],
        name: "糯米更新",
        note: "",
        now,
        ownerId: active.userId,
        petId: createdPet.id,
        species: "猫",
      }),
      expectedForbidden,
    );
    await expectConvexError(
      t.mutation(internal.users.ops.updateStudentLocation, {
        latitude: 39.99,
        longitude: 116.31,
        now,
        userId: active.userId,
      }),
      expectedForbidden,
    );

    const missingDetail = await t.run(async (ctx) => {
      return await loadDecryptedOwnerAddressDetail(ctx, active.userId, null);
    });
    expect(missingDetail).toBeNull();

    await t.run(async (ctx) => {
      await ctx.db.patch("users", active.userId, { accountStatus: "ACTIVE" });
    });
    await t.mutation(internal.users.ops.saveOwnerAddress, {
      community: "朗润园",
      detail: "6栋502",
      latitude: 39.99,
      locationName: "朗润园",
      longitude: 116.31,
      now,
      ownerId: active.userId,
    });
    const savedDetail = await t.run(async (ctx) => {
      const keySet = await getConfiguredPiiKeySet();

      return await loadDecryptedOwnerAddressDetail(ctx, active.userId, keySet);
    });
    expect(savedDetail).toBe("6栋502");

    const explicitKeySet = await createPiiKeySet(
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    );
    const explicitAddr = await t.run(async (ctx) => {
      await upsertOwnerAddressRecordTx(ctx, {
        community: "燕园",
        detail: "",
        latitude: 39.991,
        locationName: "",
        longitude: 116.311,
        now,
        ownerId: active.userId,
        piiKeys: explicitKeySet,
      });

      return await getOwnerAddressForUser(ctx, active.userId, {
        piiKeys: explicitKeySet,
        skipUserCheck: true,
      });
    });
    expect(explicitAddr).toEqual({
      community: "燕园",
      detail: "",
      latitude: 39.991,
      locationName: "",
      longitude: 116.311,
    });

    vi.stubEnv("PII_ENCRYPTION_KEY", "");
    await expectConvexError(
      t.mutation(internal.users.ops.saveOwnerAddress, {
        community: "朗润园",
        detail: "7栋101",
        latitude: 39.99,
        locationName: "朗润园",
        longitude: 116.31,
        now,
        ownerId: active.userId,
      }),
      {
        code: "INTERNAL_ERROR",
        message: "PII 加密密钥未配置",
      },
    );

    vi.stubEnv("IS_TEST", "true");
    const testFallbackAddr = await t.mutation(
      internal.users.ops.saveOwnerAddress,
      {
        community: "朗润园",
        detail: "7栋101",
        latitude: 39.99,
        locationName: "朗润园",
        longitude: 116.31,
        now,
        ownerId: active.userId,
      },
    );
    expect(testFallbackAddr.detail).toBe("7栋101");

    vi.useFakeTimers();
    vi.setSystemTime(now);

    for (let idx = 0; idx < 20; idx += 1) {
      await t.mutation(internal.users.ops.reserveLoginQuota, {
        key: "   ",
      });
    }

    await expectConvexError(
      t.mutation(internal.users.ops.reserveLoginQuota, {
        key: "anonymous",
      }),
      {
        code: "RATE_LIMITED",
        message: "登录请求过于频繁，请稍后再试",
      },
    );
  });
});
