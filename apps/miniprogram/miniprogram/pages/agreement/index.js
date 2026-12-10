import { request } from "../../utils/api.js";

Page({
  data: {
    agreement: null,
    loading: true,
    role: "owner",
  },

  async loadAgreement(role) {
    try {
      const agreement = await request(`/v1/agreements/current?role=${role}`);
      this.setData({ agreement, loading: false });
      wx.setNavigationBarTitle({ title: agreement.title || "服务协议" });
    } catch (error) {
      this.setData({ loading: false });
      wx.showToast({ icon: "none", title: error.message });
    }
  },

  onLoad(options) {
    const role = options.role === "sitter" ? "sitter" : "owner";
    this.setData({ role });
    this.loadAgreement(role);
  },
});
