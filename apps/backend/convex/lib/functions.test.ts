import { sessionIdentity } from "@convex-dev/auth/test";
import { ConvexError, v } from "convex/values";
import { describe, expect, test } from "vitest";

import type { ActionCtx, MutationCtx, QueryCtx } from "../_generated/server";

import { api } from "../_generated/api";
import { createTestConvex, signUpTestAdmin } from "../test.setup";
import {
  adminAction,
  adminMutation,
  adminQuery,
  superAdminMutation,
  superAdminQuery,
} from "./functions";
import { leadsAggregate } from "./triggers";

type RegisteredHandler<Ctx, Args, Ret> = {
  _handler: (ctx: Ctx, args: Args) => Promise<Ret>;
};

const invokeRegistered = async <Ctx, Args, Ret>(
  registered: object,
  ctx: Ctx,
  args: Args,
): Promise<Ret> => {
  const { _handler } = registered as RegisteredHandler<Ctx, Args, Ret>;

  return await _handler(ctx, args);
};

const expectConvexErrorCode = async (
  promise: Promise<unknown>,
  code: string,
): Promise<void> => {
  try {
    await promise;
    expect.unreachable("Expected ConvexError to be thrown");
  } catch (error) {
    expect(error).toBeInstanceOf(ConvexError);
    expect((error as ConvexError<{ code: string }>).data.code).toBe(code);
  }
};

const sampleAdminAction = adminAction({
  args: { label: v.string() },
  handler: async (ctx, args) => `${ctx.admin.actor}:${args.label}`,
  returns: v.string(),
});

const sampleAdminQuery = adminQuery({
  args: {},
  handler: async (ctx) => ctx.admin.actor,
  returns: v.string(),
});

const sampleAdminMutation = adminMutation({
  args: { name: v.string() },
  handler: async (ctx, args) => {
    await ctx.db.insert("leads", {
      adminNote: "",
      community: "燕园社区",
      contactedAt: null,
      name: args.name,
      note: "",
      phone: "13800138000",
      role: "owner",
      source: "test",
      status: "NEW",
      updatedAt: Date.now(),
    });

    return ctx.admin.actor;
  },
  returns: v.string(),
});

const sampleSuperAdminQuery = superAdminQuery({
  args: {},
  handler: async (ctx) => ctx.admin.actor,
  returns: v.string(),
});

const sampleSuperAdminMutation = superAdminMutation({
  args: { name: v.string() },
  handler: async (ctx, args) => {
    await ctx.db.insert("leads", {
      adminNote: "",
      community: "万柳书院",
      contactedAt: null,
      name: args.name,
      note: "",
      phone: "13900139000",
      role: "student",
      source: "test",
      status: "NEW",
      updatedAt: Date.now(),
    });

    return ctx.admin.actor;
  },
  returns: v.string(),
});

describe("lib/functions custom admin builders", () => {
  test("injects ctx.admin, enforces roles, and composes triggers.wrapDB", async () => {
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t, { username: "root_admin" });

    await asAdmin.mutation(api.adminAuth.admin.createOperator, {
      displayName: "运营专员",
      password: "OperatorPass!2026",
      role: "OPERATOR",
      username: "ops_user",
    });

    const signInResult = await t.mutation(api.auth.signInWithUsernamePassword, {
      password: "OperatorPass!2026",
      username: "ops_user",
    });

    if (signInResult.status !== "complete") {
      expect.unreachable("Expected operator sign-in to succeed");
    }

    const asOperator = t.withIdentity(sessionIdentity(signInResult.tokens));
    const actionCtxFor = (client: Pick<typeof t, "query">): ActionCtx =>
      ({
        runQuery: client.query.bind(client) as ActionCtx["runQuery"],
      }) as ActionCtx;

    await expectConvexErrorCode(
      invokeRegistered<ActionCtx, { label: string }, string>(
        sampleAdminAction,
        actionCtxFor(t),
        { label: "anon" },
      ),
      "UNAUTHORIZED",
    );

    expect(
      await invokeRegistered<ActionCtx, { label: string }, string>(
        sampleAdminAction,
        actionCtxFor(asOperator),
        { label: "sync" },
      ),
    ).toBe("ops_user:sync");

    expect(
      await invokeRegistered<ActionCtx, { label: string }, string>(
        sampleAdminAction,
        actionCtxFor(asAdmin),
        { label: "sync" },
      ),
    ).toBe("root_admin:sync");

    await t.run(async (ctx) => {
      await expectConvexErrorCode(
        invokeRegistered<QueryCtx, Record<string, never>, string>(
          sampleAdminQuery,
          ctx,
          {},
        ),
        "UNAUTHORIZED",
      );
      await expectConvexErrorCode(
        invokeRegistered<MutationCtx, { name: string }, string>(
          sampleAdminMutation,
          ctx,
          { name: "未登录" },
        ),
        "UNAUTHORIZED",
      );
    });

    await asOperator.run(async (ctx) => {
      expect(
        await invokeRegistered<QueryCtx, Record<string, never>, string>(
          sampleAdminQuery,
          ctx,
          {},
        ),
      ).toBe("ops_user");

      expect(
        await invokeRegistered<MutationCtx, { name: string }, string>(
          sampleAdminMutation,
          ctx,
          { name: "运营线索" },
        ),
      ).toBe("ops_user");

      expect(await leadsAggregate.count(ctx, { namespace: "NEW:owner" })).toBe(
        1,
      );

      await expectConvexErrorCode(
        invokeRegistered<QueryCtx, Record<string, never>, string>(
          sampleSuperAdminQuery,
          ctx,
          {},
        ),
        "FORBIDDEN",
      );

      await expectConvexErrorCode(
        invokeRegistered<MutationCtx, { name: string }, string>(
          sampleSuperAdminMutation,
          ctx,
          { name: "越权线索" },
        ),
        "FORBIDDEN",
      );
    });

    await asAdmin.run(async (ctx) => {
      expect(
        await invokeRegistered<QueryCtx, Record<string, never>, string>(
          sampleSuperAdminQuery,
          ctx,
          {},
        ),
      ).toBe("root_admin");

      expect(
        await invokeRegistered<MutationCtx, { name: string }, string>(
          sampleSuperAdminMutation,
          ctx,
          { name: "超管线索" },
        ),
      ).toBe("root_admin");

      expect(
        await leadsAggregate.count(ctx, { namespace: "NEW:student" }),
      ).toBe(1);
    });
  });
});
