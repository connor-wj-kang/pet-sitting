import type {
  DecoratedTask,
  DecoratedTaskVisit,
} from "../../../utils/format.js";
import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../../utils/skyline.js";

import {
  createApiError,
  expectArray,
  getErrorMessage,
  isRecord,
  mediaUrl,
  q,
  request,
  requestData,
  upload,
} from "../../../utils/api.js";
import {
  decorateTask,
  fmtTime,
  parseTaskInput,
  tapFeedback,
} from "../../../utils/format.js";
import {
  bindSkylineShell,
  createSkylineShellDefaults,
} from "../../../utils/skyline.js";
import { requestSubscribe } from "../../../utils/subscribe.js";
import {
  chooseCompressedImages,
  getModalConfirmColor,
} from "../../../utils/wx-compat.js";

type ActiveProofSummary = {
  allProofPhotos: string[];
  arriveDistanceText: string;
  arrivedTimeText: string;
  arrivePhotoUrl: string;
  durationText: string;
  leaveDistanceText: string;
  leavePhotoUrl: string;
  leftTimeText: string;
  minDurationMinutes: number;
  processPhotoUrls: string[];
};

type ChatMessage = {
  content?: string;
  createdAt?: number | string;
  id?: string;
  senderName?: string;
  senderRole?: string;
};

type ChecklistItem = {
  done: boolean;
  label: string;
};

type DisputeCategoryOption = {
  label: string;
  value: string;
};

type EvidenceItem = {
  path: string;
  url: string;
};

type FulfillPageCustom = {
  _initialDayIndex?: null | number;
  _serviceTimer?: null | ReturnType<typeof setInterval>;
  applySelectedVisit: (
    task: DecoratedTask,
    dayIndex: number,
    preserveLocalChecklist: boolean,
  ) => void;
  captureCameraOnly: (
    count: number,
    onPaths: (paths: string[]) => void,
  ) => void;
  checkIn: () => void;
  chooseArrivePhoto: () => void;
  chooseLeavePhoto: () => void;
  choosePhotos: () => void;
  closeChat: () => void;
  closeDisputeSheet: () => void;
  complete: () => void;
  evidenceRefreshAt?: number;
  executeCheckIn: () => Promise<void>;
  executeComplete: () => Promise<void>;
  getLocationRequired: () => Promise<LocationCoords>;
  jumpToActionDay: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { day?: number | string }
    >,
  ) => void;
  loadMessages: () => Promise<void>;
  loadOrder: (
    showLoading?: boolean,
    preserveDaySelection?: boolean,
  ) => Promise<void>;
  noop: () => void;
  onChatInput: (event: WechatMiniprogram.Input) => void;
  onDisputeInput: (event: WechatMiniprogram.Input) => void;
  onEvidenceImageError: () => void;
  openChat: () => Promise<void>;
  openDisputeSheet: () => void;
  previewArrivePhoto: () => void;
  previewLeavePhoto: () => void;
  previewPhoto: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { src?: string }
    >,
  ) => void;
  previewProof: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { src?: string }
    >,
  ) => void;
  removeArrivePhoto: () => void;
  removeLeavePhoto: () => void;
  removePhoto: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { index?: number | string }
    >,
  ) => void;
  retry: () => void;
  selectDisputeCategory: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { value?: string }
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
  startServiceTimer: (
    task: DecoratedTask,
    activeVisit: DecoratedTaskVisit | null,
  ) => void;
  stopServiceTimer: () => void;
  submitDispute: () => Promise<void>;
  toggleCheckItem: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { index?: number | string }
    >,
  ) => Promise<void>;
};

type FulfillPageData = {
  actionLoading: boolean;
  activeDayIndex: number;
  activeProof: ActiveProofSummary | null;
  activeVisit: DecoratedTaskVisit | null;
  arrivePhoto: LocalPhoto | null;
  blockedByDayIndex: number;
  canCheckInActiveDay: boolean;
  canSubmitLeave: boolean;
  chatDraft: string;
  chatSending: boolean;
  checkedCount: number;
  checklistItems: ChecklistItem[];
  checklistSyncing: boolean;
  disputeCategories: DisputeCategoryOption[];
  disputeCategory: string;
  disputeDesc: string;
  elapsedClockText: string;
  elapsedSec: number;
  error: string;
  evidence: EvidenceItem[];
  id: string;
  isActiveDayBlockedByPrev: boolean;
  isActiveDayCompleted: boolean;
  isActiveDayInService: boolean;
  isFinalDay: boolean;
  leavePhoto: LocalPhoto | null;
  loading: boolean;
  messages: ChatMessage[];
  minDurationClockText: string;
  minDurationMinutes: number;
  minDurationSec: number;
  nextActionDayIndex: number;
  photos: LocalPhoto[];
  remainClockText: string;
  remainingDaysAfterActive: number;
  remainSec: number;
  showChat: boolean;
  showDispute: boolean;
  skyline: SkylineShellState;
  task: DecoratedTask | null;
  timerPercent: number;
};

type LocalPhoto = {
  path: string;
  src: string;
  url: string;
};

type LocationCoords = {
  latitude: number;
  longitude: number;
};

const SITTER_DISPUTE_CATEGORIES: DisputeCategoryOption[] = [
  { label: "门锁/无法入户", value: "ACCESS_ISSUE" },
  { label: "宠物应激/异常", value: "PET_HEALTH_RISK" },
  { label: "与描述严重不符", value: "INFO_MISMATCH" },
  { label: "人身/安全隐患", value: "SAFETY_ALERT" },
];

const skylineBindings = new WeakMap<object, SkylineShellBinding>();

const isChatMessage = (value: unknown): value is ChatMessage => isRecord(value);

const parseChatMessages = (value: unknown): ChatMessage[] =>
  expectArray(value, "消息列表格式不正确").map((item) => {
    if (!isChatMessage(item)) {
      throw createApiError("消息格式不正确");
    }

    return item;
  });

const parseRequestedDayIndex = (raw?: string): null | number => {
  if (!raw) {
    return null;
  }

  const trimmed = raw.trim();

  if (!/^[1-9]\d*$/.test(trimmed)) {
    return null;
  }

  const parsed = Number(trimmed);

  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
};

const resolveDefaultDayIndex = (task: DecoratedTask): number => {
  if (!task.visits.length) {
    return 1;
  }

  const inServiceVisit = task.visits.find((v) => v.isInService);

  if (inServiceVisit) {
    return inServiceVisit.dayIndex;
  }

  const nextPendingVisit = task.visits.find((v) => v.isPending);

  if (nextPendingVisit) {
    return nextPendingVisit.dayIndex;
  }

  const lastVisit = task.visits[task.visits.length - 1];

  return lastVisit ? lastVisit.dayIndex : 1;
};

const buildActiveProof = (
  task: DecoratedTask,
  activeVisit: DecoratedTaskVisit | null,
  minDurationMinutes: number,
): ActiveProofSummary | null => {
  if (activeVisit && activeVisit.hasAnyProof) {
    return {
      allProofPhotos: activeVisit.allProofPhotos,
      arriveDistanceText: activeVisit.arriveDistanceText,
      arrivedTimeText: activeVisit.arrivedTimeText,
      arrivePhotoUrl: activeVisit.arrivePhotoUrl,
      durationText: activeVisit.durationText,
      leaveDistanceText: activeVisit.leaveDistanceText,
      leavePhotoUrl: activeVisit.leavePhotoUrl,
      leftTimeText: activeVisit.leftTimeText,
      minDurationMinutes,
      processPhotoUrls: activeVisit.photoUrls,
    };
  }

  if (task.fulfillment) {
    return {
      allProofPhotos: task.fulfillment.allProofPhotos,
      arriveDistanceText: task.fulfillment.arriveDistanceText,
      arrivedTimeText: task.fulfillment.arrivedTimeText,
      arrivePhotoUrl: task.fulfillment.arrivePhotoUrl,
      durationText: task.fulfillment.durationText,
      leaveDistanceText: task.fulfillment.leaveDistanceText,
      leavePhotoUrl: task.fulfillment.leavePhotoUrl,
      leftTimeText: task.fulfillment.leftTimeText,
      minDurationMinutes: task.fulfillment.minDurationMinutes,
      processPhotoUrls: task.fulfillment.processPhotoUrls,
    };
  }

  return null;
};

Page<FulfillPageData, FulfillPageCustom>({
  applySelectedVisit(task, dayIndex, preserveLocalChecklist) {
    const activeVisit =
      task.visits.find((visit) => visit.dayIndex === dayIndex) ?? null;
    const totalDays = Math.max(task.visitDays, task.visits.length, 1);
    const isFinalDay = dayIndex >= totalDays;
    const remainingDaysAfterActive = Math.max(0, totalDays - dayIndex);
    const isOrderTerminalOrDisputed = [
      "COMPLETED",
      "DISPUTED",
      "PENDING_CONFIRM",
      "SETTLED",
    ].includes(task.status);
    const isActiveDayInService =
      task.status === "IN_SERVICE" &&
      (activeVisit ? activeVisit.isInService : true);
    const isActiveDayCompleted =
      isOrderTerminalOrDisputed || Boolean(activeVisit?.isCompleted);
    const unfinishedPrevVisit = activeVisit
      ? (task.visits.find(
          (visit) =>
            visit.dayIndex < activeVisit.dayIndex && !visit.isCompleted,
        ) ?? null)
      : null;
    const nextActionVisit =
      task.visits.find((visit) => visit.isInService) ??
      task.visits.find((visit) => visit.isPending) ??
      null;
    const canCheckInActiveDay =
      (task.status === "BOOKED" || task.status === "IN_SERVICE") &&
      !isActiveDayInService &&
      !isActiveDayCompleted &&
      unfinishedPrevVisit === null;
    const isActiveDayBlockedByPrev =
      (task.status === "BOOKED" || task.status === "IN_SERVICE") &&
      !isActiveDayInService &&
      !isActiveDayCompleted &&
      unfinishedPrevVisit !== null;

    const minDurationSec = task.fulfillment
      ? task.fulfillment.minDurationSeconds
      : 1200;
    const minDurationMinutes = Math.max(1, Math.round(minDurationSec / 60));
    const activeProof = buildActiveProof(task, activeVisit, minDurationMinutes);
    const proofPhotoUrls = activeProof
      ? activeProof.processPhotoUrls
      : task.photos;
    const evidence: EvidenceItem[] = proofPhotoUrls.map((url) => ({
      path: String(url).split("?")[0] ?? "",
      url,
    }));

    const serverDoneMap: Record<string, boolean> = {};
    const serverDone = activeVisit
      ? activeVisit.checklistDone
      : task.fulfillment?.checklistDone || [];

    for (const label of serverDone) {
      serverDoneMap[label] = true;
    }

    const prevMap: Record<string, boolean> = {};

    if (preserveLocalChecklist && this.data.activeDayIndex === dayIndex) {
      for (const item of this.data.checklistItems) {
        prevMap[item.label] = item.done;
      }
    }

    const autoDone = isActiveDayCompleted && serverDone.length === 0;
    const checklistItems: ChecklistItem[] = (task.checklist || []).map(
      (label) => ({
        done: autoDone || Boolean(serverDoneMap[label] || prevMap[label]),
        label,
      }),
    );
    const checkedCount = checklistItems.filter((i) => i.done).length;

    this.setData({
      activeDayIndex: dayIndex,
      activeProof,
      activeVisit,
      blockedByDayIndex: unfinishedPrevVisit ? unfinishedPrevVisit.dayIndex : 0,
      canCheckInActiveDay,
      checkedCount,
      checklistItems,
      error: "",
      evidence,
      isActiveDayBlockedByPrev,
      isActiveDayCompleted,
      isActiveDayInService,
      isFinalDay,
      loading: false,
      minDurationClockText: fmtTime(minDurationSec),
      minDurationMinutes,
      minDurationSec,
      nextActionDayIndex: nextActionVisit ? nextActionVisit.dayIndex : 0,
      remainingDaysAfterActive,
      task,
    });

    if (isActiveDayInService) {
      this.startServiceTimer(task, activeVisit);
    } else {
      this.stopServiceTimer();
    }
  },

  captureCameraOnly(count, onPaths) {
    chooseCompressedImages({
      count,
      onSelect: onPaths,
      sourceType: ["camera"],
    });
  },

  checkIn() {
    if (this.data.actionLoading || !this.data.canCheckInActiveDay) {
      return;
    }

    if (!this.data.arrivePhoto) {
      void wx.showToast({ icon: "none", title: "请先用相机现拍 1 张到门照" });
      return;
    }

    const dayPrefix = this.data.task?.isMultiDay
      ? `第 ${this.data.activeDayIndex} 天 · `
      : "";
    tapFeedback();
    wx.showModal({
      confirmColor: getModalConfirmColor("sage"),
      confirmText: "确认签到",
      content: `系统将核验当前 GPS（需在服务地址 500 米内）并上传到门照，签到后开启至少 ${this.data.minDurationMinutes} 分钟的服务计时。`,
      success: (result) => {
        if (!result.confirm) {
          return;
        }

        void this.executeCheckIn();
      },
      title: `${dayPrefix}核验定位并到门签到`,
    });
  },

  chooseArrivePhoto() {
    tapFeedback();
    this.captureCameraOnly(1, (paths) => {
      const firstPath = paths[0];

      if (!firstPath) {
        return;
      }

      this.setData({
        arrivePhoto: { path: firstPath, src: firstPath, url: "" },
      });
    });
  },

  chooseLeavePhoto() {
    tapFeedback();
    this.captureCameraOnly(1, (paths) => {
      const firstPath = paths[0];

      if (!firstPath) {
        return;
      }

      this.setData({
        leavePhoto: { path: firstPath, src: firstPath, url: "" },
      });
    });
  },

  choosePhotos() {
    const remaining = Math.max(0, 6 - this.data.photos.length);

    if (!remaining) {
      void wx.showToast({ icon: "none", title: "最多现拍 6 张过程凭证" });
      return;
    }

    tapFeedback();
    this.captureCameraOnly(remaining, (paths) => {
      const photos = this.data.photos.concat(
        paths.map((path) => ({ path, src: path, url: "" })),
      );
      this.setData({ photos });
    });
  },

  closeChat() {
    this.setData({ showChat: false });
  },

  closeDisputeSheet() {
    this.setData({ showDispute: false });
  },

  complete() {
    if (this.data.actionLoading || !this.data.isActiveDayInService) {
      return;
    }

    if (!this.data.canSubmitLeave) {
      void wx.showToast({
        icon: "none",
        title: `停留未满 ${this.data.minDurationMinutes} 分钟，还需 ${this.data.remainClockText}`,
      });
      return;
    }

    if (this.data.photos.length < 2) {
      void wx.showToast({
        icon: "none",
        title: "请用相机现拍至少 2 张过程实拍",
      });
      return;
    }

    if (!this.data.leavePhoto) {
      void wx.showToast({
        icon: "none",
        title: "离场前请用相机现拍 1 张关门/反锁照",
      });
      return;
    }

    const isMultiDay = Boolean(this.data.task?.isMultiDay);
    const isFinalDay = this.data.isFinalDay;
    const modalTitle =
      isMultiDay && !isFinalDay
        ? `确认提交第 ${this.data.activeDayIndex} 天离场打卡`
        : "核验离场并提交完工";
    const modalContent =
      isMultiDay && !isFinalDay
        ? `请确认宠物安全在室内、水粮清洁妥当且家门已反锁。提交后将记录第 ${this.data.activeDayIndex} 天履约报告，剩余 ${this.data.remainingDaysAfterActive} 天请按计划继续上门打卡。`
        : "请确认宠物安全在室内、水粮清洁妥当且家门已反锁。系统将核验离场 GPS 并提交可信履约报告，随后进入主人验收。";

    tapFeedback();
    void requestSubscribe(["ORDER_STATUS"]).then(() => {
      wx.showModal({
        confirmColor: getModalConfirmColor("sage"),
        confirmText:
          isMultiDay && !isFinalDay ? "提交今日打卡" : "确认离场提交",
        content: modalContent,
        success: (result) => {
          if (!result.confirm) {
            return;
          }

          void this.executeComplete();
        },
        title: modalTitle,
      });
    });
  },

  data: {
    actionLoading: false,
    activeDayIndex: 1,
    activeProof: null,
    activeVisit: null,
    arrivePhoto: null,
    blockedByDayIndex: 0,
    canCheckInActiveDay: false,
    canSubmitLeave: false,
    chatDraft: "",
    chatSending: false,
    checkedCount: 0,
    checklistItems: [],
    checklistSyncing: false,
    disputeCategories: SITTER_DISPUTE_CATEGORIES,
    disputeCategory: "ACCESS_ISSUE",
    disputeDesc: "",
    elapsedClockText: "00:00",
    elapsedSec: 0,
    error: "",
    evidence: [],
    id: "",
    isActiveDayBlockedByPrev: false,
    isActiveDayCompleted: false,
    isActiveDayInService: false,
    isFinalDay: true,
    leavePhoto: null,
    loading: true,
    messages: [],
    minDurationClockText: "20:00",
    minDurationMinutes: 20,
    minDurationSec: 1200,
    nextActionDayIndex: 0,
    photos: [],
    remainClockText: "20:00",
    remainingDaysAfterActive: 0,
    remainSec: 1200,
    showChat: false,
    showDispute: false,
    skyline: createSkylineShellDefaults(),
    task: null,
    timerPercent: 0,
  },

  async executeCheckIn() {
    if (!this.data.arrivePhoto) {
      return;
    }

    this.setData({ actionLoading: true });

    try {
      const loc = await this.getLocationRequired();
      let arrivePhoto = this.data.arrivePhoto;

      if (!arrivePhoto.url) {
        const uploaded = await upload(arrivePhoto.path);
        arrivePhoto = {
          ...arrivePhoto,
          src: mediaUrl(uploaded.url),
          url: uploaded.path,
        };
        this.setData({ arrivePhoto });
      }

      const dayIndex = this.data.activeDayIndex;
      await request(`/v1/orders/${this.data.id}/checkin`, {
        data: {
          arrivePhoto: arrivePhoto.url,
          dayIndex,
          latitude: loc.latitude,
          longitude: loc.longitude,
        },
        method: "POST",
      });
      void wx.showToast({
        icon: "success",
        title: this.data.task?.isMultiDay
          ? `第 ${dayIndex} 天签到成功`
          : "到门签到成功，已开始计时",
      });
      this.setData({ arrivePhoto: null });
      await this.loadOrder(false);
    } catch (error) {
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
    } finally {
      this.setData({ actionLoading: false });
    }
  },

  async executeComplete() {
    if (!this.data.leavePhoto) {
      return;
    }

    this.setData({ actionLoading: true });

    try {
      const loc = await this.getLocationRequired();
      const photos = this.data.photos.slice();

      for (const [index, current] of photos.entries()) {
        if (!current.url) {
          const uploaded = await upload(current.path);
          photos[index] = {
            ...current,
            src: mediaUrl(uploaded.url),
            url: uploaded.path,
          };
          this.setData({ photos });
        }
      }

      let leavePhoto = this.data.leavePhoto;

      if (!leavePhoto.url) {
        const uploaded = await upload(leavePhoto.path);
        leavePhoto = {
          ...leavePhoto,
          src: mediaUrl(uploaded.url),
          url: uploaded.path,
        };
        this.setData({ leavePhoto });
      }

      const dayIndex = this.data.activeDayIndex;
      const isMultiDay = Boolean(this.data.task?.isMultiDay);
      const isFinalDay = this.data.isFinalDay;
      const checklistDone = this.data.checklistItems
        .filter((i) => i.done)
        .map((i) => i.label);
      await request(`/v1/orders/${this.data.id}/complete`, {
        data: {
          checklistDone,
          dayIndex,
          leaveLatitude: loc.latitude,
          leaveLongitude: loc.longitude,
          leavePhoto: leavePhoto.url,
          photos: photos.map((photo) => photo.url).filter(Boolean),
        },
        method: "POST",
      });
      this.stopServiceTimer();
      void wx.showToast({
        icon: "success",
        title:
          isMultiDay && !isFinalDay
            ? `第 ${dayIndex} 天打卡已完成`
            : "可信履约报告已提交",
      });
      this.setData({ leavePhoto: null, photos: [] });
      await this.loadOrder(false);
    } catch (error) {
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
    } finally {
      this.setData({ actionLoading: false });
    }
  },

  getLocationRequired() {
    return new Promise((resolve, reject) => {
      wx.getLocation({
        fail: () => {
          wx.showModal({
            confirmColor: getModalConfirmColor("sage"),
            confirmText: "去开启",
            content:
              "上门签到与离场需核验现场 GPS 定位（500 米内），请在设置中允许使用位置信息。",
            success: (modalRes) => {
              if (modalRes.confirm) {
                void wx.openSetting();
              }
            },
            title: "需要开启位置权限",
          });
          reject(new Error("未获取到现场定位，请开启位置权限后重试"));
        },
        highAccuracyExpireTime: 5000,
        isHighAccuracy: true,
        success: (res) =>
          resolve({ latitude: res.latitude, longitude: res.longitude }),
        type: "gcj02",
      });
    });
  },

  jumpToActionDay(event) {
    const task = this.data.task;
    const day = Number(event.currentTarget.dataset.day);

    if (!task || !day || day === this.data.activeDayIndex) {
      return;
    }

    tapFeedback();
    this.setData({ arrivePhoto: null, leavePhoto: null, photos: [] });
    this.applySelectedVisit(task, day, false);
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
        `/v1/orders/${this.data.id}?${q({ role: "student" })}`,
        parseTaskInput,
      );
      const decorated = decorateTask(task);
      const requestedDay = this._initialDayIndex ?? null;
      this._initialDayIndex = null;
      const dayIndex =
        preserveDaySelection &&
        decorated.visits.some((v) => v.dayIndex === this.data.activeDayIndex)
          ? this.data.activeDayIndex
          : requestedDay !== null &&
              decorated.visits.some((v) => v.dayIndex === requestedDay)
            ? requestedDay
            : resolveDefaultDayIndex(decorated);
      this.applySelectedVisit(decorated, dayIndex, !showLoading);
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

  onEvidenceImageError() {
    const now = Date.now();

    if (this.evidenceRefreshAt && now - this.evidenceRefreshAt < 60000) {
      return;
    }

    this.evidenceRefreshAt = now;
    void this.loadOrder(false);
  },

  onHide() {
    this.stopServiceTimer();
  },

  onLoad(options) {
    skylineBindings.get(this)?.();
    skylineBindings.set(this, bindSkylineShell(this));

    if (!options.id) {
      void wx.showToast({ icon: "none", title: "缺少订单编号" });
      return;
    }

    this._initialDayIndex = parseRequestedDayIndex(options.day);
    this.setData({ id: options.id });
    void this.loadOrder();
  },

  onShow() {
    if (this.data.task) {
      void this.loadOrder(false, true);
    }
  },

  onUnload() {
    skylineBindings.get(this)?.();
    skylineBindings.delete(this);
    this.stopServiceTimer();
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

  previewArrivePhoto() {
    const photo = this.data.arrivePhoto;

    if (!photo || !photo.src) {
      return;
    }

    void wx.previewImage({ current: photo.src, urls: [photo.src] });
  },

  previewLeavePhoto() {
    const photo = this.data.leavePhoto;

    if (!photo || !photo.src) {
      return;
    }

    void wx.previewImage({ current: photo.src, urls: [photo.src] });
  },

  previewPhoto(event) {
    void wx.previewImage({
      current: event.currentTarget.dataset.src || "",
      urls: this.data.photos.map((photo) => photo.src),
    });
  },

  previewProof(event) {
    const current = event.currentTarget.dataset.src || "";
    const activeProof = this.data.activeProof;
    const urls =
      activeProof && activeProof.allProofPhotos.length > 0
        ? activeProof.allProofPhotos
        : this.data.evidence.map((photo) => photo.url);

    if (!urls.length) {
      return;
    }

    void wx.previewImage({ current, urls });
  },

  removeArrivePhoto() {
    this.setData({ arrivePhoto: null });
  },

  removeLeavePhoto() {
    this.setData({ leavePhoto: null });
  },

  removePhoto(event) {
    const index = Number(event.currentTarget.dataset.index);
    const photos = this.data.photos.slice();
    photos.splice(index, 1);
    this.setData({ photos });
  },

  retry() {
    void this.loadOrder(true);
  },

  selectDisputeCategory(event) {
    this.setData({
      disputeCategory: event.currentTarget.dataset.value || "ACCESS_ISSUE",
    });
  },

  selectVisitDay(event) {
    const task = this.data.task;
    const day = Number(event.currentTarget.dataset.day);

    if (!task || !day || day === this.data.activeDayIndex) {
      return;
    }

    tapFeedback();
    this.setData({ arrivePhoto: null, leavePhoto: null, photos: [] });
    this.applySelectedVisit(task, day, false);
  },

  async sendChat() {
    const content = this.data.chatDraft.trim();

    if (!content || this.data.chatSending) {
      return;
    }

    this.setData({ chatSending: true });
    await requestSubscribe(["UNREAD_MESSAGE", "ORDER_STATUS"], {
      onceKey: "student_chat",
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

  startServiceTimer(task, activeVisit) {
    this.stopServiceTimer();

    if (task.status !== "IN_SERVICE") {
      return;
    }

    const update = () => {
      const proof = task.fulfillment;
      const minSec = Math.max(60, Number(proof?.minDurationSeconds || 1200));
      const strict = proof?.strictVerified !== false;
      const arrivedAt = activeVisit?.checkInAt ?? proof?.arrivedAt;
      let elapsed = Math.max(
        0,
        Number(activeVisit?.durationSeconds ?? proof?.durationSeconds ?? 0),
      );

      if (arrivedAt) {
        const arrivedMs = new Date(arrivedAt).getTime();

        if (Number.isFinite(arrivedMs)) {
          elapsed = Math.max(0, Math.floor((Date.now() - arrivedMs) / 1000));
        }
      }

      const remain = Math.max(0, minSec - elapsed);
      const percent = Math.min(100, Math.round((elapsed / minSec) * 100));
      const canSubmitLeave = !strict || remain === 0;
      this.setData({
        canSubmitLeave,
        elapsedClockText: fmtTime(elapsed),
        elapsedSec: elapsed,
        minDurationClockText: fmtTime(minSec),
        minDurationMinutes: Math.max(1, Math.round(minSec / 60)),
        minDurationSec: minSec,
        remainClockText: fmtTime(remain),
        remainSec: remain,
        timerPercent: percent,
      });
    };

    update();
    this._serviceTimer = setInterval(update, 1000);
  },

  stopServiceTimer() {
    if (this._serviceTimer) {
      clearInterval(this._serviceTimer);
      this._serviceTimer = null;
    }
  },

  async submitDispute() {
    const description = this.data.disputeDesc.trim();

    if (!description) {
      void wx.showToast({ icon: "none", title: "请描述现场异常情况" });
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
      void wx.showToast({ icon: "success", title: "异常已上报，客服介入中" });
      await this.loadOrder(false);
    } catch (error) {
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
    } finally {
      this.setData({ actionLoading: false });
    }
  },

  async toggleCheckItem(event) {
    if (!this.data.task || !this.data.isActiveDayInService) {
      return;
    }

    tapFeedback();
    const index = Number(event.currentTarget.dataset.index);
    const checklistItems = this.data.checklistItems.map((item, i) =>
      i === index ? { ...item, done: !item.done } : item,
    );
    const checkedCount = checklistItems.filter((i) => i.done).length;
    const checklistDone = checklistItems
      .filter((i) => i.done)
      .map((i) => i.label);
    this.setData({ checkedCount, checklistItems, checklistSyncing: true });

    try {
      await request(`/v1/orders/${this.data.id}/checklist`, {
        data: { checklistDone, dayIndex: this.data.activeDayIndex },
        method: "POST",
      });
    } catch (error) {
      void wx.showToast({
        icon: "none",
        title: getErrorMessage(error, "清单同步失败"),
      });
    } finally {
      this.setData({ checklistSyncing: false });
    }
  },
});
