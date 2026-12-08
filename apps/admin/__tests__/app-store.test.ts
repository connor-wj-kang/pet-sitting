import { describe, expect, test } from "vitest";

import { createAppStore, defaultAppState } from "@/stores/app-store";

describe("createAppStore", () => {
  test("initializes with default state", () => {
    const store = createAppStore();

    expect(store.getState().isSidebarOpen).toBe(defaultAppState.isSidebarOpen);
  });

  test("accepts custom initial state", () => {
    const store = createAppStore({ isSidebarOpen: false });

    expect(store.getState().isSidebarOpen).toBe(false);
  });

  test("toggles, sets, and resets sidebar state", () => {
    const store = createAppStore({ isSidebarOpen: false });

    store.getState().toggleSidebar();
    expect(store.getState().isSidebarOpen).toBe(true);

    store.getState().setSidebarOpen(false);
    expect(store.getState().isSidebarOpen).toBe(false);

    store.getState().setSidebarOpen(true);
    expect(store.getState().isSidebarOpen).toBe(true);

    store.getState().reset();
    expect(store.getState().isSidebarOpen).toBe(false);
  });

  test("isolates state across separate store instances", () => {
    const firstStore = createAppStore();
    const secondStore = createAppStore();

    firstStore.getState().setSidebarOpen(false);

    expect(firstStore.getState().isSidebarOpen).toBe(false);
    expect(secondStore.getState().isSidebarOpen).toBe(true);
  });
});
