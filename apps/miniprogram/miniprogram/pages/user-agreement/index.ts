import type {
  AgreementSection,
  UserAgreementDocument,
} from "../../utils/legal.js";

import { getErrorMessage, requestData } from "../../utils/api.js";
import { tapFeedback } from "../../utils/format.js";
import {
  parseAgreementSections,
  parseUserAgreementResponse,
  shortContentHash,
} from "../../utils/legal.js";
import {
  getNavBarMetrics,
  openPrivacyContract,
} from "../../utils/wx-compat.js";

type AgreementViewerRole = "owner" | "sitter";

type UserAgreementPageCustom = {
  copyHash: () => void;
  loadAgreement: () => Promise<void>;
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
  role: AgreementViewerRole;
  sections: AgreementSection[];
  shortHash: string;
};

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
    role: "owner",
    sections: [],
    shortHash: "",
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
    const role: AgreementViewerRole =
      options.role === "sitter" ? "sitter" : "owner";

    this.setData({ role });
    void this.loadAgreement();
  },

  onPullDownRefresh() {
    void this.loadAgreement().finally(() => {
      void wx.stopPullDownRefresh();
    });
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
    this.setData({ activeSectionId: sectionId });
    const navOffset = getNavBarMetrics().totalHeight + 16;
    void wx.pageScrollTo({
      duration: 240,
      offsetTop: -navOffset,
      selector: `#${sectionId}`,
    });
  },
});
