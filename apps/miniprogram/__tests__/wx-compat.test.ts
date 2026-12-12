import {
  chooseCompressedImages,
  getNavBarMetrics,
  getPlatform,
  getStatusBarHeight,
} from "@miniprogram/utils/wx-compat.js";
import { afterEach, describe, expect, it, vi } from "vitest";

type ChooseImageOptions = {
  count: number;
  sizeType: string[];
  sourceType: string[];
  success?: (res: { tempFilePaths: string[] }) => void;
};

type ChooseMediaOptions = {
  count: number;
  mediaType: string[];
  sizeType: string[];
  sourceType: string[];
  success?: (res: { tempFiles: Array<{ tempFilePath: string }> }) => void;
};

const setWx = (mockWx: Record<string, unknown>) => {
  Object.assign(globalThis, { wx: mockWx });
};

describe("miniprogram utils/wx-compat.ts", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "wx");
    vi.restoreAllMocks();
  });

  it("prefers wx.getDeviceInfo over deprecated wx.getSystemInfoSync", () => {
    const getDeviceInfo = vi.fn(() => ({ platform: "devtools" }));
    const getSystemInfoSync = vi.fn(() => ({ platform: "ios" }));
    setWx({ getDeviceInfo, getSystemInfoSync });

    expect(getPlatform()).toBe("devtools");
    expect(getDeviceInfo).toHaveBeenCalledTimes(1);
    expect(getSystemInfoSync).not.toHaveBeenCalled();

    setWx({ getDeviceInfo: () => ({ platform: "" }) });
    expect(getPlatform()).toBe("");
  });

  it("falls back to wx.getSystemInfoSync or empty string when wx.getDeviceInfo is missing", () => {
    setWx({ getSystemInfoSync: () => ({ platform: "android" }) });
    expect(getPlatform()).toBe("android");

    setWx({ getSystemInfoSync: () => ({ platform: "" }) });
    expect(getPlatform()).toBe("");

    setWx({});
    expect(getPlatform()).toBe("");
  });

  it("prefers wx.getWindowInfo over wx.getSystemInfoSync for status bar height", () => {
    const getWindowInfo = vi.fn(() => ({ statusBarHeight: 44 }));
    const getSystemInfoSync = vi.fn(() => ({ statusBarHeight: 20 }));
    setWx({ getSystemInfoSync, getWindowInfo });

    expect(getStatusBarHeight(20)).toBe(44);
    expect(getWindowInfo).toHaveBeenCalledTimes(1);
    expect(getSystemInfoSync).not.toHaveBeenCalled();

    setWx({ getWindowInfo: () => ({ statusBarHeight: 0 }) });
    expect(getStatusBarHeight(24)).toBe(24);
  });

  it("falls back cleanly when wx.getWindowInfo is missing", () => {
    setWx({ getSystemInfoSync: () => ({ statusBarHeight: 32 }) });
    expect(getStatusBarHeight()).toBe(32);

    setWx({ getSystemInfoSync: () => ({ statusBarHeight: 0 }) });
    expect(getStatusBarHeight(22)).toBe(22);

    setWx({});
    expect(getStatusBarHeight(26)).toBe(26);
  });

  it("computes capsule-aligned nav bar metrics from wx.getMenuButtonBoundingClientRect", () => {
    setWx({
      getMenuButtonBoundingClientRect: () => ({
        height: 32,
        left: 296,
        top: 54,
      }),
      getWindowInfo: () => ({
        statusBarHeight: 47,
        windowWidth: 393,
      }),
    });

    expect(getNavBarMetrics()).toEqual({
      capsuleHeight: 32,
      capsuleRightInset: 109,
      capsuleTop: 54,
      navBarHeight: 47,
      navBottomPadding: 8,
      statusBarHeight: 47,
      totalHeight: 94,
    });

    setWx({
      getMenuButtonBoundingClientRect: () => ({
        height: 32,
        left: 330,
        top: 44,
      }),
      getSystemInfoSync: () => ({
        statusBarHeight: 44,
        windowWidth: 375,
      }),
    });

    expect(getNavBarMetrics()).toEqual({
      capsuleHeight: 32,
      capsuleRightInset: 96,
      capsuleTop: 44,
      navBarHeight: 40,
      navBottomPadding: 8,
      statusBarHeight: 44,
      totalHeight: 84,
    });

    setWx({
      getMenuButtonBoundingClientRect: () => ({
        height: 32,
        left: 296,
        top: 51,
      }),
      getWindowInfo: () => ({
        statusBarHeight: 59,
        windowWidth: 393,
      }),
    });

    expect(getNavBarMetrics()).toEqual({
      capsuleHeight: 32,
      capsuleRightInset: 109,
      capsuleTop: 51,
      navBarHeight: 40,
      navBottomPadding: 8,
      statusBarHeight: 59,
      totalHeight: 91,
    });
  });

  it("falls back to standard iOS nav bar metrics when capsule metrics are missing, invalid, or throw", () => {
    setWx({
      getMenuButtonBoundingClientRect: () => ({
        height: 0,
        left: 0,
        top: 0,
      }),
      getWindowInfo: () => ({
        statusBarHeight: 44,
        windowWidth: 0,
      }),
    });

    expect(getNavBarMetrics()).toEqual({
      capsuleHeight: 32,
      capsuleRightInset: 104,
      capsuleTop: 50,
      navBarHeight: 44,
      navBottomPadding: 6,
      statusBarHeight: 44,
      totalHeight: 88,
    });

    setWx({
      getMenuButtonBoundingClientRect: () => {
        throw new Error("layout not ready");
      },
      getSystemInfoSync: () => ({
        statusBarHeight: 0,
        windowWidth: 0,
      }),
    });

    expect(getNavBarMetrics(24)).toEqual({
      capsuleHeight: 32,
      capsuleRightInset: 104,
      capsuleTop: 30,
      navBarHeight: 44,
      navBottomPadding: 6,
      statusBarHeight: 24,
      totalHeight: 68,
    });

    setWx({});
    expect(getNavBarMetrics()).toEqual({
      capsuleHeight: 32,
      capsuleRightInset: 104,
      capsuleTop: 26,
      navBarHeight: 44,
      navBottomPadding: 6,
      statusBarHeight: 20,
      totalHeight: 64,
    });
  });

  it("prefers wx.chooseMedia when available and filters empty paths", () => {
    const onSelect = vi.fn<(paths: string[]) => void>();
    const chooseMedia = vi.fn<(options: ChooseMediaOptions) => void>(
      (options) => {
        options.success?.({
          tempFiles: [
            { tempFilePath: "wxfile://a.jpg" },
            { tempFilePath: "" },
            { tempFilePath: "wxfile://b.jpg" },
          ],
        });
      },
    );
    const chooseImage = vi.fn();
    setWx({ chooseImage, chooseMedia });

    chooseCompressedImages({
      count: 3,
      onSelect,
      sourceType: ["album", "camera"],
    });

    expect(chooseMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        count: 3,
        mediaType: ["image"],
        sizeType: ["compressed"],
        sourceType: ["album", "camera"],
      }),
    );
    expect(chooseImage).not.toHaveBeenCalled();
    expect(onSelect).toHaveBeenCalledWith(["wxfile://a.jpg", "wxfile://b.jpg"]);
  });

  it("falls back to wx.chooseImage and invokes onUnsupported when neither exists", () => {
    const onSelect = vi.fn<(paths: string[]) => void>();
    const chooseImage = vi.fn<(options: ChooseImageOptions) => void>(
      (options) => {
        options.success?.({
          tempFilePaths: ["wxfile://legacy.jpg", ""],
        });
      },
    );
    setWx({ chooseImage });

    chooseCompressedImages({
      count: 1,
      onSelect,
      sourceType: ["camera"],
    });

    expect(chooseImage).toHaveBeenCalledWith(
      expect.objectContaining({
        count: 1,
        sizeType: ["compressed"],
        sourceType: ["camera"],
      }),
    );
    expect(onSelect).toHaveBeenCalledWith(["wxfile://legacy.jpg"]);

    const onUnsupported = vi.fn();
    setWx({});
    chooseCompressedImages({
      count: 1,
      onSelect,
      onUnsupported,
      sourceType: ["album"],
    });
    expect(onUnsupported).toHaveBeenCalledTimes(1);
  });
});
