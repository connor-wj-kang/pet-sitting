import { mediaUrl, request } from "../../../utils/api.js";
import { tapFeedback } from "../../../utils/format.js";

const MENU = [
  { desc: "18+ 实名核验，保障入户安全", label: "实名认证" },
  { desc: "接单、签到与完工节点提醒", label: "订阅消息授权" },
  { desc: "门牌限时开放与访问留痕", label: "隐私设置" },
  { desc: "查看三方安心照护确认书", label: "服务协议与退款规则" },
  { desc: "09:00–21:00 在线协助", label: "联系客服" },
];

Page({
  chooseMapLocation() {
    wx.chooseLocation({
      fail: (error) => {
        if ((error.errMsg || "").includes("cancel")) {
          return;
        }
        wx.showToast({
          icon: "none",
          title: "请授权定位，或点下方使用当前定位",
        });
      },
      success: (result) => {
        const name = (result.name || result.address || "已选位置").trim();
        this.setData({
          addrCommunity: this.data.addrCommunity || name,
          addrLatitude: result.latitude,
          addrLocationName: name,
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
    loading: true,
    menu: MENU,
    pets: [],
    profile: null,
    profileInitial: "宠",
    savingAddress: false,
    showAddressSheet: false,
  },

  goAddPet() {
    tapFeedback();
    wx.navigateTo({ url: "/pages/owner/pet-edit/index" });
  },

  goProfile() {
    wx.navigateTo({ url: "/pages/profile/index" });
  },

  async loadProfile() {
    try {
      const home = await request("/v1/owner/home");
      const profile = {
        ...home.profile,
        avatar: mediaUrl(home.profile.avatar),
      };
      const pets = (home.pets || []).map((pet) => ({
        ...pet,
        image: mediaUrl(pet.image),
      }));
      const address = home.address || null;
      const openSheet = Boolean(this.pendingOpenAddress);
      this.pendingOpenAddress = false;
      this.setData({
        addrCommunity: address ? address.community || "" : "",
        addrDetail: address ? address.detail || "" : "",
        address,
        addrLatitude: address ? address.latitude || 0 : 0,
        addrLocationName: address
          ? address.locationName || address.community || ""
          : "",
        addrLongitude: address ? address.longitude || 0 : 0,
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
      this.setData({ loading: false });
      wx.showToast({ icon: "none", title: error.message });
    }
  },

  noop() {},

  onAddrInput(event) {
    const field = event.currentTarget.dataset.field;
    if (field) {
      this.setData({ [field]: event.detail.value });
    }
  },

  onLoad(options) {
    if (options && options.openAddress === "1") {
      this.pendingOpenAddress = true;
    }
  },

  onMenu(event) {
    const label = event.currentTarget.dataset.label;
    if (label === "联系客服") {
      wx.showModal({
        confirmColor: "#DF7A4B",
        content: "客服在线时间 09:00–21:00，订单内也可随时一键上报异常。",
        showCancel: false,
        title: "联系客服",
      });
      return;
    }
    if (label === "订阅消息授权") {
      wx.requestSubscribeMessage({
        fail: () => wx.showToast({ icon: "none", title: "模板待配置" }),
        success: () =>
          wx.showToast({ icon: "none", title: "消息模板尚未配置" }),
        tmplIds: [],
      });
      return;
    }
    if (label === "实名认证") {
      wx.navigateTo({ url: "/pages/identity/index" });
      return;
    }
    if (label === "服务协议与退款规则") {
      wx.navigateTo({ url: "/pages/agreement/index?role=owner" });
      return;
    }
    wx.showToast({ icon: "none", title: "该设置项即将上线" });
  },

  onPullDownRefresh() {
    this.loadProfile().finally(() => wx.stopPullDownRefresh());
  },

  onShow() {
    this.loadProfile();
  },

  openAddressSheet() {
    tapFeedback();
    this.setData({ showAddressSheet: true });
  },

  async saveAddress() {
    if (this.data.savingAddress) {
      return;
    }
    const community =
      this.data.addrCommunity.trim() || this.data.addrLocationName.trim();
    const detail = this.data.addrDetail.trim();
    if (!this.data.addrLatitude || !this.data.addrLongitude) {
      wx.showToast({
        icon: "none",
        title: "请先选一个地图定位点或使用当前定位",
      });
      return;
    }
    if (!community) {
      wx.showToast({ icon: "none", title: "请填写小区或位置名称" });
      return;
    }
    if (!detail) {
      wx.showToast({ icon: "none", title: "请填写详细门牌号" });
      return;
    }
    this.setData({ savingAddress: true });
    try {
      const saved = await request("/v1/owner/address", {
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
        address: saved,
        showAddressSheet: false,
      });
      wx.showToast({ icon: "success", title: "服务地址已保存" });
    } catch (error) {
      wx.showToast({ icon: "none", title: error.message || "保存失败" });
    } finally {
      this.setData({ savingAddress: false });
    }
  },

  switchStudent() {
    tapFeedback();
    wx.reLaunch({ url: "/pages/student/hall/index" });
  },

  useCurrentGPS() {
    tapFeedback();
    wx.getLocation({
      fail: () => {
        wx.showToast({ icon: "none", title: "定位未授权，请在设置中开启" });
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
        wx.showToast({ icon: "success", title: "已获取当前位置坐标" });
      },
      type: "gcj02",
    });
  },
});
