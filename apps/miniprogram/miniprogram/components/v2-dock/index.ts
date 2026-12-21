import type { ViewportMetrics } from "../../utils/wx-compat.js";

import { buildViewportClass } from "../../utils/skyline.js";
import {
  getViewportMetrics,
  subscribeWindowResize,
} from "../../utils/wx-compat.js";

type DockLayoutState = {
  dockPaddingStyle: string;
  isWide: boolean;
};

type DockRuntimeState = {
  unsubscribeResize: (() => void) | null;
};

type DockTabDataset = {
  tab?: string;
};

const runtimeStates = new WeakMap<object, DockRuntimeState>();

const getRuntimeState = (instance: object): DockRuntimeState => {
  const existing = runtimeStates.get(instance);

  if (existing) {
    return existing;
  }

  const created: DockRuntimeState = {
    unsubscribeResize: null,
  };
  runtimeStates.set(instance, created);

  return created;
};

const computeDockLayout = (metrics: ViewportMetrics): DockLayoutState => {
  const tokens = buildViewportClass(metrics).split(" ");
  const isWide = tokens.includes("vp-md");
  const left = Math.max(isWide ? 24 : 16, metrics.safeAreaLeft);
  const right = Math.max(isWide ? 24 : 16, metrics.safeAreaRight);
  const bottom = Math.max(16, metrics.safeAreaBottom + 10);

  return {
    dockPaddingStyle: `padding-left: ${String(left)}px; padding-right: ${String(right)}px; padding-bottom: ${String(bottom)}px;`,
    isWide,
  };
};

const formatBadgeText = (count: number): string => {
  if (!Number.isFinite(count) || count <= 0) {
    return "";
  }

  return count > 99 ? "99+" : String(Math.floor(count));
};

const triggerLightHaptic = (): void => {
  if (typeof wx.vibrateShort === "function") {
    void wx.vibrateShort({ type: "light" });
  }
};

Component({
  data: {
    badgeText: "",
    dockPaddingStyle:
      "padding-left: 16px; padding-right: 16px; padding-bottom: 18px;",
    isWide: false,
  },
  lifetimes: {
    attached() {
      const state = getRuntimeState(this);
      this.setData({ badgeText: formatBadgeText(this.data.unpaidCount) });
      this.syncLayout();
      state.unsubscribeResize = subscribeWindowResize((metrics) => {
        this.applyLayout(computeDockLayout(metrics));
      });
    },
    detached() {
      const state = runtimeStates.get(this);

      if (!state) {
        return;
      }

      state.unsubscribeResize?.();
      state.unsubscribeResize = null;
      runtimeStates.delete(this);
    },
  },
  methods: {
    applyLayout(next: DockLayoutState) {
      if (
        this.data.dockPaddingStyle === next.dockPaddingStyle &&
        this.data.isWide === next.isWide
      ) {
        return;
      }

      this.setData(next);
    },
    onAddTap() {
      triggerLightHaptic();
      this.triggerEvent("add");
    },
    onSearchTap() {
      triggerLightHaptic();
      this.triggerEvent("search");
    },
    onTabTap(
      event: WechatMiniprogram.TouchEvent<
        Record<string, never>,
        Record<string, never>,
        DockTabDataset
      >,
    ) {
      const { tab } = event.currentTarget.dataset;

      if (!tab || tab === this.data.activeTab) {
        return;
      }

      triggerLightHaptic();
      this.triggerEvent("tabchange", { tab });
    },
    syncLayout(overrideWindowWidth?: number, overrideWindowHeight?: number) {
      const metrics =
        overrideWindowWidth !== undefined && overrideWindowHeight !== undefined
          ? getViewportMetrics({
              windowHeight: overrideWindowHeight,
              windowWidth: overrideWindowWidth,
            })
          : getViewportMetrics();
      this.applyLayout(computeDockLayout(metrics));
    },
  },
  observers: {
    unpaidCount(value: number) {
      const badgeText = formatBadgeText(value);

      if (badgeText !== this.data.badgeText) {
        this.setData({ badgeText });
      }
    },
  },
  pageLifetimes: {
    resize(size) {
      this.syncLayout(size.size.windowWidth, size.size.windowHeight);
    },
    show() {
      this.syncLayout();
    },
  },
  properties: {
    activeTab: { type: String, value: "today" },
    minimized: { type: Boolean, value: false },
    unpaidCount: { type: Number, value: 0 },
  },
});
