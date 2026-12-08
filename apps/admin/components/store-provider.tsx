"use client";

import type { ReactNode } from "react";

import { createContext, useContext, useState } from "react";
import { useStore } from "zustand";

import type { AppState, AppStore, AppStoreApi } from "@/stores/app-store";

import { createAppStore } from "@/stores/app-store";

type StoreProviderProps = {
  children: ReactNode;
  initialState?: Partial<AppState>;
};

const AppStoreContext = createContext<AppStoreApi | undefined>(undefined);

export const StoreProvider = ({
  children,
  initialState,
}: StoreProviderProps) => {
  const [store] = useState(() => createAppStore(initialState));

  return <AppStoreContext value={store}>{children}</AppStoreContext>;
};

export const useAppStore = <T,>(selector: (store: AppStore) => T): T => {
  const appStoreContext = useContext(AppStoreContext);

  if (!appStoreContext) {
    throw new Error("useAppStore must be used within StoreProvider");
  }

  return useStore(appStoreContext, selector);
};
