export type AppTheme = "dark" | "light";

type ChooseCompressedImagesOptions = {
  count: number;
  onSelect: (paths: string[]) => void;
  onUnsupported?: () => void;
  sourceType: Array<"album" | "camera">;
};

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

const DEFAULT_CAPSULE_HEIGHT = 32;
const DEFAULT_CAPSULE_RIGHT_INSET = 104;
const DEFAULT_NAV_BAR_HEIGHT = 44;
const DEFAULT_NAV_BOTTOM_PADDING = 8;
const DEFAULT_WINDOW_WIDTH = 375;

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

const getPlatform = (): string => {
  if (typeof wx.getDeviceInfo === "function") {
    return wx.getDeviceInfo().platform;
  }

  if (typeof wx.getSystemInfoSync === "function") {
    return wx.getSystemInfoSync().platform;
  }

  return "";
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

const getNavBarMetrics = (fallbackStatusBarHeight = 20): NavBarMetrics => {
  const statusBarHeight = getStatusBarHeight(fallbackStatusBarHeight);
  const windowWidth = getWindowWidth();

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
        const capsuleRightInset = Math.max(
          96,
          Math.round(windowWidth - capsule.left + 12),
        );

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

export {
  chooseCompressedImages,
  disableAlertBeforeUnload,
  enableAlertBeforeUnload,
  getCheckboxAccentColor,
  getMapThemeColors,
  getModalConfirmColor,
  getNavBarMetrics,
  getPlatform,
  getStatusBarHeight,
  getSystemTheme,
  openPrivacyContract,
  openPrivacyManagement,
  requestMerchantTransfer,
  subscribeThemeChange,
};
