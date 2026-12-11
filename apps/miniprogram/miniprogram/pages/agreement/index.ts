import { getErrorMessage, request } from "../../utils/api.js";

type AgreementDocument = {
  content?: string;
  items?: string[];
  sections?: Array<{ body?: string; title?: string }>;
  title?: string;
  version?: string;
};

type AgreementPageCustom = {
  loadAgreement: (role: AgreementRole) => Promise<void>;
};

type AgreementPageData = {
  agreement: AgreementDocument | null;
  loading: boolean;
  role: AgreementRole;
};

type AgreementRole = "owner" | "sitter";

Page<AgreementPageData, AgreementPageCustom>({
  data: {
    agreement: null,
    loading: true,
    role: "owner",
  },

  async loadAgreement(role) {
    try {
      const agreement = await request<AgreementDocument>(
        `/v1/agreements/current?role=${role}`,
      );
      this.setData({ agreement, loading: false });
      void wx.setNavigationBarTitle({ title: agreement.title || "服务协议" });
    } catch (error) {
      this.setData({ loading: false });
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
    }
  },

  onLoad(options) {
    const role: AgreementRole = options.role === "sitter" ? "sitter" : "owner";
    this.setData({ role });
    void this.loadAgreement(role);
  },
});
