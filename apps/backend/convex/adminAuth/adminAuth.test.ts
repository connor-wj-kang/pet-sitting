import { sessionIdentity } from "@convex-dev/auth/test";
import { describe, expect, test } from "vitest";

import { api } from "../_generated/api";
import {
  createTestConvex,
  expectConvexError,
  signUpTestAdmin,
} from "../test.setup";

describe("adminAuth", () => {
  test("bootstraps the first super admin and blocks subsequent public signups", async () => {
    const t = createTestConvex();

    expect(await t.query(api.adminAuth.public.bootstrapStatus, {})).toEqual({
      needsSetup: true,
    });
    expect(await t.query(api.adminAuth.admin.me, {})).toBeNull();

    const { asAdmin, username } = await signUpTestAdmin(t, {
      username: "root_admin",
    });

    expect(await t.query(api.adminAuth.public.bootstrapStatus, {})).toEqual({
      needsSetup: false,
    });

    const profile = await asAdmin.query(api.adminAuth.admin.me, {});
    expect(profile).toMatchObject({
      displayName: "超级管理员",
      role: "SUPER_ADMIN",
      status: "ACTIVE",
      username,
    });
    expect(typeof profile?.lastSignInAt).toBe("number");

    await expectConvexError(
      t.mutation(api.auth.signUpWithUsernamePassword, {
        password: "AnotherStrongPassword!2026",
        username: "second_admin",
      }),
      {
        code: "FORBIDDEN",
        message: "管理员公开注册已关闭，请联系超级管理员创建账号",
      },
    );
  });

  test("allows SUPER_ADMIN to create operators, enforces validation, and blocks OPERATOR from privileged actions", async () => {
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t, { username: "superadmin" });

    await expectConvexError(t.query(api.adminAuth.admin.listAccounts, {}), {
      code: "UNAUTHORIZED",
      message: "请先登录管理后台",
    });
    await expectConvexError(
      t.mutation(api.adminAuth.admin.createOperator, {
        displayName: "无权创建",
        password: "OperatorPass!2026",
        role: "OPERATOR",
        username: "unauth_op",
      }),
      {
        code: "UNAUTHORIZED",
        message: "请先登录管理后台",
      },
    );

    await expectConvexError(
      asAdmin.mutation(api.adminAuth.admin.createOperator, {
        displayName: "   ",
        password: "OperatorPass!2026",
        role: "OPERATOR",
        username: "op_blank",
      }),
      {
        code: "VALIDATION_ERROR",
        message: "请填写显示名称（40字以内）",
      },
    );

    await expectConvexError(
      asAdmin.mutation(api.adminAuth.admin.createOperator, {
        displayName: "管".repeat(41),
        password: "OperatorPass!2026",
        role: "OPERATOR",
        username: "op_long",
      }),
      {
        code: "VALIDATION_ERROR",
        message: "请填写显示名称（40字以内）",
      },
    );

    await expectConvexError(
      asAdmin.mutation(api.adminAuth.admin.createOperator, {
        displayName: "重复账号",
        password: "OperatorPass!2026",
        role: "OPERATOR",
        username: "superadmin",
      }),
      {
        code: "VALIDATION_ERROR",
      },
    );

    await expectConvexError(
      asAdmin.mutation(api.adminAuth.admin.createOperator, {
        displayName: "短密码运营",
        password: "short",
        role: "OPERATOR",
        username: "op_short_pw",
      }),
      {
        code: "VALIDATION_ERROR",
      },
    );

    const createdOperator = await asAdmin.mutation(
      api.adminAuth.admin.createOperator,
      {
        displayName: "  运营专员甲  ",
        password: "OperatorPass!2026",
        role: "OPERATOR",
        username: "ops_alice",
      },
    );

    expect(createdOperator).toMatchObject({
      displayName: "运营专员甲",
      lastSignInAt: null,
      role: "OPERATOR",
      status: "ACTIVE",
      username: "ops_alice",
    });

    const signInResult = await t.mutation(api.auth.signInWithUsernamePassword, {
      password: "OperatorPass!2026",
      username: "ops_alice",
    });
    expect(signInResult.status).toBe("complete");

    if (signInResult.status !== "complete") {
      expect.unreachable("Expected operator sign-in to succeed");
    }

    const asOperator = t.withIdentity(sessionIdentity(signInResult.tokens));
    const operatorProfile = await asOperator.query(api.adminAuth.admin.me, {});
    expect(operatorProfile).toMatchObject({
      displayName: "运营专员甲",
      id: createdOperator.id,
      role: "OPERATOR",
      status: "ACTIVE",
      username: "ops_alice",
    });
    expect(operatorProfile?.lastSignInAt).not.toBeNull();

    await expectConvexError(
      asOperator.query(api.adminAuth.admin.listAccounts, {}),
      {
        code: "FORBIDDEN",
        message: "需要超级管理员权限",
      },
    );

    const accounts = await asAdmin.query(api.adminAuth.admin.listAccounts, {});
    expect(accounts).toHaveLength(2);
    expect(accounts.map((account) => account.username).sort()).toEqual([
      "ops_alice",
      "superadmin",
    ]);

    const createdAudits = await t.run(async (ctx) => {
      return await ctx.db
        .query("adminAuditLogs")
        .withIndex("by_action", (q) => q.eq("action", "ADMIN_ACCOUNT_CREATED"))
        .take(10);
    });
    expect(createdAudits).toHaveLength(1);
    expect(createdAudits[0]).toMatchObject({
      action: "ADMIN_ACCOUNT_CREATED",
      actor: "superadmin",
      detail: "创建管理员账号 ops_alice（OPERATOR）",
      resourceId: createdOperator.id,
      resourceType: "admin_account",
    });

    await expectConvexError(
      asOperator.mutation(api.adminAuth.admin.createOperator, {
        displayName: "越权运营",
        password: "OperatorPass!2026",
        role: "OPERATOR",
        username: "ops_bob",
      }),
      {
        code: "FORBIDDEN",
        message: "需要超级管理员权限",
      },
    );

    await expectConvexError(
      asOperator.mutation(api.adminAuth.admin.updateAccountStatus, {
        id: createdOperator.id,
        status: "DISABLED",
      }),
      {
        code: "FORBIDDEN",
        message: "需要超级管理员权限",
      },
    );
  });

  test("prevents self-disable, revokes sessions on disable, blocks disabled sign-in, and supports re-enabling", async () => {
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t, { username: "superadmin" });
    const superProfile = await asAdmin.query(api.adminAuth.admin.me, {});

    if (!superProfile) {
      expect.unreachable("Expected super admin profile");
    }

    await expectConvexError(
      asAdmin.mutation(api.adminAuth.admin.updateAccountStatus, {
        id: superProfile.id,
        status: "DISABLED",
      }),
      {
        code: "CONFLICT",
        message: "不能停用当前登录的管理员账号",
      },
    );

    const operator = await asAdmin.mutation(
      api.adminAuth.admin.createOperator,
      {
        displayName: "运营专员乙",
        password: "OperatorPass!2026",
        role: "OPERATOR",
        username: "ops_beta",
      },
    );

    const signInResult = await t.mutation(api.auth.signInWithUsernamePassword, {
      password: "OperatorPass!2026",
      username: "ops_beta",
    });

    if (signInResult.status !== "complete") {
      expect.unreachable("Expected operator sign-in to succeed");
    }

    const asOperator = t.withIdentity(sessionIdentity(signInResult.tokens));
    expect((await asOperator.query(api.adminAuth.admin.me, {}))?.username).toBe(
      "ops_beta",
    );
    expect(
      await asAdmin.query(api.adminAuth.admin.listAccounts, {}),
    ).toHaveLength(2);

    const disabled = await asAdmin.mutation(
      api.adminAuth.admin.updateAccountStatus,
      {
        id: operator.id,
        status: "DISABLED",
      },
    );
    expect(disabled.status).toBe("DISABLED");

    const disabledNoop = await asAdmin.mutation(
      api.adminAuth.admin.updateAccountStatus,
      {
        id: operator.id,
        status: "DISABLED",
      },
    );
    expect(disabledNoop.status).toBe("DISABLED");

    await expectConvexError(
      asOperator.query(api.adminAuth.admin.listAccounts, {}),
      {
        code: "UNAUTHORIZED",
        message: "请先登录管理后台",
      },
    );

    await expectConvexError(
      t.mutation(api.auth.signInWithUsernamePassword, {
        password: "OperatorPass!2026",
        username: "ops_beta",
      }),
      {
        code: "FORBIDDEN",
        message: "管理员账号已被停用，无法登录",
      },
    );

    const reEnabled = await asAdmin.mutation(
      api.adminAuth.admin.updateAccountStatus,
      {
        id: operator.id,
        status: "ACTIVE",
      },
    );
    expect(reEnabled.status).toBe("ACTIVE");

    const secondSignIn = await t.mutation(api.auth.signInWithUsernamePassword, {
      password: "OperatorPass!2026",
      username: "ops_beta",
    });
    expect(secondSignIn.status).toBe("complete");

    if (secondSignIn.status !== "complete") {
      expect.unreachable("Expected re-enabled operator to sign in");
    }

    const asReEnabledOperator = t.withIdentity(
      sessionIdentity(secondSignIn.tokens),
    );

    await t.run(async (ctx) => {
      await ctx.db.patch("adminAccounts", operator.id, {
        status: "DISABLED",
      });
    });

    await expectConvexError(
      asReEnabledOperator.query(api.adminAuth.admin.listAccounts, {}),
      {
        code: "FORBIDDEN",
        message: "管理员账号已停用，无权访问",
      },
    );

    const deletedId = await t.run(async (ctx) => {
      const tempId = await ctx.db.insert("adminAccounts", {
        displayName: "临时账号",
        lastSignInAt: null,
        role: "OPERATOR",
        status: "ACTIVE",
        updatedAt: Date.now(),
      });
      await ctx.db.delete("adminAccounts", tempId);
      return tempId;
    });

    await expectConvexError(
      asAdmin.mutation(api.adminAuth.admin.updateAccountStatus, {
        id: deletedId,
        status: "DISABLED",
      }),
      {
        code: "NOT_FOUND",
        message: "管理员账号不存在",
      },
    );

    await t.run(async (ctx) => {
      await ctx.db.delete("adminAccounts", operator.id);
    });

    expect(
      await asReEnabledOperator.query(api.adminAuth.admin.me, {}),
    ).toBeNull();
  });

  test("caches username on adminAccounts during createOperator and onSignIn while falling back cleanly when absent", async () => {
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t, {
      password: "Str0ng!AdminPass2026",
      username: "cached_root",
    });

    const initialAccount = await t.run(async (ctx) => {
      return await ctx.db.query("adminAccounts").first();
    });
    expect(initialAccount?.username).toBeUndefined();

    const signInResult = await t.mutation(api.auth.signInWithUsernamePassword, {
      password: "Str0ng!AdminPass2026",
      username: "cached_root",
    });
    expect(signInResult.status).toBe("complete");

    const backfilledAccount = await t.run(async (ctx) => {
      return await ctx.db.query("adminAccounts").first();
    });
    expect(backfilledAccount?.username).toBe("cached_root");

    const operator = await asAdmin.mutation(
      api.adminAuth.admin.createOperator,
      {
        displayName: "缓存测试运营",
        password: "OperatorPass!2026",
        role: "OPERATOR",
        username: "cached_op",
      },
    );

    const operatorDoc = await t.run(async (ctx) => {
      return await ctx.db.get("adminAccounts", operator.id);
    });
    expect(operatorDoc?.username).toBe("cached_op");

    await t.run(async (ctx) => {
      await ctx.db.patch("adminAccounts", operator.id, { username: undefined });
    });

    const updated = await asAdmin.mutation(
      api.adminAuth.admin.updateAccountStatus,
      {
        id: operator.id,
        status: "DISABLED",
      },
    );
    expect(updated.username).toBe("cached_op");
  });

  test("trims leading and trailing whitespace in username consistently during createOperator", async () => {
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t, { username: "superadmin" });

    const created = await asAdmin.mutation(api.adminAuth.admin.createOperator, {
      displayName: "  空格测试运营  ",
      password: "OperatorPass!2026",
      role: "OPERATOR",
      username: "  ops_trimmed  ",
    });

    expect(created).toMatchObject({
      displayName: "空格测试运营",
      role: "OPERATOR",
      status: "ACTIVE",
      username: "ops_trimmed",
    });

    const storedDoc = await t.run(async (ctx) => {
      return await ctx.db.get("adminAccounts", created.id);
    });
    expect(storedDoc?.username).toBe("ops_trimmed");

    const signInResult = await t.mutation(api.auth.signInWithUsernamePassword, {
      password: "OperatorPass!2026",
      username: "ops_trimmed",
    });
    expect(signInResult.status).toBe("complete");

    if (signInResult.status !== "complete") {
      expect.unreachable("Expected trimmed operator to sign in");
    }

    const asTrimmed = t.withIdentity(sessionIdentity(signInResult.tokens));
    const profile = await asTrimmed.query(api.adminAuth.admin.me, {});
    expect(profile?.username).toBe("ops_trimmed");
  });
});
