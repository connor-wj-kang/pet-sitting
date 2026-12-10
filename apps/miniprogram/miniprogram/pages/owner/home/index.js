import { mediaUrl, request } from "../../../utils/api.js";
import {
  BADGE_LABELS,
  decorateTask,
  tapFeedback,
} from "../../../utils/format.js";

const GUARANTEE_ICON_SRC = {
  eye: "/assets/icons/lock.svg",
  shield: "/assets/icons/shield.svg",
  snow: "/assets/icons/heart.svg",
};

const greetingForHour = () => {
  const hour = new Date().getHours();
  if (hour < 11) {
    return "早上好，毛孩子吃早餐了吗";
  }
  if (hour < 14) {
    return "午安，今天也很安心";
  }
  if (hour < 18) {
    return "下午好，陪毛孩子晒晒太阳";
  }
  return "晚上好，出门有邻居照看";
};

Page({
  closeGuaranteeSheet() {
    this.setData({ showGuarantee: false });
  },

  data: {
    activeDailyTip: null,
    activePet: null,
    activePetId: "",
    activeTrack: null,
    addressLabel: "",
    dailyTips: [],
    error: "",
    greetingText: greetingForHour(),
    guarantees: [],
    hasAddress: false,
    loading: true,
    mapMarkers: [],
    mapPoints: [],
    mapPolyline: [],
    matchedSitters: [],
    matchSummary: "",
    pets: [],
    profile: null,
    showGuarantee: false,
    tasks: [],
  },

  goMatchAll() {
    tapFeedback();
    wx.navigateTo({ url: "/pages/owner/sitters/index" });
  },

  goMatchFeeding() {
    tapFeedback();
    wx.navigateTo({ url: "/pages/owner/sitters/index?category=FEEDING" });
  },

  goMatchWalking() {
    tapFeedback();
    wx.navigateTo({ url: "/pages/owner/sitters/index?category=WALKING" });
  },

  goMyAddress() {
    tapFeedback();
    wx.reLaunch({ url: "/pages/owner/me/index?openAddress=1" });
  },

  goMyPets() {
    tapFeedback();
    wx.reLaunch({ url: "/pages/owner/me/index" });
  },

  goOrders() {
    wx.reLaunch({ url: "/pages/owner/orders/index" });
  },

  goStudent() {
    wx.reLaunch({ url: "/pages/student/hall/index" });
  },

  goTask(event) {
    const { id, orderId, status } = event.currentTarget.dataset;
    const url = ["BIDDING", "PENDING_PAYMENT"].includes(status)
      ? `/pages/owner/task/index?id=${id}`
      : `/pages/owner/order/index?id=${orderId}`;
    wx.navigateTo({ url });
  },

  async loadHome(showLoading = true) {
    if (showLoading) {
      this.setData({ error: "", loading: true });
    }
    try {
      const home = await request("/v1/owner/home");
      const addr = home.address || null;
      const hasAddress = Boolean(addr && addr.latitude && addr.longitude);
      const addressLabel = hasAddress
        ? addr.locationName || addr.community || "我的服务地址"
        : "";

      const pets = (home.pets || []).map((pet) => ({
        ...pet,
        image: mediaUrl(pet.image),
      }));
      const dailyTips =
        home.dailyTips || (home.dailyTip ? [home.dailyTip] : []);
      const activePet =
        pets.find((p) => p.id === this.data.activePetId) || pets[0] || null;
      const activeDailyTip =
        (activePet && dailyTips.find((t) => t.petId === activePet.id)) ||
        dailyTips[0] ||
        home.dailyTip ||
        null;

      let matchedSitters = [];
      let matchSummary = "";
      if (hasAddress) {
        try {
          const match = await request(
            `/v1/sitters/match?lat=${addr.latitude}&lng=${addr.longitude}`,
          );
          matchSummary = match.matchSummary || "";
          matchedSitters = (match.sitters || []).map((item) => ({
            ...item,
            avatarUrl: mediaUrl(item.avatar) || "/assets/avatars/student-1.jpg",
            badgeLabels: (item.badges || ["IDENTITY_VERIFIED"])
              .slice(0, 2)
              .map((code) => BADGE_LABELS[code] || code),
            distanceText: Number(item.distanceKm || 0).toFixed(1),
            introText:
              item.intro ||
              "已通过 18+ 实名核验，耐心温柔，熟悉喂养换水与日常陪伴。",
            ratingText:
              item.rating > 0 ? Number(item.rating).toFixed(1) : "4.8",
          }));
        } catch {
          matchedSitters = [];
        }
      }

      let activeTrack = null;
      let mapMarkers = [];
      let mapPolyline = [];
      let mapPoints = [];
      if (home.activeTrack) {
        const t = home.activeTrack;
        activeTrack = {
          ...t,
          centerLat: (t.homeLatitude + t.sitterLatitude) / 2,
          centerLng: (t.homeLongitude + t.sitterLongitude) / 2,
          distanceText: Number(t.distanceKm || 0).toFixed(2),
          sitterAvatarUrl:
            mediaUrl(t.sitterAvatar) || "/assets/avatars/student-1.jpg",
        };
        mapPoints = [
          { latitude: t.homeLatitude, longitude: t.homeLongitude },
          { latitude: t.sitterLatitude, longitude: t.sitterLongitude },
        ];
        mapMarkers = [
          {
            callout: {
              bgColor: "#FFFDF9",
              borderRadius: 10,
              color: "#2E2622",
              content: `${t.petName} 的家`,
              display: "ALWAYS",
              fontSize: 11,
              padding: 6,
            },
            height: 28,
            id: 1,
            latitude: t.homeLatitude,
            longitude: t.homeLongitude,
            width: 28,
          },
          {
            callout: {
              bgColor: "#DF7A4B",
              borderRadius: 10,
              color: "#FFFDF9",
              content: `${t.sitterName} · 距 ${activeTrack.distanceText}km`,
              display: "ALWAYS",
              fontSize: 11,
              padding: 6,
            },
            height: 28,
            id: 2,
            latitude: t.sitterLatitude,
            longitude: t.sitterLongitude,
            width: 28,
          },
        ];
        mapPolyline = [
          {
            color: "#4E8A6E",
            dottedLine: true,
            points: mapPoints,
            width: 4,
          },
        ];
      }

      this.setData({
        activeDailyTip,
        activePet,
        activePetId: activePet ? activePet.id : "",
        activeTrack,
        addressLabel,
        dailyTips,
        error: "",
        guarantees: (home.guarantees || []).map((item) => ({
          ...item,
          iconSrc: GUARANTEE_ICON_SRC[item.icon] || "/assets/icons/shield.svg",
        })),
        hasAddress,
        loading: false,
        mapMarkers,
        mapPoints,
        mapPolyline,
        matchedSitters,
        matchSummary,
        pets,
        profile: home.profile,
        tasks: (home.tasks || []).map(decorateTask),
      });
    } catch (error) {
      this.setData({ error: error.message, loading: false });
    }
  },

  noop() {},

  onLoad() {
    this.loadHome();
  },

  onPullDownRefresh() {
    this.loadHome(false).finally(() => wx.stopPullDownRefresh());
  },

  onShow() {
    this.setData({ greetingText: greetingForHour() });
    if (!this.data.loading) {
      this.loadHome(false);
    }
  },

  openGuaranteeSheet() {
    tapFeedback();
    this.setData({ showGuarantee: true });
  },

  openTrackedOrder() {
    if (!this.data.activeTrack) {
      return;
    }
    tapFeedback();
    wx.navigateTo({
      url: `/pages/owner/order/index?id=${this.data.activeTrack.orderId}`,
    });
  },

  retry() {
    this.loadHome();
  },

  switchDailyPet(event) {
    tapFeedback();
    const id = event.currentTarget.dataset.id;
    const activePet = this.data.pets.find((p) => p.id === id) || null;
    const activeDailyTip =
      this.data.dailyTips.find((t) => t.petId === id) ||
      this.data.activeDailyTip;
    this.setData({ activeDailyTip, activePet, activePetId: id });
  },
});
