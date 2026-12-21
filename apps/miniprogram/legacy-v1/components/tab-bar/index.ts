import type { ViewportMetrics } from "../../../miniprogram/utils/wx-compat.js";

import { buildViewportClass } from "../../../miniprogram/utils/skyline.js";
import {
  getViewportMetrics,
  subscribeWindowResize,
} from "../../../miniprogram/utils/wx-compat.js";

type TabBarLayoutState = {
  barStyle: string;
  dockStyle: string;
  isExpanded: boolean;
  isWide: boolean;
};

type TabBarRuntimeState = {
  unsubscribeResize: (() => void) | null;
};

type TabDataset = {
  key?: string;
  url?: string;
};

type TabItem = {
  activeIcon: string;
  icon: string;
  key: string;
  label: string;
  url: string;
};

const runtimeStates = new WeakMap<object, TabBarRuntimeState>();

const getRuntimeState = (instance: object): TabBarRuntimeState => {
  const existing = runtimeStates.get(instance);

  if (existing) {
    return existing;
  }

  const created: TabBarRuntimeState = {
    unsubscribeResize: null,
  };
  runtimeStates.set(instance, created);

  return created;
};

const computeTabBarLayout = (metrics: ViewportMetrics): TabBarLayoutState => {
  const tokens = buildViewportClass(metrics).split(" ");
  const isWide = tokens.includes("vp-md");
  const isExpanded = tokens.includes("vp-lg");

  if (isWide) {
    const left = Math.max(20, metrics.safeAreaLeft);
    const right = Math.max(20, metrics.safeAreaRight);
    const bottom = 12 + metrics.safeAreaBottom;

    return {
      barStyle: "",
      dockStyle: `padding-left: ${String(left)}px; padding-right: ${String(right)}px; padding-bottom: ${String(bottom)}px;`,
      isExpanded,
      isWide,
    };
  }

  const left = Math.max(8, metrics.safeAreaLeft);
  const right = Math.max(8, metrics.safeAreaRight);
  const bottom = 8 + metrics.safeAreaBottom;

  return {
    barStyle: `padding-left: ${String(left)}px; padding-right: ${String(right)}px; padding-bottom: ${String(bottom)}px;`,
    dockStyle: "",
    isExpanded,
    isWide,
  };
};

const OWNER_TABS: TabItem[] = [
  {
    activeIcon: "/assets/icons/tab-home-active.svg",
    icon: "/assets/icons/tab-home.svg",
    key: "home",
    label: "首页",
    url: "/pages/owner/home/index",
  },
  {
    activeIcon: "/assets/icons/tab-community-active.svg",
    icon: "/assets/icons/tab-community.svg",
    key: "community",
    label: "时光",
    url: "/pages/community/index?role=owner",
  },
  {
    activeIcon: "/assets/icons/tab-orders-active.svg",
    icon: "/assets/icons/tab-orders.svg",
    key: "orders",
    label: "订单",
    url: "/pages/owner/orders/index",
  },
  {
    activeIcon: "/assets/icons/tab-me-active.svg",
    icon: "/assets/icons/tab-me.svg",
    key: "me",
    label: "我的",
    url: "/pages/owner/me/index",
  },
];

const STUDENT_TABS: TabItem[] = [
  {
    activeIcon: "/assets/icons/tab-tasks-active.svg",
    icon: "/assets/icons/tab-tasks.svg",
    key: "workbench",
    label: "工作台",
    url: "/pages/student/workbench/index",
  },
  {
    activeIcon: "/assets/icons/tab-hall-active.svg",
    icon: "/assets/icons/tab-hall.svg",
    key: "hall",
    label: "大厅",
    url: "/pages/student/hall/index",
  },
  {
    activeIcon: "/assets/icons/tab-earnings-active.svg",
    icon: "/assets/icons/tab-earnings.svg",
    key: "earnings",
    label: "收益",
    url: "/pages/student/earnings/index",
  },
  {
    activeIcon: "/assets/icons/tab-me-sage-active.svg",
    icon: "/assets/icons/tab-me.svg",
    key: "verify",
    label: "我的",
    url: "/pages/student/verify/index",
  },
];

Component({
  data: {
    barStyle: "padding-left: 8px; padding-right: 8px; padding-bottom: 8px;",
    dockStyle: "",
    isExpanded: false,
    isWide: false,
    tabs: OWNER_TABS,
  },
  lifetimes: {
    attached() {
      const state = getRuntimeState(this);
      this.setData({
        tabs: this.data.role === "student" ? STUDENT_TABS : OWNER_TABS,
      });
      this.syncViewportInsets();
      state.unsubscribeResize = subscribeWindowResize((metrics) => {
        this.applyLayout(computeTabBarLayout(metrics));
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
    applyLayout(next: TabBarLayoutState) {
      if (
        this.data.barStyle === next.barStyle &&
        this.data.dockStyle === next.dockStyle &&
        this.data.isExpanded === next.isExpanded &&
        this.data.isWide === next.isWide
      ) {
        return;
      }

      this.setData(next);
    },
    onTap(
      event: WechatMiniprogram.TouchEvent<
        Record<string, never>,
        Record<string, never>,
        TabDataset
      >,
    ) {
      const { key, url } = event.currentTarget.dataset;

      if (!url || key === this.data.active) {
        return;
      }

      if (typeof wx.vibrateShort === "function") {
        void wx.vibrateShort({ type: "light" });
      }

      void wx.reLaunch({ url });
    },
    syncViewportInsets(
      overrideWindowWidth?: number,
      overrideWindowHeight?: number,
    ) {
      const metrics =
        overrideWindowWidth !== undefined && overrideWindowHeight !== undefined
          ? getViewportMetrics({
              windowHeight: overrideWindowHeight,
              windowWidth: overrideWindowWidth,
            })
          : getViewportMetrics();
      this.applyLayout(computeTabBarLayout(metrics));
    },
  },
  observers: {
    role(value: string) {
      this.setData({ tabs: value === "student" ? STUDENT_TABS : OWNER_TABS });
    },
  },
  pageLifetimes: {
    resize(size) {
      this.syncViewportInsets(size.size.windowWidth, size.size.windowHeight);
    },
    show() {
      this.syncViewportInsets();
    },
  },
  properties: {
    active: { type: String, value: "home" },
    role: { type: String, value: "owner" },
  },
});
