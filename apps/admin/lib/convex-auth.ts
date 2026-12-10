import { setupConvexAuthNextjs } from "@convex-dev/auth/ssr/nextjs";
import { api } from "@pet-sitting/backend/api-spec";

import { isSecureCookieEnv, publicEnv } from "@/lib/env";

type ConvexAuthNextjsHelpers = ReturnType<typeof setupConvexAuthNextjs>;

let cachedHelpers: ConvexAuthNextjsHelpers | null = null;

export const isLiveAuthEnabled = (): boolean => {
  return !publicEnv.convexMockMode && Boolean(publicEnv.convexUrl);
};

export const getConvexAuthNextjs = (): ConvexAuthNextjsHelpers => {
  if (cachedHelpers) {
    return cachedHelpers;
  }

  if (!publicEnv.convexUrl) {
    throw new Error(
      "NEXT_PUBLIC_CONVEX_URL must be configured to use ConvexAuthNextjs.",
    );
  }

  cachedHelpers = setupConvexAuthNextjs({
    convexUrl: publicEnv.convexUrl,
    cookieOptions: {
      secure: isSecureCookieEnv(publicEnv.convexUrl, process.env.NODE_ENV),
    },
    isAuthenticated: api.auth.isAuthenticated,
    refreshSession: api.auth.refreshSession,
  });

  return cachedHelpers;
};
