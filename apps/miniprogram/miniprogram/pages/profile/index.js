import { mediaUrl, request, upload } from "../../utils/api.js";

Page({
  data: {
    avatarChanged: false,
    avatarPreview: "",
    initials: "宠",
    loading: true,
    name: "",
    saving: false,
  },

  async loadProfile() {
    try {
      const profile = await request("/v1/auth/me");
      this.setData({
        avatarPreview: mediaUrl(profile.avatar),
        initials: (profile.name || "宠").slice(0, 1),
        loading: false,
        name: profile.name || "",
      });
    } catch (error) {
      this.setData({ loading: false });
      wx.showToast({ icon: "none", title: error.message });
    }
  },

  onChooseAvatar(event) {
    const avatarPreview = event.detail.avatarUrl;

    if (!avatarPreview) {
      return;
    }

    this.setData({
      avatarChanged: true,
      avatarPreview,
    });
  },

  onLoad() {
    this.loadProfile();
  },

  onNameInput(event) {
    const name = event.detail.value;
    this.setData({
      initials: (name.trim() || "宠").slice(0, 1),
      name,
    });
  },

  async save() {
    if (this.data.saving) {
      return;
    }

    const name = this.data.name.trim();

    if (!name) {
      wx.showToast({ icon: "none", title: "请填写昵称" });
      return;
    }

    this.setData({ saving: true });

    try {
      const payload = { name };

      if (this.data.avatarChanged) {
        payload.avatar = (await upload(this.data.avatarPreview)).path;
      }

      const profile = await request("/v1/profile", {
        data: payload,
        method: "POST",
      });
      getApp().setProfile(profile);
      wx.showToast({ icon: "success", title: "资料已更新" });
      setTimeout(() => wx.navigateBack(), 450);
    } catch (error) {
      wx.showToast({ icon: "none", title: error.message });
      this.setData({ saving: false });
    }
  },
});
