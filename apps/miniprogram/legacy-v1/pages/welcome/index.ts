import type {
  AppInstance,
  AuthProfile,
} from "../../../miniprogram/utils/api.js";
import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../../miniprogram/utils/skyline.js";
import type { OnboardingRole } from "../../utils/onboarding.js";

import {
  getErrorMessage,
  parseAuthProfile,
  requestData,
} from "../../../miniprogram/utils/api.js";
import {
  bindSkylineShell,
  createSkylineShellDefaults,
} from "../../../miniprogram/utils/skyline.js";
import { openPrivacyContract } from "../../../miniprogram/utils/wx-compat.js";
import { tapFeedback } from "../../utils/format.js";
import {
  normalizeOnboardingRole,
  resolveBoundLandingUrl,
  resolveRoleLandingUrl,
} from "../../utils/onboarding.js";

type WelcomePageCustom = {
  bootstrap: () => Promise<void>;
  closeConsentSheet: () => void;
  confirmConsentAndEnter: () => Promise<void>;
  noop: () => void;
  onConfirmEnter: () => void;
  onSelectRole: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { role?: string }
    >,
  ) => void;
  openPrivacyGuidelines: () => void;
  openUserAgreement: () => void;
  retry: () => void;
  submitRole: (role: OnboardingRole) => Promise<void>;
  toggleAgreed: () => void;
};

type WelcomePageData = {
  agreed: boolean;
  checking: boolean;
  error: string;
  existingSitter: boolean;
  pendingRole: "" | OnboardingRole;
  selectedRole: "" | OnboardingRole;
  skyline: SkylineShellState;
  submitting: boolean;
  submittingRole: "" | OnboardingRole;
};

const skylineBindings = new WeakMap<object, SkylineShellBinding>();

const redirectToLanding = (url: string, isOwner: boolean): void => {
  const app = getApp<AppInstance>();
  app.globalData.ownerOverride = isOwner;
  void wx.reLaunch({ url });
};

Page<WelcomePageData, WelcomePageCustom>({
  async bootstrap() {
    this.setData({ checking: true, error: "" });

    try {
      const app = getApp<AppInstance>();
      await app.ensureAuth();

      let profile: AuthProfile | null = app.globalData.profile;
      let boundUrl = resolveBoundLandingUrl(profile);

      if (boundUrl) {
        redirectToLanding(boundUrl, profile?.primaryRole !== "SITTER");
        return;
      }

      profile = await requestData("/v1/auth/me", parseAuthProfile);
      app.setProfile(profile);
      boundUrl = resolveBoundLandingUrl(profile);

      if (boundUrl) {
        redirectToLanding(boundUrl, profile.primaryRole !== "SITTER");
        return;
      }

      this.setData({
        checking: false,
        error: "",
        existingSitter: Boolean(profile.isSitter),
      });
    } catch (error) {
      this.setData({
        checking: false,
        error: getErrorMessage(error, "暂时无法连接服务，请稍后重试"),
      });
    }
  },

  closeConsentSheet() {
    if (this.data.submitting) {
      return;
    }

    this.setData({ pendingRole: "" });
  },

  async confirmConsentAndEnter() {
    const role = normalizeOnboardingRole(this.data.pendingRole);

    if (!role || this.data.submitting) {
      return;
    }

    tapFeedback();
    this.setData({ agreed: true, pendingRole: "" });
    await this.submitRole(role);
  },

  data: {
    agreed: false,
    checking: true,
    error: "",
    existingSitter: false,
    pendingRole: "",
    selectedRole: "",
    skyline: createSkylineShellDefaults(),
    submitting: false,
    submittingRole: "",
  },

  noop() {},

  onConfirmEnter() {
    if (this.data.submitting) {
      return;
    }

    const role = normalizeOnboardingRole(this.data.selectedRole);

    if (!role) {
      void wx.showToast({
        icon: "none",
        title: "请先选择「成为主人」或「成为宠护师」",
      });
      return;
    }

    tapFeedback();

    if (!this.data.agreed) {
      this.setData({ pendingRole: role });
      return;
    }

    void this.submitRole(role);
  },

  onLoad() {
    skylineBindings.get(this)?.();
    skylineBindings.set(this, bindSkylineShell(this));

    const app = getApp<AppInstance>();
    const cachedBoundUrl = resolveBoundLandingUrl(app.globalData.profile);

    if (cachedBoundUrl) {
      redirectToLanding(
        cachedBoundUrl,
        app.globalData.profile?.primaryRole !== "SITTER",
      );
      return;
    }

    void this.bootstrap();
  },

  onSelectRole(event) {
    if (this.data.submitting) {
      return;
    }

    const role = normalizeOnboardingRole(event.currentTarget.dataset.role);

    if (!role) {
      return;
    }

    tapFeedback();
    this.setData({ selectedRole: role });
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
    const activeRole = this.data.pendingRole || this.data.selectedRole;
    const roleParam = activeRole === "SITTER" ? "sitter" : "owner";
    void wx.navigateTo({
      url: `/pages/user-agreement/index?role=${roleParam}`,
    });
  },

  retry() {
    tapFeedback();
    void this.bootstrap();
  },

  async submitRole(role) {
    if (this.data.submitting) {
      return;
    }

    this.setData({ submitting: true, submittingRole: role });

    try {
      const profile = await requestData(
        "/v1/onboarding/complete",
        parseAuthProfile,
        {
          data: {
            agreed: true,
            role,
          },
          method: "POST",
        },
      );
      const app = getApp<AppInstance>();
      app.setProfile(profile);
      redirectToLanding(resolveRoleLandingUrl(role), role === "OWNER");
    } catch (error) {
      this.setData({ submitting: false, submittingRole: "" });
      void wx.showToast({
        icon: "none",
        title: getErrorMessage(error, "绑定失败，请稍后重试"),
      });
    }
  },

  toggleAgreed() {
    if (this.data.submitting) {
      return;
    }

    tapFeedback();
    this.setData({ agreed: !this.data.agreed });
  },
});
