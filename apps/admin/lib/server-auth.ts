import { setupConvexAuthServer } from "@convex-dev/auth/ssr";
import { api } from "@pet-sitting/backend/api-spec";

import { isSecureCookieEnv, publicEnv } from "@/lib/env";

type ServerAuthHandlers = ReturnType<typeof setupConvexAuthServer>;

let cachedServerAuth: null | ServerAuthHandlers = null;

const createUnconfiguredHandler = () => {
  return async (): Promise<Response> => {
    return Response.json(
      { error: "NEXT_PUBLIC_CONVEX_URL is not configured." },
      { status: 503 },
    );
  };
};

export const getServerAuth = (): ServerAuthHandlers => {
  if (cachedServerAuth) {
    return cachedServerAuth;
  }

  if (publicEnv.convexMockMode || !publicEnv.convexUrl) {
    const unavailable = createUnconfiguredHandler();

    return {
      convexProxyHandler: unavailable,
      refreshHandler: unavailable,
      signOutHandler: unavailable,
    };
  }

  cachedServerAuth = setupConvexAuthServer({
    convexUrl: publicEnv.convexUrl,
    cookieOptions: {
      secure: isSecureCookieEnv(publicEnv.convexUrl, process.env.NODE_ENV),
    },
    refreshSession: api.auth.refreshSession,
    signIn: [
      api.auth.signInWithUsernamePassword,
      api.auth.signUpWithUsernamePassword,
    ],
    signOut: api.auth.signOut,
  });

  return cachedServerAuth;
};
