/// <reference types="vite/client" />

import aggregateTest from "@convex-dev/aggregate/test";
import authPasswordTest from "@convex-dev/auth/components/password/test";
import authUsernameTest from "@convex-dev/auth/components/username/test";
import authTest, { sessionIdentity } from "@convex-dev/auth/test";
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";

import { api } from "./_generated/api";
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
