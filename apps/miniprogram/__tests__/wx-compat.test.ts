import {
  chooseCompressedImages,
  chooseShortVideo,
  disableAlertBeforeUnload,
  enableAlertBeforeUnload,
  getCheckboxAccentColor,
  getMapThemeColors,
  getModalConfirmColor,
  getNavBarMetrics,
  getPlatform,
  getSkylineInfoSafe,
  getStatusBarHeight,
  getSystemTheme,
  getViewportMetrics,
  openPrivacyContract,
  openPrivacyManagement,
  requestMerchantTransfer,
  subscribeMenuButtonChange,
  subscribeThemeChange,
  subscribeWindowResize,
  syncVerticalBarTheme,
  tapFeedback,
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

    Reflect.deleteProperty(globalThis, "wx");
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

  it("reads system theme from wx.getAppBaseInfo with wx.getSystemInfoSync fallback", () => {
    const getAppBaseInfo = vi.fn(() => ({ theme: "dark" }));
    const getSystemInfoSync = vi.fn(() => ({ theme: "light" }));
    setWx({ getAppBaseInfo, getSystemInfoSync });

    expect(getSystemTheme()).toBe("dark");
    expect(getAppBaseInfo).toHaveBeenCalledTimes(1);
    expect(getSystemInfoSync).not.toHaveBeenCalled();

    setWx({
      getAppBaseInfo: () => ({ theme: "light" }),
      getSystemInfoSync,
    });
    expect(getSystemTheme()).toBe("light");

    setWx({
      getAppBaseInfo: () => ({}),
      getSystemInfoSync: () => ({ theme: "dark" }),
    });
    expect(getSystemTheme()).toBe("dark");

    setWx({ getSystemInfoSync: () => ({}) });
    expect(getSystemTheme()).toBe("light");

    setWx({});
    expect(getSystemTheme()).toBe("light");
  });

  it("subscribes to and unsubscribes from wx.onThemeChange safely", () => {
    let activeHandler: ((res: { theme?: string }) => void) | undefined;
    const onThemeChange = vi.fn((cb: (res: { theme?: string }) => void) => {
      activeHandler = cb;
    });
    const offThemeChange = vi.fn();
    setWx({ offThemeChange, onThemeChange });

    const observed: string[] = [];
    const unsubscribe = subscribeThemeChange((theme) => {
      observed.push(theme);
    });

    expect(onThemeChange).toHaveBeenCalledTimes(1);
    activeHandler?.({ theme: "dark" });
    activeHandler?.({ theme: "light" });
    activeHandler?.({});
    expect(observed).toEqual(["dark", "light", "light"]);

    unsubscribe();
    expect(offThemeChange).toHaveBeenCalledWith(activeHandler);

    setWx({ onThemeChange });
    const unsubNoOff = subscribeThemeChange(() => undefined);
    expect(() => unsubNoOff()).not.toThrow();

    setWx({});
    const unsubUnsupported = subscribeThemeChange(() => undefined);
    expect(() => unsubUnsupported()).not.toThrow();
  });

  it("resolves accessible modal, checkbox, and map theme colors for light and dark modes", () => {
    setWx({ getAppBaseInfo: () => ({ theme: "light" }) });
    expect(getModalConfirmColor()).toBe("#D46939");
    expect(getModalConfirmColor("sage")).toBe("#437D62");
    expect(getModalConfirmColor("danger")).toBe("#B8423B");
    expect(getCheckboxAccentColor()).toBe("#437D62");
    expect(getMapThemeColors()).toEqual({
      homeCalloutBg: "#FFFDF9",
      homeCalloutColor: "#2E2622",
      polylineColor: "#437D62",
      sitterCalloutBg: "#D46939",
      sitterCalloutColor: "#FFFDF9",
    });

    setWx({ getAppBaseInfo: () => ({ theme: "dark" }) });
    expect(getModalConfirmColor()).toBe("#F2A078");
    expect(getModalConfirmColor("sage")).toBe("#89CCA9");
    expect(getModalConfirmColor("danger")).toBe("#F2857D");
    expect(getCheckboxAccentColor()).toBe("#65AE8B");
    expect(getMapThemeColors()).toEqual({
      homeCalloutBg: "#1F1B18",
      homeCalloutColor: "#F3EDE6",
      polylineColor: "#65AE8B",
      sitterCalloutBg: "#E07D4F",
      sitterCalloutColor: "#181310",
    });

    expect(getModalConfirmColor("warm", "light")).toBe("#D46939");
    expect(getCheckboxAccentColor("light")).toBe("#437D62");
    expect(getMapThemeColors("light").homeCalloutBg).toBe("#FFFDF9");
  });

  it("guards against stale post-rotation capsule coordinates in getNavBarMetrics", () => {
    setWx({
      getMenuButtonBoundingClientRect: () => ({
        height: 32,
        left: 296,
        top: 12,
        width: 87,
      }),
      getWindowInfo: () => ({
        statusBarHeight: 20,
        windowWidth: 890,
      }),
    });

    expect(getNavBarMetrics(20, 890)).toEqual({
      capsuleHeight: 32,
      capsuleRightInset: 107,
      capsuleTop: 12,
      navBarHeight: 40,
      navBottomPadding: 8,
      statusBarHeight: 20,
      totalHeight: 52,
    });

    setWx({
      getMenuButtonBoundingClientRect: () => ({
        height: 32,
        left: 296,
        top: 12,
        width: 0,
      }),
      getWindowInfo: () => ({
        statusBarHeight: 20,
        windowWidth: 1180,
      }),
    });

    expect(getNavBarMetrics()).toEqual({
      capsuleHeight: 32,
      capsuleRightInset: 107,
      capsuleTop: 12,
      navBarHeight: 40,
      navBottomPadding: 8,
      statusBarHeight: 20,
      totalHeight: 52,
    });
  });

  it("computes responsive viewport metrics for iPhone, iPhone Duo, and iPad across orientations", () => {
    setWx({});
    expect(getViewportMetrics()).toEqual({
      foldState: "unknown",
      isCompactHeight: true,
      isFoldable: false,
      isPad: false,
      orientation: "portrait",
      safeAreaBottom: 0,
      safeAreaLeft: 0,
      safeAreaRight: 0,
      safeAreaTop: 0,
      sizeClass: "compact",
      windowHeight: 667,
      windowWidth: 375,
    });

    setWx({
      getDeviceInfo: () => ({ isFoldable: true, model: "iPhone Duo" }),
      getWindowInfo: () => ({
        foldState: "folded",
        safeArea: { bottom: 658, left: 0, right: 410, top: 47 },
        screenHeight: 678,
        screenWidth: 466,
        windowHeight: 678,
        windowWidth: 466,
      }),
    });
    expect(getViewportMetrics()).toEqual({
      foldState: "folded",
      isCompactHeight: true,
      isFoldable: true,
      isPad: false,
      orientation: "portrait",
      safeAreaBottom: 20,
      safeAreaLeft: 0,
      safeAreaRight: 56,
      safeAreaTop: 47,
      sizeClass: "compact",
      windowHeight: 678,
      windowWidth: 466,
    });

    setWx({
      getDeviceInfo: () => ({ isFoldable: true, model: "iPhone Duo" }),
      getWindowInfo: () => ({
        foldState: "unfolded",
        safeArea: { bottom: 870, left: 0, right: 626, top: 82 },
        screenHeight: 890,
        screenWidth: 626,
        windowHeight: 890,
        windowWidth: 626,
      }),
    });
    expect(getViewportMetrics()).toEqual({
      foldState: "unfolded",
      isCompactHeight: false,
      isFoldable: true,
      isPad: false,
      orientation: "portrait",
      safeAreaBottom: 20,
      safeAreaLeft: 0,
      safeAreaRight: 0,
      safeAreaTop: 82,
      sizeClass: "medium",
      windowHeight: 890,
      windowWidth: 626,
    });

    setWx({
      getDeviceInfo: () => ({ model: "iPhone Duo" }),
      getWindowInfo: () => ({
        foldState: "partiallyFolded",
        safeArea: { bottom: 606, left: 24, right: 834 },
        screenHeight: 626,
        screenWidth: 890,
        windowHeight: 626,
        windowWidth: 890,
      }),
    });
    expect(getViewportMetrics()).toEqual({
      foldState: "partiallyFolded",
      isCompactHeight: true,
      isFoldable: true,
      isPad: false,
      orientation: "landscape",
      safeAreaBottom: 20,
      safeAreaLeft: 24,
      safeAreaRight: 56,
      safeAreaTop: 0,
      sizeClass: "expanded",
      windowHeight: 626,
      windowWidth: 890,
    });

    setWx({
      getDeviceInfo: () => ({ model: "iPad Air" }),
      getWindowInfo: () => ({
        safeArea: { bottom: 800, left: 0, right: 1180, top: 24 },
        screenHeight: 820,
        screenWidth: 1180,
        windowHeight: 820,
        windowWidth: 1180,
      }),
    });
    expect(getViewportMetrics()).toEqual({
      foldState: "unknown",
      isCompactHeight: false,
      isFoldable: false,
      isPad: true,
      orientation: "landscape",
      safeAreaBottom: 20,
      safeAreaLeft: 0,
      safeAreaRight: 0,
      safeAreaTop: 24,
      sizeClass: "expanded",
      windowHeight: 820,
      windowWidth: 1180,
    });

    expect(
      getViewportMetrics({ windowHeight: 1180, windowWidth: 820 }),
    ).toEqual({
      foldState: "unknown",
      isCompactHeight: false,
      isFoldable: false,
      isPad: true,
      orientation: "portrait",
      safeAreaBottom: 0,
      safeAreaLeft: 0,
      safeAreaRight: 0,
      safeAreaTop: 0,
      sizeClass: "medium",
      windowHeight: 1180,
      windowWidth: 820,
    });

    setWx({
      getSystemInfoSync: () => ({
        model: "Tablet",
        screenHeight: 1024,
        screenWidth: 768,
        windowHeight: 0,
        windowWidth: 0,
      }),
    });
    expect(getViewportMetrics()).toMatchObject({
      isPad: true,
      sizeClass: "compact",
      windowHeight: 667,
      windowWidth: 375,
    });
  });

  it("subscribes to window resize, fold state, and menu button changes safely", () => {
    let resizeCb:
      | ((res: { size: { windowHeight: number; windowWidth: number } }) => void)
      | undefined;
    let foldCb: ((res: { foldState?: string }) => void) | undefined;
    let menuCb: (() => void) | undefined;

    const onWindowResize = vi.fn((cb: NonNullable<typeof resizeCb>) => {
      resizeCb = cb;
    });
    const offWindowResize = vi.fn();
    const onFoldStateChange = vi.fn((cb: NonNullable<typeof foldCb>) => {
      foldCb = cb;
    });
    const offFoldStateChange = vi.fn();
    const onMenuButtonBoundingClientRectWeightChange = vi.fn(
      (cb: NonNullable<typeof menuCb>) => {
        menuCb = cb;
      },
    );
    const offMenuButtonBoundingClientRectWeightChange = vi.fn();

    setWx({
      getDeviceInfo: () => ({ isFoldable: true, model: "iPhone Duo" }),
      getWindowInfo: () => ({
        foldState: "folded",
        windowHeight: 678,
        windowWidth: 466,
      }),
      offFoldStateChange,
      offMenuButtonBoundingClientRectWeightChange,
      offWindowResize,
      onFoldStateChange,
      onMenuButtonBoundingClientRectWeightChange,
      onWindowResize,
    });

    const events: Array<{ foldState: string; width: number }> = [];
    const unsubscribeResize = subscribeWindowResize((metrics) => {
      events.push({ foldState: metrics.foldState, width: metrics.windowWidth });
    });

    resizeCb?.({ size: { windowHeight: 890, windowWidth: 626 } });
    foldCb?.({ foldState: "unfolded" });
    foldCb?.({ foldState: "unknown" });

    expect(events).toEqual([
      { foldState: "folded", width: 626 },
      { foldState: "unfolded", width: 466 },
      { foldState: "folded", width: 466 },
    ]);

    unsubscribeResize();
    expect(offWindowResize).toHaveBeenCalledWith(resizeCb);
    expect(offFoldStateChange).toHaveBeenCalledWith(foldCb);

    const onMenuChange = vi.fn();
    const unsubscribeMenu = subscribeMenuButtonChange(onMenuChange);
    menuCb?.();
    expect(onMenuChange).toHaveBeenCalledTimes(1);
    unsubscribeMenu();
    expect(offMenuButtonBoundingClientRectWeightChange).toHaveBeenCalledWith(
      menuCb,
    );

    setWx({
      onFoldStateChange,
      onMenuButtonBoundingClientRectWeightChange,
      onWindowResize,
    });
    const unsubNoOffResize = subscribeWindowResize(() => undefined);
    const unsubNoOffMenu = subscribeMenuButtonChange(() => undefined);
    expect(() => {
      unsubNoOffResize();
      unsubNoOffMenu();
    }).not.toThrow();

    setWx({});
    const unsubUnsupportedResize = subscribeWindowResize(() => undefined);
    const unsubUnsupportedMenu = subscribeMenuButtonChange(() => undefined);
    expect(() => {
      unsubUnsupportedResize();
      unsubUnsupportedMenu();
    }).not.toThrow();
  });

  it("syncs vertical bar theme colors for light, dark, unsupported, and throwing runtimes", () => {
    const setNavigationBarColor = vi.fn((options?: { fail?: () => void }) => {
      options?.fail?.();
    });
    setWx({
      getAppBaseInfo: () => ({ theme: "light" }),
      setNavigationBarColor,
    });

    syncVerticalBarTheme();
    expect(setNavigationBarColor).toHaveBeenCalledWith(
      expect.objectContaining({
        backgroundColor: "#FAF6F0",
        frontColor: "#000000",
        verticalBarColor: "#FAF6F0",
        verticalBarFrontColor: "#000000",
      }),
    );

    syncVerticalBarTheme("dark");
    expect(setNavigationBarColor).toHaveBeenLastCalledWith(
      expect.objectContaining({
        backgroundColor: "#14110F",
        frontColor: "#ffffff",
        verticalBarColor: "#14110F",
        verticalBarFrontColor: "#ffffff",
      }),
    );

    syncVerticalBarTheme("light", { forceLightStatusBar: true });
    expect(setNavigationBarColor).toHaveBeenLastCalledWith(
      expect.objectContaining({
        backgroundColor: "#14110F",
        frontColor: "#ffffff",
        verticalBarColor: "#FAF6F0",
        verticalBarFrontColor: "#000000",
      }),
    );

    setWx({
      setNavigationBarColor: () => {
        throw new Error("not ready");
      },
    });
    expect(() => syncVerticalBarTheme("light")).not.toThrow();

    setWx({});
    expect(() => syncVerticalBarTheme("light")).not.toThrow();
  });

  it("reads Skyline runtime support safely via wx.getSkylineInfoSync across valid, malformed, missing, and throwing runtimes", () => {
    setWx({
      getSkylineInfoSync: () => ({
        isSupported: true,
        version: "1.3.5",
      }),
    });
    expect(getSkylineInfoSafe()).toEqual({
      isSupported: true,
      reason: "",
      version: "1.3.5",
    });

    setWx({
      getSkylineInfoSync: () => ({
        isSupported: false,
        reason: "baselib not supported",
        version: 123,
      }),
    });
    expect(getSkylineInfoSafe()).toEqual({
      isSupported: false,
      reason: "baselib not supported",
      version: "",
    });

    setWx({
      getSkylineInfoSync: () => null,
    });
    expect(getSkylineInfoSafe()).toEqual({
      isSupported: false,
      reason: "invalid response",
      version: "",
    });

    setWx({
      getSkylineInfoSync: () => {
        throw new Error("not supported");
      },
    });
    expect(getSkylineInfoSafe()).toEqual({
      isSupported: false,
      reason: "unavailable",
      version: "",
    });

    setWx({});
    expect(getSkylineInfoSafe()).toEqual({
      isSupported: false,
      reason: "api unavailable",
      version: "",
    });
  });

  it("handles chooseShortVideo selection, duration clamping, empty result, and unsupported runtime", () => {
    const onSelect = vi.fn();
    const chooseMedia = vi.fn(
      (options: {
        maxDuration?: number;
        mediaType: string[];
        success?: (res: {
          tempFiles: Array<{ duration?: number; tempFilePath: string }>;
        }) => void;
      }) => {
        options.success?.({
          tempFiles: [{ duration: 48.6, tempFilePath: "wxfile://intro.mp4" }],
        });
      },
    );
    setWx({ chooseMedia });

    chooseShortVideo({
      maxDuration: 30,
      onSelect,
      sourceType: ["album", "camera"],
    });
    expect(chooseMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        count: 1,
        maxDuration: 30,
        mediaType: ["video"],
      }),
    );
    expect(onSelect).toHaveBeenCalledWith({
      durationSec: 30,
      tempFilePath: "wxfile://intro.mp4",
    });

    const onSelectFallback = vi.fn();
    setWx({
      chooseMedia: (options: {
        success?: (res: {
          tempFiles: Array<{ duration?: number; tempFilePath: string }>;
        }) => void;
      }) => {
        options.success?.({
          tempFiles: [{ duration: 0, tempFilePath: "wxfile://short.mp4" }],
        });
      },
    });
    chooseShortVideo({
      onSelect: onSelectFallback,
      sourceType: ["camera"],
    });
    expect(onSelectFallback).toHaveBeenCalledWith({
      durationSec: 15,
      tempFilePath: "wxfile://short.mp4",
    });

    const onSelectEmpty = vi.fn();
    setWx({
      chooseMedia: (options: {
        success?: (res: { tempFiles: Array<{ tempFilePath: string }> }) => void;
      }) => {
        options.success?.({ tempFiles: [] });
      },
    });
    chooseShortVideo({ onSelect: onSelectEmpty, sourceType: ["album"] });
    expect(onSelectEmpty).not.toHaveBeenCalled();

    const onUnsupported = vi.fn();
    setWx({});
    chooseShortVideo({
      onSelect: onSelectEmpty,
      onUnsupported,
      sourceType: ["album"],
    });
    expect(onUnsupported).toHaveBeenCalledTimes(1);
  });

  it("triggers light haptic feedback via wx.vibrateShort and no-ops when unavailable", () => {
    const vibrateShort = vi.fn();
    setWx({ vibrateShort });

    tapFeedback();
    expect(vibrateShort).toHaveBeenCalledWith({ type: "light" });

    setWx({});
    expect(() => tapFeedback()).not.toThrow();
  });
});
