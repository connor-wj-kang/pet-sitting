import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../../miniprogram/utils/skyline.js";
import type { AgreementViewerRole } from "../../utils/legal.js";

import {
  createApiError,
  getErrorMessage,
  isRecord,
  requestData,
} from "../../../miniprogram/utils/api.js";
import {
  bindSkylineShell,
  createSkylineShellDefaults,
} from "../../../miniprogram/utils/skyline.js";
import { openPrivacyContract } from "../../../miniprogram/utils/wx-compat.js";
import { tapFeedback } from "../../utils/format.js";
import {
  normalizeAgreementViewerRole,
  shortContentHash,
} from "../../utils/legal.js";

type AgreementDocument = {
  content?: string;
  contentHash?: string;
  items?: string[];
  requiredItems?: Array<{ code: string; label: string }>;
  sections?: Array<{ body?: string; title?: string }>;
  title?: string;
  version?: string;
};

type AgreementPageCustom = {
  copyHash: () => void;
  loadAgreement: (role: AgreementViewerRole) => Promise<void>;
  openPrivacyGuidelines: () => void;
  openUserAgreement: () => void;
  retry: () => void;
};

type AgreementPageData = {
  agreement: AgreementDocument | null;
  error: string;
  loading: boolean;
  navTitle: string;
  role: AgreementViewerRole;
  shortHash: string;
  skyline: SkylineShellState;
};

const skylineBindings = new WeakMap<object, SkylineShellBinding>();

const isAgreementDocument = (value: unknown): value is AgreementDocument =>
  isRecord(value) &&
  (value.title === undefined || typeof value.title === "string") &&
  (value.version === undefined || typeof value.version === "string") &&
  (value.contentHash === undefined || typeof value.contentHash === "string");

const parseAgreementDocument = (value: unknown): AgreementDocument => {
  if (!isAgreementDocument(value)) {
    throw createApiError("协议数据格式不正确");
  }

  return value;
};

Page<AgreementPageData, AgreementPageCustom>({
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
    agreement: null,
    error: "",
    loading: true,
    navTitle: "服务协议",
    role: "owner",
    shortHash: "",
    skyline: createSkylineShellDefaults(),
  },

  async loadAgreement(role) {
    try {
      const agreement = await requestData(
        `/v1/agreements/current?role=${role}`,
        parseAgreementDocument,
      );
      this.setData({
        agreement,
        error: "",
        loading: false,
        navTitle: agreement.title || "服务协议",
        shortHash: agreement.contentHash
          ? shortContentHash(agreement.contentHash)
          : "",
      });
    } catch (error) {
      const message = getErrorMessage(error);
      this.setData({ error: message, loading: false });
      void wx.showToast({ icon: "none", title: message });
    }
  },

  onLoad(options) {
    skylineBindings.get(this)?.();
    skylineBindings.set(this, bindSkylineShell(this));
    const role = normalizeAgreementViewerRole(options.role);
    this.setData({ role });
    void this.loadAgreement(role);
  },

  onUnload() {
    skylineBindings.get(this)?.();
    skylineBindings.delete(this);
  },

  openPrivacyGuidelines() {
    tapFeedback();
    openPrivacyContract();
  },

  openUserAgreement() {
    tapFeedback();
    void wx.navigateTo({
      url: `/pages/user-agreement/index?role=${this.data.role}`,
    });
  },

  retry() {
    this.setData({ error: "", loading: true });
    void this.loadAgreement(this.data.role);
  },
});
