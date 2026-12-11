type ChooseCompressedImagesOptions = {
  count: number;
  onSelect: (paths: string[]) => void;
  onUnsupported?: () => void;
  sourceType: Array<"album" | "camera">;
};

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
        const paths = (result.tempFilePaths || []).filter(Boolean);
        onSelect(paths);
      },
    });
    return;
  }

  onUnsupported?.();
};

const getPlatform = (): string => {
  if (typeof wx.getDeviceInfo === "function") {
    return wx.getDeviceInfo().platform || "";
  }

  if (typeof wx.getSystemInfoSync === "function") {
    return wx.getSystemInfoSync().platform || "";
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

export { chooseCompressedImages, getPlatform, getStatusBarHeight };
