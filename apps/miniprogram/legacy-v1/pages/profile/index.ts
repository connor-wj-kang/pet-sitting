import type { AppInstance } from "../../../miniprogram/utils/api.js";
import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../../miniprogram/utils/skyline.js";

import {
  getErrorMessage,
  mediaUrl,
  parseAuthProfile,
  requestData,
  upload,
} from "../../../miniprogram/utils/api.js";
import {
  bindSkylineShell,
  createSkylineShellDefaults,
} from "../../../miniprogram/utils/skyline.js";

type ProfilePageCustom = {
  loadProfile: () => Promise<void>;
  onChooseAvatar: (
    event: WechatMiniprogram.CustomEvent<{ avatarUrl?: string }>,
  ) => void;
  onFormSubmit: (
    event: WechatMiniprogram.CustomEvent<{ value?: { nickname?: unknown } }>,
  ) => Promise<void>;
  onNameInput: (
    event: WechatMiniprogram.CustomEvent<{ value?: string }>,
  ) => void;
  retry: () => void;
  save: (submittedName?: string) => Promise<void>;
};

type ProfilePageData = {
  avatarChanged: boolean;
  avatarPreview: string;
  error: string;
  initials: string;
  loading: boolean;
  name: string;
  saving: boolean;
  skyline: SkylineShellState;
};

const skylineBindings = new WeakMap<object, SkylineShellBinding>();

Page<ProfilePageData, ProfilePageCustom>({
  data: {
    avatarChanged: false,
    avatarPreview: "",
    error: "",
    initials: "宠",
    loading: true,
    name: "",
    saving: false,
    skyline: createSkylineShellDefaults(),
  },

  async loadProfile() {
    try {
      const profile = await requestData("/v1/auth/me", parseAuthProfile);
      this.setData({
        avatarPreview: mediaUrl(profile.avatar),
        error: "",
        initials: (profile.name || "宠").slice(0, 1),
        loading: false,
        name: profile.name || "",
      });
    } catch (error) {
      const message = getErrorMessage(error);
      this.setData({ error: message, loading: false });
      void wx.showToast({ icon: "none", title: message });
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

  async onFormSubmit(event) {
    const rawNickname = event.detail.value?.nickname;
    const submittedName =
      typeof rawNickname === "string" ? rawNickname : undefined;

    if (submittedName !== undefined && submittedName !== this.data.name) {
      this.setData({
        initials: (submittedName.trim() || "宠").slice(0, 1),
        name: submittedName,
      });
    }

    await this.save(submittedName);
  },

  onLoad() {
    skylineBindings.get(this)?.();
    skylineBindings.set(this, bindSkylineShell(this));
    void this.loadProfile();
  },

  onNameInput(event) {
    const name = event.detail.value ?? "";
    this.setData({
      initials: (name.trim() || "宠").slice(0, 1),
      name,
    });
  },

  onUnload() {
    skylineBindings.get(this)?.();
    skylineBindings.delete(this);
  },

  retry() {
    this.setData({ error: "", loading: true });
    void this.loadProfile();
  },

  async save(submittedName) {
    if (this.data.saving) {
      return;
    }

    const name = (submittedName ?? this.data.name).trim();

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
