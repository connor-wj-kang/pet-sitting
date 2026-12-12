/// <reference types="vite/client" />

import aggregateTest from "@convex-dev/aggregate/test";
import authPasswordTest from "@convex-dev/auth/components/password/test";
import authUsernameTest from "@convex-dev/auth/components/username/test";
import authTest, { sessionIdentity } from "@convex-dev/auth/test";
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import shardedCounterTest from "@convex-dev/sharded-counter/test";
import workpoolTest from "@convex-dev/workpool/test";
import { convexTest } from "convex-test";

import type { Doc, Id } from "./_generated/dataModel";

import { api } from "./_generated/api";
import {
  generateSessionToken,
  hashSessionToken,
  SESSION_TTL_MS,
} from "./lib/session";
import schema from "./schema";

const modules = import.meta.glob([
  "./**/*.{js,ts}",
  "!./**/*.test.{js,ts}",
  "!./**/*.d.ts",
  "!./test.setup.ts",
]);

export const createTestConvex = () => {
  const t = convexTest(schema, modules);

  aggregateTest.register(t);
  rateLimiterTest.register(t);
  shardedCounterTest.register(t);
  workpoolTest.register(t, "aiWorkpool");
  workpoolTest.register(t, "notificationWorkpool");
  workpoolTest.register(t, "paymentWorkpool");
  authTest.registerCore(t);
  authPasswordTest.registerPassword(t);
  authUsernameTest.registerUsername(t);

  return t;
};

export type TestConvexInstance = ReturnType<typeof createTestConvex>;

export const signUpTestAdmin = async (
  t: TestConvexInstance,
  credentials: {
    password?: string;
    username?: string;
  } = {},
) => {
  const username = credentials.username ?? "admin";
  const password = credentials.password ?? "Str0ng!AdminPass2026";
  const result = await t.mutation(api.auth.signUpWithUsernamePassword, {
    password,
    username,
  });

  if (result.status !== "complete") {
    throw new Error(
      `Failed to sign up test admin: ${JSON.stringify(result.userError)}`,
    );
  }

  return {
    asAdmin: t.withIdentity(sessionIdentity(result.tokens)),
    tokens: result.tokens,
    username,
  };
};

type TestUserOverrides = Partial<Omit<Doc<"users">, "_creationTime" | "_id">>;

export const createTestUserSession = async (
  t: TestConvexInstance,
  options: {
    expiresAt?: number;
    now?: number;
    token?: string;
    user?: TestUserOverrides;
  } = {},
): Promise<{
  openId: string;
  token: string;
  userId: Id<"users">;
}> => {
  const now = options.now ?? Date.now();
  const token = options.token ?? generateSessionToken();
  const tokenHash = await hashSessionToken(token);
  const openId = options.user?.openId ?? `openid_test_${token.slice(0, 12)}`;
  const expiresAt = options.expiresAt ?? now + SESSION_TTL_MS;

  const userId = await t.run(async (ctx) => {
    const id = await ctx.db.insert("users", {
      acceptedCategories: ["FEEDING", "WALKING"],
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
      maxDogWeightKg: 15,
      name: "测试用户",
      openId,
      ownerVerified: false,
      phoneMask: "",
      rating: 0,
      school: "",
      serviceLatitude: null,
      serviceLongitude: null,
      serviceRadiusKm: 5,
      studentStatus: "UNVERIFIED",
      studentVerified: false,
      updatedAt: now,
      verificationExpiresAt: null,
      ...options.user,
    });

    await ctx.db.insert("userSessions", {
      expiresAt,
      tokenHash,
      userId: id,
    });

    return id;
  });

  return {
    openId,
    token,
    userId,
  };
};
