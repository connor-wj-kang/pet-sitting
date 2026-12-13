"use client";

import type { ReactNode } from "react";

import { useAuthActions, useAuthToken } from "@convex-dev/auth/react";
import { createContext, useContext, useMemo } from "react";

type AdminAuthContextValue = {
  hasAuthToken: boolean;
  isMockMode: boolean;
  signOut: () => Promise<void>;
};

const defaultAdminAuthValue: AdminAuthContextValue = {
  hasAuthToken: false,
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
      hasAuthToken: false,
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
  const authToken = useAuthToken();

  const value = useMemo<AdminAuthContextValue>(() => {
    return {
      hasAuthToken: authToken !== null,
      isMockMode: false,
      signOut: async () => {
        await signOut();
      },
    };
  }, [authToken, signOut]);

  return (
    <AdminAuthContext.Provider value={value}>
      {children}
    </AdminAuthContext.Provider>
  );
};

export const useAdminAuth = (): AdminAuthContextValue => {
  return useContext(AdminAuthContext);
};
