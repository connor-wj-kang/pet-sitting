import type { AppInstance, AuthProfile } from "../../../utils/api.js";
import type {
  SitterPersonaCode,
  SitterPersonaOption,
} from "../../../utils/sitter-posters.js";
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
  parseAuthProfile,
  request,
  requestData,
} from "../../../utils/api.js";
import { money, tapFeedback } from "../../../utils/format.js";
import {
  buildRoleSwitchBlockedContent,
  buildRoleSwitchConfirmContent,
  getRoleSwitchCooldownDate,
  OWNER_HOME_URL,
  WELCOME_PAGE_URL,
} from "../../../utils/onboarding.js";
import {
  formatPersonaLabel,
  SITTER_PERSONA_OPTIONS,
} from "../../../utils/sitter-posters.js";
import {
  bindSkylineShell,
  createSkylineShellDefaults,
} from "../../../utils/skyline.js";
import {
  requestSubscribe,
  syncSubscribeTemplates,
} from "../../../utils/subscribe.js";
import {
  getModalConfirmColor,
  openPrivacyContract,
  openPrivacyManagement,
} from "../../../utils/wx-compat.js";

type EarningsSummaryResponse = {
  availableFen?: number;
};

type IdentityVerification = {
  idNumberMasked?: string;
  status?: string;
};

type IdentityVerificationResponse = {
  verification?: IdentityVerification;
};

type MenuItem = {
  desc: string;
  label: string;
};

type RegisterSitterResponse = {
  profile: AuthProfile;
  student: StudentProfileResponse;
};

type StandaloneReportItem = {
  checkCount: number;
  communityLabel: string;
  coverUrl: string;
  durationMinutes: number;
  id: string;
  ownerLabel: string;
  petName: string;
  petType: string;
  shareCode: string;
  visitDate: string;
};

type StudentProfileResponse = {
  acceptedCategories?: string[];
  avatar?: string;
  doneCount?: number;
  intro?: string;
  isSitter?: boolean;
  locationEnabled?: boolean;
  major?: string;
  maxDogWeightKg?: number;
  name?: string;
  primaryRole?: "OWNER" | "SITTER";
  rating?: number;
  school?: string;
  serviceCommunity?: string;
  serviceRadiusKm?: number;
  sitterPersona?: SitterPersonaCode;
  verificationExpiresAt?: number | string;
  verificationNote?: string;
  verificationStatus?: string;
  verified?: boolean;
};

type VerifyField =
  | "chsiCodeInput"
  | "enrollmentYearInput"
  | "majorInput"
  | "realNameInput"
  | "schoolInput"
  | "studentNoInput";

type VerifyPageCustom = {
  clearCache: () => void;
  closeChsiSheet: () => void;
  closePrefsSheet: () => void;
  deleteReport: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { id?: string; name?: string }
    >,
  ) => void;
  executeClearCache: () => Promise<void>;
  executeDeleteReport: (id: string) => Promise<void>;
  executeSwitchToOwner: () => Promise<void>;
  goBrowseHall: () => void;
  goCardEdit: () => void;
  goGuide: () => void;
  goIdentity: () => void;
  goOwnerBack: () => void;
  goProfile: () => void;
  goPublicReport: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { code?: string }
    >,
  ) => void;
  goReportCreate: () => void;
  loadProfile: () => Promise<void>;
  noop: () => void;
  onCommunityInput: (event: WechatMiniprogram.Input) => void;
  onFieldInput: (
    event: WechatMiniprogram.CustomEvent<
      { value: string },
      Record<string, never>,
      { field?: string }
    >,
  ) => void;
  onIntroInput: (event: WechatMiniprogram.Input) => void;
  onMenu: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { label?: string }
    >,
  ) => void;
  onRefresh: () => Promise<void>;
  openChsiSheet: () => void;
  openPrefsSheet: () => void;
  openPrivacyGuidelines: () => void;
  openUserAgreement: () => void;
  registerAsSitter: () => Promise<void>;
  reselectRole: () => void;
  retry: () => void;
  savePreferences: () => Promise<void>;
  selectMaxDogWeight: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { value?: number | string }
    >,
  ) => void;
  selectPersona: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { code?: string }
    >,
  ) => void;
  selectRadius: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { value?: number | string }
    >,
  ) => void;
  showVerificationHelp: () => void;
  submitVerification: () => Promise<void>;
  toggleAgreed: () => void;
  toggleCategory: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { value?: string }
    >,
  ) => void;
  toggleOnboardingAgreed: () => void;
};

type VerifyPageData = {
  acceptFeeding: boolean;
  acceptWalking: boolean;
  accountProfile: AuthProfile | null;
  agreed: boolean;
  availableText: string;
  canSubmit: boolean;
  chsiCodeInput: string;
  dogWeightOptions: number[];
  enrollmentYearInput: string;
  error: string;
  expiresText: string;
  identity: IdentityVerification | null;
  identityStatusText: string;
  identityVerified: boolean;
  initial: string;
  introInput: string;
  isExpired: boolean;
  isPending: boolean;
  isRejected: boolean;
  loading: boolean;
  majorInput: string;
  maxDogWeightInput: number;
  menu: MenuItem[];
  onboardingAgreed: boolean;
  onboardingMode: boolean;
  personaInput: SitterPersonaCode;
  personaLabel: string;
  personaOptions: SitterPersonaOption[];
  radiusInput: number;
  radiusOptions: number[];
  realNameInput: string;
  refreshing: boolean;
  registering: boolean;
  reports: StandaloneReportItem[];
  reviewNote: string;
  savingPrefs: boolean;
  schoolInput: string;
  serviceCommunityInput: string;
  showChsiSheet: boolean;
  showPrefsSheet: boolean;
  skyline: SkylineShellState;
  student: null | StudentProfileResponse;
  studentNoInput: string;
  submitting: boolean;
};

const DOG_WEIGHT_OPTIONS = [5, 10, 15];
const RADIUS_OPTIONS = [1, 2, 3, 5, 10, 20];
const skylineBindings = new WeakMap<object, SkylineShellBinding>();

const MENU: MenuItem[] = [
  { desc: "设置接单品类、服务半径与个人简介", label: "接单偏好与服务范围" },
  { desc: "派单、验收、消息与审核提醒", label: "订阅消息授权" },
  { desc: "平台规则、费率结算与行为规范", label: "用户协议" },
  { desc: "到场签到、照护清单、照片凭证", label: "服务承诺与履约规范" },
  { desc: "查看隐私保护指引与定位/相册授权", label: "隐私与授权管理" },
];

const dateText = (value?: null | number | string): string => {
  if (!value) {
    return "";
  }

  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) {
    return "";
  }

  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

const isPersonaCode = (value: unknown): value is SitterPersonaCode =>
  value === "HOMEMAKER" ||
  value === "NEIGHBOR" ||
  value === "PRO_SITTER" ||
  value === "STUDENT";

const isVerifyField = (value: unknown): value is VerifyField =>
  value === "chsiCodeInput" ||
  value === "enrollmentYearInput" ||
  value === "majorInput" ||
  value === "realNameInput" ||
  value === "schoolInput" ||
  value === "studentNoInput";

const isStudentProfileResponse = (
  value: unknown,
): value is StudentProfileResponse => isRecord(value);

const parseStudentProfileResponse = (
  value: unknown,
): StudentProfileResponse => {
  if (!isStudentProfileResponse(value)) {
    throw createApiError("宠护师资料格式不正确");
  }

  return value;
};

const isEarningsSummaryResponse = (
  value: unknown,
): value is EarningsSummaryResponse => isRecord(value);

const parseEarningsSummaryResponse = (
  value: unknown,
): EarningsSummaryResponse => {
  if (!isEarningsSummaryResponse(value)) {
    throw createApiError("收益汇总格式不正确");
  }

  return value;
};

const isIdentityVerificationResponse = (
  value: unknown,
): value is IdentityVerificationResponse =>
  isRecord(value) &&
  (value.verification === undefined || isRecord(value.verification));

const parseIdentityVerificationResponse = (
  value: unknown,
): IdentityVerificationResponse => {
  if (!isIdentityVerificationResponse(value)) {
    throw createApiError("实名状态格式不正确");
  }

  return value;
};

const parseRegisterSitterResponse = (
  value: unknown,
): RegisterSitterResponse => {
  if (!isRecord(value)) {
    throw createApiError("宠护师入驻返回格式不正确");
  }

  return {
    profile: parseAuthProfile(value.profile),
    student: parseStudentProfileResponse(value.student),
  };
};

const parseReportList = (value: unknown): StandaloneReportItem[] => {
  const rawList = expectArray(value, "报告列表格式不正确");
  const out: StandaloneReportItem[] = [];

  for (const item of rawList) {
    if (!isRecord(item) || typeof item.id !== "string") {
      continue;
    }

    const checkCount = Array.isArray(item.checkItems)
      ? item.checkItems.filter((x): x is string => typeof x === "string").length
      : 0;
    const firstPhoto = Array.isArray(item.photoUrls)
      ? item.photoUrls.find((x): x is string => typeof x === "string")
      : undefined;

    out.push({
      checkCount,
      communityLabel:
        typeof item.communityLabel === "string" ? item.communityLabel : "",
      coverUrl: firstPhoto ? mediaUrl(firstPhoto) : "",
      durationMinutes:
        typeof item.durationMinutes === "number" ? item.durationMinutes : 30,
      id: item.id,
      ownerLabel: typeof item.ownerLabel === "string" ? item.ownerLabel : "",
      petName: typeof item.petName === "string" ? item.petName : "毛孩子",
      petType: typeof item.petType === "string" ? item.petType : "CAT",
      shareCode: typeof item.shareCode === "string" ? item.shareCode : "",
      visitDate: typeof item.visitDate === "string" ? item.visitDate : "",
    });
  }

  return out;
};

Page<VerifyPageData, VerifyPageCustom>({
  clearCache() {
    tapFeedback();
    wx.showModal({
      confirmColor: getModalConfirmColor("sage"),
      confirmText: "清理缓存",
      content:
        "将清除本机登录态与本地缓存并重新登录，不会删除云端订单与收益记录。",
      success: (result) => {
        if (result.confirm) {
          void this.executeClearCache();
        }
      },
      title: "清理本地缓存",
    });
  },

  closeChsiSheet() {
    this.setData({ showChsiSheet: false });
  },

  closePrefsSheet() {
    if (!this.data.savingPrefs) {
      this.setData({ showPrefsSheet: false });
    }
  },

  data: {
    acceptFeeding: true,
    acceptWalking: true,
    accountProfile: null,
    agreed: false,
    availableText: "0",
    canSubmit: false,
    chsiCodeInput: "",
    dogWeightOptions: DOG_WEIGHT_OPTIONS,
    enrollmentYearInput: "",
    error: "",
    expiresText: "",
    identity: null,
    identityStatusText: "接单前须完成",
    identityVerified: false,
    initial: "宠",
    introInput: "",
    isExpired: false,
    isPending: false,
    isRejected: false,
    loading: true,
    majorInput: "",
    maxDogWeightInput: 15,
    menu: MENU,
    onboardingAgreed: false,
    onboardingMode: false,
    personaInput: "NEIGHBOR",
    personaLabel: "同小区邻居",
    personaOptions: SITTER_PERSONA_OPTIONS,
    radiusInput: 5,
    radiusOptions: RADIUS_OPTIONS,
    realNameInput: "",
    refreshing: false,
    registering: false,
    reports: [],
    reviewNote: "",
    savingPrefs: false,
    schoolInput: "",
    serviceCommunityInput: "",
    showChsiSheet: false,
    showPrefsSheet: false,
    skyline: createSkylineShellDefaults(),
    student: null,
    studentNoInput: "",
    submitting: false,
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

  async executeClearCache() {
    try {
      const savedApiBase: unknown = wx.getStorageSync("apiBase");
      await getApp<AppInstance>().logout();
      wx.clearStorageSync();

      if (typeof savedApiBase === "string" && savedApiBase.length > 0) {
        wx.setStorageSync("apiBase", savedApiBase);
      }

      void wx.showToast({ icon: "success", title: "本地缓存已清理" });
      setTimeout(() => {
        void wx.reLaunch({ url: WELCOME_PAGE_URL });
      }, 350);
    } catch (error) {
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
    }
  },

  async executeDeleteReport(id) {
    try {
      await request(`/v1/sitter/reports/${encodeURIComponent(id)}/delete`, {
        data: {},
        method: "POST",
      });
      void wx.showToast({ icon: "success", title: "已删除" });
      await this.loadProfile();
    } catch (error) {
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
    }
  },

  async executeSwitchToOwner() {
    try {
      const profile = await requestData(
        "/v1/onboarding/switch-role",
        parseAuthProfile,
        {
          data: { role: "OWNER" },
          method: "POST",
        },
      );
      const app = getApp<AppInstance>();
      app.setProfile(profile);
      app.globalData.ownerOverride = true;
      void wx.showToast({ icon: "success", title: "已切换为宠物主端" });
      setTimeout(() => {
        void wx.reLaunch({ url: OWNER_HOME_URL });
      }, 350);
    } catch (error) {
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
    }
  },

  goBrowseHall() {
    tapFeedback();
    void wx.reLaunch({ url: "/pages/student/hall/index" });
  },

  goCardEdit() {
    tapFeedback();
    void wx.navigateTo({ url: "/pages/student/card-edit/index" });
  },

  goGuide() {
    tapFeedback();
    void wx.navigateTo({ url: "/pages/guide/index?role=student" });
  },

  goIdentity() {
    tapFeedback();
    void wx.navigateTo({ url: "/pages/identity/index" });
  },

  goOwnerBack() {
    tapFeedback();
    void wx.reLaunch({ url: WELCOME_PAGE_URL });
  },

  goProfile() {
    void wx.navigateTo({ url: "/pages/profile/index" });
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

  async loadProfile() {
    try {
      const [student, earnings, identity, accountProfile, reports] =
        await Promise.all([
          requestData("/v1/student/profile", parseStudentProfileResponse),
          requestData("/v1/student/earnings", parseEarningsSummaryResponse),
          requestData(
            "/v1/identity/verification",
            parseIdentityVerificationResponse,
          ),
          requestData("/v1/auth/me", parseAuthProfile),
          requestData("/v1/sitter/reports?limit=12", parseReportList).catch(
            () => this.data.reports,
          ),
        ]);
      getApp<AppInstance>().setProfile(accountProfile);
      const verification = identity.verification || {};
      const identityVerified = verification.status === "VERIFIED";
      const identityStatusText = identityVerified
        ? `已认证 · ${verification.idNumberMasked || "18+ 已核验"}`
        : verification.status === "PENDING"
          ? "实名资料审核中"
          : verification.status === "REJECTED"
            ? "上次未通过，点此重新提交"
            : "18+ 成年人均可实名接单";
      const categories =
        student.acceptedCategories && student.acceptedCategories.length > 0
          ? student.acceptedCategories
          : ["FEEDING", "WALKING"];
      const acceptFeeding = categories.includes("FEEDING");
      const acceptWalking = categories.includes("WALKING");
      const radiusKm = Math.max(
        1,
        Math.min(20, Math.round(student.serviceRadiusKm ?? 5)),
      );
      const maxDogWeightKg = Math.max(
        5,
        Math.min(15, Math.round(student.maxDogWeightKg ?? 15)),
      );
      const categoryLabel =
        acceptFeeding && acceptWalking
          ? "喂养+遛狗"
          : acceptWalking
            ? "仅上门遛狗"
            : "仅上门喂养";
      this.setData({
        acceptFeeding,
        acceptWalking,
        accountProfile,
        availableText: money(earnings.availableFen),
        canSubmit:
          !student.verified && student.verificationStatus !== "PENDING",
        error: "",
        expiresText: dateText(student.verificationExpiresAt),
        identity: verification,
        identityStatusText,
        identityVerified,
        initial: (student.name || "宠").slice(0, 1),
        introInput: student.intro || "",
        isExpired: student.verificationStatus === "EXPIRED",
        isPending: student.verificationStatus === "PENDING",
        isRejected: student.verificationStatus === "REJECTED",
        loading: false,
        maxDogWeightInput: maxDogWeightKg,
        menu: MENU.map((item) => {
          if (item.label === "接单偏好与服务范围") {
            return {
              ...item,
              desc: `${categoryLabel} · 服务半径 ${String(radiusKm)}km`,
            };
          }

          return item;
        }),
        onboardingMode: student.isSitter === false,
        personaInput: isPersonaCode(student.sitterPersona)
          ? student.sitterPersona
          : student.verified
            ? "STUDENT"
            : "NEIGHBOR",
        personaLabel: formatPersonaLabel(
          student.sitterPersona || (student.verified ? "STUDENT" : "NEIGHBOR"),
        ),
        radiusInput: radiusKm,
        reports,
        reviewNote: student.verificationNote || "",
        schoolInput: student.school || "",
        serviceCommunityInput: student.serviceCommunity || "",
        student: { ...student, avatar: mediaUrl(student.avatar) },
      });
    } catch (error) {
      const message = getErrorMessage(error);
      this.setData({ error: message, loading: false });
      void wx.showToast({ icon: "none", title: message });
    }
  },

  noop() {},

  onCommunityInput(event) {
    this.setData({ serviceCommunityInput: event.detail.value });
  },

  onFieldInput(event) {
    const field = event.currentTarget.dataset.field;

    if (isVerifyField(field)) {
      this.setData({ [field]: event.detail.value });
    }
  },

  onIntroInput(event) {
    this.setData({ introInput: event.detail.value });
  },

  onLoad() {
    skylineBindings.get(this)?.();
    skylineBindings.set(this, bindSkylineShell(this));
  },

  onMenu(event) {
    const label = event.currentTarget.dataset.label;

    if (label === "接单偏好与服务范围") {
      this.openPrefsSheet();
      return;
    }

    if (label === "订阅消息授权") {
      void requestSubscribe([
        "ORDER_STATUS",
        "UNREAD_MESSAGE",
        "AUDIT_RESULT",
      ]).then((res) => {
        if (res.acceptedCount > 0) {
          void wx.showToast({
            icon: "success",
            title: `已开启 ${String(res.acceptedCount)} 项提醒`,
          });
          return;
        }

        void wx.showToast({
          icon: "none",
          title: res.failed
            ? "当前环境暂不支持订阅消息"
            : "未开启提醒，可随时再授权",
        });
      });
      return;
    }

    if (label === "隐私与授权管理") {
      openPrivacyManagement();
      return;
    }

    if (label === "用户协议") {
      void wx.navigateTo({ url: "/pages/user-agreement/index?role=sitter" });
      return;
    }

    if (label === "服务承诺与履约规范") {
      void wx.navigateTo({ url: "/pages/agreement/index?role=sitter" });
    }
  },

  async onRefresh() {
    if (this.data.refreshing) {
      return;
    }

    this.setData({ refreshing: true });

    try {
      await this.loadProfile();
    } finally {
      this.setData({ refreshing: false });
    }
  },

  onShareAppMessage() {
    return {
      path: "/pages/student/verify/index?entry=recruit",
      title: "同小区上门喂猫/遛狗招募 · 免费报告卡工具 + 早鸟 0 佣金",
    };
  },

  onShow() {
    void this.loadProfile();
    void syncSubscribeTemplates();
  },

  onUnload() {
    skylineBindings.get(this)?.();
    skylineBindings.delete(this);
  },

  openChsiSheet() {
    tapFeedback();
    this.setData({ showChsiSheet: true });
  },

  openPrefsSheet() {
    tapFeedback();
    this.setData({ showPrefsSheet: true });
  },

  openPrivacyGuidelines() {
    tapFeedback();
    openPrivacyContract();
  },

  openUserAgreement() {
    tapFeedback();
    void wx.navigateTo({ url: "/pages/user-agreement/index?role=sitter" });
  },

  async registerAsSitter() {
    if (this.data.registering) {
      return;
    }

    const acceptedCategories: string[] = [];

    if (this.data.acceptFeeding) {
      acceptedCategories.push("FEEDING");
    }

    if (this.data.acceptWalking) {
      acceptedCategories.push("WALKING");
    }

    if (acceptedCategories.length === 0) {
      void wx.showToast({ icon: "none", title: "请至少选择一项可接服务品类" });
      return;
    }

    if (!this.data.onboardingAgreed) {
      void wx.showToast({
        icon: "none",
        title: "请先勾选同意用户协议与宠护师行为规范",
      });
      return;
    }

    tapFeedback();
    this.setData({ registering: true });
    await requestSubscribe(["AUDIT_RESULT", "ORDER_STATUS"]);

    try {
      const registered = await requestData(
        "/v1/sitter/register",
        parseRegisterSitterResponse,
        {
          data: {
            acceptedCategories,
            intro: this.data.introInput.trim(),
            maxDogWeightKg: this.data.maxDogWeightInput,
            serviceCommunity: this.data.serviceCommunityInput.trim(),
            serviceRadiusKm: this.data.radiusInput,
            sitterPersona: this.data.personaInput,
          },
          method: "POST",
        },
      );
      getApp<AppInstance>().setProfile(registered.profile);
      void wx.showToast({
        icon: "success",
        title: "入驻成功，欢迎进入日程",
      });
      void wx.reLaunch({ url: "/pages/student/workbench/index" });
    } catch (error) {
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
    } finally {
      this.setData({ registering: false });
    }
  },

  reselectRole() {
    tapFeedback();
    const profile =
      this.data.accountProfile || getApp<AppInstance>().globalData.profile;
    const nextDate = getRoleSwitchCooldownDate(profile);

    if (nextDate) {
      void wx.showModal({
        confirmColor: getModalConfirmColor("sage"),
        confirmText: "知道了",
        content: buildRoleSwitchBlockedContent(profile, nextDate),
        showCancel: false,
        title: "暂不可再次切换身份",
      });
      return;
    }

    wx.showModal({
      cancelText: "暂不切换",
      confirmColor: getModalConfirmColor("sage"),
      confirmText: "确认切换",
      content: buildRoleSwitchConfirmContent("OWNER"),
      success: (result) => {
        if (result.confirm) {
          void this.executeSwitchToOwner();
        }
      },
      title: "重新选择使用身份",
    });
  },

  retry() {
    this.setData({ error: "", loading: true });
    void this.loadProfile();
  },

  async savePreferences() {
    if (this.data.savingPrefs) {
      return;
    }

    const acceptedCategories: string[] = [];

    if (this.data.acceptFeeding) {
      acceptedCategories.push("FEEDING");
    }

    if (this.data.acceptWalking) {
      acceptedCategories.push("WALKING");
    }

    if (acceptedCategories.length === 0) {
      void wx.showToast({ icon: "none", title: "请至少保留一项可接服务品类" });
      return;
    }

    this.setData({ savingPrefs: true });

    try {
      await request("/v1/sitter/profile", {
        data: {
          acceptedCategories,
          intro: this.data.introInput.trim(),
          maxDogWeightKg: this.data.maxDogWeightInput,
          serviceRadiusKm: this.data.radiusInput,
        },
        method: "POST",
      });

      const currentRadius = this.data.student?.serviceRadiusKm ?? 5;

      if (this.data.radiusInput !== currentRadius) {
        try {
          const location =
            await new Promise<WechatMiniprogram.GetLocationSuccessCallbackResult>(
              (resolve, reject) => {
                wx.getLocation({
                  fail: reject,
                  highAccuracyExpireTime: 4000,
                  isHighAccuracy: true,
                  success: resolve,
                  type: "gcj02",
                });
              },
            );
          await request("/v1/student/location", {
            data: {
              latitude: location.latitude,
              longitude: location.longitude,
              radiusKm: this.data.radiusInput,
            },
            method: "POST",
          });
        } catch {
          // WHY: serviceRadiusKm is already persisted via /v1/sitter/profile; live GPS refresh is best-effort.
        }
      }

      this.setData({ showPrefsSheet: false });
      await this.loadProfile();
      void wx.showToast({
        icon: "success",
        title: `接单偏好已保存（${String(this.data.radiusInput)}km）`,
      });
    } catch (error) {
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
    } finally {
      this.setData({ savingPrefs: false });
    }
  },

  selectMaxDogWeight(event) {
    tapFeedback();
    const value = Number(event.currentTarget.dataset.value);

    if (DOG_WEIGHT_OPTIONS.includes(value)) {
      this.setData({ maxDogWeightInput: value });
    }
  },

  selectPersona(event) {
    const code = event.currentTarget.dataset.code;

    if (isPersonaCode(code)) {
      tapFeedback();
      this.setData({
        personaInput: code,
        personaLabel: formatPersonaLabel(code),
      });
    }
  },

  selectRadius(event) {
    tapFeedback();
    const value = Number(event.currentTarget.dataset.value);

    if (RADIUS_OPTIONS.includes(value)) {
      this.setData({ radiusInput: value });
    }
  },

  showVerificationHelp() {
    wx.showModal({
      confirmColor: getModalConfirmColor("sage"),
      confirmText: "复制网址",
      content:
        "登录学信网，申请《教育部学籍在线验证报告》。打开报告后，填写报告中的在线验证码，并确保报告在审核期间有效。",
      success: (result) => {
        if (result.confirm) {
          void wx.setClipboardData({ data: "https://www.chsi.com.cn/xlcx/" });
        }
      },
      title: "获取学籍在线验证码",
    });
  },

  async submitVerification() {
    const realName = this.data.realNameInput.trim();
    const school = this.data.schoolInput.trim();
    const studentNo = this.data.studentNoInput.trim();
    const major = this.data.majorInput.trim();
    const chsiCode = this.data.chsiCodeInput.trim();
    const enrollmentYear = Number(this.data.enrollmentYearInput);

    if (realName.length < 2) {
      void wx.showToast({ icon: "none", title: "请填写真实姓名" });
      return;
    }

    if (!school) {
      void wx.showToast({ icon: "none", title: "请填写就读高校" });
      return;
    }

    if (studentNo.length < 4) {
      void wx.showToast({ icon: "none", title: "请填写有效学号" });
      return;
    }

    if (
      !Number.isInteger(enrollmentYear) ||
      enrollmentYear < 1980 ||
      enrollmentYear > new Date().getFullYear()
    ) {
      void wx.showToast({ icon: "none", title: "请填写有效入学年份" });
      return;
    }

    if (chsiCode.length < 6) {
      void wx.showToast({ icon: "none", title: "请填写学信网在线验证码" });
      return;
    }

    if (!this.data.agreed) {
      void wx.showToast({ icon: "none", title: "请先勾选同意核验" });
      return;
    }

    if (this.data.submitting) {
      return;
    }

    this.setData({ submitting: true });
    await requestSubscribe(["AUDIT_RESULT", "ORDER_STATUS"]);

    try {
      await request("/v1/student/verification", {
        data: { chsiCode, enrollmentYear, major, realName, school, studentNo },
        method: "POST",
      });
      void wx.showToast({ icon: "success", title: "已提交，等待审核" });
      this.setData({ showChsiSheet: false });
      await this.loadProfile();
    } catch (error) {
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
    } finally {
      this.setData({ submitting: false });
    }
  },

  toggleAgreed() {
    tapFeedback();
    this.setData({ agreed: !this.data.agreed });
  },

  toggleCategory(event) {
    tapFeedback();
    const value = event.currentTarget.dataset.value;

    if (value === "FEEDING") {
      this.setData({ acceptFeeding: !this.data.acceptFeeding });
      return;
    }

    if (value === "WALKING") {
      this.setData({ acceptWalking: !this.data.acceptWalking });
    }
  },

  toggleOnboardingAgreed() {
    tapFeedback();
    this.setData({ onboardingAgreed: !this.data.onboardingAgreed });
  },
});
