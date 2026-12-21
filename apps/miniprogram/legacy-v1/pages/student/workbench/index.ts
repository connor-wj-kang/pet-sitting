import type {
  AppInstance,
  AuthProfile,
} from "../../../../miniprogram/utils/api.js";
import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../../../miniprogram/utils/skyline.js";

import {
  createApiError,
  expectArray,
  getErrorMessage,
  isRecord,
  mediaUrl,
  parseAuthProfile,
  request,
  requestData,
} from "../../../../miniprogram/utils/api.js";
import { formatPersonaLabel } from "../../../../miniprogram/utils/sitter-posters.js";
import {
  bindSkylineShell,
  createSkylineShellDefaults,
} from "../../../../miniprogram/utils/skyline.js";
import { getModalConfirmColor } from "../../../../miniprogram/utils/wx-compat.js";
import { money, parseTaskList, tapFeedback } from "../../../utils/format.js";

type SitterCardSummary = {
  avatar: string;
  doneCount: number;
  earlyBird: boolean;
  feedBasePriceFen: number;
  id: string;
  intro: string;
  introVideoUrl: string;
  name: string;
  persona: string;
  personaLabel: string;
  serviceCommunity: string;
  serviceRadiusKm: number;
  sitterTags: string[];
  studentVerified: boolean;
  verified: boolean;
  walkBasePriceFen: number;
};

type StandaloneReportItem = {
  checkCount: number;
  checkItems: string[];
  communityLabel: string;
  coverUrl: string;
  durationMinutes: number;
  id: string;
  ownerLabel: string;
  petName: string;
  petType: string;
  photoUrls: string[];
  shareCode: string;
  visitDate: string;
  visitTimeLabel: string;
};

type WorkbenchPageCustom = {
  deleteReport: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { id?: string; name?: string }
    >,
  ) => void;
  executeDeleteReport: (id: string) => Promise<void>;
  goCardEdit: () => void;
  goHall: () => void;
  goIdentity: () => void;
  goPlatformTasks: () => void;
  goPublicCard: () => void;
  goPublicReport: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { code?: string }
    >,
  ) => void;
  goReportCreate: () => void;
  loadWorkbench: (showLoading?: boolean) => Promise<void>;
  onRefresh: () => Promise<void>;
  retry: () => void;
};

type WorkbenchPageData = {
  activeTaskCount: number;
  card: null | SitterCardSummary;
  error: string;
  feedPriceText: string;
  identityVerified: boolean;
  initial: string;
  loading: boolean;
  profile: AuthProfile | null;
  refreshing: boolean;
  reports: StandaloneReportItem[];
  skyline: SkylineShellState;
  walkPriceText: string;
};

const skylineBindings = new WeakMap<object, SkylineShellBinding>();

const ACTIVE_TASK_STATUSES = new Set([
  "BIDDING",
  "BOOKED",
  "IN_SERVICE",
  "PENDING_CONFIRM",
  "PENDING_PAYMENT",
]);

const parseSitterCardSummary = (value: unknown): SitterCardSummary => {
  if (!isRecord(value) || typeof value.id !== "string") {
    throw createApiError("名片数据格式不正确");
  }

  return {
    avatar: typeof value.avatar === "string" ? mediaUrl(value.avatar) : "",
    doneCount: typeof value.doneCount === "number" ? value.doneCount : 0,
    earlyBird: Boolean(value.earlyBird),
    feedBasePriceFen:
      typeof value.feedBasePriceFen === "number"
        ? value.feedBasePriceFen
        : 3900,
    id: value.id,
    intro: typeof value.intro === "string" ? value.intro : "",
    introVideoUrl:
      typeof value.introVideoUrl === "string" ? value.introVideoUrl : "",
    name: typeof value.name === "string" ? value.name : "邻里宠护师",
    persona: typeof value.persona === "string" ? value.persona : "NEIGHBOR",
    personaLabel:
      typeof value.personaLabel === "string"
        ? value.personaLabel
        : formatPersonaLabel(
            typeof value.persona === "string" ? value.persona : "NEIGHBOR",
          ),
    serviceCommunity:
      typeof value.serviceCommunity === "string" ? value.serviceCommunity : "",
    serviceRadiusKm:
      typeof value.serviceRadiusKm === "number" ? value.serviceRadiusKm : 5,
    sitterTags: Array.isArray(value.sitterTags)
      ? value.sitterTags.filter((t): t is string => typeof t === "string")
      : [],
    studentVerified: Boolean(value.studentVerified),
    verified: Boolean(value.verified),
    walkBasePriceFen:
      typeof value.walkBasePriceFen === "number"
        ? value.walkBasePriceFen
        : 4900,
  };
};

const parseReportList = (value: unknown): StandaloneReportItem[] => {
  const rawList = expectArray(value, "报告列表格式不正确");
  const out: StandaloneReportItem[] = [];

  for (const item of rawList) {
    if (!isRecord(item) || typeof item.id !== "string") {
      continue;
    }

    const checkItems = Array.isArray(item.checkItems)
      ? item.checkItems.filter((x): x is string => typeof x === "string")
      : [];
    const photoUrls = Array.isArray(item.photoUrls)
      ? item.photoUrls
          .filter((x): x is string => typeof x === "string")
          .map(mediaUrl)
      : [];

    out.push({
      checkCount: checkItems.length,
      checkItems,
      communityLabel:
        typeof item.communityLabel === "string" ? item.communityLabel : "",
      coverUrl: photoUrls[0] || "",
      durationMinutes:
        typeof item.durationMinutes === "number" ? item.durationMinutes : 30,
      id: item.id,
      ownerLabel: typeof item.ownerLabel === "string" ? item.ownerLabel : "",
      petName: typeof item.petName === "string" ? item.petName : "毛孩子",
      petType: typeof item.petType === "string" ? item.petType : "CAT",
      photoUrls,
      shareCode: typeof item.shareCode === "string" ? item.shareCode : "",
      visitDate: typeof item.visitDate === "string" ? item.visitDate : "",
      visitTimeLabel:
        typeof item.visitTimeLabel === "string" ? item.visitTimeLabel : "",
    });
  }

  return out;
};

Page<WorkbenchPageData, WorkbenchPageCustom>({
  data: {
    activeTaskCount: 0,
    card: null,
    error: "",
    feedPriceText: "39",
    identityVerified: false,
    initial: "宠",
    loading: true,
    profile: null,
    refreshing: false,
    reports: [],
    skyline: createSkylineShellDefaults(),
    walkPriceText: "49",
  },

  deleteReport(event) {
    const id = event.currentTarget.dataset.id || "";
    const name = event.currentTarget.dataset.name || "这份报告";

    if (!id) {
      return;
    }

    tapFeedback();
    wx.showModal({
      confirmColor: getModalConfirmColor("danger"),
      confirmText: "删除",
      content: `确定删除「${name}」的上门报告卡吗？删除后已分享链接将失效。`,
      success: (res) => {
        if (res.confirm) {
          void this.executeDeleteReport(id);
        }
      },
      title: "删除上门报告卡",
    });
  },

  async executeDeleteReport(id) {
    try {
      await request(`/v1/sitter/reports/${encodeURIComponent(id)}/delete`, {
        data: {},
        method: "POST",
      });
      void wx.showToast({ icon: "success", title: "已删除" });
      await this.loadWorkbench(false);
    } catch (error) {
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
    }
  },

  goCardEdit() {
    tapFeedback();
    void wx.navigateTo({ url: "/pages/student/card-edit/index" });
  },

  goHall() {
    tapFeedback();
    void wx.reLaunch({ url: "/pages/student/hall/index" });
  },

  goIdentity() {
    tapFeedback();
    void wx.navigateTo({ url: "/pages/identity/index" });
  },

  goPlatformTasks() {
    tapFeedback();
    void wx.navigateTo({ url: "/pages/student/tasks/index" });
  },

  goPublicCard() {
    const id = this.data.card?.id || "";

    if (!id) {
      return;
    }

    tapFeedback();
    void wx.navigateTo({
      url: `/pages/sitter-card/index?id=${encodeURIComponent(id)}`,
    });
  },

  goPublicReport(event) {
    const code = event.currentTarget.dataset.code || "";

    if (!code) {
      return;
    }

    tapFeedback();
    void wx.navigateTo({
      url: `/pages/report/index?code=${encodeURIComponent(code)}`,
    });
  },

  goReportCreate() {
    tapFeedback();
    void wx.navigateTo({ url: "/pages/student/report-create/index" });
  },

  async loadWorkbench(showLoading = true) {
    if (showLoading) {
      this.setData({ error: "", loading: true });
    }

    try {
      const [profile, card, reports, platformTasks] = await Promise.all([
        requestData("/v1/auth/me", parseAuthProfile),
        requestData("/v1/sitter/card", parseSitterCardSummary),
        requestData("/v1/sitter/reports?limit=12", parseReportList),
        requestData("/v1/student/tasks", parseTaskList).catch(() => []),
      ]);
      getApp<AppInstance>().setProfile(profile);
      const activeTaskCount = platformTasks.filter((task) =>
        ACTIVE_TASK_STATUSES.has(task.status),
      ).length;

      this.setData({
        activeTaskCount,
        card,
        error: "",
        feedPriceText: money(card.feedBasePriceFen),
        identityVerified: Boolean(profile.verified),
        initial: (card.name || "宠").slice(0, 1),
        loading: false,
        profile,
        reports,
        walkPriceText: money(card.walkBasePriceFen),
      });
    } catch (error) {
      this.setData({
        error: getErrorMessage(error, "工作台加载失败"),
        loading: false,
      });
    }
  },

  onLoad() {
    skylineBindings.get(this)?.();
    skylineBindings.set(this, bindSkylineShell(this));
    void this.loadWorkbench();
  },

  async onRefresh() {
    if (this.data.refreshing) {
      return;
    }

    this.setData({ refreshing: true });

    try {
      await this.loadWorkbench(false);
    } finally {
      this.setData({ refreshing: false });
    }
  },

  onShareAppMessage() {
    const card = this.data.card;

    if (card?.id) {
      const area = card.serviceCommunity ? `${card.serviceCommunity} · ` : "";

      return {
        path: `/pages/sitter-card/index?id=${encodeURIComponent(card.id)}`,
        title: `${area}${card.name}（${card.personaLabel}）上门喂猫/遛狗 ¥${this.data.feedPriceText}起`,
      };
    }

    return {
      path: "/pages/student/verify/index?entry=recruit",
      title: "喂宠到家 · 免费上门报告卡 & 同小区顺路接单工具",
    };
  },

  onShow() {
    if (!this.data.loading) {
      void this.loadWorkbench(false);
    }
  },

  onUnload() {
    skylineBindings.get(this)?.();
    skylineBindings.delete(this);
  },

  retry() {
    void this.loadWorkbench();
  },
});
