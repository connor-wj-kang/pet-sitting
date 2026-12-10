"use client";

import type { ReactNode } from "react";

import { ConvexProviderWithAuth, ConvexReactClient } from "convex/react";
import { useCallback, useMemo } from "react";

import { MockAdminAuthProvider } from "@/components/auth/admin-auth-context";
import { createMockConvexClient } from "@/lib/convex-mock";
import { createDefaultMockConvexClient } from "@/lib/convex-mock-fixtures";
import { publicEnv } from "@/lib/env";

type ConvexClientProviderProps = {
  children: ReactNode;
  client?: ConvexReactClient;
  isAuthenticated?: boolean;
  mock?: boolean;
  onSignOut?: () => Promise<void>;
  url?: string;
};

const createDefaultClient = (): ConvexReactClient => {
  if (publicEnv.convexMockMode) {
    return createDefaultMockConvexClient();
  }

  if (publicEnv.convexUrl) {
    return new ConvexReactClient(publicEnv.convexUrl);
  }

  return createMockConvexClient({ strict: false });
};

const defaultClient = createDefaultClient();

const ConvexClientProvider = ({
  children,
  client,
  isAuthenticated = true,
  mock,
  onSignOut,
  url,
}: ConvexClientProviderProps) => {
  const resolvedClient = useMemo(() => {
    if (client) {
      return client;
    }

    if (mock) {
      return createDefaultMockConvexClient();
    }

    if (url) {
      return new ConvexReactClient(url);
    }

    return defaultClient;
  }, [client, mock, url]);

  const useMockAuth = useCallback(() => {
    return {
      fetchAccessToken: async () =>
        isAuthenticated ? "mock-access-token" : null,
      isAuthenticated,
      isLoading: false,
    };
  }, [isAuthenticated]);

  return (
    <MockAdminAuthProvider onSignOut={onSignOut}>
      <ConvexProviderWithAuth client={resolvedClient} useAuth={useMockAuth}>
        {children}
      </ConvexProviderWithAuth>
    </MockAdminAuthProvider>
  );
};

export default ConvexClientProvider;
