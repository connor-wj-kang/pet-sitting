import { devtools } from "zustand/middleware";
import { createStore } from "zustand/vanilla";

export type AppState = {
  isSidebarOpen: boolean;
};

export type AppStore = AppActions & AppState;

export type AppStoreApi = ReturnType<typeof createAppStore>;

type AppActions = {
  reset: () => void;
  setSidebarOpen: (isOpen: boolean) => void;
  toggleSidebar: () => void;
};

export const defaultAppState: AppState = {
  isSidebarOpen: true,
};

export const createAppStore = (initState?: Partial<AppState>) => {
  const initialState: AppState = {
    ...defaultAppState,
    ...initState,
  };

  return createStore<AppStore>()(
    devtools(
      (set) => ({
        ...initialState,
        reset: () => {
          set(initialState, undefined, "app/reset");
        },
        setSidebarOpen: (isOpen) => {
          set({ isSidebarOpen: isOpen }, undefined, "app/setSidebarOpen");
        },
        toggleSidebar: () => {
          set(
            (state) => ({ isSidebarOpen: !state.isSidebarOpen }),
            undefined,
            "app/toggleSidebar",
          );
        },
      }),
      {
        enabled: process.env.NODE_ENV === "development",
        name: "pet-sitting-admin",
      },
    ),
  );
};
