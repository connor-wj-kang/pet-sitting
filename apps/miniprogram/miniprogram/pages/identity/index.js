import { request } from "../../utils/api.js";

const STATUS_TEXT = {
  PENDING: "审核中",
  REJECTED: "未通过",
  UNVERIFIED: "未提交",
  VERIFIED: "已通过",
};

Page({
  data: {
    agreed: false,
    checkingFaceId: false,
    consentContent: "",
    consentVersion: "",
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
    statusText: "未提交",
    submitting: false,
    verification: null,
  },

  launchTencentFaceId(appId, bizToken, verifyUrl) {
    if (appId && wx.navigateToMiniProgram) {
      wx.navigateToMiniProgram({
        appId,
        extraData: { bizToken },
        fail: () => {
          if (verifyUrl) {
            wx.setClipboardData({
              data: verifyUrl,
              success: () =>
                wx.showToast({
                  icon: "none",
                  title: "已复制慧眼核身链接，请在浏览器打开完成认证",
                }),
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
        success: () =>
          wx.showToast({
            icon: "none",
            title: "已复制慧眼核身链接，完成后返回查询结果",
          }),
      });
    }
  },

  async loadVerification() {
    try {
      const data = await request("/v1/identity/verification");
      const verification = data.verification || {};
      const faceIdEnabled = Boolean(data.faceIdEnabled);
      const isPending = verification.status === "PENDING";
      const isPendingFaceId =
        isPending &&
        verification.provider === "TENCENT_FACEID" &&
        Boolean(verification.bizToken);
      this.setData({
        consentContent: data.consentContent || "",
        consentVersion: data.consentVersion || "",
        faceIdEnabled,
        faceIdMpAppId: data.faceIdMpAppId || "",
        isPending,
        isPendingFaceId,
        isRejected: verification.status === "REJECTED",
        isVerified: verification.status === "VERIFIED",
        loading: false,
        pendingBizToken: isPendingFaceId ? verification.bizToken : "",
        reviewNote: verification.reviewNote || "",
        statusText: STATUS_TEXT[verification.status] || "未提交",
        verification,
      });
    } catch (error) {
      this.setData({ loading: false });
      wx.showToast({ icon: "none", title: error.message });
    }
  },

  onAgreementChange(event) {
    this.setData({ agreed: event.detail.value.length > 0 });
  },

  onFieldInput(event) {
    const field = event.currentTarget.dataset.field;
    if (field) {
      this.setData({ [field]: event.detail.value });
    }
  },

  onShow() {
    if (this.data.pendingBizToken && this.data.faceIdEnabled) {
      this.queryFaceIdResult(true);
      return;
    }
    this.loadVerification();
  },

  async queryFaceIdResult(silent = false) {
    if (this.data.checkingFaceId) {
      return;
    }
    const bizToken =
      this.data.pendingBizToken ||
      (this.data.verification && this.data.verification.bizToken) ||
      "";
    if (!bizToken) {
      await this.loadVerification();
      return;
    }
    this.setData({ checkingFaceId: true });
    try {
      const res = await request("/v1/identity/faceid/result", {
        data: { bizToken },
        method: "POST",
      });
      if (res.passed) {
        this.setData({ pendingBizToken: "" });
        wx.showToast({ icon: "success", title: "腾讯云慧眼核身已通过" });
      } else if (res.pending) {
        if (!silent) {
          wx.showToast({
            icon: "none",
            title: res.reason || "尚未完成人脸核身",
          });
        }
      } else {
        this.setData({ pendingBizToken: "" });
        wx.showToast({
          icon: "none",
          title: res.reason || "核身未通过，请重试",
        });
      }
      await this.loadVerification();
    } catch (error) {
      if (!silent) {
        wx.showToast({ icon: "none", title: error.message });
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

  async submit() {
    if (this.data.submitting) {
      return;
    }
    const realName = this.data.realName.trim();
    const idNumber = this.data.idNumber.trim().toUpperCase();
    if (realName.length < 2) {
      wx.showToast({ icon: "none", title: "请填写真实姓名" });
      return;
    }
    if (!/^\d{17}[\dX]$/.test(idNumber)) {
      wx.showToast({ icon: "none", title: "请填写有效的 18 位身份证件号码" });
      return;
    }
    if (!this.data.agreed) {
      wx.showToast({ icon: "none", title: "请先同意实名核验授权说明" });
      return;
    }
    this.setData({ submitting: true });
    try {
      if (this.data.faceIdEnabled) {
        const started = await request("/v1/identity/faceid/start", {
          data: {
            consent: true,
            consentVersion: this.data.consentVersion,
            idNumber,
            realName,
          },
          method: "POST",
        });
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
      wx.showToast({ icon: "success", title: "已提交，等待核验" });
      this.setData({ agreed: false, idNumber: "", realName: "" });
      await this.loadVerification();
    } catch (error) {
      wx.showToast({ icon: "none", title: error.message });
    } finally {
      this.setData({ submitting: false });
    }
  },
});
