type ChooseCompressedImagesOptions = {
  count: number;
  onSelect: (paths: string[]) => void;
  onUnsupported?: () => void;
  sourceType: Array<"album" | "camera">;
};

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

export {
  chooseCompressedImages,
  getNavBarMetrics,
  getPlatform,
  getStatusBarHeight,
};
