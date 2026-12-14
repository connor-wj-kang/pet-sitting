import type { AppInstance, AuthProfile } from "../../../utils/api.js";

import {
  createApiError,
  getErrorMessage,
  isRecord,
  mediaUrl,
  requestData,
} from "../../../utils/api.js";
import { tapFeedback } from "../../../utils/format.js";
import {
  requestSubscribe,
  syncSubscribeTemplates,
} from "../../../utils/subscribe.js";
import {
  getModalConfirmColor,
  openPrivacyManagement,
} from "../../../utils/wx-compat.js";

type AddrField = "addrCommunity" | "addrDetail";

type MenuItem = {
  desc: string;
  label: string;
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
  profile?: AuthProfile | null;
};

type OwnerMePageCustom = {
  chooseMapLocation: () => void;
  closeAddressSheet: () => void;
  executeLogout: () => Promise<void>;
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
  openAddressSheet: () => void;
  pendingOpenAddress?: boolean;
  retry: () => void;
  saveAddress: () => Promise<void>;
  useCurrentGPS: () => void;
};

type OwnerMePageData = {
  addrCommunity: string;
  addrDetail: string;
  address: null | OwnerAddress;
  addrLatitude: number;
  addrLocationName: string;
  addrLongitude: number;
  error: string;
  loading: boolean;
  menu: MenuItem[];
  pets: OwnerPetItem[];
  profile: AuthProfile | null;
  profileInitial: string;
  savingAddress: boolean;
  showAddressSheet: boolean;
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

const MENU: MenuItem[] = [
  { desc: "18+ 实名核验，保障入户安全", label: "实名认证" },
  { desc: "接单、签到与完工节点提醒", label: "订阅消息授权" },
  { desc: "查看隐私保护指引与定位/相册授权", label: "隐私与授权管理" },
  { desc: "平台规则、权责边界与隐私保障", label: "用户协议" },
  { desc: "查看三方安心照护确认书", label: "服务协议与退款规则" },
];

const buildAddressDraft = (address: null | OwnerAddress) => ({
  addrCommunity: address?.community || "",
  addrDetail: address?.detail || "",
  addrLatitude: address?.latitude || 0,
  addrLocationName: address?.locationName || address?.community || "",
  addrLongitude: address?.longitude || 0,
});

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
          addrLatitude: result.latitude,
          addrLocationName: locationName,
          addrLongitude: result.longitude,
        });
      },
    });
  },

  closeAddressSheet() {
    this.setData({ showAddressSheet: false });
  },

  data: {
    addrCommunity: "",
    addrDetail: "",
    address: null,
    addrLatitude: 0,
    addrLocationName: "",
    addrLongitude: 0,
    error: "",
    loading: true,
    menu: MENU,
    pets: [],
    profile: null,
    profileInitial: "宠",
    savingAddress: false,
    showAddressSheet: false,
  },

  async executeLogout() {
    try {
      await getApp<AppInstance>().logout();
      void wx.showToast({ icon: "none", title: "已退出当前登录状态" });
      setTimeout(() => {
        void wx.reLaunch({ url: "/pages/owner/home/index" });
      }, 350);
    } catch (error) {
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
    }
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
      const profile: AuthProfile = {
        ...rawProfile,
        avatar: mediaUrl(rawProfile.avatar),
      };
      const pets = (home.pets || []).map((pet) => ({
        ...pet,
        image: mediaUrl(pet.image),
      }));
      const address = home.address || null;
      const openSheet = Boolean(this.pendingOpenAddress);
      this.pendingOpenAddress = false;
      const preserveDraft = this.data.showAddressSheet && !openSheet;
      this.setData({
        ...(preserveDraft ? {} : buildAddressDraft(address)),
        address,
        error: "",
        loading: false,
        menu: MENU.map((item) => {
          if (item.label === "实名认证") {
            const status = profile.identityStatus;
            const desc =
              status === "VERIFIED"
                ? `已认证 · ${profile.identityMasked || "18+ 已通过"}`
                : status === "PENDING"
                  ? "资料审核中"
                  : status === "REJECTED"
                    ? "未通过，请重新提交"
                    : "交易前须完成";

            return { ...item, desc };
          }

          return item;
        }),
        pets,
        profile,
        profileInitial: (profile.name || "宠").slice(0, 1),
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
      this.setData({ [field]: event.detail.value });
    }
  },

  onLoad(options) {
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

  onPullDownRefresh() {
    void this.loadProfile().finally(() => {
      void wx.stopPullDownRefresh();
    });
  },

  onShow() {
    void this.loadProfile();
    void syncSubscribeTemplates();
  },

  openAddressSheet() {
    tapFeedback();
    this.setData({
      ...buildAddressDraft(this.data.address),
      showAddressSheet: true,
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
      void wx.showToast({
        icon: "none",
        title: "请先选一个地图定位点或使用当前定位",
      });
      return;
    }

    if (!community) {
      void wx.showToast({ icon: "none", title: "请填写小区或位置名称" });
      return;
    }

    if (!detail) {
      void wx.showToast({ icon: "none", title: "请填写详细门牌号" });
      return;
    }

    this.setData({ savingAddress: true });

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
      void wx.showToast({
        icon: "none",
        title: getErrorMessage(error, "保存失败"),
      });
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
