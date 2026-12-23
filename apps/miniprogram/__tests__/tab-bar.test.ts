import { afterEach, describe, expect, it, vi } from "vitest";

type TabBarComponentConfig = {
  data: TabBarData;
  lifetimes: {
    attached: (this: TabBarInstance) => void;
    detached: (this: TabBarInstance) => void;
  };
  methods: {
    applyLayout: (
      this: TabBarInstance,
      next: {
        barStyle: string;
        dockStyle: string;
        isExpanded: boolean;
        isWide: boolean;
      },
    ) => void;
    onTap: (
      this: TabBarInstance,
      event: { currentTarget: { dataset: { key?: string; url?: string } } },
    ) => void;
    syncViewportInsets: (
      this: TabBarInstance,
      overrideWindowWidth?: number,
      overrideWindowHeight?: number,
    ) => void;
  };
  observers: {
    role: (this: TabBarInstance, value: string) => void;
  };
  properties: {
    active: { type: unknown; value: string };
    role: { type: unknown; value: string };
  };
};

type TabBarData = {
  active: string;
  barStyle: string;
  dockStyle: string;
  isExpanded: boolean;
  isWide: boolean;
  role: string;
  tabs: TabItem[];
};

type TabBarInstance = {
  applyLayout: (next: {
    barStyle: string;
    dockStyle: string;
    isExpanded: boolean;
    isWide: boolean;
  }) => void;
  attached: () => void;
  data: TabBarData;
  detached: () => void;
  observeRole: (value: string) => void;
  onTap: (event: {
    currentTarget: { dataset: { key?: string; url?: string } };
  }) => void;
  setData: (patch: Partial<TabBarData>) => void;
  syncViewportInsets: (
    overrideWindowWidth?: number,
    overrideWindowHeight?: number,
  ) => void;
};

type TabItem = {
  activeIcon: string;
  icon: string;
  key: string;
  label: string;
  url: string;
};

const setupTabBar = async (
  initial: { active?: string; role?: string } = {},
) => {
  vi.resetModules();

  const reLaunch = vi.fn();
  const vibrateShort = vi.fn();
  const onWindowResize = vi.fn();
  const offWindowResize = vi.fn();
  const registered: { config: null | TabBarComponentConfig } = { config: null };

  Object.assign(globalThis, {
    Component: (config: TabBarComponentConfig) => {
      registered.config = config;
    },
    wx: {
      getWindowInfo: () => ({
        safeArea: { bottom: 812, left: 0, right: 390, top: 47 },
        screenHeight: 844,
        screenWidth: 390,
        statusBarHeight: 47,
        windowHeight: 844,
        windowWidth: 390,
      }),
      offWindowResize,
      onWindowResize,
      reLaunch,
      vibrateShort,
    },
  });

  await import("@miniprogram/components/tab-bar/index.js");

  if (!registered.config) {
    throw new Error("tab-bar Component() was not registered");
  }

  const config = registered.config;
  const data: TabBarData = {
    ...structuredClone(config.data),
    active: initial.active ?? config.properties.active.value,
    role: initial.role ?? config.properties.role.value,
  };

  const instance: TabBarInstance = {
    applyLayout(next) {
      config.methods.applyLayout.call(instance, next);
    },
    attached() {
      config.lifetimes.attached.call(instance);
    },
    data,
    detached() {
      config.lifetimes.detached.call(instance);
    },
    observeRole(value) {
      data.role = value;
      config.observers.role.call(instance, value);
    },
    onTap(event) {
      config.methods.onTap.call(instance, event);
    },
    setData(patch) {
      Object.assign(data, patch);
    },
    syncViewportInsets(w, h) {
      config.methods.syncViewportInsets.call(instance, w, h);
    },
  };

  return {
    instance,
    offWindowResize,
    onWindowResize,
    reLaunch,
    vibrateShort,
  };
};

describe("components/tab-bar", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "Component");
    Reflect.deleteProperty(globalThis, "wx");
    vi.restoreAllMocks();
  });

  it("renders student tabs with 日程 as first label while keeping workbench key and route", async () => {
    const { instance, offWindowResize, onWindowResize } = await setupTabBar({
      active: "workbench",
      role: "student",
    });

    instance.attached();

    expect(instance.data.tabs).toHaveLength(4);
    expect(instance.data.tabs.map((tab) => tab.label)).toEqual([
      "日程",
      "大厅",
      "收益",
      "我的",
    ]);
    expect(instance.data.tabs[0]).toMatchObject({
      key: "workbench",
      label: "日程",
      url: "/pages/student/workbench/index",
    });
    expect(instance.data.tabs.map((tab) => tab.key)).toEqual([
      "workbench",
      "hall",
      "earnings",
      "verify",
    ]);
    expect(onWindowResize).toHaveBeenCalledTimes(1);

    instance.detached();
    expect(offWindowResize).toHaveBeenCalledTimes(1);
  });

  it("switches between owner and student tabs via role observer and handles tab taps", async () => {
    const { instance, reLaunch, vibrateShort } = await setupTabBar({
      active: "verify",
      role: "owner",
    });

    instance.attached();
    expect(instance.data.tabs.map((tab) => tab.label)).toEqual([
      "首页",
      "时光",
      "订单",
      "我的",
    ]);

    instance.observeRole("student");
    expect(instance.data.tabs[0]?.label).toBe("日程");

    instance.onTap({
      currentTarget: {
        dataset: { key: "verify", url: "/pages/student/verify/index" },
      },
    });
    expect(reLaunch).not.toHaveBeenCalled();

    instance.onTap({
      currentTarget: {
        dataset: { key: "workbench", url: "/pages/student/workbench/index" },
      },
    });
    expect(vibrateShort).toHaveBeenCalledWith({ type: "light" });
    expect(reLaunch).toHaveBeenCalledWith({
      url: "/pages/student/workbench/index",
    });

    instance.detached();
  });
});
