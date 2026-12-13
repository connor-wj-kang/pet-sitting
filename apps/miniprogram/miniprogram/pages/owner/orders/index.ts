import type { DecoratedTask } from "../../../utils/format.js";

import { getErrorMessage, q, requestData } from "../../../utils/api.js";
import { decorateTask, parseTaskList } from "../../../utils/format.js";

type FilterOption = {
  label: string;
  selected: boolean;
  value: string;
};

type OwnerOrdersPageCustom = {
  goPublish: () => void;
  goTask: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { id?: string; orderId?: string; status?: string }
    >,
  ) => void;
  loadTasks: (showLoading?: boolean) => Promise<void>;
  retry: () => void;
  selectFilter: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { value?: string }
    >,
  ) => void;
};

type OwnerOrdersPageData = {
  error: string;
  filter: string;
  filters: FilterOption[];
  loading: boolean;
  tasks: DecoratedTask[];
};

const FILTERS = [
  { label: "全部", value: "all" },
  { label: "竞价中", value: "bidding" },
  { label: "履约中", value: "fulfilling" },
  { label: "已完成", value: "completed" },
];

Page<OwnerOrdersPageData, OwnerOrdersPageCustom>({
  data: {
    error: "",
    filter: "all",
    filters: FILTERS.map((item, index) => ({ ...item, selected: index === 0 })),
    loading: true,
    tasks: [],
  },

  goPublish() {
    void wx.navigateTo({ url: "/pages/owner/publish/index" });
  },

  goTask(event) {
    const { id = "", orderId = "", status = "" } = event.currentTarget.dataset;

    if (["BIDDING", "PENDING_PAYMENT"].includes(status) || !orderId) {
      void wx.navigateTo({ url: `/pages/owner/task/index?id=${id}` });
      return;
    }

    void wx.navigateTo({ url: `/pages/owner/order/index?id=${orderId}` });
  },

  async loadTasks(showLoading = true) {
    if (showLoading) {
      this.setData({ error: "", loading: true });
    }

    try {
      const tasks = await requestData(
        `/v1/owner/tasks?${q({ filter: this.data.filter })}`,
        parseTaskList,
      );
      this.setData({
        error: "",
        loading: false,
        tasks: tasks.map(decorateTask),
      });
    } catch (error) {
      this.setData({ error: getErrorMessage(error), loading: false });
    }
  },

  onLoad() {
    void this.loadTasks();
  },

  onPullDownRefresh() {
    void this.loadTasks(false).finally(() => {
      void wx.stopPullDownRefresh();
    });
  },

  onShow() {
    if (!this.data.loading) {
      void this.loadTasks(false);
    }
  },

  retry() {
    void this.loadTasks();
  },

  selectFilter(event) {
    const filter = event.currentTarget.dataset.value || "all";
    this.setData({
      filter,
      filters: FILTERS.map((item) => ({
        ...item,
        selected: item.value === filter,
      })),
    });
    void this.loadTasks();
  },
});
