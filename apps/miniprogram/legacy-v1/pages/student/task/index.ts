import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../../../miniprogram/utils/skyline.js";
import type { DecoratedTask } from "../../../utils/format.js";

import {
  createApiError,
  getErrorMessage,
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
  decorateTask,
  fmtTime,
  formatRatePercent,
  money,
  parseTaskInput,
  tapFeedback,
} from "../../../utils/format.js";

type AgreementInfo = {
  title?: string;
  version: string;
};

type IdentityResponse = {
  verification?: {
    status?: string;
  };
};

type StudentConsentField =
  "agreementAccepted" | "identityConfirmed" | "visitRecordConfirmed";

type StudentTaskPageCustom = {
  changePrice: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { delta?: number | string }
    >,
  ) => void;
  declineDirect: () => void;
  executeDeclineDirect: () => Promise<void>;
  goFulfill: () => void;
  goHall: () => void;
  goIdentity: () => void;
  loadTask: () => Promise<void>;
  onMessageInput: (event: WechatMiniprogram.Input) => void;
  onPriceInput: (event: WechatMiniprogram.Input) => void;
  showAgreement: () => void;
  startTimer: () => void;
  stopTimer: () => void;
  submitBid: () => Promise<void>;
  timer?: null | ReturnType<typeof setInterval>;
  toggleConsent: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { field?: string }
    >,
  ) => void;
  updateEstimate: (price: number) => void;
};

type StudentTaskPageData = {
  agreement: AgreementInfo | null;
  agreementAccepted: boolean;
  agreementVersion: string;
  canFulfill: boolean;
  canQuote: boolean;
  errorText: string;
  feeRateLabel: string;
  feeText: string;
  id: string;
  identityConfirmed: boolean;
  identityVerified: boolean;
  loadError: boolean;
  loading: boolean;
  message: string;
  myBidStatus: string;
  navTitle: string;
  price: number | string;
  quoteTitle: string;
  receiveText: string;
  skyline: SkylineShellState;
  submitting: boolean;
  task: DecoratedTask | null;
  visitRecordConfirmed: boolean;
};

const DEAL_STATUSES = [
  "BOOKED",
  "DISPUTED",
  "IN_SERVICE",
  "PENDING_CONFIRM",
  "COMPLETED",
  "SETTLED",
];
const LOAD_ERROR_TEXT = "无法查看该任务，可能已被取消或无访问权限";
const skylineBindings = new WeakMap<object, SkylineShellBinding>();

const isStudentConsentField = (value: unknown): value is StudentConsentField =>
  value === "agreementAccepted" ||
  value === "identityConfirmed" ||
  value === "visitRecordConfirmed";

const isAgreementInfo = (value: unknown): value is AgreementInfo =>
  isRecord(value) && typeof value.version === "string";

const parseAgreementInfo = (value: unknown): AgreementInfo => {
  if (!isAgreementInfo(value)) {
    throw createApiError("协议数据格式不正确");
  }

  return value;
};

const isIdentityResponse = (value: unknown): value is IdentityResponse =>
  isRecord(value) &&
  (value.verification === undefined || isRecord(value.verification));

const parseIdentityResponse = (value: unknown): IdentityResponse => {
  if (!isIdentityResponse(value)) {
    throw createApiError("实名状态格式不正确");
  }

  return value;
};

Page<StudentTaskPageData, StudentTaskPageCustom>({
  changePrice(event) {
    tapFeedback();
    const delta = Number(event.currentTarget.dataset.delta);
    const price = Math.max(20, (Number(this.data.price) || 0) + delta);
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
    feeRateLabel: "平台服务费",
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
    skyline: createSkylineShellDefaults(),
    submitting: false,
    task: null,
    visitRecordConfirmed: false,
  },

  declineDirect() {
    if (!this.data.task?.isDirect || this.data.submitting) {
      return;
    }

    tapFeedback();
    wx.showModal({
      confirmColor: getModalConfirmColor("danger"),
      confirmText: "暂不接单",
      content: "婉拒后该直约邀请会取消并通知主人，主人可重新选择其他宠护师。",
      success: (result) => {
        if (!result.confirm) {
          return;
        }

        void this.executeDeclineDirect();
      },
      title: "暂不方便接单",
    });
  },

  async executeDeclineDirect() {
    if (this.data.submitting) {
      return;
    }

    this.setData({ submitting: true });

    try {
      await request(`/v1/tasks/${this.data.id}/decline`, {
        data: {},
        method: "POST",
      });
      void wx.showToast({ icon: "none", title: "已婉拒本次直约" });
      setTimeout(() => {
        void wx.reLaunch({ url: "/pages/student/tasks/index" });
      }, 400);
    } catch (error) {
      this.setData({ submitting: false });
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
    }
  },

  goFulfill() {
    if (!this.data.canFulfill || !this.data.task?.orderId) {
      return;
    }

    void wx.navigateTo({
      url: `/pages/student/fulfill/index?id=${this.data.task.orderId}`,
    });
  },

  goHall() {
    void wx.reLaunch({ url: "/pages/student/hall/index" });
  },

  goIdentity() {
    void wx.navigateTo({ url: "/pages/identity/index" });
  },

  async loadTask() {
    this.setData({ errorText: "", loadError: false, loading: true });

    try {
      const [task, agreement, identity] = await Promise.all([
        requestData(
          `/v1/tasks/${this.data.id}?${q({ role: "student" })}`,
          parseTaskInput,
        ),
        requestData("/v1/agreements/current?role=sitter", parseAgreementInfo),
        requestData("/v1/identity/verification", parseIdentityResponse),
      ]);
      const decorated = decorateTask(task);
      const verification = identity.verification || {};
      const myBidStatus = task.myBid ? task.myBid.status : "";
      const budgetFen = task.budgetFen ?? 0;
      const defaultPrice = task.myBid
        ? task.myBid.priceFen / 100
        : task.mode === "fixed" || task.mode === "direct"
          ? budgetFen / 100
          : Math.max(20, Math.round((budgetFen * 0.8) / 100));
      this.setData({
        agreement,
        agreementVersion: agreement.version,
        canFulfill:
          myBidStatus === "WON" &&
          DEAL_STATUSES.includes(task.status) &&
          Boolean(task.orderId),
        canQuote: task.status === "BIDDING" && (task.remainingSec ?? 0) > 0,
        errorText: "",
        identityVerified: verification.status === "VERIFIED",
        loadError: false,
        loading: false,
        message: task.myBid?.message || "",
        myBidStatus,
        navTitle:
          myBidStatus === "WON" && DEAL_STATUSES.includes(task.status)
            ? "任务已成交"
            : task.mode === "direct" && task.status === "BIDDING"
              ? "指定直约邀请"
              : "任务详情",
        price: defaultPrice,
        quoteTitle:
          task.mode === "direct"
            ? "确认接单"
            : task.myBid
              ? "更新报价"
              : task.mode === "fixed"
                ? "接受一口价"
                : "提交保密报价",
        task: decorated,
      });
      this.updateEstimate(defaultPrice);
    } catch (error) {
      this.setData({
        errorText: getErrorMessage(error, LOAD_ERROR_TEXT),
        loadError: true,
        loading: false,
      });
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
    }
  },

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
      void this.loadTask();
      this.startTimer();
    }
  },

  onUnload() {
    skylineBindings.get(this)?.();
    skylineBindings.delete(this);
    this.stopTimer();
  },

  showAgreement() {
    void wx.navigateTo({ url: "/pages/agreement/index?role=sitter" });
  },

  startTimer() {
    this.stopTimer();
    this.timer = setInterval(() => {
      const task = this.data.task;

      if (!task || task.status !== "BIDDING") {
        return;
      }

      const remainingSec = Math.max(0, (task.remainingSec ?? 0) - 1);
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
        confirmColor: getModalConfirmColor("sage"),
        confirmText: "去实名并接单",
        content:
          "实名不是为了管你：① 信用背书拿高价，业主才敢放心开密码锁；② 平台协议与履约留痕兜底，避免丢物或宠物异常纠纷背锅。1 分钟提交即可接单。",
        success: (result) => {
          if (result.confirm) {
            this.goIdentity();
          }
        },
        title: "接单前最后一步：18+ 实名核验",
      });
      return;
    }

    if (
      !this.data.identityConfirmed ||
      !this.data.visitRecordConfirmed ||
      !this.data.agreementAccepted
    ) {
      void wx.showToast({
        icon: "none",
        title: "请逐项确认实名、上门记录和服务协议",
      });
      return;
    }

    if (!this.data.agreementVersion) {
      void wx.showToast({
        icon: "none",
        title: "协议版本加载失败，请刷新后重试",
      });
      return;
    }

    const isDirect = this.data.task.isDirect;
    const isFixed = this.data.task.isFixed;
    const budget = (this.data.task.budgetFen ?? 0) / 100;
    const price = isDirect || isFixed ? budget : Number(this.data.price);

    if (!price || price < 20 || price > budget) {
      void wx.showToast({
        icon: "none",
        title: `报价需在 ¥20–¥${budget} 之间`,
      });
      return;
    }

    tapFeedback();
    this.setData({ submitting: true });
    await requestSubscribe(["ORDER_STATUS", "UNREAD_MESSAGE"]);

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
          priceFen:
            isDirect || isFixed
              ? this.data.task.budgetFen
              : Math.round(price * 100),
        },
        method: "POST",
      });
      void wx.showToast({
        icon: "success",
        title: isDirect
          ? "已确认接单，等待主人付款"
          : this.data.task.myBid
            ? "报价已更新"
            : "报价已提交",
      });
      await this.loadTask();
    } catch (error) {
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
    } finally {
      this.setData({ submitting: false });
    }
  },

  toggleConsent(event) {
    const field = event.currentTarget.dataset.field;

    if (isStudentConsentField(field)) {
      tapFeedback();
      this.setData({ [field]: !this.data[field] });
    }
  },

  updateEstimate(price) {
    const cents = Math.round((Number(price) || 0) * 100);
    const task = this.data.task;
    const earlyBirdApplied = Boolean(task?.earlyBirdApplied);
    const sitterFeeBps = earlyBirdApplied ? 0 : (task?.sitterFeeBps ?? 0);
    const fee = earlyBirdApplied
      ? 0
      : Math.floor((cents * sitterFeeBps) / 10000);
    this.setData({
      feeRateLabel: earlyBirdApplied
        ? "平台服务费（早鸟 0%）"
        : `平台服务费（${formatRatePercent(sitterFeeBps)}）`,
      feeText: money(fee),
      receiveText: money(cents - fee),
    });
  },
});
