import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../../miniprogram/utils/skyline.js";

import {
  createApiError,
  getErrorMessage,
  isRecord,
  request,
  requestData,
} from "../../../miniprogram/utils/api.js";
import {
  bindSkylineShell,
  createSkylineShellDefaults,
} from "../../../miniprogram/utils/skyline.js";
import { requestSubscribe } from "../../../miniprogram/utils/subscribe.js";
import {
  getCheckboxAccentColor,
  openPrivacyContract,
  subscribeThemeChange,
} from "../../../miniprogram/utils/wx-compat.js";

type FaceIdResultResponse = {
  passed?: boolean;
  pending?: boolean;
  reason?: string;
};

type FaceIdStartResponse = {
  bizToken?: string;
  mpAppId?: string;
  verifyUrl?: string;
};

type IdentityField = "idNumber" | "realName";

type IdentityPageCustom = {
  launchTencentFaceId: (
    appId: string,
    bizToken: string,
    verifyUrl?: string,
  ) => void;
  loadVerification: () => Promise<void>;
  onAgreementChange: (event: WechatMiniprogram.CheckboxGroupChange) => void;
  onFieldInput: (
    event: WechatMiniprogram.CustomEvent<
      { value: string },
      Record<string, never>,
      { field?: string }
    >,
  ) => void;
  openPrivacyGuidelines: () => void;
  openUserAgreement: () => void;
  queryFaceIdResult: (silent?: boolean) => Promise<void>;
  relaunchFaceId: () => void;
  retry: () => void;
  submit: () => Promise<void>;
  unsubscribeTheme?: () => void;
};

type IdentityPageData = {
  agreed: boolean;
  checkboxColor: string;
  checkingFaceId: boolean;
  consentContent: string;
  consentVersion: string;
  error: string;
  faceIdEnabled: boolean;
  faceIdMpAppId: string;
  idNumber: string;
  isPending: boolean;
  isPendingFaceId: boolean;
  isRejected: boolean;
  isVerified: boolean;
  loading: boolean;
  pendingBizToken: string;
  realName: string;
  reviewNote: string;
  skyline: SkylineShellState;
  statusText: string;
  submitting: boolean;
  verification: IdentityVerification | null;
};

type IdentityVerification = {
  bizToken?: string;
  faceVerifyUrl?: string;
  idNumberMasked?: string;
  provider?: string;
  realNameMasked?: string;
  reviewNote?: string;
  status?: string;
};

type IdentityVerificationResponse = {
  consentContent?: string;
  consentVersion?: string;
  faceIdEnabled?: boolean;
  faceIdMpAppId?: string;
  verification?: IdentityVerification | null;
};

const STATUS_TEXT: Record<string, string> = {
  PENDING: "审核中",
  REJECTED: "未通过",
  UNVERIFIED: "未提交",
  VERIFIED: "已通过",
};

const skylineBindings = new WeakMap<object, SkylineShellBinding>();

const isIdentityField = (value: unknown): value is IdentityField =>
  value === "idNumber" || value === "realName";

const isIdentityVerificationResponse = (
  value: unknown,
): value is IdentityVerificationResponse =>
  isRecord(value) &&
  (value.verification === undefined ||
    value.verification === null ||
    isRecord(value.verification));

const parseIdentityVerificationResponse = (
  value: unknown,
): IdentityVerificationResponse => {
  if (!isIdentityVerificationResponse(value)) {
    throw createApiError("实名状态格式不正确");
  }

  return value;
};

const isFaceIdResultResponse = (
  value: unknown,
): value is FaceIdResultResponse => isRecord(value);

const parseFaceIdResultResponse = (value: unknown): FaceIdResultResponse => {
  if (!isFaceIdResultResponse(value)) {
    throw createApiError("核身结果格式不正确");
  }

  return value;
};

const isFaceIdStartResponse = (value: unknown): value is FaceIdStartResponse =>
  isRecord(value);

const parseFaceIdStartResponse = (value: unknown): FaceIdStartResponse => {
  if (!isFaceIdStartResponse(value)) {
    throw createApiError("核身参数格式不正确");
  }

  return value;
};

Page<IdentityPageData, IdentityPageCustom>({
  data: {
    agreed: false,
    checkboxColor: getCheckboxAccentColor(),
    checkingFaceId: false,
    consentContent: "",
    consentVersion: "",
    error: "",
    faceIdEnabled: false,
    faceIdMpAppId: "",
    idNumber: "",
    isPending: false,
    isPendingFaceId: false,
    isRejected: false,
    isVerified: false,
    loading: true,
    pendingBizToken: "",
    realName: "",
    reviewNote: "",
    skyline: createSkylineShellDefaults(),
    statusText: "未提交",
    submitting: false,
    verification: null,
  },

  launchTencentFaceId(appId, bizToken, verifyUrl) {
    if (appId && typeof wx.navigateToMiniProgram === "function") {
      wx.navigateToMiniProgram({
        appId,
        extraData: { bizToken },
        fail: () => {
          if (verifyUrl) {
            wx.setClipboardData({
              data: verifyUrl,
              success: () => {
                void wx.showToast({
                  icon: "none",
                  title: "已复制慧眼核身链接，请在浏览器打开完成认证",
                });
              },
            });
          }
        },
        path: `pages/index/index?bizToken=${encodeURIComponent(bizToken)}`,
      });
      return;
    }

    if (verifyUrl) {
      wx.setClipboardData({
        data: verifyUrl,
        success: () => {
          void wx.showToast({
            icon: "none",
            title: "已复制慧眼核身链接，完成后返回查询结果",
          });
        },
      });
    }
  },

  async loadVerification() {
    try {
      const data = await requestData(
        "/v1/identity/verification",
        parseIdentityVerificationResponse,
      );
      const verification = data.verification || {};
      const faceIdEnabled = Boolean(data.faceIdEnabled);
      const isPending = verification.status === "PENDING";
      const isPendingFaceId =
        isPending &&
        verification.provider === "TENCENT_FACEID" &&
        Boolean(verification.bizToken);
      const statusKey = verification.status || "";
      this.setData({
        consentContent: data.consentContent || "",
        consentVersion: data.consentVersion || "",
        error: "",
        faceIdEnabled,
        faceIdMpAppId: data.faceIdMpAppId || "",
        isPending,
        isPendingFaceId,
        isRejected: verification.status === "REJECTED",
        isVerified: verification.status === "VERIFIED",
        loading: false,
        pendingBizToken: isPendingFaceId ? verification.bizToken || "" : "",
        reviewNote: verification.reviewNote || "",
        statusText: STATUS_TEXT[statusKey] || "未提交",
        verification,
      });
    } catch (error) {
      const message = getErrorMessage(error);
      this.setData({ error: message, loading: false });
      void wx.showToast({ icon: "none", title: message });
    }
  },

  onAgreementChange(event) {
    this.setData({ agreed: event.detail.value.length > 0 });
  },

  onFieldInput(event) {
    const field = event.currentTarget.dataset.field;

    if (isIdentityField(field)) {
      this.setData({ [field]: event.detail.value });
    }
  },

  onLoad() {
    skylineBindings.get(this)?.();
    skylineBindings.set(this, bindSkylineShell(this));
    this.setData({ checkboxColor: getCheckboxAccentColor() });
    this.unsubscribeTheme = subscribeThemeChange((theme) => {
      this.setData({ checkboxColor: getCheckboxAccentColor(theme) });
    });
  },

  onShow() {
    this.setData({ checkboxColor: getCheckboxAccentColor() });

    if (this.data.pendingBizToken && this.data.faceIdEnabled) {
      void this.queryFaceIdResult(true);
      return;
    }

    void this.loadVerification();
  },

  onUnload() {
    skylineBindings.get(this)?.();
    skylineBindings.delete(this);
    this.unsubscribeTheme?.();
    this.unsubscribeTheme = undefined;
  },

  openPrivacyGuidelines() {
    openPrivacyContract();
  },

  openUserAgreement() {
    void wx.navigateTo({ url: "/pages/user-agreement/index" });
  },

  async queryFaceIdResult(silent = false) {
    if (this.data.checkingFaceId) {
      return;
    }

    const bizToken =
      this.data.pendingBizToken || this.data.verification?.bizToken || "";

    if (!bizToken) {
      await this.loadVerification();
      return;
    }

    this.setData({ checkingFaceId: true });

    try {
      const res = await requestData(
        "/v1/identity/faceid/result",
        parseFaceIdResultResponse,
        {
          data: { bizToken },
          method: "POST",
        },
      );

      if (res.passed) {
        this.setData({ pendingBizToken: "" });
        void wx.showToast({ icon: "success", title: "腾讯云慧眼核身已通过" });
      } else if (res.pending) {
        if (!silent) {
          void wx.showToast({
            icon: "none",
            title: res.reason || "尚未完成人脸核身",
          });
        }
      } else {
        this.setData({ pendingBizToken: "" });
        void wx.showToast({
          icon: "none",
          title: res.reason || "核身未通过，请重试",
        });
      }

      await this.loadVerification();
    } catch (error) {
      if (!silent) {
        void wx.showToast({ icon: "none", title: getErrorMessage(error) });
      }

      await this.loadVerification();
    } finally {
      this.setData({ checkingFaceId: false });
    }
  },

  relaunchFaceId() {
    const verification = this.data.verification || {};
    const bizToken = this.data.pendingBizToken || verification.bizToken;

    if (!bizToken) {
      return;
    }

    this.launchTencentFaceId(
      this.data.faceIdMpAppId,
      bizToken,
      verification.faceVerifyUrl,
    );
  },

  retry() {
    this.setData({ error: "", loading: true });
    void this.loadVerification();
  },

  async submit() {
    if (this.data.submitting) {
      return;
    }

    const realName = this.data.realName.trim();
    const idNumber = this.data.idNumber.trim().toUpperCase();

    if (realName.length < 2) {
      void wx.showToast({ icon: "none", title: "请填写真实姓名" });
      return;
    }

    if (!/^\d{17}[\dX]$/.test(idNumber)) {
      void wx.showToast({
        icon: "none",
        title: "请填写有效的 18 位身份证件号码",
      });
      return;
    }

    if (!this.data.agreed) {
      void wx.showToast({ icon: "none", title: "请先同意实名核验授权说明" });
      return;
    }

    this.setData({ submitting: true });
    await requestSubscribe(["AUDIT_RESULT"]);

    try {
      if (this.data.faceIdEnabled) {
        const started = await requestData(
          "/v1/identity/faceid/start",
          parseFaceIdStartResponse,
          {
            data: {
              consent: true,
              consentVersion: this.data.consentVersion,
              idNumber,
              realName,
            },
            method: "POST",
          },
        );
        const bizToken = started.bizToken || "";
        const mpAppId = started.mpAppId || this.data.faceIdMpAppId;
        this.setData({ pendingBizToken: bizToken });
        this.launchTencentFaceId(mpAppId, bizToken, started.verifyUrl);
        await this.loadVerification();
        return;
      }

      await request("/v1/identity/verification", {
        data: {
          consent: true,
          consentVersion: this.data.consentVersion,
          idNumber,
          realName,
        },
        method: "POST",
      });
      void wx.showToast({ icon: "success", title: "已提交，等待核验" });
      this.setData({ agreed: false, idNumber: "", realName: "" });
      await this.loadVerification();
    } catch (error) {
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
    } finally {
      this.setData({ submitting: false });
    }
  },
});
