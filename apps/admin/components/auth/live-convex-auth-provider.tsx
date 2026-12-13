"use client";

import type { ReactNode } from "react";

import { ConvexAuthProvider } from "@convex-dev/auth/react";
import { api } from "@pet-sitting/backend/api-spec";
import { ConvexReactClient } from "convex/react";
import { useMemo } from "react";

import { LiveAdminAuthBridge } from "@/components/auth/admin-auth-context";
import { publicEnv } from "@/lib/env";

type LiveConvexAuthProviderProps = {
  children: ReactNode;
  client?: ConvexReactClient;
  url?: string;
};

let cachedDefaultClient: ConvexReactClient | null = null;
let cachedDefaultUrl: string | undefined;

const getDefaultLiveClient = (convexUrl: string): ConvexReactClient => {
  if (cachedDefaultClient && cachedDefaultUrl === convexUrl) {
    return cachedDefaultClient;
  }

  cachedDefaultClient = new ConvexReactClient(convexUrl);
  cachedDefaultUrl = convexUrl;

  return cachedDefaultClient;
};

const CONVEX_AUTH_API = {
  isAuthenticated: api.auth.isAuthenticated,
  refreshSession: api.auth.refreshSession,
  signOut: api.auth.signOut,
};

const LiveConvexAuthProvider = ({
  children,
  client,
  url,
}: LiveConvexAuthProviderProps) => {
  const resolvedClient = useMemo(() => {
    if (client) {
      return client;
    }

    const targetUrl = url ?? publicEnv.convexUrl;

    if (!targetUrl) {
      throw new Error(
        "NEXT_PUBLIC_CONVEX_URL must be configured to use LiveConvexAuthProvider.",
      );
    }

    return getDefaultLiveClient(targetUrl);
  }, [client, url]);

  return (
    <ConvexAuthProvider
      ambientSignIns={[]}
      api={CONVEX_AUTH_API}
      client={resolvedClient}
    >
      <LiveAdminAuthBridge>{children}</LiveAdminAuthBridge>
    </ConvexAuthProvider>
  );
};

export default LiveConvexAuthProvider;
