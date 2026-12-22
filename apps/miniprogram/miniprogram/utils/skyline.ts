import type {
  AppTheme,
  SkylineInfoSnapshot,
  ViewportMetrics,
} from "./wx-compat.js";

import {
  getSkylineInfoSafe,
  getSystemTheme,
  getViewportMetrics,
  subscribeMenuButtonChange,
  subscribeThemeChange,
  subscribeWindowResize,
} from "./wx-compat.js";

export type SkylinePageTarget = {
  renderer?: string;
  setData: (data: { skyline: SkylineShellState }) => void;
};

export type SkylineRenderer = "skyline" | "webview";

export type SkylineRuntimeInfo = SkylineInfoSnapshot;

export type SkylineShellBinding = () => void;

export type SkylineShellState = {
  bottomBarPaddingStyle: string;
  isDark: boolean;
  isSkyline: boolean;
  pagePaddingStyle: string;
  placeholderStyle: string;
  refresherStyle: "black" | "white";
  renderer: SkylineRenderer;
  sheetMaskPaddingStyle: string;
  viewportClass: string;
};

const COMPACT_HEIGHT_MAX = 680;
const DARK_PLACEHOLDER_STYLE = "color: #a89d93;";
const EXTRA_SMALL_WIDTH_MAX = 350;
const LARGE_WIDTH_MIN = 880;
const LIGHT_PLACEHOLDER_STYLE = "color: #786b62;";
const MEDIUM_WIDTH_MIN = 600;
const SMALL_WIDTH_MIN = 460;

const buildViewportClass = (
  metrics: Pick<ViewportMetrics, "windowHeight" | "windowWidth">,
): string => {
  const classes: string[] = [];

  if (metrics.windowWidth <= EXTRA_SMALL_WIDTH_MAX) {
    classes.push("vp-xs");
  }

  if (metrics.windowWidth >= SMALL_WIDTH_MIN) {
    classes.push("vp-sm");
  }

  if (metrics.windowWidth >= MEDIUM_WIDTH_MIN) {
    classes.push("vp-md");
  }

  if (metrics.windowWidth >= LARGE_WIDTH_MIN) {
    classes.push("vp-lg");
  }

  if (
    metrics.windowWidth >= MEDIUM_WIDTH_MIN &&
    metrics.windowHeight <= COMPACT_HEIGHT_MAX
  ) {
    classes.push("vp-compact-h");
  }

  return classes.join(" ");
};

const getPageGutter = (windowWidth: number): number => {
  if (windowWidth >= LARGE_WIDTH_MIN) {
    return 32;
  }

  if (windowWidth >= MEDIUM_WIDTH_MIN) {
    return 24;
  }

  if (windowWidth >= SMALL_WIDTH_MIN) {
    return 20;
  }

  return 16;
};

const buildPagePaddingStyle = (
  metrics: Pick<
    ViewportMetrics,
    "safeAreaLeft" | "safeAreaRight" | "windowWidth"
  >,
): string => {
  const gutter = getPageGutter(metrics.windowWidth);
  const left = Math.max(gutter, metrics.safeAreaLeft);
  const right = Math.max(gutter, metrics.safeAreaRight);

  return `padding-left: ${String(left)}px; padding-right: ${String(right)}px;`;
};

const buildSheetMaskPaddingStyle = (
  metrics: Pick<
    ViewportMetrics,
    "safeAreaLeft" | "safeAreaRight" | "windowHeight" | "windowWidth"
  >,
): string => {
  if (metrics.windowWidth < MEDIUM_WIDTH_MIN) {
    return "";
  }

  const isCompactWide = metrics.windowHeight <= COMPACT_HEIGHT_MAX;
  const vertical = isCompactWide ? 14 : 24;
  const minHorizontal = isCompactWide ? 20 : 24;
  const left = Math.max(minHorizontal, metrics.safeAreaLeft);
  const right = Math.max(minHorizontal, metrics.safeAreaRight);

  return `padding: ${String(vertical)}px ${String(right)}px ${String(vertical)}px ${String(left)}px;`;
};

const buildBottomBarPaddingStyle = (
  metrics: Pick<
    ViewportMetrics,
    "safeAreaBottom" | "safeAreaLeft" | "safeAreaRight" | "windowWidth"
  >,
): string => {
  const isWide = metrics.windowWidth >= MEDIUM_WIDTH_MIN;
  const minHorizontal = isWide ? 24 : 16;
  const baseBottom = isWide ? 14 : 12;
  const left = Math.max(minHorizontal, metrics.safeAreaLeft);
  const right = Math.max(minHorizontal, metrics.safeAreaRight);
  const bottom = baseBottom + metrics.safeAreaBottom;

  return `padding-left: ${String(left)}px; padding-right: ${String(right)}px; padding-bottom: ${String(bottom)}px;`;
};

const getSkylineRuntimeInfo = (): SkylineRuntimeInfo => getSkylineInfoSafe();

const resolvePageRenderer = (
  target?: null | Pick<SkylinePageTarget, "renderer">,
): SkylineRenderer => {
  if (target?.renderer === "skyline") {
    return "skyline";
  }

  if (target?.renderer === "webview") {
    return "webview";
  }

  return getSkylineRuntimeInfo().isSupported ? "skyline" : "webview";
};

const createSkylineShellDefaults = (): SkylineShellState => ({
  bottomBarPaddingStyle:
    "padding-left: 16px; padding-right: 16px; padding-bottom: 12px;",
  isDark: false,
  isSkyline: false,
  pagePaddingStyle: "padding-left: 16px; padding-right: 16px;",
  placeholderStyle: LIGHT_PLACEHOLDER_STYLE,
  refresherStyle: "black",
  renderer: "webview",
  sheetMaskPaddingStyle: "",
  viewportClass: "",
});

const buildSkylineShellStateFromMetrics = (
  target: null | Pick<SkylinePageTarget, "renderer"> | undefined,
  metrics: ViewportMetrics,
  theme: AppTheme,
): SkylineShellState => {
  const renderer = resolvePageRenderer(target);
  const isDark = theme === "dark";

  return {
    bottomBarPaddingStyle: buildBottomBarPaddingStyle(metrics),
    isDark,
    isSkyline: renderer === "skyline",
    pagePaddingStyle: buildPagePaddingStyle(metrics),
    placeholderStyle: isDark ? DARK_PLACEHOLDER_STYLE : LIGHT_PLACEHOLDER_STYLE,
    refresherStyle: isDark ? "white" : "black",
    renderer,
    sheetMaskPaddingStyle: buildSheetMaskPaddingStyle(metrics),
    viewportClass: buildViewportClass(metrics),
  };
};

const buildSkylineShellState = (
  target?: null | Pick<SkylinePageTarget, "renderer">,
): SkylineShellState =>
  buildSkylineShellStateFromMetrics(
    target,
    getViewportMetrics(),
    getSystemTheme(),
  );

const isSameShellState = (
  left: SkylineShellState,
  right: SkylineShellState,
): boolean =>
  left.bottomBarPaddingStyle === right.bottomBarPaddingStyle &&
  left.isDark === right.isDark &&
  left.isSkyline === right.isSkyline &&
  left.pagePaddingStyle === right.pagePaddingStyle &&
  left.placeholderStyle === right.placeholderStyle &&
  left.refresherStyle === right.refresherStyle &&
  left.renderer === right.renderer &&
  left.sheetMaskPaddingStyle === right.sheetMaskPaddingStyle &&
  left.viewportClass === right.viewportClass;

const bindSkylineShell = (target: SkylinePageTarget): SkylineShellBinding => {
  let active = true;
  let currentTheme = getSystemTheme();
  let currentViewport = getViewportMetrics();
  let lastState = buildSkylineShellStateFromMetrics(
    target,
    currentViewport,
    currentTheme,
  );
  target.setData({ skyline: lastState });

  const pushIfChanged = (nextState: SkylineShellState): void => {
    if (!active || isSameShellState(lastState, nextState)) {
      return;
    }

    lastState = nextState;
    target.setData({ skyline: nextState });
  };

  const unsubscribeResize = subscribeWindowResize((metrics) => {
    currentViewport = metrics;
    pushIfChanged(
      buildSkylineShellStateFromMetrics(target, currentViewport, currentTheme),
    );
  });

  const unsubscribeTheme = subscribeThemeChange((theme) => {
    currentTheme = theme;
    pushIfChanged(
      buildSkylineShellStateFromMetrics(target, currentViewport, currentTheme),
    );
  });

  return () => {
    if (!active) {
      return;
    }

    active = false;
    unsubscribeResize();
    unsubscribeTheme();
  };
};

const isWideViewport = (metrics: Pick<ViewportMetrics, "sizeClass">): boolean =>
  metrics.sizeClass !== "compact";

const bindViewportMetrics = (
  onChange: (metrics: ViewportMetrics) => void,
): (() => void) => {
  let active = true;
  const emit = (metrics: ViewportMetrics): void => {
    if (!active) {
      return;
    }

    onChange(metrics);
  };

  emit(getViewportMetrics());

  const unsubscribeResize = subscribeWindowResize((metrics) => {
    emit(metrics);
  });
  const unsubscribeMenuButton = subscribeMenuButtonChange(() => {
    emit(getViewportMetrics());
  });

  return () => {
    if (!active) {
      return;
    }

    active = false;
    unsubscribeResize();
    unsubscribeMenuButton();
  };
};

export {
  bindSkylineShell,
  bindViewportMetrics,
  buildSkylineShellState,
  buildViewportClass,
  createSkylineShellDefaults,
  getSkylineRuntimeInfo,
  isWideViewport,
  resolvePageRenderer,
};
