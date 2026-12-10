"use client";

import type { ReactNode } from "react";

import { useAuthActions } from "@convex-dev/auth/react";
import { createContext, useContext, useMemo } from "react";

type AdminAuthContextValue = {
  isMockMode: boolean;
  signOut: () => Promise<void>;
};

const defaultAdminAuthValue: AdminAuthContextValue = {
  isMockMode: true,
  signOut: async () => undefined,
};

const AdminAuthContext = createContext<AdminAuthContextValue>(
  defaultAdminAuthValue,
);

export const MockAdminAuthProvider = ({
  children,
  onSignOut,
}: {
  children: ReactNode;
  onSignOut?: () => Promise<void>;
}) => {
  const value = useMemo<AdminAuthContextValue>(() => {
    return {
      isMockMode: true,
      signOut: onSignOut ?? (async () => undefined),
    };
  }, [onSignOut]);

  return (
    <AdminAuthContext.Provider value={value}>
      {children}
    </AdminAuthContext.Provider>
  );
};

export const LiveAdminAuthBridge = ({ children }: { children: ReactNode }) => {
  const { signOut } = useAuthActions();

  const value = useMemo<AdminAuthContextValue>(() => {
    return {
      isMockMode: false,
      signOut: async () => {
        await signOut();
      },
    };
  }, [signOut]);

  return (
    <AdminAuthContext.Provider value={value}>
      {children}
    </AdminAuthContext.Provider>
  );
};

export const useAdminAuth = (): AdminAuthContextValue => {
  return useContext(AdminAuthContext);
};
