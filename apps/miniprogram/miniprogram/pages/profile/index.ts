import type { AppInstance } from "../../utils/api.js";

import {
  getErrorMessage,
  mediaUrl,
  parseAuthProfile,
  requestData,
  upload,
} from "../../utils/api.js";

type ProfilePageCustom = {
  loadProfile: () => Promise<void>;
  onChooseAvatar: (
    event: WechatMiniprogram.CustomEvent<{ avatarUrl?: string }>,
  ) => void;
  onNameInput: (event: WechatMiniprogram.Input) => void;
  save: () => Promise<void>;
};

type ProfilePageData = {
  avatarChanged: boolean;
  avatarPreview: string;
  initials: string;
  loading: boolean;
  name: string;
  saving: boolean;
};

Page<ProfilePageData, ProfilePageCustom>({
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
      const profile = await requestData("/v1/auth/me", parseAuthProfile);
      this.setData({
        avatarPreview: mediaUrl(profile.avatar),
        initials: (profile.name || "宠").slice(0, 1),
        loading: false,
        name: profile.name || "",
      });
    } catch (error) {
      this.setData({ loading: false });
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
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
    void this.loadProfile();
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
      void wx.showToast({ icon: "none", title: "请填写昵称" });
      return;
    }

    this.setData({ saving: true });

    try {
      const payload: { avatar?: string; name: string } = { name };

      if (this.data.avatarChanged) {
        payload.avatar = (await upload(this.data.avatarPreview)).path;
      }

      const profile = await requestData("/v1/profile", parseAuthProfile, {
        data: payload,
        method: "POST",
      });
      getApp<AppInstance>().setProfile(profile);
      void wx.showToast({ icon: "success", title: "资料已更新" });
      setTimeout(() => {
        void wx.navigateBack();
      }, 450);
    } catch (error) {
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
      this.setData({ saving: false });
    }
  },
});
