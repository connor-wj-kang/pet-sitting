import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../../../miniprogram/utils/skyline.js";
import type { DecoratedBid, DecoratedTask } from "../../../utils/format.js";

import {
  createApiError,
  getErrorMessage,
  getErrorStatusCode,
  isRecord,
  q,
  request,
  requestData,
} from "../../../../miniprogram/utils/api.js";
import {
  bindSkylineShell,
  createSkylineShellDefaults,
} from "../../../../miniprogram/utils/skyline.js";
import { requestSubscribe } from "../../../../miniprogram/utils/subscribe.js";
import { getModalConfirmColor } from "../../../../miniprogram/utils/wx-compat.js";
import {
  decorateBid,
  decorateTask,
  fmtTime,
  parseTaskInput,
  tapFeedback,
} from "../../../utils/format.js";

type OwnerBid = DecoratedBid & {
  lowest: boolean;
};

type OwnerTaskPageCustom = {
  cancelTask: () => void;
  closeSheet: () => void;
  confirmAward: () => Promise<void>;
  executeCancelTask: () => Promise<void>;
  executePay: (orderId: string) => Promise<void>;
  goHome: () => void;
  goPublish: () => void;
  loadTask: () => Promise<void>;
  noop: () => void;
  pay: () => void;
  pickBid: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { id?: string }
    >,
  ) => void;
  reopen: () => Promise<void>;
  retry: () => void;
  startTimer: () => void;
  stopTimer: () => void;
  timer?: null | ReturnType<typeof setInterval>;
  waitForPayment: (
    orderId: string,
    paymentId: string,
  ) => Promise<"late" | "paid" | false>;
};

type OwnerTaskPageData = {
  actionLoading: boolean;
  bids: OwnerBid[];
  error: string;
  id: string;
  loading: boolean;
  navTitle: string;
  selectedBid: null | OwnerBid;
  showSheet: boolean;
  skyline: SkylineShellState;
  task: DecoratedTask | null;
};

type PaymentChallengeResponse = {
  params: WechatMiniprogram.RequestPaymentOption;
  paymentId: string;
};

type PaymentError = Error & {
  cancelled?: boolean;
};

const skylineBindings = new WeakMap<object, SkylineShellBinding>();

const isPaymentCancelled = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "cancelled" in error &&
  error.cancelled === true;

const isPaymentSignType = (
  value: unknown,
): value is WechatMiniprogram.RequestPaymentOption["signType"] =>
  value === undefined ||
  value === "MD5" ||
  value === "HMAC-SHA256" ||
  value === "RSA";

const isRequestPaymentOption = (
  value: unknown,
): value is WechatMiniprogram.RequestPaymentOption =>
  isRecord(value) &&
  typeof value.nonceStr === "string" &&
  typeof value.package === "string" &&
  typeof value.paySign === "string" &&
  typeof value.timeStamp === "string" &&
  isPaymentSignType(value.signType);

const parsePaymentChallengeResponse = (
  value: unknown,
): PaymentChallengeResponse => {
  if (
    !isRecord(value) ||
    typeof value.paymentId !== "string" ||
    !isRequestPaymentOption(value.params)
  ) {
    throw createApiError("支付参数格式不正确");
  }

  return {
    params: value.params,
    paymentId: value.paymentId,
  };
};

const requestPayment = (
  params: WechatMiniprogram.RequestPaymentOption,
): Promise<WechatMiniprogram.GeneralCallbackResult> =>
  new Promise((resolve, reject) => {
    wx.requestPayment({
      ...params,
      fail: (error) => {
        const message = error.errMsg || "微信支付未完成";

        if (message.includes("cancel")) {
          const cancelled: PaymentError = new Error("已取消支付");
          cancelled.cancelled = true;
          reject(cancelled);
          return;
        }

        reject(new Error(message));
      },
      success: resolve,
    });
  });

Page<OwnerTaskPageData, OwnerTaskPageCustom>({
  cancelTask() {
    const isDirect = Boolean(this.data.task?.isDirect);
    wx.showModal({
      confirmColor: getModalConfirmColor("danger"),
      confirmText: "确认撤单",
      content: isDirect
        ? "撤销后本次指定直约将取消；当前未付款，无需退款。"
        : "撤销后所有报价自动失效；当前未付款，无需退款。",
      success: (result) => {
        if (!result.confirm) {
          return;
        }

        void this.executeCancelTask();
      },
      title: isDirect ? "撤销直约" : "撤销任务",
    });
  },

  closeSheet() {
    if (!this.data.actionLoading) {
      this.setData({ showSheet: false });
    }
  },

  async confirmAward() {
    if (this.data.actionLoading || !this.data.selectedBid) {
      return;
    }

    this.setData({ actionLoading: true });
    await requestSubscribe(["ORDER_STATUS", "UNREAD_MESSAGE"]);

    try {
      await request(`/v1/tasks/${this.data.id}/award`, {
        data: { bidId: this.data.selectedBid.id },
        method: "POST",
      });
      this.setData({
        actionLoading: false,
        selectedBid: null,
        showSheet: false,
      });
      void wx.showToast({ icon: "none", title: "已锁定，请完成支付" });
      void this.loadTask();
    } catch (error) {
      this.setData({ actionLoading: false });
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
    }
  },

  data: {
    actionLoading: false,
    bids: [],
    error: "",
    id: "",
    loading: true,
    navTitle: "报价详情",
    selectedBid: null,
    showSheet: false,
    skyline: createSkylineShellDefaults(),
    task: null,
  },

  async executeCancelTask() {
    try {
      await request(`/v1/tasks/${this.data.id}/cancel`, {
        data: {},
        method: "POST",
      });
      void wx.showToast({ icon: "none", title: "任务已撤单" });
      setTimeout(() => {
        void wx.reLaunch({ url: "/pages/owner/home/index" });
      }, 400);
    } catch (error) {
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
    }
  },

  async executePay(orderId) {
    this.setData({ actionLoading: true });

    try {
      const challenge = await requestData(
        `/v1/orders/${orderId}/payments`,
        parsePaymentChallengeResponse,
        {
          data: {},
          method: "POST",
        },
      );
      await requestPayment(challenge.params);
      const paymentResult = await this.waitForPayment(
        orderId,
        challenge.paymentId,
      );

      if (paymentResult === "late") {
        this.setData({ actionLoading: false });
        void wx.showModal({
          content:
            "款项已支付成功，但订单资格已超时。系统已自动转入原路退款审核，请勿重复支付。",
          showCancel: false,
          title: "支付已超过保留时间",
        });
        return;
      }

      if (paymentResult !== "paid") {
        this.setData({ actionLoading: false });
        void wx.showModal({
          content:
            "微信已受理支付，但服务端尚未确认到账。请勿重复支付，稍后返回本页刷新。",
          showCancel: false,
          title: "支付结果确认中",
        });
        return;
      }

      void wx.showToast({ icon: "success", title: "支付成功" });
      setTimeout(() => {
        void wx.redirectTo({
          url: `/pages/owner/order/index?id=${orderId}`,
        });
      }, 450);
    } catch (error) {
      this.setData({ actionLoading: false });

      if (!isPaymentCancelled(error)) {
        void wx.showToast({ icon: "none", title: getErrorMessage(error) });
      }
    }
  },

  goHome() {
    void wx.reLaunch({ url: "/pages/owner/home/index" });
  },

  goPublish() {
    void wx.redirectTo({ url: "/pages/owner/publish/index" });
  },

  async loadTask() {
    try {
      const task = await requestData(
        `/v1/tasks/${this.data.id}?${q({ role: "owner" })}`,
        parseTaskInput,
      );

      if (
        !["BIDDING", "PENDING_PAYMENT"].includes(task.status) &&
        task.orderId
      ) {
        void wx.redirectTo({
          url: `/pages/owner/order/index?id=${task.orderId}`,
        });
        return;
      }

      const decorated = decorateTask(task);
      const bids: OwnerBid[] = (task.bids || [])
        .map(decorateBid)
        .map((bid, index, list) => ({
          ...bid,
          lowest: index === 0 && list.length > 1,
        }));
      this.setData({
        bids,
        error: "",
        loading: false,
        navTitle:
          task.status === "BIDDING"
            ? task.mode === "direct"
              ? "直约详情"
              : task.mode === "fixed"
                ? "一口价详情"
                : "报价详情"
            : task.status === "PENDING_PAYMENT"
              ? "待付款"
              : "任务详情",
        task: decorated,
      });
    } catch (error) {
      const message = getErrorMessage(error);
      this.setData({ error: message, loading: false });
      void wx.showToast({ icon: "none", title: message });
    }
  },

  noop() {},

  onHide() {
    this.stopTimer();
  },

  onLoad(options) {
    skylineBindings.get(this)?.();
    skylineBindings.set(this, bindSkylineShell(this));

    if (!options.id) {
      void wx.showToast({ icon: "none", title: "缺少任务编号" });
      return;
    }

    this.setData({ id: options.id });
  },

  onShow() {
    if (this.data.id) {
      void this.loadTask();
      this.startTimer();
    }
  },

  onUnload() {
    skylineBindings.get(this)?.();
    skylineBindings.delete(this);
    this.stopTimer();
  },

  pay() {
    const task = this.data.task;

    if (!task || !task.orderId || this.data.actionLoading) {
      return;
    }

    const orderId = task.orderId;
    const amountText = task.amountText;
    const feeDetail =
      task.ownerFeeFen > 0
        ? `（含基础服务费 ¥${task.baseAmountText} + 平台安心保障费 ¥${task.ownerFeeText}）`
        : "";

    void requestSubscribe(["ORDER_STATUS", "UNREAD_MESSAGE"]).then(() => {
      wx.showModal({
        confirmColor: getModalConfirmColor("warm"),
        confirmText: "确认支付",
        content: `确认通过微信支付 ¥${amountText}${feeDetail}？支付结果以微信回调为准。`,
        success: (result) => {
          if (!result.confirm) {
            return;
          }

          void this.executePay(orderId);
        },
        title: "确认支付",
      });
    });
  },

  pickBid(event) {
    tapFeedback();
    const bid =
      this.data.bids.find(
        (item) => item.id === event.currentTarget.dataset.id,
      ) || null;
    this.setData({ selectedBid: bid, showSheet: true });
  },

  async reopen() {
    const wasDirect = Boolean(this.data.task?.isDirect);
    this.setData({ actionLoading: true });

    try {
      await request(`/v1/tasks/${this.data.id}/reopen`, {
        data: {},
        method: "POST",
      });
      void wx.showToast({
        icon: "none",
        title: wasDirect
          ? "已改为公开一口价，等待附近宠护师接单"
          : "已重新开放竞价",
      });
      await this.loadTask();
      this.setData({ actionLoading: false });
      this.startTimer();
    } catch (error) {
      this.setData({ actionLoading: false });
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
    }
  },

  retry() {
    this.setData({ error: "", loading: true });
    void this.loadTask();
  },

  startTimer() {
    this.stopTimer();
    this.timer = setInterval(() => {
      const task = this.data.task;

      if (!task) {
        return;
      }

      const remainingSec = Math.max(0, (task.remainingSec ?? 0) - 1);
      const payRemainingSec = Math.max(0, (task.payRemainingSec ?? 0) - 1);
      this.setData({
        "task.payRemainingSec": payRemainingSec,
        "task.payRemainingText": fmtTime(payRemainingSec),
        "task.remainingSec": remainingSec,
        "task.remainingText": fmtTime(remainingSec),
      });
    }, 1000);
  },

  stopTimer() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  },

  async waitForPayment(orderId, paymentId) {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      try {
        const task = await requestData(
          `/v1/orders/${orderId}/payments/${paymentId}`,
          parseTaskInput,
        );

        if (task.order && task.order.status === "PAID") {
          return "paid";
        }

        if (task.order && task.order.paymentStatus === "PAID_LATE") {
          return "late";
        }
      } catch (error) {
        const statusCode = getErrorStatusCode(error);

        if (statusCode !== undefined && statusCode < 500) {
          throw error;
        }
      }

      await new Promise<void>((resolve) => {
        setTimeout(resolve, 1000);
      });
    }

    return false;
  },
});
