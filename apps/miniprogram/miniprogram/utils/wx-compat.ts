type ChooseCompressedImagesOptions = {
  count: number;
  onSelect: (paths: string[]) => void;
  onUnsupported?: () => void;
  sourceType: Array<"album" | "camera">;
};

type NavBarMetrics = {
  capsuleRightInset: number;
  navBarHeight: number;
  statusBarHeight: number;
  totalHeight: number;
};

const DEFAULT_CAPSULE_RIGHT_INSET = 104;
const DEFAULT_NAV_BAR_HEIGHT = 44;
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

      if (
        capsule.height > 0 &&
        capsule.left > 0 &&
        capsule.top >= statusBarHeight
      ) {
        const navBarHeight = Math.max(
          DEFAULT_NAV_BAR_HEIGHT,
          Math.round((capsule.top - statusBarHeight) * 2 + capsule.height),
        );
        const capsuleRightInset = Math.max(
          96,
          Math.round(windowWidth - capsule.left + 12),
        );

        return {
          capsuleRightInset,
          navBarHeight,
          statusBarHeight,
          totalHeight: statusBarHeight + navBarHeight,
        };
      }
    } catch {
      // WHY: Older WeChat runtimes can throw before layout when querying the capsule rect; fall back to standard iOS nav metrics.
    }
  }

  return {
    capsuleRightInset: DEFAULT_CAPSULE_RIGHT_INSET,
    navBarHeight: DEFAULT_NAV_BAR_HEIGHT,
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
