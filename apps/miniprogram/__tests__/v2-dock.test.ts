import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

type DockComponentConfig = {
  data: DockData;
  lifetimes: {
    attached: (this: DockInstance) => void;
    detached: (this: DockInstance) => void;
  };
  methods: {
    onAddTap: (this: DockInstance) => void;
    onSearchTap: (this: DockInstance) => void;
    onTabTap: (
      this: DockInstance,
      event: { currentTarget: { dataset: { tab?: string } } },
    ) => void;
    syncLayout: (
      this: DockInstance,
      overrideWindowWidth?: number,
      overrideWindowHeight?: number,
    ) => void;
  };
  observers: {
    unpaidCount: (this: DockInstance, value: number) => void;
  };
  properties: {
    activeTab: { type: StringConstructor; value: string };
    minimized: { type: BooleanConstructor; value: boolean };
    unpaidCount: { type: NumberConstructor; value: number };
  };
};

type DockData = {
  activeTab: string;
  badgeText: string;
  dockPaddingStyle: string;
  isWide: boolean;
  minimized: boolean;
  unpaidCount: number;
};

type DockInstance = {
  data: DockData;
  setData: (patch: Partial<DockData>) => void;
  triggerEvent: (name: string, detail?: Record<string, unknown>) => void;
} & DockComponentConfig["lifetimes"] &
  DockComponentConfig["methods"] &
  DockComponentConfig["observers"];

const WORKSPACE_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const DOCK_DIR = path.join(
  WORKSPACE_DIR,
  "miniprogram",
  "components",
  "v2-dock",
);

const readRuleBlock = (source: string, selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`).exec(source);

  return match?.[1] ?? "";
};

const setupDock = async (
  initialProps: Partial<
    Pick<DockData, "activeTab" | "minimized" | "unpaidCount">
  > = {},
) => {
  vi.resetModules();

  const triggerEvent = vi.fn();
  const vibrateShort = vi.fn();
  const offWindowResize = vi.fn();
  const onWindowResize = vi.fn();
  const registered: { component: DockInstance | null } = { component: null };

  Object.assign(globalThis, {
    Component: (config: DockComponentConfig) => {
      const data: DockData = {
        activeTab: initialProps.activeTab ?? config.properties.activeTab.value,
        badgeText: config.data.badgeText,
        dockPaddingStyle: config.data.dockPaddingStyle,
        isWide: config.data.isWide,
        minimized: initialProps.minimized ?? config.properties.minimized.value,
        unpaidCount:
          initialProps.unpaidCount ?? config.properties.unpaidCount.value,
      };
      registered.component = {
        ...config.lifetimes,
        ...config.methods,
        ...config.observers,
        data,
        setData(patch: Partial<DockData>) {
          Object.assign(data, patch);
        },
        triggerEvent,
      };
    },
    wx: {
      getWindowInfo: () => ({
        safeArea: { bottom: 818, left: 0, right: 393, top: 59 },
        windowHeight: 852,
        windowWidth: 393,
      }),
      offWindowResize,
      onWindowResize,
      vibrateShort,
    },
  });

  await import("@miniprogram/components/v2-dock/index.js");

  if (!registered.component) {
    throw new Error("v2-dock Component() was not registered");
  }

  return {
    dock: registered.component,
    offWindowResize,
    onWindowResize,
    triggerEvent,
    vibrateShort,
  };
};

describe("miniprogram v2-dock geometry, transitions, and interactions", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "Component");
    Reflect.deleteProperty(globalThis, "wx");
    vi.restoreAllMocks();
  });

  it("keeps the tab capsule and both right-hand circular buttons identical in height and radius", () => {
    const wxss = fs.readFileSync(path.join(DOCK_DIR, "index.wxss"), "utf8");
    const wxml = fs.readFileSync(path.join(DOCK_DIR, "index.wxml"), "utf8");

    const capsuleBlock = readRuleBlock(wxss, ".v2-tab-capsule");
    const circleBlock = readRuleBlock(wxss, ".v2-dock-circle");
    const rowBlock = readRuleBlock(wxss, ".v2-dock-row");
    const rowMiniBlock = readRuleBlock(wxss, ".v2-dock-row-mini");

    const capsuleHeight = /\bheight:\s*(\d+px)/.exec(capsuleBlock)?.[1];
    const circleWidth = /\bwidth:\s*(\d+px)/.exec(circleBlock)?.[1];
    const circleHeight = /\bheight:\s*(\d+px)/.exec(circleBlock)?.[1];

    expect(capsuleHeight).toBe("56px");
    expect(circleWidth).toBe(capsuleHeight);
    expect(circleHeight).toBe(capsuleHeight);
    expect(capsuleBlock).toMatch(/\bborder-radius:\s*999px/);
    expect(circleBlock).toMatch(/\bborder-radius:\s*50%/);

    expect(rowBlock).toMatch(/\btransition:\s*transform\b/);
    expect(rowMiniBlock).toMatch(
      /\btransform:\s*translateY\([^)]+\)\s*scale\(/,
    );
    expect(wxss).not.toContain(".v2-tab-capsule-mini");
    expect(wxss).not.toContain(".v2-dock-actions-mini");
    expect(wxml).toContain("v2-dock-row-mini");
  });

  it("slides a dedicated active pill indicator and crossfades tab icons and labels smoothly", () => {
    const wxss = fs.readFileSync(path.join(DOCK_DIR, "index.wxss"), "utf8");
    const wxml = fs.readFileSync(path.join(DOCK_DIR, "index.wxml"), "utf8");

    const indicatorBlock = readRuleBlock(wxss, ".v2-tab-indicator");
    const todayBlock = readRuleBlock(wxss, ".v2-tab-indicator-today");
    const clientsBlock = readRuleBlock(wxss, ".v2-tab-indicator-clients");
    const billingBlock = readRuleBlock(wxss, ".v2-tab-indicator-billing");
    const iconSlotBlock = readRuleBlock(wxss, ".v2-tab-icon-slot");
    const iconBlock = readRuleBlock(wxss, ".v2-tab-icon");
    const labelBlock = readRuleBlock(wxss, ".v2-tab-label");

    expect(indicatorBlock).toMatch(/\bwidth:\s*33\.3333%/);
    expect(indicatorBlock).toMatch(/\btransition:\s*transform\b/);
    expect(todayBlock).toMatch(/\btransform:\s*translateX\(0%\)/);
    expect(clientsBlock).toMatch(/\btransform:\s*translateX\(100%\)/);
    expect(billingBlock).toMatch(/\btransform:\s*translateX\(200%\)/);

    expect(iconSlotBlock).toMatch(/\btransition:\s*transform\b/);
    expect(iconBlock).toMatch(/\btransition:\s*opacity\b/);
    expect(labelBlock).toMatch(/\btransition:\s*opacity\b/);

    expect(wxml).toContain("v2-tab-indicator-clients");
    expect(wxml).toContain("v2-tab-indicator-billing");
    expect(wxml).toContain("v2-tab-indicator-today");
    expect(wxml).toContain(
      "aria-label=\"{{activeTab === 'clients' ? '搜索客户' : (activeTab === 'billing' ? '搜索账单' : '搜索日程')}}\"",
    );
    expect(wxml).toContain(
      "aria-label=\"{{activeTab === 'clients' ? '新建客户' : (activeTab === 'billing' ? '新建线下账单' : '快速排单')}}\"",
    );
    expect(wxml).not.toMatch(/<image[^>]*wx:if=/);
  });

  it("handles tab selection, badge formatting, action taps, and resize cleanup", async () => {
    const {
      dock,
      offWindowResize,
      onWindowResize,
      triggerEvent,
      vibrateShort,
    } = await setupDock({ activeTab: "today", unpaidCount: 120 });

    dock.attached();

    expect(dock.data.badgeText).toBe("99+");
    expect(dock.data.isWide).toBe(false);
    expect(dock.data.dockPaddingStyle).toBe(
      "padding-left: 16px; padding-right: 16px; padding-bottom: 44px;",
    );
    expect(onWindowResize).toHaveBeenCalledTimes(1);

    dock.onTabTap({ currentTarget: { dataset: { tab: "today" } } });
    expect(triggerEvent).not.toHaveBeenCalled();

    dock.onTabTap({ currentTarget: { dataset: { tab: "clients" } } });
    expect(triggerEvent).toHaveBeenCalledWith("tabchange", { tab: "clients" });
    expect(vibrateShort).toHaveBeenCalledWith({ type: "light" });

    dock.onSearchTap();
    expect(triggerEvent).toHaveBeenCalledWith("search");

    dock.onAddTap();
    expect(triggerEvent).toHaveBeenCalledWith("add");

    dock.unpaidCount(0);
    expect(dock.data.badgeText).toBe("");

    dock.unpaidCount(7);
    expect(dock.data.badgeText).toBe("7");

    dock.detached();
    expect(offWindowResize).toHaveBeenCalledTimes(1);
  });
});
