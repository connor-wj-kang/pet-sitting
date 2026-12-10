import { request } from "../../../utils/api.js";
import { decorateTask, money } from "../../../utils/format.js";

const FILTERS = [
  { label: "进行中", value: "active" },
  { label: "已完成", value: "completed" },
  { label: "全部", value: "all" },
];

const MY_BID_STATUS_TEXT = {
  ACTIVE: "等待选择",
  EXPIRED: "已过期",
  INVALIDATED: "未中选",
  WON: "已中选",
};

const DEAL_STATUSES = [
  "BOOKED",
  "IN_SERVICE",
  "PENDING_CONFIRM",
  "COMPLETED",
  "SETTLED",
];

Page({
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
    tasks: [],
  },

  goHall() {
    wx.reLaunch({ url: "/pages/student/hall/index" });
  },

  async loadTasks() {
    this.setData({ loadError: false, loading: true });
    try {
      const tasks = await request("/v1/student/tasks");
      const allTasks = (tasks || []).map((task) => {
        const view = decorateTask(task);
        const myBidStatus = task.myBid ? task.myBid.status : "";
        const won = myBidStatus === "WON";
        return {
          ...view,
          myBidStatusText: task.myBid
            ? MY_BID_STATUS_TEXT[myBidStatus] || "等待选择"
            : "",
          myBidText: task.myBid ? money(task.myBid.priceFen) : "",
          won,
          wonActive: won && DEAL_STATUSES.includes(task.status),
        };
      });
      this.setData({ allTasks, loadError: false, loading: false });
      this.applyFilter(this.data.filter, allTasks);
    } catch (error) {
      this.setData({ loadError: true, loading: false });
      wx.showToast({ icon: "none", title: error.message });
    }
  },

  onPullDownRefresh() {
    this.loadTasks().finally(() => wx.stopPullDownRefresh());
  },

  onShow() {
    this.loadTasks();
  },

  openTask(event) {
    const task = this.data.allTasks.find(
      (item) => item.id === event.currentTarget.dataset.id,
    );
    if (!task) {
      return;
    }
    if (task.wonActive && task.orderId) {
      wx.navigateTo({ url: `/pages/student/fulfill/index?id=${task.orderId}` });
    } else {
      wx.navigateTo({ url: `/pages/student/task/index?id=${task.id}` });
    }
  },

  selectFilter(event) {
    const filter = event.currentTarget.dataset.value;
    this.setData({ filter });
    this.applyFilter(filter, this.data.allTasks);
  },
});
