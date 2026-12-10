import type { ReactNode } from "react";

import AdminShell from "@/components/admin-shell";

type ConsoleLayoutProps = {
  children: ReactNode;
};

const ConsoleLayout = ({ children }: ConsoleLayoutProps) => {
  return <AdminShell>{children}</AdminShell>;
};

export default ConsoleLayout;
