import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../utils/skyline.js";

import {
  createApiError,
  getErrorMessage,
  isRecord,
  requestData,
} from "../../utils/api.js";
import {
  bindSkylineShell,
  createSkylineShellDefaults,
} from "../../utils/skyline.js";

type AgreementDocument = {
  content?: string;
  items?: string[];
  sections?: Array<{ body?: string; title?: string }>;
  title?: string;
  version?: string;
};

type AgreementPageCustom = {
  loadAgreement: (role: AgreementRole) => Promise<void>;
  openUserAgreement: () => void;
  retry: () => void;
};

type AgreementPageData = {
  agreement: AgreementDocument | null;
  error: string;
  loading: boolean;
  role: AgreementRole;
  skyline: SkylineShellState;
};

type AgreementRole = "owner" | "sitter";

const skylineBindings = new WeakMap<object, SkylineShellBinding>();

const isAgreementDocument = (value: unknown): value is AgreementDocument =>
  isRecord(value) &&
  (value.title === undefined || typeof value.title === "string") &&
  (value.version === undefined || typeof value.version === "string");

const parseAgreementDocument = (value: unknown): AgreementDocument => {
  if (!isAgreementDocument(value)) {
    throw createApiError("协议数据格式不正确");
  }

  return value;
};

Page<AgreementPageData, AgreementPageCustom>({
  data: {
    agreement: null,
    error: "",
    loading: true,
    role: "owner",
    skyline: createSkylineShellDefaults(),
  },

  async loadAgreement(role) {
    try {
      const agreement = await requestData(
        `/v1/agreements/current?role=${role}`,
        parseAgreementDocument,
      );
      this.setData({ agreement, error: "", loading: false });
      void wx.setNavigationBarTitle({ title: agreement.title || "服务协议" });
    } catch (error) {
      const message = getErrorMessage(error);
      this.setData({ error: message, loading: false });
      void wx.showToast({ icon: "none", title: message });
    }
  },

  onLoad(options) {
    skylineBindings.get(this)?.();
    skylineBindings.set(this, bindSkylineShell(this));
    const role: AgreementRole = options.role === "sitter" ? "sitter" : "owner";
    this.setData({ role });
    void this.loadAgreement(role);
  },

  onUnload() {
    skylineBindings.get(this)?.();
    skylineBindings.delete(this);
  },

  openUserAgreement() {
    void wx.navigateTo({
      url: `/pages/user-agreement/index?role=${this.data.role}`,
    });
  },

  retry() {
    this.setData({ error: "", loading: true });
    void this.loadAgreement(this.data.role);
  },
});
