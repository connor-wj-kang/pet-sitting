import type { ReactNode } from "react";

import { LiveAdminAuthBridge } from "@/components/auth/admin-auth-context";
import { getConvexAuthNextjs } from "@/lib/convex-auth";

type LiveConvexAuthServerProviderProps = {
  children: ReactNode;
};

const LiveConvexAuthServerProvider = async ({
  children,
}: LiveConvexAuthServerProviderProps) => {
  const { ConvexAuthNextjsServerProvider } = getConvexAuthNextjs();

  return (
    <ConvexAuthNextjsServerProvider>
      <LiveAdminAuthBridge>{children}</LiveAdminAuthBridge>
    </ConvexAuthNextjsServerProvider>
  );
};

export default LiveConvexAuthServerProvider;
