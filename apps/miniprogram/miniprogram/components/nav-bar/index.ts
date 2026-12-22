import type { ViewportMetrics } from "../../utils/wx-compat.js";

import { bindViewportMetrics, isWideViewport } from "../../utils/skyline.js";
import {
  getNavBarMetrics,
  getViewportMetrics,
  subscribeThemeChange,
  syncVerticalBarTheme,
} from "../../utils/wx-compat.js";

const DEFAULT_FALLBACK_URL = "/pages/v2/schedule/index";
const POST_RESIZE_SETTLE_MS = 120;

type NavBarRuntimeState = {
  settleTimer: null | ReturnType<typeof setTimeout>;
  unbindViewport: (() => void) | null;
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
    unbindViewport: null,
    unsubscribeTheme: null,
  };
  runtimeStates.set(instance, created);

  return created;
};

Component({
  data: {
    capsuleHeight: 32,
    capsuleTop: 26,
    isWide: false,
    navBottomPadding: 6,
    navLeftInset: 16,
    navRightInset: 104,
    titleMaxWidth: 167,
  },
  lifetimes: {
    attached() {
      const state = getRuntimeState(this);
      state.unbindViewport?.();
      state.unsubscribeTheme?.();
      let isInitial = true;
      state.unbindViewport = bindViewportMetrics((metrics) => {
        this.syncNavMetrics(metrics);

        if (isInitial) {
          isInitial = false;
          return;
        }

        this.scheduleSettledSync();
      });
      syncVerticalBarTheme();
      state.unsubscribeTheme = subscribeThemeChange((theme) => {
        syncVerticalBarTheme(theme);
      });
    },
    detached() {
      const state = runtimeStates.get(this);

      if (!state) {
        return;
      }

      state.unbindViewport?.();
      state.unbindViewport = null;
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
          url: this.data.fallbackUrl || DEFAULT_FALLBACK_URL,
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
    syncNavMetrics(viewport?: ViewportMetrics) {
      const resolvedViewport = viewport ?? getViewportMetrics();
      const metrics = getNavBarMetrics(20, resolvedViewport.windowWidth);
      const isWide = isWideViewport(resolvedViewport);
      const navLeftInset = Math.max(16, resolvedViewport.safeAreaLeft + 16);
      const navRightInset = Math.max(
        metrics.capsuleRightInset,
        resolvedViewport.safeAreaRight + 16,
      );
      const titleSideInset = Math.max(
        navLeftInset + (this.data.back ? 40 : 0),
        navRightInset,
      );
      const titleMaxWidth = Math.max(
        96,
        resolvedViewport.windowWidth - titleSideInset * 2,
      );
      this.setData({
        capsuleHeight: metrics.capsuleHeight,
        capsuleTop: metrics.capsuleTop,
        isWide,
        navBottomPadding: metrics.navBottomPadding,
        navLeftInset,
        navRightInset,
        titleMaxWidth,
      });
    },
  },
  pageLifetimes: {
    resize(size) {
      this.syncNavMetrics(getViewportMetrics(size.size));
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
    fallbackUrl: { type: String, value: DEFAULT_FALLBACK_URL },
    rightIcon: { type: String, value: "" },
    rightText: { type: String, value: "" },
    title: { type: String, value: "" },
    transparent: { type: Boolean, value: false },
  },
});
