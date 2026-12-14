import {
  getViewportMetrics,
  subscribeWindowResize,
} from "../../utils/wx-compat.js";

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
    activeIcon: "/assets/icons/tab-hall-active.svg",
    icon: "/assets/icons/tab-hall.svg",
    key: "hall",
    label: "大厅",
    url: "/pages/student/hall/index",
  },
  {
    activeIcon: "/assets/icons/tab-tasks-active.svg",
    icon: "/assets/icons/tab-tasks.svg",
    key: "tasks",
    label: "任务",
    url: "/pages/student/tasks/index",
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
    safeAreaLeft: 0,
    safeAreaRight: 0,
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
        this.setData({
          safeAreaLeft: metrics.safeAreaLeft,
          safeAreaRight: metrics.safeAreaRight,
        });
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
      this.setData({
        safeAreaLeft: metrics.safeAreaLeft,
        safeAreaRight: metrics.safeAreaRight,
      });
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
