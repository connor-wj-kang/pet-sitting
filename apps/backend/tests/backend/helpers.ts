import { ConvexTestingHelper } from "convex-helpers/testing";

import { getLocalTestBackendUrl } from "./urlGuard";

export const createBackendTestHelper = (): ConvexTestingHelper => {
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
