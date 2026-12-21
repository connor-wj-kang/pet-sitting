import type {
  AppInstance,
  AuthProfile,
} from "../../../../miniprogram/utils/api.js";
import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../../../miniprogram/utils/skyline.js";
import type { AppTheme } from "../../../../miniprogram/utils/wx-compat.js";
import type { DecoratedTask, TaskInput } from "../../../utils/format.js";

import {
  createApiError,
  getErrorMessage,
  isRecord,
  mediaUrl,
  requestData,
} from "../../../../miniprogram/utils/api.js";
import {
  bindSkylineShell,
  createSkylineShellDefaults,
} from "../../../../miniprogram/utils/skyline.js";
import {
  getMapThemeColors,
  subscribeThemeChange,
} from "../../../../miniprogram/utils/wx-compat.js";
import {
  BADGE_LABELS,
  decorateTask,
  isTaskInput,
  tapFeedback,
} from "../../../utils/format.js";

type ActiveTrackInput = {
  distanceKm?: number;
  homeLatitude: number;
  homeLongitude: number;
  orderId: string;
  petName: string;
  sitterAvatar?: string;
  sitterLatitude: number;
  sitterLongitude: number;
  sitterName: string;
  status?: string;
};

type DecoratedGuarantee = GuaranteeItem & {
  iconSrc: string;
};

type DecoratedSitter = MatchedSitterInput & {
  avatarUrl: string;
  badgeLabels: string[];
  distanceText: string;
  initial: string;
  introText: string;
  ratingText: string;
};

type DecoratedTrack = ActiveTrackInput & {
  centerLat: number;
  centerLng: number;
  distanceText: string;
  sitterAvatarUrl: string;
  sitterInitial: string;
};

type GuaranteeItem = {
  desc?: string;
  icon?: string;
  title?: string;
};

type HomeMapMarker = {
  callout: {
    bgColor: string;
    borderRadius: number;
    color: string;
    content: string;
    display: "ALWAYS";
    fontSize: number;
    padding: number;
  };
  height: number;
  id: number;
  latitude: number;
  longitude: number;
  width: number;
};

type HomeMapPoint = {
  latitude: number;
  longitude: number;
};

type HomeMapPolyline = {
  color: string;
  dottedLine: boolean;
  points: HomeMapPoint[];
  width: number;
};

type MatchedSitterInput = {
  avatar?: string;
  badges?: string[];
  distanceKm?: number;
  doneCount?: number;
  id: string;
  intro?: string;
  name?: string;
  rating?: number;
  school?: string;
};

type OwnerAddress = {
  community?: string;
  detail?: string;
  latitude?: number;
  locationName?: string;
  longitude?: number;
};

type OwnerHomePageCustom = {
  allowOwnerOverride?: boolean;
  applyMapTheme: (theme?: AppTheme) => void;
  closeGuaranteeSheet: () => void;
  goMatchAll: (
    event?: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { id?: string }
    >,
  ) => void;
  goMatchFeeding: () => void;
  goMatchWalking: () => void;
  goMyAddress: () => void;
  goOpenPublish: () => void;
  goOrders: () => void;
  goTask: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { id?: string; orderId?: string; status?: string }
    >,
  ) => void;
  loadHome: (showLoading?: boolean) => Promise<void>;
  noop: () => void;
  onRefresh: () => Promise<void>;
  openGuaranteeSheet: () => void;
  openTrackedOrder: () => void;
  retry: () => void;
  unsubscribeTheme?: () => void;
};

type OwnerHomePageData = {
  activeTrack: DecoratedTrack | null;
  addressLabel: string;
  error: string;
  greetingText: string;
  guarantees: DecoratedGuarantee[];
  hasAddress: boolean;
  loading: boolean;
  mapMarkers: HomeMapMarker[];
  mapPoints: HomeMapPoint[];
  mapPolyline: HomeMapPolyline[];
  matchedSitters: DecoratedSitter[];
  matchSummary: string;
  profile: AuthProfile | null;
  refreshing: boolean;
  showGuarantee: boolean;
  skyline: SkylineShellState;
  tasks: DecoratedTask[];
};

type OwnerHomeResponse = {
  activeTrack?: ActiveTrackInput | null;
  address?: null | OwnerAddress;
  guarantees?: GuaranteeItem[];
  profile?: AuthProfile | null;
  tasks?: TaskInput[];
};

type SitterMatchResponse = {
  matchSummary?: string;
  sitters?: MatchedSitterInput[];
};

const skylineBindings = new WeakMap<object, SkylineShellBinding>();

const GUARANTEE_ICON_SRC: Record<string, string> = {
  eye: "/assets/icons/lock.svg",
  shield: "/assets/icons/shield.svg",
  snow: "/assets/icons/heart.svg",
};

const isActiveTrackInput = (value: unknown): value is ActiveTrackInput =>
  isRecord(value) &&
  typeof value.homeLatitude === "number" &&
  typeof value.homeLongitude === "number" &&
  typeof value.orderId === "string" &&
  typeof value.petName === "string" &&
  typeof value.sitterLatitude === "number" &&
  typeof value.sitterLongitude === "number" &&
  typeof value.sitterName === "string";

const isMatchedSitterInput = (value: unknown): value is MatchedSitterInput =>
  isRecord(value) && typeof value.id === "string";

const isOwnerHomeResponse = (value: unknown): value is OwnerHomeResponse =>
  isRecord(value) &&
  (value.activeTrack === undefined ||
    value.activeTrack === null ||
    isActiveTrackInput(value.activeTrack)) &&
  (value.tasks === undefined ||
    (Array.isArray(value.tasks) && value.tasks.every(isTaskInput)));

const parseOwnerHomeResponse = (value: unknown): OwnerHomeResponse => {
  if (!isOwnerHomeResponse(value)) {
    throw createApiError("首页数据格式不正确");
  }

  return value;
};

const isSitterMatchResponse = (value: unknown): value is SitterMatchResponse =>
  isRecord(value) &&
  (value.sitters === undefined ||
    (Array.isArray(value.sitters) &&
      value.sitters.every(isMatchedSitterInput)));

const parseSitterMatchResponse = (value: unknown): SitterMatchResponse => {
  if (!isSitterMatchResponse(value)) {
    throw createApiError("宠护师匹配格式不正确");
  }

  return value;
};

const greetingForHour = (): string => {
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

Page<OwnerHomePageData, OwnerHomePageCustom>({
  applyMapTheme(theme) {
    const track = this.data.activeTrack;

    if (!track) {
      return;
    }

    const mapColors = getMapThemeColors(theme);
    this.setData({
      mapMarkers: this.data.mapMarkers.map((marker) => ({
        ...marker,
        callout: {
          ...marker.callout,
          bgColor:
            marker.id === 1
              ? mapColors.homeCalloutBg
              : mapColors.sitterCalloutBg,
          color:
            marker.id === 1
              ? mapColors.homeCalloutColor
              : mapColors.sitterCalloutColor,
        },
      })),
      mapPolyline: this.data.mapPolyline.map((line) => ({
        ...line,
        color: mapColors.polylineColor,
      })),
    });
  },

  closeGuaranteeSheet() {
    this.setData({ showGuarantee: false });
  },

  data: {
    activeTrack: null,
    addressLabel: "",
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
    profile: null,
    refreshing: false,
    showGuarantee: false,
    skyline: createSkylineShellDefaults(),
    tasks: [],
  },

  goMatchAll(event) {
    tapFeedback();
    const sitterId = event?.currentTarget.dataset.id || "";
    const url = sitterId
      ? `/pages/owner/sitters/index?sitterId=${encodeURIComponent(sitterId)}`
      : "/pages/owner/sitters/index";
    void wx.navigateTo({ url });
  },

  goMatchFeeding() {
    tapFeedback();
    void wx.navigateTo({ url: "/pages/owner/sitters/index?category=FEEDING" });
  },

  goMatchWalking() {
    tapFeedback();
    void wx.navigateTo({ url: "/pages/owner/sitters/index?category=WALKING" });
  },

  goMyAddress() {
    tapFeedback();
    void wx.reLaunch({ url: "/pages/owner/me/index?openAddress=1" });
  },

  goOpenPublish() {
    tapFeedback();
    void wx.navigateTo({ url: "/pages/owner/publish/index" });
  },

  goOrders() {
    void wx.reLaunch({ url: "/pages/owner/orders/index" });
  },

  goTask(event) {
    const { id = "", orderId = "", status = "" } = event.currentTarget.dataset;
    const url =
      ["BIDDING", "PENDING_PAYMENT"].includes(status) || !orderId
        ? `/pages/owner/task/index?id=${id}`
        : `/pages/owner/order/index?id=${orderId}`;
    void wx.navigateTo({ url });
  },

  async loadHome(showLoading = true) {
    if (showLoading) {
      this.setData({ error: "", loading: true });
    }

    try {
      const home = await requestData("/v1/owner/home", parseOwnerHomeResponse);

      if (home.profile) {
        const app = getApp<AppInstance>();
        app.setProfile(home.profile);
        const allowOwner =
          Boolean(this.allowOwnerOverride) ||
          Boolean(app.globalData.ownerOverride);

        if (!allowOwner && home.profile.primaryRole === "SITTER") {
          void wx.reLaunch({ url: "/pages/student/workbench/index" });
          return;
        }
      }

      const addr = home.address || null;
      const hasAddress = Boolean(addr && addr.latitude && addr.longitude);
      const addressLabel = hasAddress
        ? addr?.locationName || addr?.community || "我的服务地址"
        : "";

      let matchedSitters: DecoratedSitter[] = [];
      let matchSummary = "";

      if (addr && addr.latitude && addr.longitude) {
        try {
          const match = await requestData(
            `/v1/sitters/match?lat=${addr.latitude}&lng=${addr.longitude}`,
            parseSitterMatchResponse,
          );
          matchSummary = match.matchSummary || "";
          matchedSitters = (match.sitters || []).map((item) => ({
            ...item,
            avatarUrl: mediaUrl(item.avatar),
            badgeLabels: (item.badges || ["IDENTITY_VERIFIED"])
              .slice(0, 2)
              .map((code) => BADGE_LABELS[code] || code),
            distanceText: Number(item.distanceKm || 0).toFixed(1),
            initial: (item.name || "宠").slice(0, 1),
            introText:
              item.intro ||
              "已通过 18+ 实名核验，耐心温柔，熟悉喂养换水与日常陪伴。",
            ratingText:
              item.rating && item.rating > 0
                ? Number(item.rating).toFixed(1)
                : "新入驻",
          }));
        } catch {
          matchedSitters = [];
        }
      }

      let activeTrack: DecoratedTrack | null = null;
      let mapMarkers: HomeMapMarker[] = [];
      let mapPolyline: HomeMapPolyline[] = [];
      let mapPoints: HomeMapPoint[] = [];

      if (home.activeTrack) {
        const t = home.activeTrack;
        activeTrack = {
          ...t,
          centerLat: (t.homeLatitude + t.sitterLatitude) / 2,
          centerLng: (t.homeLongitude + t.sitterLongitude) / 2,
          distanceText: Number(t.distanceKm || 0).toFixed(2),
          sitterAvatarUrl: mediaUrl(t.sitterAvatar),
          sitterInitial: (t.sitterName || "宠").slice(0, 1),
        };
        mapPoints = [
          { latitude: t.homeLatitude, longitude: t.homeLongitude },
          { latitude: t.sitterLatitude, longitude: t.sitterLongitude },
        ];
        const mapColors = getMapThemeColors();
        mapMarkers = [
          {
            callout: {
              bgColor: mapColors.homeCalloutBg,
              borderRadius: 10,
              color: mapColors.homeCalloutColor,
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
              bgColor: mapColors.sitterCalloutBg,
              borderRadius: 10,
              color: mapColors.sitterCalloutColor,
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
            color: mapColors.polylineColor,
            dottedLine: true,
            points: mapPoints,
            width: 4,
          },
        ];
      }

      this.setData({
        activeTrack,
        addressLabel,
        error: "",
        guarantees: (home.guarantees || []).map((item) => ({
          ...item,
          iconSrc:
            (item.icon ? GUARANTEE_ICON_SRC[item.icon] : undefined) ||
            "/assets/icons/shield.svg",
        })),
        hasAddress,
        loading: false,
        mapMarkers,
        mapPoints,
        mapPolyline,
        matchedSitters,
        matchSummary,
        profile: home.profile || null,
        tasks: (home.tasks || []).map(decorateTask),
      });
    } catch (error) {
      this.setData({ error: getErrorMessage(error), loading: false });
    }
  },

  noop() {},

  onLoad(options: Record<string, string | undefined>) {
    skylineBindings.get(this)?.();
    skylineBindings.set(this, bindSkylineShell(this));

    const app = getApp<AppInstance>();
    const forceOwner = options.role === "owner";

    if (forceOwner) {
      app.globalData.ownerOverride = true;
    }

    const allowOwner = forceOwner || Boolean(app.globalData.ownerOverride);
    this.allowOwnerOverride = allowOwner;

    if (!allowOwner && app.globalData.profile?.primaryRole === "SITTER") {
      void wx.reLaunch({ url: "/pages/student/workbench/index" });
      return;
    }

    this.unsubscribeTheme = subscribeThemeChange((theme) => {
      this.applyMapTheme(theme);
    });

    void this.loadHome();
  },

  async onRefresh() {
    if (this.data.refreshing) {
      return;
    }

    this.setData({ refreshing: true });

    try {
      await this.loadHome(false);
    } finally {
      this.setData({ refreshing: false });
    }
  },

  onShow() {
    this.setData({ greetingText: greetingForHour() });
    this.applyMapTheme();

    if (!this.data.loading) {
      void this.loadHome(false);
    }
  },

  onUnload() {
    skylineBindings.get(this)?.();
    skylineBindings.delete(this);
    this.unsubscribeTheme?.();
    this.unsubscribeTheme = undefined;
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
    void wx.navigateTo({
      url: `/pages/owner/order/index?id=${this.data.activeTrack.orderId}`,
    });
  },

  retry() {
    void this.loadHome();
  },
});
