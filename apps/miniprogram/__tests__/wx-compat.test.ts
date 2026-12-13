import {
  chooseCompressedImages,
  disableAlertBeforeUnload,
  enableAlertBeforeUnload,
  getNavBarMetrics,
  getPlatform,
  getStatusBarHeight,
  openPrivacyContract,
  openPrivacyManagement,
  requestMerchantTransfer,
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

  it("opens privacy contract or system settings cleanly across supported and unsupported runtimes", () => {
    const showToast = vi.fn();
    const openPrivacyContractMock = vi.fn((options?: { fail?: () => void }) => {
      options?.fail?.();
    });
    const openSetting = vi.fn();
    let tapIndex = 0;
    const showActionSheet = vi.fn(
      (options: { success?: (res: { tapIndex: number }) => void }) => {
        options.success?.({ tapIndex });
      },
    );
    setWx({
      openPrivacyContract: openPrivacyContractMock,
      openSetting,
      showActionSheet,
      showToast,
    });

    openPrivacyManagement();
    expect(openPrivacyContractMock).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "当前环境暂无法打开隐私保护指引" }),
    );

    tapIndex = 1;
    openPrivacyManagement();
    expect(openSetting).toHaveBeenCalledTimes(1);

    setWx({ showToast });
    openPrivacyContract();
    expect(showToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "请升级微信版本后查看隐私保护指引" }),
    );
  });

  it("handles wx.requestMerchantTransfer success, cancel, failure, and unsupported runtimes", async () => {
    const requestMerchantTransferMock = vi.fn(
      (options: {
        appId?: string;
        fail?: (res: { errMsg: string }) => void;
        mchId: string;
        package: string;
        success?: (res: { errMsg: string }) => void;
      }) => {
        options.success?.({ errMsg: "requestMerchantTransfer:ok" });
      },
    );
    setWx({ requestMerchantTransfer: requestMerchantTransferMock });

    await expect(
      requestMerchantTransfer({
        appId: "wx_app_01",
        mchId: "1600000001",
        packageInfo: "pkg_token_01",
      }),
    ).resolves.toEqual({ ok: true });
    expect(requestMerchantTransferMock).toHaveBeenCalledWith(
      expect.objectContaining({
        appId: "wx_app_01",
        mchId: "1600000001",
        package: "pkg_token_01",
      }),
    );

    setWx({
      requestMerchantTransfer: (options: {
        fail?: (res: { errMsg: string }) => void;
      }) => {
        options.fail?.({ errMsg: "requestMerchantTransfer:fail cancel" });
      },
    });
    await expect(
      requestMerchantTransfer({
        appId: "wx_app_01",
        mchId: "1600000001",
        packageInfo: "pkg_token_01",
      }),
    ).resolves.toEqual({
      cancelled: true,
      message: "已取消确认收款，可稍后再次点击确认",
      ok: false,
    });

    setWx({
      requestMerchantTransfer: (options: {
        fail?: (res: { errMsg: string }) => void;
      }) => {
        options.fail?.({
          errMsg: "requestMerchantTransfer:fail invalid package",
        });
      },
    });
    await expect(
      requestMerchantTransfer({
        appId: "wx_app_01",
        mchId: "1600000001",
        packageInfo: "pkg_token_01",
      }),
    ).resolves.toEqual({
      cancelled: false,
      message: "requestMerchantTransfer:fail invalid package",
      ok: false,
    });

    setWx({
      requestMerchantTransfer: (options: {
        fail?: (res: { errMsg: string }) => void;
      }) => {
        options.fail?.({ errMsg: "   " });
      },
    });
    await expect(
      requestMerchantTransfer({
        appId: "wx_app_01",
        mchId: "1600000001",
        packageInfo: "pkg_token_01",
      }),
    ).resolves.toEqual({
      cancelled: false,
      message: "拉起微信收款确认失败，请稍后重试",
      ok: false,
    });

    setWx({});
    await expect(
      requestMerchantTransfer({
        appId: "wx_app_01",
        mchId: "1600000001",
        packageInfo: "pkg_token_01",
      }),
    ).resolves.toEqual({
      cancelled: false,
      message: "当前微信版本暂不支持收款确认，请升级至最新版微信后重试",
      ok: false,
      unsupported: true,
    });
  });

  it("toggles wx.enableAlertBeforeUnload and wx.disableAlertBeforeUnload safely when available", () => {
    const enableMock = vi.fn();
    const disableMock = vi.fn();
    setWx({
      disableAlertBeforeUnload: disableMock,
      enableAlertBeforeUnload: enableMock,
    });

    enableAlertBeforeUnload("未保存修改");
    disableAlertBeforeUnload();

    expect(enableMock).toHaveBeenCalledWith({ message: "未保存修改" });
    expect(disableMock).toHaveBeenCalledWith({});

    setWx({});
    expect(() => {
      enableAlertBeforeUnload("未保存修改");
      disableAlertBeforeUnload();
    }).not.toThrow();
  });
});
