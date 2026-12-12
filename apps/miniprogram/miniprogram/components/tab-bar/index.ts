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
  data: { tabs: OWNER_TABS },
  lifetimes: {
    attached() {
      this.setData({
        tabs: this.data.role === "student" ? STUDENT_TABS : OWNER_TABS,
      });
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
  },
  observers: {
    role(value: string) {
      this.setData({ tabs: value === "student" ? STUDENT_TABS : OWNER_TABS });
    },
  },
  properties: {
    active: { type: String, value: "home" },
    role: { type: String, value: "owner" },
  },
});
