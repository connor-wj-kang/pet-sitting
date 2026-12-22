export type AppTheme = "dark" | "light";
export type SkylineInfoSnapshot = {
  isSupported: boolean;
  reason: string;
  version: string;
};
export type ViewportMetrics = {
  foldState: FoldState;
  isCompactHeight: boolean;
  isFoldable: boolean;
  isPad: boolean;
  orientation: ViewportOrientation;
  safeAreaBottom: number;
  safeAreaLeft: number;
  safeAreaRight: number;
  safeAreaTop: number;
  sizeClass: ViewportSizeClass;
  windowHeight: number;
  windowWidth: number;
};

type ChooseCompressedImagesOptions = {
  count: number;
  onSelect: (paths: string[]) => void;
  onUnsupported?: () => void;
  sourceType: Array<"album" | "camera">;
};

type ChooseShortVideoOptions = {
  maxDuration?: number;
  onSelect: (video: { durationSec: number; tempFilePath: string }) => void;
  onUnsupported?: () => void;
  sourceType: Array<"album" | "camera">;
};

type FoldState = "folded" | "partiallyFolded" | "unfolded" | "unknown";

type MapThemeColors = {
  homeCalloutBg: string;
  homeCalloutColor: string;
  polylineColor: string;
  sitterCalloutBg: string;
  sitterCalloutColor: string;
};

type MerchantTransferClaimOptions = {
  appId: string;
  mchId: string;
  packageInfo: string;
};

type MerchantTransferClaimResult =
  | {
      cancelled: boolean;
      message: string;
      ok: false;
      unsupported?: boolean;
    }
  | {
      ok: true;
    };

type ModalAccentTone = "danger" | "sage" | "warm";

type NavBarMetrics = {
  capsuleHeight: number;
  capsuleRightInset: number;
  capsuleTop: number;
  navBarHeight: number;
  navBottomPadding: number;
  statusBarHeight: number;
  totalHeight: number;
};

type VerticalBarThemeOptions = {
  forceLightStatusBar?: boolean;
};

type ViewportOrientation = "landscape" | "portrait";
type ViewportSizeClass = "compact" | "expanded" | "medium";

const DEFAULT_CAPSULE_HEIGHT = 32;
const DEFAULT_CAPSULE_RIGHT_INSET = 104;
const DEFAULT_CAPSULE_WIDTH = 87;
const DEFAULT_NAV_BAR_HEIGHT = 44;
const DEFAULT_NAV_BOTTOM_PADDING = 8;
const DEFAULT_WINDOW_HEIGHT = 667;
const DEFAULT_WINDOW_WIDTH = 375;
const COMPACT_HEIGHT_MAX = 680;
const MEDIUM_WIDTH_MIN = 600;
const EXPANDED_WIDTH_MIN = 880;
const PAD_SHORT_SIDE_MIN = 700;

type FoldStateChangeCallback = (result: { foldState?: string }) => void;

type WindowResizeOverride = {
  windowHeight: number;
  windowWidth: number;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const normalizeFoldState = (value?: null | string): FoldState => {
  if (
    value === "folded" ||
    value === "partiallyFolded" ||
    value === "unfolded"
  ) {
    return value;
  }

  return "unknown";
};

const classifyViewportSize = (windowWidth: number): ViewportSizeClass => {
  if (windowWidth >= EXPANDED_WIDTH_MIN) {
    return "expanded";
  }

  if (windowWidth >= MEDIUM_WIDTH_MIN) {
    return "medium";
  }

  return "compact";
};

const DARK_MODAL_COLORS: Record<ModalAccentTone, string> = {
  danger: "#F2857D",
  sage: "#89CCA9",
  warm: "#F2A078",
};

const LIGHT_MODAL_COLORS: Record<ModalAccentTone, string> = {
  danger: "#B8423B",
  sage: "#437D62",
  warm: "#D46939",
};

const DARK_MAP_COLORS: MapThemeColors = {
  homeCalloutBg: "#1F1B18",
  homeCalloutColor: "#F3EDE6",
  polylineColor: "#65AE8B",
  sitterCalloutBg: "#E07D4F",
  sitterCalloutColor: "#181310",
};

const LIGHT_MAP_COLORS: MapThemeColors = {
  homeCalloutBg: "#FFFDF9",
  homeCalloutColor: "#2E2622",
  polylineColor: "#437D62",
  sitterCalloutBg: "#D46939",
  sitterCalloutColor: "#FFFDF9",
};

const normalizeTheme = (value?: null | string): AppTheme =>
  value === "dark" ? "dark" : "light";

const chooseCompressedImages = ({
  count,
  onSelect,
  onUnsupported,
  sourceType,
}: ChooseCompressedImagesOptions): void => {
  if (typeof wx.chooseMedia === "function") {
    wx.chooseMedia({
      count,
      mediaType: ["image"],
      sizeType: ["compressed"],
      sourceType,
      success: (result) => {
        const paths = result.tempFiles
          .map((file) => file.tempFilePath)
          .filter(Boolean);
        onSelect(paths);
      },
    });
    return;
  }

  if (typeof wx.chooseImage === "function") {
    wx.chooseImage({
      count,
      sizeType: ["compressed"],
      sourceType,
      success: (result) => {
        const paths = result.tempFilePaths.filter(Boolean);
        onSelect(paths);
      },
    });
    return;
  }

  onUnsupported?.();
};

const chooseShortVideo = ({
  maxDuration = 30,
  onSelect,
  onUnsupported,
  sourceType,
}: ChooseShortVideoOptions): void => {
  if (typeof wx.chooseMedia === "function") {
    wx.chooseMedia({
      count: 1,
      maxDuration,
      mediaType: ["video"],
      sizeType: ["compressed"],
      sourceType,
      success: (result) => {
        const first = result.tempFiles[0];

        if (!first?.tempFilePath) {
          return;
        }

        const durationSec = Math.max(
          1,
          Math.min(maxDuration, Math.round(first.duration || 15)),
        );
        onSelect({ durationSec, tempFilePath: first.tempFilePath });
      },
    });
    return;
  }

  onUnsupported?.();
};

const getPlatform = (): string => {
  if (typeof wx === "undefined") {
    return "";
  }

  if (typeof wx.getDeviceInfo === "function") {
    return wx.getDeviceInfo().platform;
  }

  if (typeof wx.getSystemInfoSync === "function") {
    return wx.getSystemInfoSync().platform;
  }

  return "";
};

const getSkylineInfoSafe = (): SkylineInfoSnapshot => {
  const getter: unknown = Reflect.get(wx, "getSkylineInfoSync");

  if (typeof getter !== "function") {
    return {
      isSupported: false,
      reason: "api unavailable",
      version: "",
    };
  }

  try {
    const raw: unknown = Reflect.apply(getter, wx, []);

    if (!isRecord(raw)) {
      return {
        isSupported: false,
        reason: "invalid response",
        version: "",
      };
    }

    return {
      isSupported: raw.isSupported === true,
      reason: typeof raw.reason === "string" ? raw.reason : "",
      version: typeof raw.version === "string" ? raw.version : "",
    };
  } catch {
    return {
      isSupported: false,
      reason: "unavailable",
      version: "",
    };
  }
};

const getSystemTheme = (): AppTheme => {
  if (typeof wx.getAppBaseInfo === "function") {
    const info = wx.getAppBaseInfo();

    if (info.theme === "dark" || info.theme === "light") {
      return info.theme;
    }
  }

  if (typeof wx.getSystemInfoSync === "function") {
    return normalizeTheme(wx.getSystemInfoSync().theme);
  }

  return "light";
};

const subscribeThemeChange = (
  listener: (theme: AppTheme) => void,
): (() => void) => {
  if (typeof wx.onThemeChange !== "function") {
    return () => undefined;
  }

  const handler: WechatMiniprogram.OnThemeChangeCallback = (result) => {
    listener(normalizeTheme(result.theme));
  };
  wx.onThemeChange(handler);

  return () => {
    if (typeof wx.offThemeChange === "function") {
      wx.offThemeChange(handler);
    }
  };
};

const getModalConfirmColor = (
  tone: ModalAccentTone = "warm",
  theme: AppTheme = getSystemTheme(),
): string =>
  theme === "dark" ? DARK_MODAL_COLORS[tone] : LIGHT_MODAL_COLORS[tone];

const getCheckboxAccentColor = (theme: AppTheme = getSystemTheme()): string =>
  theme === "dark" ? "#65AE8B" : "#437D62";

const getMapThemeColors = (
  theme: AppTheme = getSystemTheme(),
): MapThemeColors => (theme === "dark" ? DARK_MAP_COLORS : LIGHT_MAP_COLORS);

const getStatusBarHeight = (fallback = 20): number => {
  if (typeof wx.getWindowInfo === "function") {
    return wx.getWindowInfo().statusBarHeight || fallback;
  }

  if (typeof wx.getSystemInfoSync === "function") {
    return wx.getSystemInfoSync().statusBarHeight || fallback;
  }

  return fallback;
};

const getWindowWidth = (fallback = DEFAULT_WINDOW_WIDTH): number => {
  if (typeof wx.getWindowInfo === "function") {
    return wx.getWindowInfo().windowWidth || fallback;
  }

  if (typeof wx.getSystemInfoSync === "function") {
    return wx.getSystemInfoSync().windowWidth || fallback;
  }

  return fallback;
};

const readWindowSnapshot = (): {
  foldState: FoldState;
  safeArea: null | { bottom: number; left: number; right: number; top: number };
  screenHeight: number;
  screenWidth: number;
  windowHeight: number;
  windowWidth: number;
} => {
  const raw: unknown =
    typeof wx.getWindowInfo === "function"
      ? wx.getWindowInfo()
      : typeof wx.getSystemInfoSync === "function"
        ? wx.getSystemInfoSync()
        : null;

  if (!isRecord(raw)) {
    return {
      foldState: "unknown",
      safeArea: null,
      screenHeight: DEFAULT_WINDOW_HEIGHT,
      screenWidth: DEFAULT_WINDOW_WIDTH,
      windowHeight: DEFAULT_WINDOW_HEIGHT,
      windowWidth: DEFAULT_WINDOW_WIDTH,
    };
  }

  const windowWidth =
    typeof raw.windowWidth === "number" && raw.windowWidth > 0
      ? raw.windowWidth
      : DEFAULT_WINDOW_WIDTH;
  const windowHeight =
    typeof raw.windowHeight === "number" && raw.windowHeight > 0
      ? raw.windowHeight
      : DEFAULT_WINDOW_HEIGHT;
  const screenWidth =
    typeof raw.screenWidth === "number" && raw.screenWidth > 0
      ? raw.screenWidth
      : windowWidth;
  const screenHeight =
    typeof raw.screenHeight === "number" && raw.screenHeight > 0
      ? raw.screenHeight
      : windowHeight;
  const rawSafeArea = isRecord(raw.safeArea) ? raw.safeArea : null;
  const safeArea =
    rawSafeArea &&
    typeof rawSafeArea.left === "number" &&
    typeof rawSafeArea.right === "number" &&
    typeof rawSafeArea.bottom === "number"
      ? {
          bottom: rawSafeArea.bottom,
          left: rawSafeArea.left,
          right: rawSafeArea.right,
          top: typeof rawSafeArea.top === "number" ? rawSafeArea.top : 0,
        }
      : null;

  return {
    foldState: normalizeFoldState(
      typeof raw.foldState === "string" ? raw.foldState : undefined,
    ),
    safeArea,
    screenHeight,
    screenWidth,
    windowHeight,
    windowWidth,
  };
};

const readDeviceFormFactor = (): { isFoldable: boolean; model: string } => {
  const raw: unknown =
    typeof wx.getDeviceInfo === "function"
      ? wx.getDeviceInfo()
      : typeof wx.getSystemInfoSync === "function"
        ? wx.getSystemInfoSync()
        : null;

  if (!isRecord(raw)) {
    return { isFoldable: false, model: "" };
  }

  const model = typeof raw.model === "string" ? raw.model : "";
  const lowerModel = model.toLowerCase();
  const isFoldable =
    raw.isFoldable === true ||
    lowerModel.includes("duo") ||
    lowerModel.includes("fold");

  return { isFoldable, model };
};

const getViewportMetrics = (
  overrideSize?: WindowResizeOverride,
): ViewportMetrics => {
  const snapshot = readWindowSnapshot();
  const device = readDeviceFormFactor();
  const windowWidth =
    overrideSize && overrideSize.windowWidth > 0
      ? overrideSize.windowWidth
      : snapshot.windowWidth;
  const windowHeight =
    overrideSize && overrideSize.windowHeight > 0
      ? overrideSize.windowHeight
      : snapshot.windowHeight;
  const orientation: ViewportOrientation =
    windowWidth > windowHeight ? "landscape" : "portrait";
  const shortSide = Math.min(snapshot.screenWidth, snapshot.screenHeight);
  const isPad =
    device.model.toLowerCase().includes("ipad") ||
    (!device.isFoldable && shortSide >= PAD_SHORT_SIDE_MIN);
  const safeArea = snapshot.safeArea;
  const safeAreaValid =
    safeArea !== null &&
    safeArea.right <= windowWidth + 2 &&
    safeArea.bottom <= windowHeight + 2;
  const safeAreaLeft =
    safeArea !== null && safeAreaValid
      ? Math.max(0, Math.round(safeArea.left))
      : 0;
  const safeAreaRight =
    safeArea !== null && safeAreaValid
      ? Math.max(0, Math.round(windowWidth - safeArea.right))
      : 0;
  const safeAreaBottom =
    safeArea !== null && safeAreaValid
      ? Math.max(0, Math.round(windowHeight - safeArea.bottom))
      : 0;
  const safeAreaTop =
    safeArea !== null && safeAreaValid
      ? Math.max(0, Math.round(safeArea.top))
      : 0;

  return {
    foldState: snapshot.foldState,
    isCompactHeight: windowHeight <= COMPACT_HEIGHT_MAX,
    isFoldable: device.isFoldable || snapshot.foldState !== "unknown",
    isPad,
    orientation,
    safeAreaBottom,
    safeAreaLeft,
    safeAreaRight,
    safeAreaTop,
    sizeClass: classifyViewportSize(windowWidth),
    windowHeight,
    windowWidth,
  };
};

const subscribeMenuButtonChange = (listener: () => void): (() => void) => {
  const onMenuButtonChange: unknown = Reflect.get(
    wx,
    "onMenuButtonBoundingClientRectWeightChange",
  );

  if (typeof onMenuButtonChange !== "function") {
    return () => undefined;
  }

  const handler = () => {
    listener();
  };
  Reflect.apply(onMenuButtonChange, wx, [handler]);

  return () => {
    const offMenuButtonChange: unknown = Reflect.get(
      wx,
      "offMenuButtonBoundingClientRectWeightChange",
    );

    if (typeof offMenuButtonChange === "function") {
      Reflect.apply(offMenuButtonChange, wx, [handler]);
    }
  };
};

const syncVerticalBarTheme = (
  theme: AppTheme = getSystemTheme(),
  options?: VerticalBarThemeOptions,
): void => {
  const setNavigationBarColor: unknown = Reflect.get(
    wx,
    "setNavigationBarColor",
  );

  if (typeof setNavigationBarColor !== "function") {
    return;
  }

  const verticalBarColor = theme === "dark" ? "#14110F" : "#FAF6F0";
  const verticalBarFrontColor = theme === "dark" ? "#ffffff" : "#000000";
  const darkChrome = theme === "dark" || options?.forceLightStatusBar === true;
  const backgroundColor = darkChrome ? "#14110F" : "#FAF6F0";
  const frontColor = darkChrome ? "#ffffff" : "#000000";

  try {
    Reflect.apply(setNavigationBarColor, wx, [
      {
        backgroundColor,
        fail: () => undefined,
        frontColor,
        verticalBarColor,
        verticalBarFrontColor,
      },
    ]);
  } catch {
    // WHY: Older runtimes or pre-mount calls can throw when invoking wx.setNavigationBarColor with verticalBar fields.
  }
};

const subscribeWindowResize = (
  listener: (metrics: ViewportMetrics) => void,
): (() => void) => {
  const cleanups: Array<() => void> = [];

  if (typeof wx.onWindowResize === "function") {
    const resizeHandler: WechatMiniprogram.OnWindowResizeCallback = (
      result,
    ) => {
      listener(getViewportMetrics(result.size));
    };
    wx.onWindowResize(resizeHandler);
    cleanups.push(() => {
      if (typeof wx.offWindowResize === "function") {
        wx.offWindowResize(resizeHandler);
      }
    });
  }

  const onFoldStateChange: unknown = Reflect.get(wx, "onFoldStateChange");

  if (typeof onFoldStateChange === "function") {
    const foldHandler: FoldStateChangeCallback = (result) => {
      const metrics = getViewportMetrics();
      const nextFoldState = normalizeFoldState(result.foldState);
      listener({
        ...metrics,
        foldState:
          nextFoldState !== "unknown" ? nextFoldState : metrics.foldState,
        isFoldable: true,
      });
    };
    Reflect.apply(onFoldStateChange, wx, [foldHandler]);
    cleanups.push(() => {
      const offFoldStateChange: unknown = Reflect.get(wx, "offFoldStateChange");

      if (typeof offFoldStateChange === "function") {
        Reflect.apply(offFoldStateChange, wx, [foldHandler]);
      }
    });
  }

  return () => {
    for (const cleanup of cleanups) {
      cleanup();
    }
  };
};

const getNavBarMetrics = (
  fallbackStatusBarHeight = 20,
  overrideWindowWidth?: number,
): NavBarMetrics => {
  const statusBarHeight = getStatusBarHeight(fallbackStatusBarHeight);
  const windowWidth =
    overrideWindowWidth !== undefined && overrideWindowWidth > 0
      ? overrideWindowWidth
      : getWindowWidth();

  if (typeof wx.getMenuButtonBoundingClientRect === "function") {
    try {
      const capsule = wx.getMenuButtonBoundingClientRect();

      if (capsule.height > 0 && capsule.left > 0 && capsule.top > 0) {
        const capsuleTop = Math.round(capsule.top);
        const capsuleHeight = Math.round(capsule.height);
        const topGap = Math.max(0, capsuleTop - statusBarHeight);
        const navBottomPadding = Math.min(
          12,
          Math.max(DEFAULT_NAV_BOTTOM_PADDING, topGap),
        );
        const totalHeight = capsuleTop + capsuleHeight + navBottomPadding;
        const navBarHeight = Math.max(
          capsuleHeight + navBottomPadding,
          totalHeight - statusBarHeight,
        );
        const rawRightInset = Math.round(windowWidth - capsule.left + 12);
        const maxPlausibleInset = Math.max(180, Math.round(windowWidth * 0.42));
        const capsuleWidth =
          capsule.width > 0 ? Math.round(capsule.width) : DEFAULT_CAPSULE_WIDTH;
        const capsuleRightInset =
          rawRightInset > maxPlausibleInset
            ? Math.max(96, capsuleWidth + 20)
            : Math.max(96, rawRightInset);

        return {
          capsuleHeight,
          capsuleRightInset,
          capsuleTop,
          navBarHeight,
          navBottomPadding,
          statusBarHeight,
          totalHeight,
        };
      }
    } catch {
      // WHY: Older WeChat runtimes can throw before layout when querying the capsule rect; fall back to standard iOS nav metrics.
    }
  }

  const fallbackTopGap = Math.round(
    (DEFAULT_NAV_BAR_HEIGHT - DEFAULT_CAPSULE_HEIGHT) / 2,
  );
  const capsuleTop = statusBarHeight + fallbackTopGap;
  const navBottomPadding =
    DEFAULT_NAV_BAR_HEIGHT - DEFAULT_CAPSULE_HEIGHT - fallbackTopGap;

  return {
    capsuleHeight: DEFAULT_CAPSULE_HEIGHT,
    capsuleRightInset: DEFAULT_CAPSULE_RIGHT_INSET,
    capsuleTop,
    navBarHeight: DEFAULT_NAV_BAR_HEIGHT,
    navBottomPadding,
    statusBarHeight,
    totalHeight: statusBarHeight + DEFAULT_NAV_BAR_HEIGHT,
  };
};

const openPrivacyContract = (): void => {
  if (typeof wx.openPrivacyContract === "function") {
    wx.openPrivacyContract({
      fail: () => {
        void wx.showToast({
          icon: "none",
          title: "当前环境暂无法打开隐私保护指引",
        });
      },
    });
    return;
  }

  void wx.showToast({
    icon: "none",
    title: "请升级微信版本后查看隐私保护指引",
  });
};

const openPrivacyManagement = (): void => {
  wx.showActionSheet({
    itemList: ["查看《小程序隐私保护指引》", "管理定位、相册等系统授权"],
    success: (result) => {
      if (result.tapIndex === 0) {
        openPrivacyContract();
        return;
      }

      if (result.tapIndex === 1) {
        void wx.openSetting({});
      }
    },
  });
};

const requestMerchantTransfer = ({
  appId,
  mchId,
  packageInfo,
}: MerchantTransferClaimOptions): Promise<MerchantTransferClaimResult> =>
  new Promise((resolve) => {
    if (typeof wx.requestMerchantTransfer !== "function") {
      resolve({
        cancelled: false,
        message: "当前微信版本暂不支持收款确认，请升级至最新版微信后重试",
        ok: false,
        unsupported: true,
      });
      return;
    }

    wx.requestMerchantTransfer({
      appId,
      fail: (error) => {
        const errMsg = error.errMsg.trim();
        const cancelled = errMsg.toLowerCase().includes("cancel");

        resolve({
          cancelled,
          message: cancelled
            ? "已取消确认收款，可稍后再次点击确认"
            : errMsg || "拉起微信收款确认失败，请稍后重试",
          ok: false,
        });
      },
      mchId,
      package: packageInfo,
      success: () => {
        resolve({ ok: true });
      },
    });
  });

const disableAlertBeforeUnload = (): void => {
  if (typeof wx.disableAlertBeforeUnload === "function") {
    wx.disableAlertBeforeUnload({});
  }
};

const enableAlertBeforeUnload = (message: string): void => {
  if (typeof wx.enableAlertBeforeUnload === "function") {
    wx.enableAlertBeforeUnload({ message });
  }
};

const tapFeedback = (): void => {
  if (typeof wx.vibrateShort === "function") {
    void wx.vibrateShort({ type: "light" });
  }
};

export {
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
};
