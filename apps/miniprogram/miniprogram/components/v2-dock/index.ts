import type { ViewportMetrics } from "../../utils/wx-compat.js";

import { bindViewportMetrics, isWideViewport } from "../../utils/skyline.js";
import { getViewportMetrics, tapFeedback } from "../../utils/wx-compat.js";

type DockLayoutState = {
  dockPaddingStyle: string;
  isWide: boolean;
};

type DockTabDataset = {
  tab?: string;
};

const viewportUnbinders = new WeakMap<object, () => void>();

const computeDockLayout = (metrics: ViewportMetrics): DockLayoutState => {
  const isWide = isWideViewport(metrics);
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

Component({
  data: {
    badgeText: "",
    dockPaddingStyle:
      "padding-left: 16px; padding-right: 16px; padding-bottom: 16px;",
    isWide: false,
  },
  lifetimes: {
    attached() {
      this.setData({ badgeText: formatBadgeText(this.data.unpaidCount) });
      viewportUnbinders.get(this)?.();
      viewportUnbinders.set(
        this,
        bindViewportMetrics((metrics) => {
          this.applyLayout(computeDockLayout(metrics));
        }),
      );
    },
    detached() {
      viewportUnbinders.get(this)?.();
      viewportUnbinders.delete(this);
    },
  },
  methods: {
    applyLayout(nextLayout: DockLayoutState) {
      if (
        this.data.dockPaddingStyle === nextLayout.dockPaddingStyle &&
        this.data.isWide === nextLayout.isWide
      ) {
        return;
      }

      this.setData(nextLayout);
    },
    onAddTap() {
      tapFeedback();
      this.triggerEvent("add");
    },
    onSearchTap() {
      tapFeedback();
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

      tapFeedback();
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
