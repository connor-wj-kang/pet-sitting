import type { ReactNode } from "react";

import AdminShell from "@/components/admin-shell";
import AdminAuthGuard from "@/components/auth/admin-auth-guard";

type ConsoleLayoutProps = {
  children: ReactNode;
};

const ConsoleLayout = ({ children }: ConsoleLayoutProps) => {
  return (
    <AdminAuthGuard>
      <AdminShell>{children}</AdminShell>
    </AdminAuthGuard>
  );
};

export default ConsoleLayout;
