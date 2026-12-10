import { q, request } from "../../../utils/api.js";
import { decorateTask } from "../../../utils/format.js";

const FILTERS = [
  { label: "全部", value: "all" },
  { label: "竞价中", value: "bidding" },
  { label: "履约中", value: "fulfilling" },
  { label: "已完成", value: "completed" },
];

Page({
  data: {
    error: "",
    filter: "all",
    filters: FILTERS.map((item, index) => ({ ...item, selected: index === 0 })),
    loading: true,
    tasks: [],
  },

  goPublish() {
    wx.navigateTo({ url: "/pages/owner/publish/index" });
  },

  goTask(event) {
    const { id, orderId, status } = event.currentTarget.dataset;
    if (["BIDDING", "PENDING_PAYMENT"].includes(status)) {
      wx.navigateTo({ url: `/pages/owner/task/index?id=${id}` });
      return;
    }
    wx.navigateTo({ url: `/pages/owner/order/index?id=${orderId}` });
  },

  async loadTasks(showLoading = true) {
    if (showLoading) {
      this.setData({ error: "", loading: true });
    }
    try {
      const tasks = await request(
        `/v1/owner/tasks?${q({ filter: this.data.filter })}`,
      );
      this.setData({
        error: "",
        loading: false,
        tasks: (tasks || []).map(decorateTask),
      });
    } catch (error) {
      this.setData({ error: error.message, loading: false });
    }
  },

  onLoad() {
    this.loadTasks();
  },

  onPullDownRefresh() {
    this.loadTasks(false).finally(() => wx.stopPullDownRefresh());
  },

  onShow() {
    if (!this.data.loading) {
      this.loadTasks(false);
    }
  },

  retry() {
    this.loadTasks();
  },

  selectFilter(event) {
    const filter = event.currentTarget.dataset.value;
    this.setData({
      filter,
      filters: FILTERS.map((item) => ({
        ...item,
        selected: item.value === filter,
      })),
    });
    this.loadTasks();
  },
});
