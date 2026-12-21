import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../../miniprogram/utils/skyline.js";
import type {
  AgreementSection,
  AgreementViewerRole,
  UserAgreementDocument,
} from "../../utils/legal.js";

import {
  getErrorMessage,
  requestData,
} from "../../../miniprogram/utils/api.js";
import {
  bindSkylineShell,
  createSkylineShellDefaults,
} from "../../../miniprogram/utils/skyline.js";
import { openPrivacyContract } from "../../../miniprogram/utils/wx-compat.js";
import { tapFeedback } from "../../utils/format.js";
import {
  formatAgreementUpdatedDate,
  normalizeAgreementViewerRole,
  parseAgreementSections,
  parseUserAgreementResponse,
  shortContentHash,
} from "../../utils/legal.js";

type UserAgreementPageCustom = {
  copyHash: () => void;
  loadAgreement: () => Promise<void>;
  onRefresh: () => Promise<void>;
  openPrivacyGuidelines: () => void;
  openServiceAgreement: () => void;
  retryLoad: () => void;
  scrollToSection: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { id?: string }
    >,
  ) => void;
};

type UserAgreementPageData = {
  activeSectionId: string;
  agreement: null | UserAgreementDocument;
  errorMessage: string;
  loading: boolean;
  navTitle: string;
  preamble: string[];
  refreshing: boolean;
  role: AgreementViewerRole;
  scrollIntoViewId: string;
  sections: AgreementSection[];
  shortHash: string;
  skyline: SkylineShellState;
  updatedDateText: string;
};

const skylineBindings = new WeakMap<object, SkylineShellBinding>();

Page<UserAgreementPageData, UserAgreementPageCustom>({
  copyHash() {
    const hash = this.data.agreement?.contentHash;

    if (!hash) {
      return;
    }

    tapFeedback();
    void wx.setClipboardData({
      data: hash,
      success: () => {
        void wx.showToast({ icon: "success", title: "已复制内容摘要" });
      },
    });
  },

  data: {
    activeSectionId: "",
    agreement: null,
    errorMessage: "",
    loading: true,
    navTitle: "用户协议",
    preamble: [],
    refreshing: false,
    role: "owner",
    scrollIntoViewId: "",
    sections: [],
    shortHash: "",
    skyline: createSkylineShellDefaults(),
    updatedDateText: "",
  },

  async loadAgreement() {
    this.setData({ errorMessage: "", loading: this.data.agreement === null });

    try {
      const agreement = await requestData(
        "/v1/legal/user-agreement",
        parseUserAgreementResponse,
        { auth: false },
      );
      const parsed = parseAgreementSections(agreement.content);
      const firstSectionId = parsed.sections[0]?.id ?? "";

      this.setData({
        activeSectionId: firstSectionId,
        agreement,
        errorMessage: "",
        loading: false,
        navTitle: agreement.title || "用户协议",
        preamble: parsed.preamble,
        sections: parsed.sections,
        shortHash: shortContentHash(agreement.contentHash),
        updatedDateText: formatAgreementUpdatedDate(agreement.updatedAt),
      });
    } catch (error) {
      const message = getErrorMessage(error, "用户协议加载失败，请稍后重试");
      this.setData({
        errorMessage: message,
        loading: false,
      });

      if (this.data.agreement !== null) {
        void wx.showToast({ icon: "none", title: message });
      }
    }
  },

  onLoad(options) {
    skylineBindings.get(this)?.();
    skylineBindings.set(this, bindSkylineShell(this));
    const role = normalizeAgreementViewerRole(options.role);

    this.setData({ role });
    void this.loadAgreement();
  },

  async onRefresh() {
    if (this.data.refreshing) {
      return;
    }

    this.setData({ refreshing: true });

    try {
      await this.loadAgreement();
    } finally {
      this.setData({ refreshing: false });
    }
  },

  onUnload() {
    skylineBindings.get(this)?.();
    skylineBindings.delete(this);
  },

  openPrivacyGuidelines() {
    tapFeedback();
    openPrivacyContract();
  },

  openServiceAgreement() {
    tapFeedback();
    void wx.navigateTo({
      url: `/pages/agreement/index?role=${this.data.role}`,
    });
  },

  retryLoad() {
    tapFeedback();
    void this.loadAgreement();
  },

  scrollToSection(event) {
    const sectionId = event.currentTarget.dataset.id;

    if (!sectionId) {
      return;
    }

    tapFeedback();
    this.setData({ activeSectionId: sectionId, scrollIntoViewId: "" }, () => {
      this.setData({ scrollIntoViewId: sectionId });
    });
  },
});
