import { mediaUrl, request } from "../../../utils/api.js";
import { money, tapFeedback } from "../../../utils/format.js";

const MENU = [
  { desc: "设置接单范围", label: "常驻区域与接单半径" },
  { desc: "工作日 18:00 后 / 周末", label: "空闲时段设置" },
  { desc: "到场签到、照护清单、照片凭证", label: "服务承诺与履约规范" },
  { desc: "门牌限时开放与访问留痕", label: "隐私与授权管理" },
  { desc: "订单异常与争议处理", label: "违规申诉与客服" },
];

const dateText = (value) => {
  if (!value) {
    return "";
  }
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) {
    return "";
  }
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

Page({
  closeChsiSheet() {
    this.setData({ showChsiSheet: false });
  },

  data: {
    agreed: false,
    availableText: "0",
    canSubmit: false,
    chsiCodeInput: "",
    enrollmentYearInput: "",
    expiresText: "",
    identity: null,
    identityStatusText: "接单前须完成",
    identityVerified: false,
    initial: "宠",
    isExpired: false,
    isPending: false,
    isRejected: false,
    loading: true,
    majorInput: "",
    menu: MENU,
    realNameInput: "",
    reviewNote: "",
    schoolInput: "",
    showChsiSheet: false,
    student: null,
    studentNoInput: "",
    submitting: false,
  },

  goIdentity() {
    tapFeedback();
    wx.navigateTo({ url: "/pages/identity/index" });
  },

  goProfile() {
    wx.navigateTo({ url: "/pages/profile/index" });
  },

  async loadProfile() {
    try {
      const [student, earnings, identity] = await Promise.all([
        request("/v1/student/profile"),
        request("/v1/student/earnings"),
        request("/v1/identity/verification"),
      ]);
      const verification = identity.verification || {};
      const identityVerified = verification.status === "VERIFIED";
      const identityStatusText = identityVerified
        ? `已认证 · ${verification.idNumberMasked || "18+ 已核验"}`
        : verification.status === "PENDING"
          ? "实名资料审核中"
          : verification.status === "REJECTED"
            ? "上次未通过，点此重新提交"
            : "18+ 成年人均可实名接单";
      this.setData({
        availableText: money(earnings.availableFen),
        canSubmit:
          !student.verified && student.verificationStatus !== "PENDING",
        expiresText: dateText(student.verificationExpiresAt),
        identity: verification,
        identityStatusText,
        identityVerified,
        initial: (student.name || "宠").slice(0, 1),
        isExpired: student.verificationStatus === "EXPIRED",
        isPending: student.verificationStatus === "PENDING",
        isRejected: student.verificationStatus === "REJECTED",
        loading: false,
        menu: MENU.map((item) => {
          if (item.label === "常驻区域与接单半径") {
            return {
              ...item,
              desc: `当前定位周边 · 约 ${student.serviceRadiusKm}km 内`,
            };
          }
          return item;
        }),
        reviewNote: student.verificationNote || "",
        schoolInput: student.school || "",
        student: { ...student, avatar: mediaUrl(student.avatar) },
      });
    } catch (error) {
      this.setData({ loading: false });
      wx.showToast({ icon: "none", title: error.message });
    }
  },

  noop() {},

  onFieldInput(event) {
    const field = event.currentTarget.dataset.field;
    if (field) {
      this.setData({ [field]: event.detail.value });
    }
  },

  onMenu() {
    wx.showToast({ icon: "none", title: "更多偏好设置即将上线" });
  },

  onPullDownRefresh() {
    this.loadProfile().finally(() => wx.stopPullDownRefresh());
  },

  onShow() {
    this.loadProfile();
  },

  openChsiSheet() {
    tapFeedback();
    this.setData({ showChsiSheet: true });
  },

  showVerificationHelp() {
    wx.showModal({
      confirmColor: "#4E8A6E",
      confirmText: "复制网址",
      content:
        "登录学信网，申请《教育部学籍在线验证报告》。打开报告后，填写报告中的在线验证码，并确保报告在审核期间有效。",
      success: (result) => {
        if (result.confirm) {
          wx.setClipboardData({ data: "https://www.chsi.com.cn/xlcx/" });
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
      wx.showToast({ icon: "none", title: "请填写真实姓名" });
      return;
    }
    if (!school) {
      wx.showToast({ icon: "none", title: "请填写就读高校" });
      return;
    }
    if (studentNo.length < 4) {
      wx.showToast({ icon: "none", title: "请填写有效学号" });
      return;
    }
    if (
      !Number.isInteger(enrollmentYear) ||
      enrollmentYear < 1980 ||
      enrollmentYear > new Date().getFullYear()
    ) {
      wx.showToast({ icon: "none", title: "请填写有效入学年份" });
      return;
    }
    if (chsiCode.length < 6) {
      wx.showToast({ icon: "none", title: "请填写学信网在线验证码" });
      return;
    }
    if (!this.data.agreed) {
      wx.showToast({ icon: "none", title: "请先勾选同意核验" });
      return;
    }
    if (this.data.submitting) {
      return;
    }
    this.setData({ submitting: true });
    try {
      await request("/v1/student/verification", {
        data: { chsiCode, enrollmentYear, major, realName, school, studentNo },
        method: "POST",
      });
      wx.showToast({ icon: "success", title: "已提交，等待审核" });
      this.setData({ showChsiSheet: false });
      await this.loadProfile();
    } catch (error) {
      wx.showToast({ icon: "none", title: error.message });
    } finally {
      this.setData({ submitting: false });
    }
  },

  switchOwner() {
    tapFeedback();
    wx.reLaunch({ url: "/pages/owner/home/index" });
  },

  toggleAgreed() {
    tapFeedback();
    this.setData({ agreed: !this.data.agreed });
  },
});
