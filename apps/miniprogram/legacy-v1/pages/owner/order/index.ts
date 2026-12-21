import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../../../miniprogram/utils/skyline.js";
import type {
  DecoratedTask,
  DecoratedTaskVisit,
} from "../../../utils/format.js";

import {
  createApiError,
  expectArray,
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
  parseTaskInput,
  tapFeedback,
} from "../../../utils/format.js";

type ChatMessage = {
  content?: string;
  createdAt?: number | string;
  id?: string;
  senderName?: string;
  senderRole?: string;
};

type DisputeCategoryOption = {
  label: string;
  value: string;
};

type OwnerOrderPageCustom = {
  applyVisitView: (task: DecoratedTask, dayIndex: number) => void;
  closeChat: () => void;
  closeDisputeSheet: () => void;
  closeRating: () => void;
  confirmOrder: () => void;
  copyAddress: () => void;
  executeConfirmOrder: () => Promise<void>;
  executeRefund: (reason: string) => Promise<void>;
  loadMessages: () => Promise<void>;
  loadOrder: (
    showLoading?: boolean,
    preserveDaySelection?: boolean,
  ) => Promise<void>;
  noop: () => void;
  onChatInput: (event: WechatMiniprogram.Input) => void;
  onDisputeInput: (event: WechatMiniprogram.Input) => void;
  onRatingComment: (event: WechatMiniprogram.Input) => void;
  openChat: () => Promise<void>;
  openDisputeSheet: () => void;
  openRating: () => void;
  previewPhoto: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { src?: string }
    >,
  ) => void;
  rebookDirect: () => void;
  requestRefund: () => void;
  retry: () => void;
  selectDisputeCategory: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { value?: string }
    >,
  ) => void;
  selectStar: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { value?: number | string }
    >,
  ) => void;
  selectVisitDay: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { day?: number | string }
    >,
  ) => void;
  sendChat: () => Promise<void>;
  submitDispute: () => Promise<void>;
  submitRating: () => Promise<void>;
};

type OwnerOrderPageData = {
  actionLoading: boolean;
  activeDayIndex: number;
  activeProof: null | OwnerProofView;
  activeVisit: DecoratedTaskVisit | null;
  chatDraft: string;
  chatSending: boolean;
  disputeCategories: DisputeCategoryOption[];
  disputeCategory: string;
  disputeDesc: string;
  error: string;
  id: string;
  loading: boolean;
  messages: ChatMessage[];
  ratingComment: string;
  showChat: boolean;
  showDispute: boolean;
  showRating: boolean;
  skyline: SkylineShellState;
  starOptions: Array<{ value: number }>;
  stars: number;
  task: DecoratedTask | null;
  timeline: TimelineStep[];
};

type OwnerProofView = {
  allProofPhotos: string[];
  arriveDistanceText: string;
  arrivedTimeText: string;
  arrivePhotoUrl: string;
  checklistDoneCount: number;
  checklistStatus: Array<{ done: boolean; label: string }>;
  checklistTotalCount: number;
  durationText: string;
  hasAnyProof: boolean;
  isLive: boolean;
  leaveDistanceText: string;
  leavePhotoUrl: string;
  leftAt: boolean;
  leftTimeText: string;
  minDurationMinutes: number;
  processPhotoUrls: string[];
};

type TimelineStep = {
  current: boolean;
  done: boolean;
  isLast: boolean;
  key: string;
  label: string;
};

const skylineBindings = new WeakMap<object, SkylineShellBinding>();
const TIMELINE = [
  { key: "BOOKED", label: "已预约" },
  { key: "IN_SERVICE", label: "服务中" },
  { key: "PENDING_CONFIRM", label: "待验收" },
  { key: "COMPLETED", label: "已完成" },
];

const DISPUTE_CATEGORIES: DisputeCategoryOption[] = [
  { label: "照护未完成", value: "INCOMPLETE_SERVICE" },
  { label: "宠物安全异常", value: "PET_SAFETY" },
  { label: "门锁/财物异常", value: "PROPERTY_ISSUE" },
  { label: "未按时上门", value: "NO_SHOW" },
];

const isChatMessage = (value: unknown): value is ChatMessage => isRecord(value);

const parseChatMessages = (value: unknown): ChatMessage[] =>
  expectArray(value, "消息列表格式不正确").map((item) => {
    if (!isChatMessage(item)) {
      throw createApiError("消息格式不正确");
    }

    return item;
  });

const resolveOwnerDefaultDayIndex = (task: DecoratedTask): number => {
  if (!task.visits.length) {
    return 1;
  }

  const inService = task.visits.find((visit) => visit.isInService);

  if (inService) {
    return inService.dayIndex;
  }

  const completed = task.visits.filter((visit) => visit.isCompleted);
  const latestCompleted = completed[completed.length - 1];

  if (latestCompleted) {
    return latestCompleted.dayIndex;
  }

  return task.visits[0]?.dayIndex ?? 1;
};

const buildOwnerProofView = (
  task: DecoratedTask,
  visit: DecoratedTaskVisit | null,
): null | OwnerProofView => {
  const minDurationMinutes = task.fulfillment
    ? task.fulfillment.minDurationMinutes
    : 20;

  if (visit) {
    return {
      allProofPhotos: visit.allProofPhotos,
      arriveDistanceText: visit.arriveDistanceText,
      arrivedTimeText: visit.arrivedTimeText,
      arrivePhotoUrl: visit.arrivePhotoUrl,
      checklistDoneCount: visit.checklistDoneCount,
      checklistStatus: visit.checklistStatus,
      checklistTotalCount: visit.checklistTotalCount,
      durationText: visit.durationText,
      hasAnyProof: visit.hasAnyProof,
      isLive: visit.isInService,
      leaveDistanceText: visit.leaveDistanceText,
      leavePhotoUrl: visit.leavePhotoUrl,
      leftAt: Boolean(visit.completedAt),
      leftTimeText: visit.leftTimeText,
      minDurationMinutes,
      processPhotoUrls: visit.photoUrls,
    };
  }

  if (task.fulfillment) {
    return {
      allProofPhotos: task.fulfillment.allProofPhotos,
      arriveDistanceText: task.fulfillment.arriveDistanceText,
      arrivedTimeText: task.fulfillment.arrivedTimeText,
      arrivePhotoUrl: task.fulfillment.arrivePhotoUrl,
      checklistDoneCount: task.fulfillment.checklistDoneCount,
      checklistStatus: task.fulfillment.checklistStatus,
      checklistTotalCount: task.fulfillment.checklistTotalCount,
      durationText: task.fulfillment.durationText,
      hasAnyProof: task.fulfillment.hasAnyProof,
      isLive: task.status === "IN_SERVICE",
      leaveDistanceText: task.fulfillment.leaveDistanceText,
      leavePhotoUrl: task.fulfillment.leavePhotoUrl,
      leftAt: Boolean(task.fulfillment.leftAt),
      leftTimeText: task.fulfillment.leftTimeText,
      minDurationMinutes: task.fulfillment.minDurationMinutes,
      processPhotoUrls: task.fulfillment.processPhotoUrls,
    };
  }

  return null;
};

Page<OwnerOrderPageData, OwnerOrderPageCustom>({
  applyVisitView(task, dayIndex) {
    const activeVisit =
      task.visits.find((visit) => visit.dayIndex === dayIndex) ?? null;
    const activeProof = buildOwnerProofView(task, activeVisit);
    this.setData({
      activeDayIndex: dayIndex,
      activeProof,
      activeVisit,
    });
  },

  closeChat() {
    this.setData({ showChat: false });
  },

  closeDisputeSheet() {
    this.setData({ showDispute: false });
  },

  closeRating() {
    this.setData({ showRating: false });
  },

  confirmOrder() {
    const task = this.data.task;

    if (!task || this.data.actionLoading) {
      return;
    }

    wx.showModal({
      confirmColor: getModalConfirmColor("sage"),
      confirmText: "确认验收",
      content: "确认服务已完成且凭证无误？验收后托管资金将解锁并结算给宠护师。",
      success: (result) => {
        if (!result.confirm) {
          return;
        }

        void this.executeConfirmOrder();
      },
      title: "确认验收",
    });
  },

  copyAddress() {
    if (!this.data.task || !this.data.task.addressDetail) {
      return;
    }

    void wx.setClipboardData({ data: this.data.task.addressDetail });
  },

  data: {
    actionLoading: false,
    activeDayIndex: 1,
    activeProof: null,
    activeVisit: null,
    chatDraft: "",
    chatSending: false,
    disputeCategories: DISPUTE_CATEGORIES,
    disputeCategory: "INCOMPLETE_SERVICE",
    disputeDesc: "",
    error: "",
    id: "",
    loading: true,
    messages: [],
    ratingComment: "",
    showChat: false,
    showDispute: false,
    showRating: false,
    skyline: createSkylineShellDefaults(),
    starOptions: [1, 2, 3, 4, 5].map((value) => ({ value })),
    stars: 5,
    task: null,
    timeline: [],
  },

  async executeConfirmOrder() {
    this.setData({ actionLoading: true });

    try {
      await request(`/v1/orders/${this.data.id}/confirm`, {
        data: {},
        method: "POST",
      });
      void wx.showToast({ icon: "none", title: "验收完成，请为本次服务打分" });
      await this.loadOrder(false);

      if (this.data.task && !this.data.task.rated) {
        this.setData({ showRating: true });
      }
    } catch (error) {
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
    } finally {
      this.setData({ actionLoading: false });
    }
  },

  async executeRefund(reason) {
    this.setData({ actionLoading: true });

    try {
      await request(`/v1/orders/${this.data.id}/refunds`, {
        data: { reason },
        method: "POST",
      });
      void wx.showToast({ icon: "success", title: "退款申请已提交" });
      await this.loadOrder(false);
    } catch (error) {
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
    } finally {
      this.setData({ actionLoading: false });
    }
  },

  async loadMessages() {
    try {
      const messages = await requestData(
        `/v1/orders/${this.data.id}/messages`,
        parseChatMessages,
      );
      this.setData({ messages });
    } catch (error) {
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
    }
  },

  async loadOrder(showLoading = true, preserveDaySelection = false) {
    if (showLoading) {
      this.setData({ error: "", loading: true });
    }

    try {
      const task = await requestData(
        `/v1/orders/${this.data.id}?${q({ role: "owner" })}`,
        parseTaskInput,
      );

      if (["BIDDING", "PENDING_PAYMENT"].includes(task.status)) {
        void wx.redirectTo({
          url: `/pages/owner/task/index?id=${task.id || ""}`,
        });
        return;
      }

      const decorated = decorateTask(task);
      const statusForTimeline =
        task.status === "SETTLED" ? "COMPLETED" : task.status;
      const currentIndex = Math.max(
        0,
        TIMELINE.findIndex((item) => item.key === statusForTimeline),
      );
      const timeline = TIMELINE.map((item, index) => ({
        ...item,
        current: index === currentIndex,
        done: index <= currentIndex,
        isLast: index === TIMELINE.length - 1,
      }));
      const defaultDayIndex =
        preserveDaySelection &&
        decorated.visits.some((v) => v.dayIndex === this.data.activeDayIndex)
          ? this.data.activeDayIndex
          : resolveOwnerDefaultDayIndex(decorated);
      const activeVisit =
        decorated.visits.find((visit) => visit.dayIndex === defaultDayIndex) ??
        null;
      const activeProof = buildOwnerProofView(decorated, activeVisit);
      this.setData({
        activeDayIndex: defaultDayIndex,
        activeProof,
        activeVisit,
        error: "",
        loading: false,
        task: decorated,
        timeline,
      });
    } catch (error) {
      const message = getErrorMessage(error);
      this.setData({ error: message, loading: false });
      void wx.showToast({ icon: "none", title: message });
    }
  },

  noop() {},

  onChatInput(event) {
    this.setData({ chatDraft: event.detail.value });
  },

  onDisputeInput(event) {
    this.setData({ disputeDesc: event.detail.value });
  },

  onLoad(options) {
    skylineBindings.get(this)?.();
    skylineBindings.set(this, bindSkylineShell(this));

    if (!options.id) {
      void wx.showToast({ icon: "none", title: "缺少订单编号" });
      return;
    }

    this.setData({ id: options.id });
    void this.loadOrder();
  },

  onRatingComment(event) {
    this.setData({ ratingComment: event.detail.value });
  },

  onShow() {
    if (this.data.task) {
      void this.loadOrder(false, true);
    }
  },

  onUnload() {
    skylineBindings.get(this)?.();
    skylineBindings.delete(this);
  },

  async openChat() {
    tapFeedback();
    this.setData({ showChat: true });
    await this.loadMessages();
  },

  openDisputeSheet() {
    tapFeedback();
    this.setData({ showDispute: true });
  },

  openRating() {
    tapFeedback();
    this.setData({ showRating: true });
  },

  previewPhoto(event) {
    const current = event.currentTarget.dataset.src || "";
    const activeProof = this.data.activeProof;
    const task = this.data.task;
    const urls =
      activeProof && activeProof.allProofPhotos.length > 0
        ? activeProof.allProofPhotos
        : task?.photos || [];

    if (!urls.length) {
      return;
    }

    void wx.previewImage({ current, urls });
  },

  rebookDirect() {
    tapFeedback();
    const winner = this.data.task?.winner;

    if (winner && winner.id) {
      void wx.navigateTo({
        url: `/pages/owner/publish/index?mode=direct&sitterId=${encodeURIComponent(winner.id)}&sitterName=${encodeURIComponent(winner.name || "")}`,
      });
      return;
    }

    void wx.navigateTo({ url: "/pages/owner/publish/index" });
  },

  requestRefund() {
    const task = this.data.task;

    if (!task || !task.canRefund || this.data.actionLoading) {
      return;
    }

    void requestSubscribe(["ORDER_STATUS"]).then(() => {
      wx.showModal({
        confirmColor: getModalConfirmColor("warm"),
        confirmText: "提交退款",
        content: "退款审核通过后，费用将从托管通道原路退回微信支付账户。",
        editable: true,
        placeholderText: "请填写退款原因（选填）",
        success: (result) => {
          if (!result.confirm) {
            return;
          }

          const reason =
            (result.content || "").trim() || "主人申请取消服务并退款";
          void this.executeRefund(reason);
        },
        title: "取消并申请退款",
      });
    });
  },

  retry() {
    void this.loadOrder(true);
  },

  selectDisputeCategory(event) {
    this.setData({
      disputeCategory:
        event.currentTarget.dataset.value || "INCOMPLETE_SERVICE",
    });
  },

  selectStar(event) {
    this.setData({ stars: Number(event.currentTarget.dataset.value) });
  },

  selectVisitDay(event) {
    const task = this.data.task;
    const day = Number(event.currentTarget.dataset.day);

    if (!task || !day || day === this.data.activeDayIndex) {
      return;
    }

    tapFeedback();
    this.applyVisitView(task, day);
  },

  async sendChat() {
    const content = this.data.chatDraft.trim();

    if (!content || this.data.chatSending) {
      return;
    }

    this.setData({ chatSending: true });
    await requestSubscribe(["UNREAD_MESSAGE", "ORDER_STATUS"], {
      onceKey: "owner_chat",
    });

    try {
      await request(`/v1/orders/${this.data.id}/messages`, {
        data: { content },
        method: "POST",
      });
      this.setData({ chatDraft: "" });
      await this.loadMessages();
    } catch (error) {
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
    } finally {
      this.setData({ chatSending: false });
    }
  },

  async submitDispute() {
    const description = this.data.disputeDesc.trim();

    if (!description) {
      void wx.showToast({ icon: "none", title: "请填写异常说明" });
      return;
    }

    if (this.data.actionLoading) {
      return;
    }

    this.setData({ actionLoading: true });
    await requestSubscribe(["AUDIT_RESULT", "ORDER_STATUS"]);

    try {
      await request(`/v1/orders/${this.data.id}/disputes`, {
        data: { category: this.data.disputeCategory, description },
        method: "POST",
      });
      this.setData({ disputeDesc: "", showDispute: false });
      void wx.showToast({ icon: "success", title: "已上报并冻结结算" });
      await this.loadOrder(false);
    } catch (error) {
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
    } finally {
      this.setData({ actionLoading: false });
    }
  },

  async submitRating() {
    if (this.data.actionLoading) {
      return;
    }

    this.setData({ actionLoading: true });

    try {
      await request(`/v1/orders/${this.data.id}/rate`, {
        data: {
          comment: this.data.ratingComment.trim(),
          role: "OWNER",
          stars: this.data.stars,
        },
        method: "POST",
      });
      this.setData({ ratingComment: "", showRating: false });
      void wx.showToast({ icon: "success", title: "评价已提交" });
      await this.loadOrder(false);
    } catch (error) {
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
    } finally {
      this.setData({ actionLoading: false });
    }
  },
});
