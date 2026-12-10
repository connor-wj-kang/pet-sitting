import { q, request } from "../../../utils/api.js";
import {
  decorateTask,
  fmtTime,
  money,
  tapFeedback,
} from "../../../utils/format.js";

const DEAL_STATUSES = [
  "BOOKED",
  "IN_SERVICE",
  "PENDING_CONFIRM",
  "COMPLETED",
  "SETTLED",
];
const LOAD_ERROR_TEXT = "无法查看该任务，可能已被取消或无访问权限";

Page({
  changePrice(event) {
    const delta = Number(event.currentTarget.dataset.delta);
    const price = Math.max(20, this.data.price + delta);
    this.setData({ price });
    this.updateEstimate(price);
  },

  data: {
    agreement: null,
    agreementAccepted: false,
    agreementVersion: "",
    canFulfill: false,
    canQuote: false,
    errorText: "",
    feeText: "0",
    id: "",
    identityConfirmed: false,
    identityVerified: false,
    loadError: false,
    loading: true,
    message: "",
    myBidStatus: "",
    navTitle: "任务详情",
    price: 0,
    quoteTitle: "提交保密报价",
    receiveText: "0",
    submitting: false,
    task: null,
    visitRecordConfirmed: false,
  },

  goFulfill() {
    if (!this.data.canFulfill) {
      return;
    }
    wx.navigateTo({
      url: `/pages/student/fulfill/index?id=${this.data.task.orderId}`,
    });
  },

  goHall() {
    wx.reLaunch({ url: "/pages/student/hall/index" });
  },

  goIdentity() {
    wx.navigateTo({ url: "/pages/identity/index" });
  },

  async loadTask() {
    this.setData({ errorText: "", loadError: false, loading: true });
    try {
      const [task, agreement, identity] = await Promise.all([
        request(`/v1/tasks/${this.data.id}?${q({ role: "student" })}`),
        request("/v1/agreements/current?role=sitter"),
        request("/v1/identity/verification"),
      ]);
      const decorated = decorateTask(task);
      const verification = identity.verification || {};
      const myBidStatus = task.myBid ? task.myBid.status : "";
      const defaultPrice = task.myBid
        ? task.myBid.priceFen / 100
        : task.mode === "fixed"
          ? task.budgetFen / 100
          : Math.max(20, Math.round((task.budgetFen * 0.8) / 100));
      this.setData({
        agreement,
        agreementVersion: agreement.version,
        canFulfill:
          myBidStatus === "WON" &&
          DEAL_STATUSES.includes(task.status) &&
          Boolean(task.orderId),
        canQuote: task.status === "BIDDING" && task.remainingSec > 0,
        errorText: "",
        identityVerified: verification.status === "VERIFIED",
        loadError: false,
        loading: false,
        message: task.myBid ? task.myBid.message : "",
        myBidStatus,
        navTitle:
          myBidStatus === "WON" && DEAL_STATUSES.includes(task.status)
            ? "任务已成交"
            : "任务详情",
        price: defaultPrice,
        quoteTitle: task.myBid
          ? "更新报价"
          : task.mode === "fixed"
            ? "接受一口价"
            : "提交保密报价",
        task: decorated,
      });
      this.updateEstimate(defaultPrice);
    } catch (error) {
      this.setData({
        errorText: error.message || LOAD_ERROR_TEXT,
        loadError: true,
        loading: false,
      });
      wx.showToast({ icon: "none", title: error.message });
    }
  },

  onHide() {
    this.stopTimer();
  },

  onLoad(options) {
    if (!options.id) {
      wx.showToast({ icon: "none", title: "缺少任务编号" });
      return;
    }
    this.setData({ id: options.id });
  },

  onMessageInput(event) {
    this.setData({ message: event.detail.value });
  },

  onPriceInput(event) {
    const price = Number(event.detail.value) || 0;
    this.setData({ price: event.detail.value });
    this.updateEstimate(price);
  },

  onShow() {
    if (this.data.id) {
      this.loadTask();
      this.startTimer();
    }
  },

  onUnload() {
    this.stopTimer();
  },

  showAgreement() {
    wx.navigateTo({ url: "/pages/agreement/index?role=sitter" });
  },

  startTimer() {
    this.stopTimer();
    this.timer = setInterval(() => {
      const task = this.data.task;
      if (!task || task.status !== "BIDDING") {
        return;
      }
      const remainingSec = Math.max(0, task.remainingSec - 1);
      this.setData({
        canQuote: remainingSec > 0,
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

  async submitBid() {
    if (!this.data.task || !this.data.canQuote || this.data.submitting) {
      return;
    }
    if (!this.data.identityVerified) {
      wx.showModal({
        confirmText: "去认证",
        content: "报价前需要核验真实身份。实名资料审核通过后即可报价。",
        success: (result) => {
          if (result.confirm) {
            this.goIdentity();
          }
        },
        title: "请先完成实名认证",
      });
      return;
    }
    if (
      !this.data.identityConfirmed ||
      !this.data.visitRecordConfirmed ||
      !this.data.agreementAccepted
    ) {
      wx.showToast({
        icon: "none",
        title: "请逐项确认实名、上门记录和服务协议",
      });
      return;
    }
    if (!this.data.agreementVersion) {
      wx.showToast({ icon: "none", title: "协议版本加载失败，请刷新后重试" });
      return;
    }
    const price = Number(this.data.price);
    const budget = this.data.task.budgetFen / 100;
    if (!price || price < 20 || price > budget) {
      wx.showToast({ icon: "none", title: `报价需在 ¥20–¥${budget} 之间` });
      return;
    }
    tapFeedback();
    this.setData({ submitting: true });
    try {
      await request(`/v1/tasks/${this.data.id}/bids`, {
        data: {
          agreementAccepted: true,
          agreementItems: [
            "sitter_identity_truth",
            "sitter_visit_record",
            "service_agreement",
          ],
          agreementVersion: this.data.agreementVersion,
          message: this.data.message,
          priceFen: Math.round(price * 100),
        },
        method: "POST",
      });
      wx.showToast({
        icon: "success",
        title: this.data.task.myBid ? "报价已更新" : "报价已提交",
      });
      await this.loadTask();
    } catch (error) {
      wx.showToast({ icon: "none", title: error.message });
    } finally {
      this.setData({ submitting: false });
    }
  },

  toggleConsent(event) {
    const field = event.currentTarget.dataset.field;
    if (field) {
      this.setData({ [field]: !this.data[field] });
    }
  },

  updateEstimate(price) {
    const cents = Math.round((Number(price) || 0) * 100);
    const fee = Math.floor(cents * 0.1);
    this.setData({ feeText: money(fee), receiveText: money(cents - fee) });
  },
});
