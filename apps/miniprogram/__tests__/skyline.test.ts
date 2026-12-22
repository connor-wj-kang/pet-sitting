import type {
  SkylinePageTarget,
  SkylineRenderer,
  SkylineRuntimeInfo,
  SkylineShellBinding,
  SkylineShellState,
} from "@miniprogram/utils/skyline.js";

import {
  bindSkylineShell,
  bindViewportMetrics,
  buildSkylineShellState,
  buildViewportClass,
  createSkylineShellDefaults,
  getSkylineRuntimeInfo,
  isWideViewport,
  resolvePageRenderer,
} from "@miniprogram/utils/skyline.js";
import { afterEach, describe, expect, it, vi } from "vitest";

const setWx = (mockWx: Record<string, unknown>) => {
  Object.assign(globalThis, { wx: mockWx });
};

describe("miniprogram utils/skyline.ts", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "wx");
    vi.restoreAllMocks();
  });

  it("exposes safe frame-1 shell defaults without requiring wx globals", () => {
    const defaults: SkylineShellState = createSkylineShellDefaults();

    expect(defaults).toEqual({
      bottomBarPaddingStyle:
        "padding-left: 16px; padding-right: 16px; padding-bottom: 12px;",
      isDark: false,
      isSkyline: false,
      pagePaddingStyle: "padding-left: 16px; padding-right: 16px;",
      placeholderStyle: "color: #786b62;",
      refresherStyle: "black",
      renderer: "webview",
      sheetMaskPaddingStyle: "",
      viewportClass: "",
    });
  });

  it("computes cumulative viewport breakpoint classes matching all WXSS media queries", () => {
    expect(buildViewportClass({ windowHeight: 568, windowWidth: 320 })).toBe(
      "vp-xs",
    );
    expect(buildViewportClass({ windowHeight: 667, windowWidth: 350 })).toBe(
      "vp-xs",
    );
    expect(buildViewportClass({ windowHeight: 844, windowWidth: 390 })).toBe(
      "",
    );
    expect(buildViewportClass({ windowHeight: 678, windowWidth: 466 })).toBe(
      "vp-sm",
    );
    expect(buildViewportClass({ windowHeight: 890, windowWidth: 626 })).toBe(
      "vp-sm vp-md",
    );
    expect(buildViewportClass({ windowHeight: 680, windowWidth: 600 })).toBe(
      "vp-sm vp-md vp-compact-h",
    );
    expect(buildViewportClass({ windowHeight: 626, windowWidth: 890 })).toBe(
      "vp-sm vp-md vp-lg vp-compact-h",
    );
    expect(buildViewportClass({ windowHeight: 820, windowWidth: 1180 })).toBe(
      "vp-sm vp-md vp-lg",
    );
  });

  it("reads Skyline runtime info and resolves page renderer with target precedence", () => {
    setWx({
      getSkylineInfoSync: () => ({
        isSupported: true,
        version: "1.4.0",
      }),
    });

    const info: SkylineRuntimeInfo = getSkylineRuntimeInfo();
    expect(info).toEqual({
      isSupported: true,
      reason: "",
      version: "1.4.0",
    });

    const fromRuntime: SkylineRenderer = resolvePageRenderer();
    expect(fromRuntime).toBe("skyline");
    expect(resolvePageRenderer(null)).toBe("skyline");
    expect(resolvePageRenderer({ renderer: "webview" })).toBe("webview");
    expect(resolvePageRenderer({ renderer: "skyline" })).toBe("skyline");

    setWx({
      getSkylineInfoSync: () => ({
        isSupported: false,
        reason: "client not supported",
        version: "",
      }),
    });

    expect(getSkylineRuntimeInfo()).toEqual({
      isSupported: false,
      reason: "client not supported",
      version: "",
    });
    expect(resolvePageRenderer()).toBe("webview");
    expect(resolvePageRenderer({ renderer: "skyline" })).toBe("skyline");
    expect(resolvePageRenderer({ renderer: "unknown" })).toBe("webview");

    setWx({});
    expect(resolvePageRenderer()).toBe("webview");
  });

  it("builds shell state across phone, folded cover, tablet portrait, compact landscape, and dark themes", () => {
    setWx({
      getAppBaseInfo: () => ({ theme: "light" }),
      getSkylineInfoSync: () => ({ isSupported: true, version: "1.4.2" }),
      getWindowInfo: () => ({
        safeArea: { bottom: 810, left: 0, right: 390, top: 47 },
        windowHeight: 844,
        windowWidth: 390,
      }),
    });

    expect(buildSkylineShellState({ renderer: "skyline" })).toEqual({
      bottomBarPaddingStyle:
        "padding-left: 16px; padding-right: 16px; padding-bottom: 46px;",
      isDark: false,
      isSkyline: true,
      pagePaddingStyle: "padding-left: 16px; padding-right: 16px;",
      placeholderStyle: "color: #786b62;",
      refresherStyle: "black",
      renderer: "skyline",
      sheetMaskPaddingStyle: "",
      viewportClass: "",
    });

    setWx({
      getAppBaseInfo: () => ({ theme: "light" }),
      getWindowInfo: () => ({
        safeArea: { bottom: 658, left: 0, right: 410, top: 47 },
        windowHeight: 678,
        windowWidth: 466,
      }),
    });

    expect(buildSkylineShellState({ renderer: "webview" })).toEqual({
      bottomBarPaddingStyle:
        "padding-left: 16px; padding-right: 56px; padding-bottom: 32px;",
      isDark: false,
      isSkyline: false,
      pagePaddingStyle: "padding-left: 20px; padding-right: 56px;",
      placeholderStyle: "color: #786b62;",
      refresherStyle: "black",
      renderer: "webview",
      sheetMaskPaddingStyle: "",
      viewportClass: "vp-sm",
    });

    setWx({
      getAppBaseInfo: () => ({ theme: "dark" }),
      getWindowInfo: () => ({
        safeArea: { bottom: 870, left: 10, right: 616, top: 44 },
        windowHeight: 890,
        windowWidth: 626,
      }),
    });

    expect(buildSkylineShellState({ renderer: "skyline" })).toEqual({
      bottomBarPaddingStyle:
        "padding-left: 24px; padding-right: 24px; padding-bottom: 34px;",
      isDark: true,
      isSkyline: true,
      pagePaddingStyle: "padding-left: 24px; padding-right: 24px;",
      placeholderStyle: "color: #a89d93;",
      refresherStyle: "white",
      renderer: "skyline",
      sheetMaskPaddingStyle: "padding: 24px 24px 24px 24px;",
      viewportClass: "vp-sm vp-md",
    });

    setWx({
      getAppBaseInfo: () => ({ theme: "dark" }),
      getWindowInfo: () => ({
        safeArea: { bottom: 606, left: 48, right: 834, top: 0 },
        windowHeight: 626,
        windowWidth: 890,
      }),
    });

    expect(buildSkylineShellState({ renderer: "skyline" })).toEqual({
      bottomBarPaddingStyle:
        "padding-left: 48px; padding-right: 56px; padding-bottom: 34px;",
      isDark: true,
      isSkyline: true,
      pagePaddingStyle: "padding-left: 48px; padding-right: 56px;",
      placeholderStyle: "color: #a89d93;",
      refresherStyle: "white",
      renderer: "skyline",
      sheetMaskPaddingStyle: "padding: 14px 56px 14px 48px;",
      viewportClass: "vp-sm vp-md vp-lg vp-compact-h",
    });
  });

  it("binds resize and theme listeners, deduplicates no-op updates, preserves interleaved state, and unbinds idempotently", () => {
    let resizeCb:
      | ((res: { size: { windowHeight: number; windowWidth: number } }) => void)
      | undefined;
    let themeCb: ((res: { theme?: string }) => void) | undefined;

    const onWindowResize = vi.fn((cb: NonNullable<typeof resizeCb>) => {
      resizeCb = cb;
    });
    const offWindowResize = vi.fn();
    const onThemeChange = vi.fn((cb: NonNullable<typeof themeCb>) => {
      themeCb = cb;
    });
    const offThemeChange = vi.fn();

    const windowState = { height: 667, width: 375 };

    setWx({
      getAppBaseInfo: () => ({ theme: "light" }),
      getSkylineInfoSync: () => ({ isSupported: true, version: "1.4.2" }),
      getWindowInfo: () => ({
        safeArea: {
          bottom: windowState.height,
          left: 0,
          right: windowState.width,
          top: 20,
        },
        windowHeight: windowState.height,
        windowWidth: windowState.width,
      }),
      offThemeChange,
      offWindowResize,
      onThemeChange,
      onWindowResize,
    });

    const updates: SkylineShellState[] = [];
    const target: SkylinePageTarget = {
      renderer: "skyline",
      setData: ({ skyline }) => {
        updates.push(skyline);
      },
    };

    const unbind: SkylineShellBinding = bindSkylineShell(target);
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({
      isDark: false,
      isSkyline: true,
      refresherStyle: "black",
      viewportClass: "",
    });

    // WHY: Width 390 keeps the same breakpoint and safe area, exercising no-op deduplication.
    windowState.width = 390;
    windowState.height = 700;
    resizeCb?.({ size: { windowHeight: 700, windowWidth: 390 } });
    expect(updates).toHaveLength(1);

    // WHY: Same theme should also deduplicate cleanly.
    themeCb?.({ theme: "light" });
    expect(updates).toHaveLength(1);

    // WHY: Resizing across 600px updates viewportClass and sheet/bottom-bar padding.
    windowState.width = 626;
    windowState.height = 890;
    resizeCb?.({ size: { windowHeight: 890, windowWidth: 626 } });
    expect(updates).toHaveLength(2);
    expect(updates[1]).toMatchObject({
      isDark: false,
      sheetMaskPaddingStyle: "padding: 24px 24px 24px 24px;",
      viewportClass: "vp-sm vp-md",
    });

    // WHY: Theme change preserves the latest resized viewport state.
    themeCb?.({ theme: "dark" });
    expect(updates).toHaveLength(3);
    expect(updates[2]).toMatchObject({
      isDark: true,
      placeholderStyle: "color: #a89d93;",
      refresherStyle: "white",
      viewportClass: "vp-sm vp-md",
    });

    // WHY: Subsequent resize preserves dark mode state.
    windowState.width = 890;
    windowState.height = 626;
    resizeCb?.({ size: { windowHeight: 626, windowWidth: 890 } });
    expect(updates).toHaveLength(4);
    expect(updates[3]).toMatchObject({
      isDark: true,
      sheetMaskPaddingStyle: "padding: 14px 20px 14px 20px;",
      viewportClass: "vp-sm vp-md vp-lg vp-compact-h",
    });

    unbind();
    expect(offWindowResize).toHaveBeenCalledTimes(1);
    expect(offThemeChange).toHaveBeenCalledTimes(1);

    // WHY: Unbind must be idempotent and suppress late callbacks.
    unbind();
    expect(offWindowResize).toHaveBeenCalledTimes(1);
    expect(offThemeChange).toHaveBeenCalledTimes(1);

    themeCb?.({ theme: "light" });
    resizeCb?.({ size: { windowHeight: 568, windowWidth: 320 } });
    expect(updates).toHaveLength(4);
  });

  it("degrades cleanly under minimal partial wx mocks in unit tests", () => {
    setWx({});

    const setData = vi.fn();
    const unbind = bindSkylineShell({ setData });

    expect(setData).toHaveBeenCalledTimes(1);
    expect(setData).toHaveBeenCalledWith({
      skyline: {
        bottomBarPaddingStyle:
          "padding-left: 16px; padding-right: 16px; padding-bottom: 12px;",
        isDark: false,
        isSkyline: false,
        pagePaddingStyle: "padding-left: 16px; padding-right: 16px;",
        placeholderStyle: "color: #786b62;",
        refresherStyle: "black",
        renderer: "webview",
        sheetMaskPaddingStyle: "",
        viewportClass: "",
      },
    });
    expect(() => unbind()).not.toThrow();
  });

  it("classifies wide viewports and binds resize + menu button metrics with idempotent teardown", () => {
    expect(isWideViewport({ sizeClass: "compact" })).toBe(false);
    expect(isWideViewport({ sizeClass: "medium" })).toBe(true);
    expect(isWideViewport({ sizeClass: "expanded" })).toBe(true);

    let resizeCb:
      | ((res: { size: { windowHeight: number; windowWidth: number } }) => void)
      | undefined;
    let menuCb: (() => void) | undefined;
    const windowState = { height: 812, width: 375 };

    const onWindowResize = vi.fn((cb: NonNullable<typeof resizeCb>) => {
      resizeCb = cb;
    });
    const offWindowResize = vi.fn();
    const onMenuButtonBoundingClientRectWeightChange = vi.fn(
      (cb: () => void) => {
        menuCb = cb;
      },
    );
    const offMenuButtonBoundingClientRectWeightChange = vi.fn();

    setWx({
      getWindowInfo: () => ({
        safeArea: {
          bottom: windowState.height,
          left: 0,
          right: windowState.width,
          top: 44,
        },
        windowHeight: windowState.height,
        windowWidth: windowState.width,
      }),
      offMenuButtonBoundingClientRectWeightChange,
      offWindowResize,
      onMenuButtonBoundingClientRectWeightChange,
      onWindowResize,
    });

    const receivedWidths: number[] = [];
    const unbind = bindViewportMetrics((metrics) => {
      receivedWidths.push(metrics.windowWidth);
    });

    expect(receivedWidths).toEqual([375]);

    windowState.width = 768;
    windowState.height = 1024;
    resizeCb?.({ size: { windowHeight: 1024, windowWidth: 768 } });
    expect(receivedWidths).toEqual([375, 768]);

    windowState.width = 820;
    menuCb?.();
    expect(receivedWidths).toEqual([375, 768, 820]);

    unbind();
    unbind();
    expect(offWindowResize).toHaveBeenCalledTimes(1);
    expect(offMenuButtonBoundingClientRectWeightChange).toHaveBeenCalledTimes(
      1,
    );

    resizeCb?.({ size: { windowHeight: 600, windowWidth: 400 } });
    menuCb?.();
    expect(receivedWidths).toEqual([375, 768, 820]);
  });
});
