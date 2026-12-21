import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../../../miniprogram/utils/skyline.js";
import type { DecoratedTask } from "../../../utils/format.js";

import {
  getErrorMessage,
  requestData,
} from "../../../../miniprogram/utils/api.js";
import {
  bindSkylineShell,
  createSkylineShellDefaults,
} from "../../../../miniprogram/utils/skyline.js";
import { decorateTask, money, parseTaskList } from "../../../utils/format.js";

type FilterOption = {
  label: string;
  value: string;
};

type StudentTasksPageCustom = {
  applyFilter: (filter: string, allTasks: StudentTaskView[]) => void;
  goHall: () => void;
  loadTasks: () => Promise<void>;
  onRefresh: () => Promise<void>;
  openTask: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { id?: string }
    >,
  ) => void;
  selectFilter: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { value?: string }
    >,
  ) => void;
};

type StudentTasksPageData = {
  allTasks: StudentTaskView[];
  filter: string;
  filters: FilterOption[];
  loadError: boolean;
  loading: boolean;
  refreshing: boolean;
  skyline: SkylineShellState;
  tasks: StudentTaskView[];
};

type StudentTaskView = DecoratedTask & {
  myBidStatusText: string;
  myBidText: string;
  pendingDirect: boolean;
  won: boolean;
  wonActive: boolean;
};

const FILTERS: FilterOption[] = [
  { label: "进行中", value: "active" },
  { label: "已完成", value: "completed" },
  { label: "全部", value: "all" },
];

const MY_BID_STATUS_TEXT: Record<string, string> = {
  ACTIVE: "等待选择",
  EXPIRED: "已过期",
  INVALIDATED: "未中选",
  WON: "已中选",
};

const DEAL_STATUSES = [
  "BOOKED",
  "DISPUTED",
  "IN_SERVICE",
  "PENDING_CONFIRM",
  "COMPLETED",
  "SETTLED",
];

const skylineBindings = new WeakMap<object, SkylineShellBinding>();

Page<StudentTasksPageData, StudentTasksPageCustom>({
  applyFilter(filter, allTasks) {
    let tasks = allTasks;

    if (filter === "active") {
      tasks = allTasks.filter(
        (task) =>
          !["CANCELLED", "COMPLETED", "EXPIRED", "SETTLED"].includes(
            task.status,
          ),
      );
    } else if (filter === "completed") {
      tasks = allTasks.filter((task) =>
        ["COMPLETED", "SETTLED"].includes(task.status),
      );
    }

    this.setData({ tasks });
  },

  data: {
    allTasks: [],
    filter: "active",
    filters: FILTERS,
    loadError: false,
    loading: true,
    refreshing: false,
    skyline: createSkylineShellDefaults(),
    tasks: [],
  },

  goHall() {
    void wx.reLaunch({ url: "/pages/student/hall/index" });
  },

  async loadTasks() {
    if (!this.data.refreshing) {
      this.setData({ loadError: false, loading: true });
    }

    try {
      const tasks = await requestData("/v1/student/tasks", parseTaskList);
      const allTasks: StudentTaskView[] = tasks.map((task) => {
        const view = decorateTask(task);
        const myBidStatus = task.myBid ? task.myBid.status : "";
        const won = myBidStatus === "WON";
        const pendingDirect =
          task.mode === "direct" && task.status === "BIDDING" && !task.myBid;

        return {
          ...view,
          myBidStatusText: task.myBid
            ? MY_BID_STATUS_TEXT[myBidStatus] || "等待选择"
            : pendingDirect
              ? "指定直约 · 待确认"
              : "",
          myBidText: task.myBid ? money(task.myBid.priceFen) : "",
          pendingDirect,
          won,
          wonActive: won && DEAL_STATUSES.includes(task.status),
        };
      });
      this.setData({ allTasks, loadError: false, loading: false });
      this.applyFilter(this.data.filter, allTasks);
    } catch (error) {
      this.setData({ loadError: true, loading: false });
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
    }
  },

  onLoad() {
    skylineBindings.get(this)?.();
    skylineBindings.set(this, bindSkylineShell(this));
  },

  async onRefresh() {
    if (this.data.refreshing) {
      return;
    }

    this.setData({ refreshing: true });

    try {
      await this.loadTasks();
    } finally {
      this.setData({ refreshing: false });
    }
  },

  onShow() {
    void this.loadTasks();
  },

  onUnload() {
    skylineBindings.get(this)?.();
    skylineBindings.delete(this);
  },

  openTask(event) {
    const task = this.data.allTasks.find(
      (item) => item.id === event.currentTarget.dataset.id,
    );

    if (!task) {
      return;
    }

    if (task.wonActive && task.orderId) {
      void wx.navigateTo({
        url: `/pages/student/fulfill/index?id=${task.orderId}`,
      });
    } else {
      void wx.navigateTo({
        url: `/pages/student/task/index?id=${task.id || ""}`,
      });
    }
  },

  selectFilter(event) {
    const filter = event.currentTarget.dataset.value || "active";
    this.setData({ filter });
    this.applyFilter(filter, this.data.allTasks);
  },
});
