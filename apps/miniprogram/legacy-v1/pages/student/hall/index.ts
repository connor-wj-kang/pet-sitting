import type {
  AppInstance,
  AuthProfile,
} from "../../../../miniprogram/utils/api.js";
import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../../../miniprogram/utils/skyline.js";
import type { DecoratedTask } from "../../../utils/format.js";

import {
  createApiError,
  getErrorMessage,
  isRecord,
  parseAuthProfile,
  request,
  requestData,
} from "../../../../miniprogram/utils/api.js";
import {
  bindSkylineShell,
  createSkylineShellDefaults,
} from "../../../../miniprogram/utils/skyline.js";
import {
  decorateTask,
  formatRatePercent,
  money,
  parseTaskList,
  tapFeedback,
} from "../../../utils/format.js";

type HallPageCustom = {
  filterByCategory: (list: HallTaskView[], filter: string) => HallTaskView[];
  getCurrentLocation: () => Promise<WechatMiniprogram.GetLocationSuccessCallbackResult>;
  goCardEdit: () => void;
  goReportCreate: () => void;
  goTask: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { id?: string }
    >,
  ) => void;
  goVerify: () => void;
  loadHall: (showLoading?: boolean) => Promise<void>;
  onRefresh: () => Promise<void>;
  openLocationSetting: () => void;
  retry: () => void;
  selectCategoryFilter: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { value?: string }
    >,
  ) => void;
};

type HallPageData = {
  allCount: number;
  canTakeOrders: boolean;
  categoryFilter: string;
  error: string;
  feedingCount: number;
  filteredTasks: HallTaskView[];
  loading: boolean;
  locating: boolean;
  locationDenied: boolean;
  profile: AuthProfile | null;
  ratingText: string;
  refreshing: boolean;
  skyline: SkylineShellState;
  student: null | StudentProfile;
  tasks: HallTaskView[];
  verifyPillText: string;
  walkingCount: number;
};

type HallTaskView = DecoratedTask & {
  isEarlyBird: boolean;
  locationLineText: string;
  modeLabel: string;
  myBidText: string;
  netHint: string;
  payoutQualifier: string;
};

type StudentProfile = {
  avatar?: string;
  doneCount?: number;
  earlyBird?: boolean;
  earlyBirdRemaining?: number;
  isSitter?: boolean;
  name?: string;
  primaryRole?: "OWNER" | "SITTER";
  rating?: number;
  school?: string;
  serviceRadiusKm?: number;
  verified?: boolean;
};

const isStudentProfile = (value: unknown): value is StudentProfile =>
  isRecord(value);

const parseStudentProfile = (value: unknown): StudentProfile => {
  if (!isStudentProfile(value)) {
    throw createApiError("宠护师资料格式不正确");
  }

  return value;
};

const skylineBindings = new WeakMap<object, SkylineShellBinding>();

const extractErrMsg = (error: unknown): string => {
  if (
    typeof error === "object" &&
    error !== null &&
    "errMsg" in error &&
    typeof error.errMsg === "string"
  ) {
    return error.errMsg;
  }

  return "";
};

const resolveVerifyPillText = (
  canTakeOrders: boolean,
  schoolVerified: boolean,
): string => {
  if (!canTakeOrders) {
    return "未实名 · 仅浏览";
  }

  return schoolVerified ? "实名 · 高校徽章 ›" : "18+ 已实名 ›";
};

Page<HallPageData, HallPageCustom>({
  data: {
    allCount: 0,
    canTakeOrders: false,
    categoryFilter: "ALL",
    error: "",
    feedingCount: 0,
    filteredTasks: [],
    loading: true,
    locating: false,
    locationDenied: false,
    profile: null,
    ratingText: "新入驻",
    refreshing: false,
    skyline: createSkylineShellDefaults(),
    student: null,
    tasks: [],
    verifyPillText: "未实名 · 仅浏览",
    walkingCount: 0,
  },

  filterByCategory(list, filter) {
    if (filter === "ALL") {
      return list;
    }

    return list.filter((item) => item.serviceCategory === filter);
  },

  getCurrentLocation() {
    return new Promise((resolve, reject) => {
      wx.getLocation({
        fail: reject,
        highAccuracyExpireTime: 4000,
        isHighAccuracy: true,
        success: resolve,
        type: "gcj02",
      });
    });
  },

  goCardEdit() {
    tapFeedback();
    void wx.navigateTo({ url: "/pages/student/card-edit/index" });
  },

  goReportCreate() {
    tapFeedback();
    void wx.navigateTo({ url: "/pages/student/report-create/index" });
  },

  goTask(event) {
    void wx.navigateTo({
      url: `/pages/student/task/index?id=${event.currentTarget.dataset.id || ""}`,
    });
  },

  goVerify() {
    if (!this.data.canTakeOrders) {
      void wx.navigateTo({ url: "/pages/identity/index" });
      return;
    }

    void wx.reLaunch({ url: "/pages/student/verify/index" });
  },

  async loadHall(showLoading = true) {
    if (showLoading) {
      this.setData({ error: "", loading: true, locationDenied: false });
    }

    this.setData({ locating: true });

    try {
      const [profile, student] = await Promise.all([
        requestData("/v1/auth/me", parseAuthProfile),
        requestData("/v1/student/profile", parseStudentProfile),
      ]);
      getApp<AppInstance>().setProfile(profile);

      const location = await this.getCurrentLocation();
      await request("/v1/student/location", {
        data: {
          latitude: location.latitude,
          longitude: location.longitude,
        },
        method: "POST",
      });
      const tasks = await requestData(
        "/v1/student/tasks/available",
        parseTaskList,
      );
      const earlyBirdActive = Boolean(
        student.earlyBird && (student.earlyBirdRemaining ?? 0) > 0,
      );
      const decorated: HallTaskView[] = tasks.map((task) => {
        const view = decorateTask(task);
        const pricing = task.pricing;
        const earlyBird = pricing
          ? Boolean(pricing.earlyBirdApplied)
          : earlyBirdActive;
        const sitterFeeBps = pricing?.sitterFeeBps ?? 0;
        const budgetFen = task.budgetFen ?? 0;
        const netFen =
          pricing?.sitterPayoutFen ??
          budgetFen - Math.floor((budgetFen * sitterFeeBps) / 10000);
        const netEstimate = money(netFen);
        const tierHint = pricing?.tierLabel || formatRatePercent(sitterFeeBps);
        const modeLabel =
          task.mode === "direct"
            ? "熟人直约"
            : task.mode === "fixed"
              ? "一口价"
              : "预算上限";
        const payoutQualifier =
          task.mode === "direct" ? view.visitDaysText : modeLabel;
        const communityText = view.community || "";
        const locationLineText = view.distanceText
          ? communityText
            ? `${communityText} · 约 ${view.distanceText}km`
            : `约 ${view.distanceText}km`
          : communityText;

        return {
          ...view,
          isEarlyBird: earlyBird,
          locationLineText,
          modeLabel,
          myBidText: task.myBid ? money(task.myBid.priceFen) : "",
          netHint: earlyBird
            ? `早鸟 0 佣金 · 预计全额 ¥${netEstimate}`
            : `预计到手约 ¥${netEstimate}（${tierHint}）`,
          payoutQualifier,
        };
      });
      const canTakeOrders = Boolean(profile.verified);
      const categoryFilter = this.data.categoryFilter;
      const feedingCount = decorated.filter(
        (item) => item.serviceCategory === "FEEDING",
      ).length;
      const walkingCount = decorated.filter(
        (item) => item.serviceCategory === "WALKING",
      ).length;
      this.setData({
        allCount: decorated.length,
        canTakeOrders,
        error: "",
        feedingCount,
        filteredTasks: this.filterByCategory(decorated, categoryFilter),
        loading: false,
        locating: false,
        locationDenied: false,
        profile,
        ratingText:
          student.rating && student.rating > 0
            ? Number(student.rating).toFixed(1)
            : "新入驻",
        student,
        tasks: decorated,
        verifyPillText: resolveVerifyPillText(
          canTakeOrders,
          Boolean(student.verified),
        ),
        walkingCount,
      });
    } catch (error) {
      const locationDenied =
        /auth deny|auth denied|authorize no response|location/i.test(
          extractErrMsg(error),
        );
      this.setData({
        error: locationDenied
          ? "需要获取你的当前位置，才能匹配服务范围内的照护任务。"
          : getErrorMessage(error),
        loading: false,
        locating: false,
        locationDenied,
      });
    }
  },

  onLoad() {
    skylineBindings.get(this)?.();
    skylineBindings.set(this, bindSkylineShell(this));
    void this.loadHall();
  },

  async onRefresh() {
    if (this.data.refreshing) {
      return;
    }

    this.setData({ refreshing: true });

    try {
      await this.loadHall(false);
    } finally {
      this.setData({ refreshing: false });
    }
  },

  onShow() {
    if (!this.data.loading) {
      void this.loadHall(false);
    }
  },

  onUnload() {
    skylineBindings.get(this)?.();
    skylineBindings.delete(this);
  },

  openLocationSetting() {
    wx.openSetting({
      success: (result) => {
        if (result.authSetting["scope.userLocation"]) {
          void this.loadHall();
        }
      },
    });
  },

  retry() {
    void this.loadHall();
  },

  selectCategoryFilter(event) {
    tapFeedback();
    const value = event.currentTarget.dataset.value || "ALL";
    this.setData({
      categoryFilter: value,
      filteredTasks: this.filterByCategory(this.data.tasks, value),
    });
  },
});
