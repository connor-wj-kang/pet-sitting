import { ConvexTestingHelper } from "convex-helpers/testing";
import { ConvexHttpClient } from "convex/browser";
import { afterEach, beforeEach } from "vitest";

import { api } from "@/convex/_generated/api";

import { getLocalTestBackendUrl } from "./urlGuard";

const createBackendTestHelper = (): ConvexTestingHelper => {
  const adminKey = process.env.CONVEX_SELF_HOSTED_ADMIN_KEY;
  const backendUrl = getLocalTestBackendUrl();
  const helper = new ConvexTestingHelper({
    ...(adminKey ? { adminKey } : {}),
    backendUrl,
  });

  const originalWithIdentity = helper.withIdentity.bind(helper);
  helper.withIdentity = (identity) => {
    if (!adminKey) {
      throw new Error(
        "CONVEX_SELF_HOSTED_ADMIN_KEY is required when calling withIdentity() against the local test backend.",
      );
    }
    return originalWithIdentity(identity);
  };

  return helper;
};

export const useBackendTestHelper = (): (() => ConvexTestingHelper) => {
  let helper: ConvexTestingHelper | undefined;

  beforeEach(async () => {
    helper = createBackendTestHelper();
    await helper.mutation(api.testingFunctions.clearAll, {});
  });

  afterEach(async () => {
    const current = helper;
    helper = undefined;
    if (!current) {
      return;
    }
    try {
      await current.mutation(api.testingFunctions.clearAll, {});
    } finally {
      await current.close();
    }
  });

  return () => {
    if (!helper) {
      throw new Error(
        "Backend test helper is only available inside an active test.",
      );
    }
    return helper;
  };
};

export const createAuthenticatedAdminClient = async (
  credentials: {
    password?: string;
    username?: string;
  } = {},
): Promise<ConvexHttpClient> => {
  const client = new ConvexHttpClient(getLocalTestBackendUrl(), {
    skipConvexDeploymentUrlCheck: true,
  });
  const result = await client.mutation(api.auth.signUpWithUsernamePassword, {
    password: credentials.password ?? "Str0ng!AdminPass2026",
    username: credentials.username ?? "admin",
  });

  if (result.status !== "complete") {
    throw new Error(
      `Failed to sign up admin for backend integration test: ${JSON.stringify(result.userError)}`,
    );
  }

  client.setAuth(result.tokens.accessToken);

  return client;
};
