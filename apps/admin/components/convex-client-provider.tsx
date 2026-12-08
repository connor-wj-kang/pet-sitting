"use client";

import type { ReactNode } from "react";

import { ConvexProvider, ConvexReactClient } from "convex/react";
import { useMemo } from "react";

import { createMockConvexClient } from "@/lib/convex-mock";
import { createDefaultMockConvexClient } from "@/lib/convex-mock-fixtures";
import { publicEnv } from "@/lib/env";

type ConvexClientProviderProps = {
  children: ReactNode;
  client?: ConvexReactClient;
  mock?: boolean;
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
  mock,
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

  return <ConvexProvider client={resolvedClient}>{children}</ConvexProvider>;
};

export default ConvexClientProvider;
