import type {
  AppInstance,
  AuthProfile,
} from "../../../../miniprogram/utils/api.js";
import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../../../miniprogram/utils/skyline.js";

import {
  createApiError,
  getErrorMessage,
  isRecord,
  mediaUrl,
  parseAuthProfile,
  requestData,
} from "../../../../miniprogram/utils/api.js";
import {
  bindSkylineShell,
  createSkylineShellDefaults,
} from "../../../../miniprogram/utils/skyline.js";
import {
  requestSubscribe,
  syncSubscribeTemplates,
} from "../../../../miniprogram/utils/subscribe.js";
import {
  getModalConfirmColor,
  openPrivacyManagement,
} from "../../../../miniprogram/utils/wx-compat.js";
import { tapFeedback } from "../../../utils/format.js";
import {
  buildRoleSwitchBlockedContent,
  buildRoleSwitchConfirmContent,
  getRoleSwitchCooldownDate,
  SITTER_WORKBENCH_URL,
  WELCOME_PAGE_URL,
} from "../../../utils/onboarding.js";

type AddrField = "addrCommunity" | "addrDetail";

type BadgeTone = "amber" | "danger" | "sage" | "warm";

type MenuIconTone = "neutral" | "sage" | "warm";

type MenuItem = {
  desc: string;
  icon: string;
  iconTone: MenuIconTone;
  label: string;
  trailText?: string;
  trailTone?: BadgeTone;
};

type OwnerAddress = {
  community?: string;
  detail?: string;
  latitude?: number;
  locationName?: string;
  longitude?: number;
};

type OwnerMeHomeResponse = {
  address?: null | OwnerAddress;
  pets?: OwnerPetItem[];
  profile?: null | OwnerProfile;
};

type OwnerMePageCustom = {
  chooseMapLocation: () => void;
  clearAddrFocus: () => void;
  closeAddressSheet: () => void;
  executeLogout: () => Promise<void>;
  executeSwitchToSitter: () => Promise<void>;
  focusAddrDetail: () => void;
  goAddPet: () => void;
  goEditPet: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { id?: string }
    >,
  ) => void;
  goGuide: () => void;
  goProfile: () => void;
  loadProfile: () => Promise<void>;
  logout: () => void;
  noop: () => void;
  onAddrInput: (
    event: WechatMiniprogram.CustomEvent<
      { value: string },
      Record<string, never>,
      { field?: string }
    >,
  ) => void;
  onMenu: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { label?: string }
    >,
  ) => void;
  onRefresh: () => Promise<void>;
  openAddressSheet: () => void;
  pendingOpenAddress?: boolean;
  reselectRole: () => void;
  retry: () => void;
  saveAddress: () => Promise<void>;
  useCurrentGPS: () => void;
};

type OwnerMePageData = {
  addrCommunity: string;
  addrDetail: string;
  addrError: string;
  address: null | OwnerAddress;
  addrLatitude: number;
  addrLocationName: string;
  addrLongitude: number;
  error: string;
  focusAddrDetail: boolean;
  identityBadgeText: string;
  identityBadgeTone: BadgeTone;
  legalMenu: MenuItem[];
  loading: boolean;
  pets: OwnerPetView[];
  profile: null | OwnerProfile;
  profileInitial: string;
  profileSubtitle: string;
  refreshing: boolean;
  safetyMenu: MenuItem[];
  savingAddress: boolean;
  showAddressSheet: boolean;
  skyline: SkylineShellState;
};

type OwnerPetItem = {
  age?: string;
  breed?: string;
  flags?: string[];
  id?: string;
  image?: string;
  name?: string;
  note?: string;
  species?: string;
};

type OwnerPetView = OwnerPetItem & {
  cardFlags: string[];
  singleFlags: string[];
};

type OwnerProfile = AuthProfile & {
  completedOrders?: number;
  phoneMask?: string;
};

const skylineBindings = new WeakMap<object, SkylineShellBinding>();
const LEGAL_MENU: MenuItem[] = [
  {
    desc: "",
    icon: "/assets/icons/document.svg",
    iconTone: "neutral",
    label: "用户协议",
  },
  {
    desc: "",
    icon: "/assets/icons/document.svg",
    iconTone: "neutral",
    label: "服务协议与退款规则",
  },
];

const resolveIdentityMeta = (
  profile: OwnerProfile,
): {
  badgeText: string;
  badgeTone: BadgeTone;
  desc: string;
  trailText: string;
  trailTone: BadgeTone;
} => {
  const status = profile.identityStatus;

  if (status === "VERIFIED" || profile.verified) {
    return {
      badgeText: "✓ 已实名",
      badgeTone: "sage",
      desc: `18+ 核验 · ${profile.identityMasked || "已通过"}`,
      trailText: "已通过",
      trailTone: "sage",
    };
  }

  if (status === "PENDING") {
    return {
      badgeText: "实名审核中",
      badgeTone: "amber",
      desc: "资料核验中，通常 1 个工作日内完成",
      trailText: "审核中",
      trailTone: "amber",
    };
  }

  if (status === "REJECTED") {
    return {
      badgeText: "实名未通过",
      badgeTone: "danger",
      desc: "未通过审核，点此重新提交资料",
      trailText: "重新提交",
      trailTone: "danger",
    };
  }

  return {
    badgeText: "未实名",
    badgeTone: "warm",
    desc: "交易前须完成 18+ 实名核验",
    trailText: "去认证",
    trailTone: "warm",
  };
};

const buildSafetyMenu = (profile: OwnerProfile): MenuItem[] => {
  const identity = resolveIdentityMeta(profile);

  return [
    {
      desc: identity.desc,
      icon: "/assets/icons/shield.svg",
      iconTone: "sage",
      label: "实名认证",
      trailText: identity.trailText,
      trailTone: identity.trailTone,
    },
    {
      desc: "接单、签到与完工节点提醒",
      icon: "/assets/icons/bell.svg",
      iconTone: "warm",
      label: "订阅消息授权",
    },
    {
      desc: "",
      icon: "/assets/icons/lock.svg",
      iconTone: "sage",
      label: "隐私与授权管理",
    },
  ];
};

const buildAddressDraft = (address: null | OwnerAddress) => ({
  addrCommunity: address?.community || "",
  addrDetail: address?.detail || "",
  addrError: "",
  addrLatitude: address?.latitude || 0,
  addrLocationName: address?.locationName || address?.community || "",
  addrLongitude: address?.longitude || 0,
  focusAddrDetail: false,
});

const buildProfileSubtitle = (profile: OwnerProfile): string => {
  const identityLabel = profile.phoneMask || "喂宠好友";
  const completedOrders =
    typeof profile.completedOrders === "number" ? profile.completedOrders : 0;

  return `${identityLabel} · ${String(completedOrders)} 次安心完单`;
};

const isAddrField = (value: unknown): value is AddrField =>
  value === "addrCommunity" || value === "addrDetail";

const isOwnerAddress = (value: unknown): value is OwnerAddress =>
  isRecord(value);

const parseOwnerAddress = (value: unknown): OwnerAddress => {
  if (!isOwnerAddress(value)) {
    throw createApiError("地址数据格式不正确");
  }

  return value;
};

const isOwnerMeHomeResponse = (value: unknown): value is OwnerMeHomeResponse =>
  isRecord(value);

const parseOwnerMeHomeResponse = (value: unknown): OwnerMeHomeResponse => {
  if (!isOwnerMeHomeResponse(value)) {
    throw createApiError("个人主页数据格式不正确");
  }

  return value;
};

Page<OwnerMePageData, OwnerMePageCustom>({
  chooseMapLocation() {
    wx.chooseLocation({
      fail: (error) => {
        if ((error.errMsg || "").includes("cancel")) {
          return;
        }

        void wx.showToast({
          icon: "none",
          title: "请授权定位，或点下方使用当前定位",
        });
      },
      success: (result) => {
        const pickedName = (result.name || result.address || "").trim();
        const locationName = pickedName || "已选位置";
        this.setData({
          addrCommunity: pickedName || this.data.addrCommunity || locationName,
          addrError: "",
          addrLatitude: result.latitude,
          addrLocationName: locationName,
          addrLongitude: result.longitude,
        });
      },
    });
  },

  clearAddrFocus() {
    this.setData({ focusAddrDetail: false });
  },

  closeAddressSheet() {
    this.setData({
      addrError: "",
      focusAddrDetail: false,
      showAddressSheet: false,
    });
  },

  data: {
    addrCommunity: "",
    addrDetail: "",
    addrError: "",
    address: null,
    addrLatitude: 0,
    addrLocationName: "",
    addrLongitude: 0,
    error: "",
    focusAddrDetail: false,
    identityBadgeText: "未实名",
    identityBadgeTone: "warm",
    legalMenu: LEGAL_MENU,
    loading: true,
    pets: [],
    profile: null,
    profileInitial: "宠",
    profileSubtitle: "喂宠好友 · 0 次安心完单",
    refreshing: false,
    safetyMenu: buildSafetyMenu({}),
    savingAddress: false,
    showAddressSheet: false,
    skyline: createSkylineShellDefaults(),
  },

  async executeLogout() {
    try {
      await getApp<AppInstance>().logout();
      void wx.showToast({ icon: "none", title: "已退出当前登录状态" });
      setTimeout(() => {
        void wx.reLaunch({ url: WELCOME_PAGE_URL });
      }, 350);
    } catch (error) {
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
    }
  },

  async executeSwitchToSitter() {
    try {
      const profile = await requestData(
        "/v1/onboarding/switch-role",
        parseAuthProfile,
        {
          data: { role: "SITTER" },
          method: "POST",
        },
      );
      const app = getApp<AppInstance>();
      app.setProfile(profile);
      app.globalData.ownerOverride = false;
      void wx.showToast({ icon: "success", title: "已切换为宠护师端" });
      setTimeout(() => {
        void wx.reLaunch({ url: SITTER_WORKBENCH_URL });
      }, 350);
    } catch (error) {
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
    }
  },

  focusAddrDetail() {
    this.setData({ focusAddrDetail: true });
  },

  goAddPet() {
    tapFeedback();
    void wx.navigateTo({ url: "/pages/owner/pet-edit/index" });
  },

  goEditPet(event) {
    const petId = event.currentTarget.dataset.id;

    if (!petId) {
      return;
    }

    tapFeedback();
    void wx.navigateTo({
      url: `/pages/owner/pet-edit/index?id=${encodeURIComponent(petId)}`,
    });
  },

  goGuide() {
    tapFeedback();
    void wx.navigateTo({ url: "/pages/guide/index?role=owner" });
  },

  goProfile() {
    void wx.navigateTo({ url: "/pages/profile/index" });
  },

  async loadProfile() {
    try {
      const home = await requestData(
        "/v1/owner/home",
        parseOwnerMeHomeResponse,
      );
      const rawProfile = home.profile || {};
      const profile: OwnerProfile = {
        ...rawProfile,
        avatar: mediaUrl(rawProfile.avatar),
      };
      const pets: OwnerPetView[] = (home.pets || []).map((pet) => {
        const flags = Array.isArray(pet.flags) ? pet.flags : [];

        return {
          ...pet,
          cardFlags: flags.slice(0, 2),
          image: mediaUrl(pet.image),
          singleFlags: flags.slice(0, 3),
        };
      });
      const address = home.address || null;
      const openSheet = Boolean(this.pendingOpenAddress);
      this.pendingOpenAddress = false;
      const preserveDraft = this.data.showAddressSheet && !openSheet;
      const identity = resolveIdentityMeta(profile);

      this.setData({
        ...(preserveDraft ? {} : buildAddressDraft(address)),
        address,
        error: "",
        identityBadgeText: identity.badgeText,
        identityBadgeTone: identity.badgeTone,
        loading: false,
        pets,
        profile,
        profileInitial: (profile.name || "宠").slice(0, 1),
        profileSubtitle: buildProfileSubtitle(profile),
        safetyMenu: buildSafetyMenu(profile),
        showAddressSheet: openSheet || this.data.showAddressSheet,
      });
    } catch (error) {
      const message = getErrorMessage(error);
      this.setData({ error: message, loading: false });
      void wx.showToast({ icon: "none", title: message });
    }
  },

  logout() {
    wx.showModal({
      confirmColor: getModalConfirmColor("warm"),
      confirmText: "退出登录",
      content: "退出后将清除本机登录态，重新进入时需通过微信重新登录。",
      success: (result) => {
        if (result.confirm) {
          void this.executeLogout();
        }
      },
      title: "退出登录",
    });
  },

  noop() {},

  onAddrInput(event) {
    const field = event.currentTarget.dataset.field;

    if (isAddrField(field)) {
      this.setData({
        addrError: "",
        [field]: event.detail.value,
      });
    }
  },

  onLoad(options) {
    skylineBindings.get(this)?.();
    skylineBindings.set(this, bindSkylineShell(this));

    if (options.openAddress === "1") {
      this.pendingOpenAddress = true;
    }
  },

  onMenu(event) {
    const label = event.currentTarget.dataset.label;

    if (label === "订阅消息授权") {
      void requestSubscribe([
        "ORDER_STATUS",
        "UNREAD_MESSAGE",
        "AUDIT_RESULT",
      ]).then((res) => {
        if (res.acceptedCount > 0) {
          void wx.showToast({
            icon: "success",
            title: `已开启 ${String(res.acceptedCount)} 项提醒`,
          });
          return;
        }

        void wx.showToast({
          icon: "none",
          title: res.failed
            ? "当前环境暂不支持订阅消息"
            : "未开启提醒，可随时再授权",
        });
      });
      return;
    }

    if (label === "隐私与授权管理") {
      openPrivacyManagement();
      return;
    }

    if (label === "实名认证") {
      void wx.navigateTo({ url: "/pages/identity/index" });
      return;
    }

    if (label === "用户协议") {
      void wx.navigateTo({ url: "/pages/user-agreement/index?role=owner" });
      return;
    }

    if (label === "服务协议与退款规则") {
      void wx.navigateTo({ url: "/pages/agreement/index?role=owner" });
    }
  },

  async onRefresh() {
    if (this.data.refreshing) {
      return;
    }

    this.setData({ refreshing: true });

    try {
      await this.loadProfile();
    } finally {
      this.setData({ refreshing: false });
    }
  },

  onShow() {
    void this.loadProfile();
    void syncSubscribeTemplates();
  },

  onUnload() {
    skylineBindings.get(this)?.();
    skylineBindings.delete(this);
  },

  openAddressSheet() {
    tapFeedback();
    this.setData({
      ...buildAddressDraft(this.data.address),
      showAddressSheet: true,
    });
  },

  reselectRole() {
    tapFeedback();
    const profile =
      this.data.profile || getApp<AppInstance>().globalData.profile;
    const nextDate = getRoleSwitchCooldownDate(profile);

    if (nextDate) {
      void wx.showModal({
        confirmColor: getModalConfirmColor("warm"),
        confirmText: "知道了",
        content: buildRoleSwitchBlockedContent(profile, nextDate),
        showCancel: false,
        title: "暂不可再次切换身份",
      });
      return;
    }

    wx.showModal({
      cancelText: "暂不切换",
      confirmColor: getModalConfirmColor("warm"),
      confirmText: "确认切换",
      content: buildRoleSwitchConfirmContent("SITTER"),
      success: (result) => {
        if (result.confirm) {
          void this.executeSwitchToSitter();
        }
      },
      title: "重新选择使用身份",
    });
  },

  retry() {
    this.setData({ error: "", loading: true });
    void this.loadProfile();
  },

  async saveAddress() {
    if (this.data.savingAddress) {
      return;
    }

    const community =
      this.data.addrCommunity.trim() || this.data.addrLocationName.trim();
    const detail = this.data.addrDetail.trim();

    if (!this.data.addrLatitude || !this.data.addrLongitude) {
      const message = "请先选一个地图定位点或使用当前定位";
      this.setData({ addrError: message });
      void wx.showToast({ icon: "none", title: message });
      return;
    }

    if (!community) {
      const message = "请填写小区或位置名称";
      this.setData({ addrError: message });
      void wx.showToast({ icon: "none", title: message });
      return;
    }

    if (!detail) {
      const message = "请填写详细门牌号";
      this.setData({ addrError: message });
      void wx.showToast({ icon: "none", title: message });
      return;
    }

    this.setData({ addrError: "", savingAddress: true });

    try {
      const saved = await requestData("/v1/owner/address", parseOwnerAddress, {
        data: {
          community,
          detail,
          latitude: this.data.addrLatitude,
          locationName: this.data.addrLocationName.trim() || community,
          longitude: this.data.addrLongitude,
        },
        method: "POST",
      });
      tapFeedback();
      this.setData({
        ...buildAddressDraft(saved),
        address: saved,
        showAddressSheet: false,
      });
      void wx.showToast({ icon: "success", title: "服务地址已保存" });
    } catch (error) {
      const message = getErrorMessage(error, "保存失败");
      this.setData({ addrError: message });
      void wx.showToast({ icon: "none", title: message });
    } finally {
      this.setData({ savingAddress: false });
    }
  },

  useCurrentGPS() {
    tapFeedback();
    wx.getLocation({
      fail: () => {
        void wx.showToast({
          icon: "none",
          title: "定位未授权，请在设置中开启",
        });
      },
      isHighAccuracy: true,
      success: (res) => {
        this.setData({
          addrError: "",
          addrLatitude: res.latitude,
          addrLocationName:
            this.data.addrLocationName ||
            this.data.addrCommunity ||
            "当前定位位置",
          addrLongitude: res.longitude,
        });
        void wx.showToast({ icon: "success", title: "已获取当前位置坐标" });
      },
      type: "gcj02",
    });
  },
});
