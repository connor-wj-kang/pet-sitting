import {
  createApiError,
  getErrorMessage,
  isRecord,
  mediaUrl,
  request,
  requestData,
} from "../../../utils/api.js";
import { money, tapFeedback } from "../../../utils/format.js";
import {
  requestSubscribe,
  syncSubscribeTemplates,
} from "../../../utils/subscribe.js";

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

type StudentProfileResponse = {
  avatar?: string;
  doneCount?: number;
  major?: string;
  name?: string;
  rating?: number;
  school?: string;
  serviceRadiusKm?: number;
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
  closeChsiSheet: () => void;
  goIdentity: () => void;
  goProfile: () => void;
  loadProfile: () => Promise<void>;
  noop: () => void;
  onFieldInput: (
    event: WechatMiniprogram.CustomEvent<
      { value: string },
      Record<string, never>,
      { field?: string }
    >,
  ) => void;
  onMenu: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { label?: string }
    >,
  ) => void;
  openChsiSheet: () => void;
  retry: () => void;
  showVerificationHelp: () => void;
  submitVerification: () => Promise<void>;
  switchOwner: () => void;
  toggleAgreed: () => void;
};

type VerifyPageData = {
  agreed: boolean;
  availableText: string;
  canSubmit: boolean;
  chsiCodeInput: string;
  enrollmentYearInput: string;
  error: string;
  expiresText: string;
  identity: IdentityVerification | null;
  identityStatusText: string;
  identityVerified: boolean;
  initial: string;
  isExpired: boolean;
  isPending: boolean;
  isRejected: boolean;
  loading: boolean;
  majorInput: string;
  menu: MenuItem[];
  realNameInput: string;
  reviewNote: string;
  schoolInput: string;
  showChsiSheet: boolean;
  student: null | StudentProfileResponse;
  studentNoInput: string;
  submitting: boolean;
};

const MENU: MenuItem[] = [
  { desc: "设置接单范围", label: "常驻区域与接单半径" },
  { desc: "派单、验收、消息与审核提醒", label: "订阅消息授权" },
  { desc: "工作日 18:00 后 / 周末", label: "空闲时段设置" },
  { desc: "平台规则、费率结算与行为规范", label: "用户协议" },
  { desc: "到场签到、照护清单、照片凭证", label: "服务承诺与履约规范" },
  { desc: "门牌限时开放与访问留痕", label: "隐私与授权管理" },
  { desc: "订单异常与争议处理", label: "违规申诉与客服" },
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

Page<VerifyPageData, VerifyPageCustom>({
  closeChsiSheet() {
    this.setData({ showChsiSheet: false });
  },

  data: {
    agreed: false,
    availableText: "0",
    canSubmit: false,
    chsiCodeInput: "",
    enrollmentYearInput: "",
    error: "",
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
    void wx.navigateTo({ url: "/pages/identity/index" });
  },

  goProfile() {
    void wx.navigateTo({ url: "/pages/profile/index" });
  },

  async loadProfile() {
    try {
      const [student, earnings, identity] = await Promise.all([
        requestData("/v1/student/profile", parseStudentProfileResponse),
        requestData("/v1/student/earnings", parseEarningsSummaryResponse),
        requestData(
          "/v1/identity/verification",
          parseIdentityVerificationResponse,
        ),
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
        error: "",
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
              desc: `当前定位周边 · 约 ${student.serviceRadiusKm ?? 5}km 内`,
            };
          }

          return item;
        }),
        reviewNote: student.verificationNote || "",
        schoolInput: student.school || "",
        student: { ...student, avatar: mediaUrl(student.avatar) },
      });
    } catch (error) {
      const message = getErrorMessage(error);
      this.setData({ error: message, loading: false });
      void wx.showToast({ icon: "none", title: message });
    }
  },

  noop() {},

  onFieldInput(event) {
    const field = event.currentTarget.dataset.field;

    if (isVerifyField(field)) {
      this.setData({ [field]: event.detail.value });
    }
  },

  onMenu(event) {
    const label = event.currentTarget.dataset.label;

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

    if (label === "用户协议") {
      void wx.navigateTo({ url: "/pages/user-agreement/index?role=sitter" });
      return;
    }

    if (label === "服务承诺与履约规范") {
      void wx.navigateTo({ url: "/pages/agreement/index?role=sitter" });
      return;
    }

    void wx.showToast({ icon: "none", title: "更多偏好设置即将上线" });
  },

  onPullDownRefresh() {
    void this.loadProfile().finally(() => {
      void wx.stopPullDownRefresh();
    });
  },

  onShow() {
    void this.loadProfile();
    void syncSubscribeTemplates();
  },

  openChsiSheet() {
    tapFeedback();
    this.setData({ showChsiSheet: true });
  },

  retry() {
    this.setData({ error: "", loading: true });
    void this.loadProfile();
  },

  showVerificationHelp() {
    wx.showModal({
      confirmColor: "#437D62",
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

  switchOwner() {
    tapFeedback();
    void wx.reLaunch({ url: "/pages/owner/home/index" });
  },

  toggleAgreed() {
    tapFeedback();
    this.setData({ agreed: !this.data.agreed });
  },
});
