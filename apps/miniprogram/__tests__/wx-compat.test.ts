import {
  chooseCompressedImages,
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
