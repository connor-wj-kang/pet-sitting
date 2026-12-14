import { buildViewportClass } from "../../utils/skyline.js";
import {
  getNavBarMetrics,
  getViewportMetrics,
  subscribeMenuButtonChange,
  subscribeThemeChange,
  subscribeWindowResize,
  syncVerticalBarTheme,
} from "../../utils/wx-compat.js";

const POST_RESIZE_SETTLE_MS = 120;

type NavBarRuntimeState = {
  settleTimer: null | ReturnType<typeof setTimeout>;
  unsubscribeMenuButton: (() => void) | null;
  unsubscribeResize: (() => void) | null;
  unsubscribeTheme: (() => void) | null;
};

const runtimeStates = new WeakMap<object, NavBarRuntimeState>();

const getRuntimeState = (instance: object): NavBarRuntimeState => {
  const existing = runtimeStates.get(instance);

  if (existing) {
    return existing;
  }

  const created: NavBarRuntimeState = {
    settleTimer: null,
    unsubscribeMenuButton: null,
    unsubscribeResize: null,
    unsubscribeTheme: null,
  };
  runtimeStates.set(instance, created);

  return created;
};

Component({
  data: {
    capsuleHeight: 32,
    capsuleRightInset: 104,
    capsuleTop: 26,
    isWide: false,
    navBarHeight: 44,
    navBottomPadding: 6,
    navLeftInset: 16,
    navRightInset: 104,
    statusBarHeight: 20,
    titleMaxWidth: 167,
    titleSideInset: 104,
    totalHeight: 64,
  },
  lifetimes: {
    attached() {
      const state = getRuntimeState(this);
      this.syncNavMetrics();
      syncVerticalBarTheme();
      state.unsubscribeResize = subscribeWindowResize((metrics) => {
        this.syncNavMetrics(metrics.windowWidth, metrics.windowHeight);
        this.scheduleSettledSync();
      });
      state.unsubscribeMenuButton = subscribeMenuButtonChange(() => {
        this.syncNavMetrics();
      });
      state.unsubscribeTheme = subscribeThemeChange((theme) => {
        syncVerticalBarTheme(theme);
      });
    },
    detached() {
      const state = runtimeStates.get(this);

      if (!state) {
        return;
      }

      state.unsubscribeResize?.();
      state.unsubscribeResize = null;
      state.unsubscribeMenuButton?.();
      state.unsubscribeMenuButton = null;
      state.unsubscribeTheme?.();
      state.unsubscribeTheme = null;

      if (state.settleTimer !== null) {
        clearTimeout(state.settleTimer);
        state.settleTimer = null;
      }

      runtimeStates.delete(this);
    },
  },
  methods: {
    onBack() {
      if (this.data.customBack) {
        this.triggerEvent("back");
        return;
      }

      const pages = getCurrentPages();

      if (pages.length > 1) {
        void wx.navigateBack();
      } else {
        void wx.reLaunch({
          url: this.data.fallbackUrl || "/pages/owner/home/index",
        });
      }
    },
    onRight() {
      this.triggerEvent("right");
    },
    scheduleSettledSync() {
      const state = getRuntimeState(this);

      if (state.settleTimer !== null) {
        clearTimeout(state.settleTimer);
      }

      state.settleTimer = setTimeout(() => {
        state.settleTimer = null;
        this.syncNavMetrics();
      }, POST_RESIZE_SETTLE_MS);
    },
    syncNavMetrics(
      overrideWindowWidth?: number,
      overrideWindowHeight?: number,
    ) {
      const metrics = getNavBarMetrics(20, overrideWindowWidth);
      const viewport =
        overrideWindowWidth !== undefined && overrideWindowHeight !== undefined
          ? getViewportMetrics({
              windowHeight: overrideWindowHeight,
              windowWidth: overrideWindowWidth,
            })
          : getViewportMetrics();
      const viewportClasses = buildViewportClass(viewport).split(" ");
      const isWide = viewportClasses.includes("vp-md");
      const navLeftInset = Math.max(16, viewport.safeAreaLeft + 16);
      const navRightInset = Math.max(
        metrics.capsuleRightInset,
        viewport.safeAreaRight + 16,
      );
      const totalHeight = Math.max(metrics.totalHeight, viewport.safeAreaTop);
      const titleSideInset = Math.max(
        navLeftInset + (this.data.back ? 40 : 0),
        navRightInset,
      );
      const titleMaxWidth = Math.max(
        96,
        viewport.windowWidth - titleSideInset * 2,
      );
      this.setData({
        ...metrics,
        isWide,
        navLeftInset,
        navRightInset,
        titleMaxWidth,
        titleSideInset,
        totalHeight,
      });
    },
  },
  pageLifetimes: {
    resize(size) {
      this.syncNavMetrics(size.size.windowWidth, size.size.windowHeight);
      this.scheduleSettledSync();
    },
    show() {
      this.syncNavMetrics();
      syncVerticalBarTheme();
    },
  },
  properties: {
    back: { type: Boolean, value: false },
    customBack: { type: Boolean, value: false },
    fallbackUrl: { type: String, value: "/pages/owner/home/index" },
    rightIcon: { type: String, value: "" },
    rightText: { type: String, value: "" },
    title: { type: String, value: "" },
    transparent: { type: Boolean, value: false },
  },
});
