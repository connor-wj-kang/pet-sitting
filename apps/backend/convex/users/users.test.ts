import { ConvexError } from "convex/values";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { Doc, Id } from "../_generated/dataModel";
import type { TestConvexInstance } from "../test.setup";

import { api } from "../_generated/api";
import { createTestConvex, signUpTestAdmin } from "../test.setup";

type OrderStatus = Doc<"orders">["status"];

type SeedUserOverrides = Partial<Omit<Doc<"users">, "_creationTime" | "_id">>;

const expectConvexError = async (
  promise: Promise<unknown>,
  expected: { code: string; message: string },
): Promise<void> => {
  try {
    await promise;
    expect.unreachable("Expected ConvexError to be thrown");
  } catch (error) {
    expect(error).toBeInstanceOf(ConvexError);
    expect((error as ConvexError<typeof expected>).data).toEqual(expected);
  }
};

const seedUser = async (
  t: TestConvexInstance,
  overrides: SeedUserOverrides = {},
): Promise<Id<"users">> => {
  return await t.run(async (ctx) => {
    const now = Date.now();

    return await ctx.db.insert("users", {
      acceptedCategories: ["FEEDING"],
      accountStatus: "ACTIVE",
      avatarStorageId: null,
      avatarUrl: "",
      disabledAt: null,
      disabledReason: "",
      doneCount: 0,
      earlyBird: false,
      earlyBirdQuota: 10,
      earlyBirdUsed: 0,
      intro: "",
      locationUpdatedAt: null,
      maxDogWeightKg: 25,
      name: "默认用户",
      openId: `openid_${Math.random().toString(36).slice(2, 10)}`,
      ownerVerified: false,
      phoneMask: "138****8000",
      rating: 5,
      school: "北京大学",
      serviceLatitude: null,
      serviceLongitude: null,
      serviceRadiusKm: 5,
      studentStatus: "UNVERIFIED",
      studentVerified: false,
      updatedAt: now,
      verificationExpiresAt: null,
      ...overrides,
    });
  });
};

const seedOrder = async (
  t: TestConvexInstance,
  params: {
    ownerId: Id<"users">;
    status: OrderStatus;
    studentId: Id<"users">;
  },
): Promise<Id<"orders">> => {
  return await t.run(async (ctx) => {
    const now = Date.now();
    const taskId = await ctx.db.insert("tasks", {
      addressMasked: "海淀区朗润园",
      bidDeadlineAt: now + 3600_000,
      budgetFen: 8000,
      community: "朗润园",
      dogWeightKg: null,
      latitude: null,
      longitude: null,
      mode: "fixed",
      note: "",
      orderId: null,
      ownerId: params.ownerId,
      petId: null,
      petSnapshot: "布偶猫",
      priceFen: 8000,
      serviceCategory: "FEEDING",
      serviceDate: "2026-12-15",
      startAt: now + 7200_000,
      status: "BOOKED",
      timeWindow: "10:00-12:00",
      visitDays: 1,
      walkDurationMin: null,
    });

    return await ctx.db.insert("orders", {
      amountFen: 8480,
      baseAmountFen: 8000,
      checkInAt: null,
      community: "朗润园",
      completedAt: null,
      confirmedAt: null,
      feeFen: 1680,
      ownerFeeFen: 480,
      ownerId: params.ownerId,
      paidAt: now,
      petId: null,
      ratingStars: null,
      serviceCategory: "FEEDING",
      serviceDate: "2026-12-15",
      sitterFeeFen: 1200,
      status: params.status,
      studentFen: 6800,
      studentId: params.studentId,
      taskId,
      timeWindow: "10:00-12:00",
    });
  });
};

describe("users admin", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("rejects unauthenticated and disabled admin requests", async () => {
    const t = createTestConvex();
    const userId = await seedUser(t);

    await expectConvexError(
      t.query(api.users.admin.list, {
        paginationOpts: { cursor: null, numItems: 20 },
      }),
      {
        code: "UNAUTHORIZED",
        message: "请先登录管理后台",
      },
    );

    await expectConvexError(t.query(api.users.admin.get, { id: userId }), {
      code: "UNAUTHORIZED",
      message: "请先登录管理后台",
    });

    await expectConvexError(
      t.mutation(api.users.admin.updateStatus, {
        id: userId,
        reason: "违规",
        status: "DISABLED",
      }),
      {
        code: "UNAUTHORIZED",
        message: "请先登录管理后台",
      },
    );

    await expectConvexError(
      t.mutation(api.users.admin.updateEarlyBird, {
        enabled: true,
        id: userId,
        quota: 20,
      }),
      {
        code: "UNAUTHORIZED",
        message: "请先登录管理后台",
      },
    );

    const { asAdmin } = await signUpTestAdmin(t);

    await t.run(async (ctx) => {
      for await (const account of ctx.db.query("adminAccounts")) {
        await ctx.db.patch("adminAccounts", account._id, {
          status: "DISABLED",
        });
      }
    });

    await expectConvexError(
      asAdmin.query(api.users.admin.list, {
        paginationOpts: { cursor: null, numItems: 20 },
      }),
      {
        code: "FORBIDDEN",
        message: "管理员账号已停用，无权访问",
      },
    );
  });

  test("lists, searches, filters, paginates users and hydrates activeOrders and avatar URLs", async () => {
    vi.useFakeTimers();
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);

    const empty = await asAdmin.query(api.users.admin.list, {
      paginationOpts: { cursor: null, numItems: 20 },
    });
    expect(empty.page).toEqual([]);
    expect(empty.isDone).toBe(true);

    const avatarStorageId = await t.run(async (ctx) => {
      return await ctx.storage.store(
        new Blob(["avatar-bytes"], { type: "image/png" }),
      );
    });

    vi.setSystemTime(new Date("2026-12-01T00:00:01.000Z"));
    const firstUserId = await seedUser(t, {
      accountStatus: "ACTIVE",
      avatarStorageId,
      avatarUrl: "https://example.com/fallback.png",
      name: "张小红",
      phoneMask: "138****1001",
      school: "北京大学",
    });

    vi.setSystemTime(new Date("2026-12-01T00:00:02.000Z"));
    const secondUserId = await seedUser(t, {
      accountStatus: "DISABLED",
      avatarStorageId: null,
      avatarUrl: "  https://example.com/second.png  ",
      disabledAt: Date.now(),
      disabledReason: "测试停用",
      name: "李同学",
      phoneMask: "139****2002",
      school: "清华大学",
    });

    vi.setSystemTime(new Date("2026-12-01T00:00:03.000Z"));
    const thirdUserId = await seedUser(t, {
      accountStatus: "ACTIVE",
      avatarStorageId: null,
      avatarUrl: "   ",
      name: "王大明",
      phoneMask: "137****3003",
      school: "人民大学",
    });

    await seedOrder(t, {
      ownerId: firstUserId,
      status: "UNPAID",
      studentId: secondUserId,
    });
    await seedOrder(t, {
      ownerId: thirdUserId,
      status: "PAID",
      studentId: firstUserId,
    });
    await seedOrder(t, {
      ownerId: firstUserId,
      status: "IN_SERVICE",
      studentId: firstUserId,
    });
    await seedOrder(t, {
      ownerId: firstUserId,
      status: "PENDING_CONFIRM",
      studentId: thirdUserId,
    });
    await seedOrder(t, {
      ownerId: firstUserId,
      status: "DISPUTED",
      studentId: secondUserId,
    });
    await seedOrder(t, {
      ownerId: firstUserId,
      status: "COMPLETED",
      studentId: secondUserId,
    });
    await seedOrder(t, {
      ownerId: firstUserId,
      status: "SETTLED",
      studentId: secondUserId,
    });

    const all = await asAdmin.query(api.users.admin.list, {
      paginationOpts: { cursor: null, numItems: 20 },
      search: "   ",
    });
    expect(all.isDone).toBe(true);
    expect(all.page.map((user) => user._id)).toEqual([
      thirdUserId,
      secondUserId,
      firstUserId,
    ]);

    const firstHydrated = all.page.find((user) => user._id === firstUserId);
    expect(firstHydrated?.activeOrders).toBe(4);
    expect(firstHydrated?.resolvedAvatarUrl).toBeTypeOf("string");
    expect(firstHydrated?.resolvedAvatarUrl).not.toBe(
      "https://example.com/fallback.png",
    );

    const secondHydrated = all.page.find((user) => user._id === secondUserId);
    expect(secondHydrated?.activeOrders).toBe(1);
    expect(secondHydrated?.resolvedAvatarUrl).toBe(
      "https://example.com/second.png",
    );

    const thirdHydrated = all.page.find((user) => user._id === thirdUserId);
    expect(thirdHydrated?.activeOrders).toBe(2);
    expect(thirdHydrated?.resolvedAvatarUrl).toBeNull();

    const activeOnly = await asAdmin.query(api.users.admin.list, {
      paginationOpts: { cursor: null, numItems: 20 },
      status: "ACTIVE",
    });
    expect(activeOnly.page.map((user) => user._id)).toEqual([
      thirdUserId,
      firstUserId,
    ]);

    const disabledOnly = await asAdmin.query(api.users.admin.list, {
      paginationOpts: { cursor: null, numItems: 20 },
      status: "DISABLED",
    });
    expect(disabledOnly.page.map((user) => user._id)).toEqual([secondUserId]);

    const byName = await asAdmin.query(api.users.admin.list, {
      paginationOpts: { cursor: null, numItems: 20 },
      search: "小红",
    });
    expect(byName.page.map((user) => user._id)).toEqual([firstUserId]);

    const byPhoneMask = await asAdmin.query(api.users.admin.list, {
      paginationOpts: { cursor: null, numItems: 20 },
      search: "2002",
    });
    expect(byPhoneMask.page.map((user) => user._id)).toEqual([secondUserId]);

    const bySchool = await asAdmin.query(api.users.admin.list, {
      paginationOpts: { cursor: null, numItems: 20 },
      search: "人民大学",
    });
    expect(bySchool.page.map((user) => user._id)).toEqual([thirdUserId]);

    const byId = await asAdmin.query(api.users.admin.list, {
      paginationOpts: { cursor: null, numItems: 20 },
      search: firstUserId.toUpperCase(),
    });
    expect(byId.page.map((user) => user._id)).toEqual([firstUserId]);

    const page1 = await asAdmin.query(api.users.admin.list, {
      paginationOpts: { cursor: null, numItems: 2 },
    });
    expect(page1.isDone).toBe(false);
    expect(page1.page.map((user) => user._id)).toEqual([
      thirdUserId,
      secondUserId,
    ]);

    const page2 = await asAdmin.query(api.users.admin.list, {
      paginationOpts: { cursor: page1.continueCursor, numItems: 2 },
    });
    expect(page2.isDone).toBe(true);
    expect(page2.page.map((user) => user._id)).toEqual([firstUserId]);

    const fetched = await asAdmin.query(api.users.admin.get, {
      id: firstUserId,
    });
    expect(fetched).toMatchObject({
      _id: firstUserId,
      activeOrders: 4,
      name: "张小红",
    });

    await t.run(async (ctx) => {
      await ctx.db.delete("users", thirdUserId);
    });

    const missing = await asAdmin.query(api.users.admin.get, {
      id: thirdUserId,
    });
    expect(missing).toBeNull();
  });

  test("disables users with session revocation, validates reasons, re-enables, and records audits", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T10:00:00.000Z"));

    const t = createTestConvex();
    const { asAdmin, username } = await signUpTestAdmin(t);
    const targetUserId = await seedUser(t, {
      name: "目标用户",
      ownerVerified: true,
      serviceLatitude: 39.993,
      serviceLongitude: 116.306,
    });
    const otherUserId = await seedUser(t, { name: "其他用户" });

    await t.run(async (ctx) => {
      await ctx.db.insert("userSessions", {
        expiresAt: Date.now() + 86_400_000,
        tokenHash: "hash_target_1",
        userId: targetUserId,
      });
      await ctx.db.insert("userSessions", {
        expiresAt: Date.now() + 86_400_000,
        tokenHash: "hash_target_2",
        userId: targetUserId,
      });
      await ctx.db.insert("userSessions", {
        expiresAt: Date.now() + 86_400_000,
        tokenHash: "hash_other_1",
        userId: otherUserId,
      });
    });

    await expectConvexError(
      asAdmin.mutation(api.users.admin.updateStatus, {
        id: targetUserId,
        status: "DISABLED",
      }),
      {
        code: "VALIDATION_ERROR",
        message: "停用账号必须填写原因",
      },
    );

    await expectConvexError(
      asAdmin.mutation(api.users.admin.updateStatus, {
        id: targetUserId,
        reason: "   ",
        status: "DISABLED",
      }),
      {
        code: "VALIDATION_ERROR",
        message: "停用账号必须填写原因",
      },
    );

    await expectConvexError(
      asAdmin.mutation(api.users.admin.updateStatus, {
        id: targetUserId,
        reason: "🐱".repeat(201),
        status: "DISABLED",
      }),
      {
        code: "VALIDATION_ERROR",
        message: "停用原因不能超过 200 字",
      },
    );

    const exactLimitReason = "🐱".repeat(200);
    const disabled = await asAdmin.mutation(api.users.admin.updateStatus, {
      id: targetUserId,
      reason: `  ${exactLimitReason}  `,
      status: "DISABLED",
    });

    expect(disabled.accountStatus).toBe("DISABLED");
    expect(disabled.sitterLocationActive).toBe(false);
    expect(disabled.serviceGeohash4).toHaveLength(4);
    expect(disabled.serviceGeohash5).toHaveLength(5);
    expect(disabled.disabledReason).toBe(exactLimitReason);
    expect(disabled.disabledAt).toBe(disabled.updatedAt);
    expect(disabled.disabledAt).toBeGreaterThanOrEqual(Date.now());

    const remainingSessions = await t.run(async (ctx) => {
      const targetSessions = [];
      for await (const session of ctx.db
        .query("userSessions")
        .withIndex("by_user_id", (q) => q.eq("userId", targetUserId))) {
        targetSessions.push(session);
      }

      const otherSessions = [];
      for await (const session of ctx.db
        .query("userSessions")
        .withIndex("by_user_id", (q) => q.eq("userId", otherUserId))) {
        otherSessions.push(session);
      }

      return { otherSessions, targetSessions };
    });

    expect(remainingSessions.targetSessions).toHaveLength(0);
    expect(remainingSessions.otherSessions).toHaveLength(1);

    vi.advanceTimersByTime(60_000);

    const enabled = await asAdmin.mutation(api.users.admin.updateStatus, {
      id: targetUserId,
      reason: "  复核无异常，恢复账号  ",
      status: "ACTIVE",
    });

    expect(enabled.accountStatus).toBe("ACTIVE");
    expect(enabled.sitterLocationActive).toBe(true);
    expect(enabled.serviceGeohash4).toHaveLength(4);
    expect(enabled.serviceGeohash5).toHaveLength(5);
    expect(enabled.disabledReason).toBe("");
    expect(enabled.disabledAt).toBeNull();

    const audits = await t.run(async (ctx) => {
      const rows = [];
      for await (const row of ctx.db
        .query("adminAuditLogs")
        .withIndex("by_resource_type", (q) => q.eq("resourceType", "user"))) {
        rows.push(row);
      }
      return rows;
    });

    expect(audits).toHaveLength(2);
    expect(audits[0]).toMatchObject({
      action: "USER_DISABLED",
      actor: username,
      detail: exactLimitReason,
      resourceId: targetUserId,
      resourceType: "user",
    });
    expect(audits[1]).toMatchObject({
      action: "USER_ENABLED",
      actor: username,
      detail: "复核无异常，恢复账号",
      resourceId: targetUserId,
      resourceType: "user",
    });

    await t.run(async (ctx) => {
      await ctx.db.delete("users", otherUserId);
    });

    await expectConvexError(
      asAdmin.mutation(api.users.admin.updateStatus, {
        id: otherUserId,
        reason: "停用",
        status: "DISABLED",
      }),
      {
        code: "NOT_FOUND",
        message: "用户不存在",
      },
    );
  });

  test("updates early bird eligibility with quota bounds without resetting earlyBirdUsed", async () => {
    const t = createTestConvex();
    const { asAdmin, username } = await signUpTestAdmin(t);
    const userId = await seedUser(t, {
      earlyBird: false,
      earlyBirdQuota: 10,
      earlyBirdUsed: 3,
    });

    await expectConvexError(
      asAdmin.mutation(api.users.admin.updateEarlyBird, {
        enabled: true,
        id: userId,
        quota: 101,
      }),
      {
        code: "VALIDATION_ERROR",
        message: "早鸟配额不能超过 100 单",
      },
    );

    await expectConvexError(
      asAdmin.mutation(api.users.admin.updateEarlyBird, {
        enabled: true,
        id: userId,
        quota: 12.5,
      }),
      {
        code: "VALIDATION_ERROR",
        message: "早鸟配额必须为整数",
      },
    );

    await expectConvexError(
      asAdmin.mutation(api.users.admin.updateEarlyBird, {
        enabled: true,
        id: userId,
        quota: Number.NaN,
      }),
      {
        code: "VALIDATION_ERROR",
        message: "早鸟配额必须为整数",
      },
    );

    const defaultedUndefined = await asAdmin.mutation(
      api.users.admin.updateEarlyBird,
      {
        enabled: true,
        id: userId,
      },
    );
    expect(defaultedUndefined.earlyBird).toBe(true);
    expect(defaultedUndefined.earlyBirdQuota).toBe(10);
    expect(defaultedUndefined.earlyBirdUsed).toBe(3);

    const defaultedZero = await asAdmin.mutation(
      api.users.admin.updateEarlyBird,
      {
        enabled: true,
        id: userId,
        quota: 0,
      },
    );
    expect(defaultedZero.earlyBirdQuota).toBe(10);

    const defaultedNegative = await asAdmin.mutation(
      api.users.admin.updateEarlyBird,
      {
        enabled: true,
        id: userId,
        quota: -5,
      },
    );
    expect(defaultedNegative.earlyBirdQuota).toBe(10);

    const customMax = await asAdmin.mutation(api.users.admin.updateEarlyBird, {
      enabled: false,
      id: userId,
      quota: 100,
    });
    expect(customMax.earlyBird).toBe(false);
    expect(customMax.earlyBirdQuota).toBe(100);
    expect(customMax.earlyBirdUsed).toBe(3);

    const audits = await t.run(async (ctx) => {
      const rows = [];
      for await (const row of ctx.db
        .query("adminAuditLogs")
        .withIndex("by_action", (q) =>
          q.eq("action", "SITTER_EARLY_BIRD_UPDATED"),
        )) {
        rows.push(row);
      }
      return rows;
    });

    expect(audits).toHaveLength(4);
    expect(audits[0]).toMatchObject({
      action: "SITTER_EARLY_BIRD_UPDATED",
      actor: username,
      detail: "调整早鸟 0 佣金资格",
      resourceId: userId,
      resourceType: "user",
    });

    await t.run(async (ctx) => {
      await ctx.db.delete("users", userId);
    });

    await expectConvexError(
      asAdmin.mutation(api.users.admin.updateEarlyBird, {
        enabled: true,
        id: userId,
        quota: 15,
      }),
      {
        code: "NOT_FOUND",
        message: "用户不存在",
      },
    );
  });

  test("updates user primaryRole and isSitter with validation and audit trail", async () => {
    const t = createTestConvex();
    const { asAdmin, username } = await signUpTestAdmin(t);
    const userId = await seedUser(t, { name: "角色测试用户" });

    await expectConvexError(
      t.mutation(api.users.admin.updateRole, {
        id: userId,
        isSitter: true,
        primaryRole: "SITTER",
      }),
      {
        code: "UNAUTHORIZED",
        message: "请先登录管理后台",
      },
    );

    await expectConvexError(
      asAdmin.mutation(api.users.admin.updateRole, {
        id: userId,
        isSitter: false,
        primaryRole: "SITTER",
      }),
      {
        code: "VALIDATION_ERROR",
        message: "需先开通宠护师身份，才能将默认端设为宠护师端",
      },
    );

    const promoted = await asAdmin.mutation(api.users.admin.updateRole, {
      id: userId,
      isSitter: true,
      primaryRole: "SITTER",
    });
    expect(promoted.isSitter).toBe(true);
    expect(promoted.primaryRole).toBe("SITTER");
    expect(promoted.sitterRegisteredAt).toBeTypeOf("number");

    const switchedBack = await asAdmin.mutation(api.users.admin.updateRole, {
      id: userId,
      isSitter: false,
      primaryRole: "OWNER",
    });
    expect(switchedBack.isSitter).toBe(false);
    expect(switchedBack.primaryRole).toBe("OWNER");

    const audits = await t.run(async (ctx) => {
      const rows = [];
      for await (const row of ctx.db
        .query("adminAuditLogs")
        .withIndex("by_action", (q) => q.eq("action", "USER_ROLE_UPDATED"))) {
        rows.push(row);
      }
      return rows;
    });

    expect(audits).toHaveLength(2);
    expect(audits[0]).toMatchObject({
      action: "USER_ROLE_UPDATED",
      actor: username,
      resourceId: userId,
      resourceType: "user",
    });
  });
});
