import type { AppInstance } from "../../../miniprogram/utils/api.js";
import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../../miniprogram/utils/skyline.js";

import {
  createApiError,
  getErrorMessage,
  isRecord,
  mediaUrl,
  requestData,
} from "../../../miniprogram/utils/api.js";
import { formatPersonaLabel } from "../../../miniprogram/utils/sitter-posters.js";
import {
  bindSkylineShell,
  createSkylineShellDefaults,
} from "../../../miniprogram/utils/skyline.js";
import { money, tapFeedback } from "../../utils/format.js";

type PublicCardReport = {
  checkCount: number;
  communityLabel: string;
  coverUrl: string;
  durationMinutes: number;
  id: string;
  petName: string;
  shareCode: string;
  visitDate: string;
};

type PublicSitterCard = {
  avatar: string;
  doneCount: number;
  earlyBird: boolean;
  extraPetPriceFen: number;
  feedBasePriceFen: number;
  holidayPriceFen: number;
  id: string;
  intro: string;
  introVideoDurationSec: number;
  introVideoUrl: string;
  maxDogWeightKg: number;
  name: string;
  persona: string;
  personaLabel: string;
  protectionNotice: string;
  rating: number;
  recentReports: PublicCardReport[];
  school: string;
  serviceCommunity: string;
  serviceRadiusKm: number;
  sitterTags: string[];
  studentVerified: boolean;
  verified: boolean;
  walkBasePriceFen: number;
};

type SitterCardPageCustom = {
  bookDirect: () => Promise<void>;
  loadCard: () => Promise<void>;
  openReport: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { code?: string }
    >,
  ) => void;
};

type SitterCardPageData = {
  booking: boolean;
  card: null | PublicSitterCard;
  error: string;
  extraPetText: string;
  feedText: string;
  holidayText: string;
  id: string;
  initial: string;
  loading: boolean;
  ratingText: string;
  skyline: SkylineShellState;
  walkText: string;
};

const skylineBindings = new WeakMap<object, SkylineShellBinding>();

const parsePublicSitterCard = (value: unknown): PublicSitterCard => {
  if (!isRecord(value) || typeof value.id !== "string") {
    throw createApiError("宠护师名片格式不正确");
  }

  const rawReports = Array.isArray(value.recentReports)
    ? value.recentReports
    : [];
  const recentReports: PublicCardReport[] = [];

  for (const item of rawReports) {
    if (!isRecord(item) || typeof item.id !== "string") {
      continue;
    }

    const photos = Array.isArray(item.photoUrls)
      ? item.photoUrls
          .filter((url): url is string => typeof url === "string")
          .map(mediaUrl)
      : [];
    const checks = Array.isArray(item.checkItems)
      ? item.checkItems.filter((c): c is string => typeof c === "string")
      : [];

    recentReports.push({
      checkCount: checks.length,
      communityLabel:
        typeof item.communityLabel === "string" ? item.communityLabel : "",
      coverUrl: photos[0] || "",
      durationMinutes:
        typeof item.durationMinutes === "number" ? item.durationMinutes : 30,
      id: item.id,
      petName: typeof item.petName === "string" ? item.petName : "毛孩子",
      shareCode: typeof item.shareCode === "string" ? item.shareCode : "",
      visitDate: typeof item.visitDate === "string" ? item.visitDate : "",
    });
  }

  return {
    avatar: typeof value.avatar === "string" ? mediaUrl(value.avatar) : "",
    doneCount: typeof value.doneCount === "number" ? value.doneCount : 0,
    earlyBird: Boolean(value.earlyBird),
    extraPetPriceFen:
      typeof value.extraPetPriceFen === "number"
        ? value.extraPetPriceFen
        : 1000,
    feedBasePriceFen:
      typeof value.feedBasePriceFen === "number"
        ? value.feedBasePriceFen
        : 3900,
    holidayPriceFen:
      typeof value.holidayPriceFen === "number" ? value.holidayPriceFen : 5900,
    id: value.id,
    intro: typeof value.intro === "string" ? value.intro : "",
    introVideoDurationSec:
      typeof value.introVideoDurationSec === "number"
        ? value.introVideoDurationSec
        : 0,
    introVideoUrl:
      typeof value.introVideoUrl === "string" ? value.introVideoUrl : "",
    maxDogWeightKg:
      typeof value.maxDogWeightKg === "number" ? value.maxDogWeightKg : 15,
    name: typeof value.name === "string" ? value.name : "邻里宠护师",
    persona: typeof value.persona === "string" ? value.persona : "NEIGHBOR",
    personaLabel:
      typeof value.personaLabel === "string"
        ? value.personaLabel
        : formatPersonaLabel(
            typeof value.persona === "string" ? value.persona : "NEIGHBOR",
          ),
    protectionNotice:
      typeof value.protectionNotice === "string"
        ? value.protectionNotice
        : "平台下单享微信资金托管、GPS打卡存证与入户意外保障（仅限小程序下单生效）",
    rating: typeof value.rating === "number" ? value.rating : 0,
    recentReports,
    school: typeof value.school === "string" ? value.school : "",
    serviceCommunity:
      typeof value.serviceCommunity === "string" ? value.serviceCommunity : "",
    serviceRadiusKm:
      typeof value.serviceRadiusKm === "number" ? value.serviceRadiusKm : 5,
    sitterTags: Array.isArray(value.sitterTags)
      ? value.sitterTags.filter(
          (item): item is string => typeof item === "string",
        )
      : [],
    studentVerified: Boolean(value.studentVerified),
    verified: Boolean(value.verified),
    walkBasePriceFen:
      typeof value.walkBasePriceFen === "number"
        ? value.walkBasePriceFen
        : 4900,
  };
};

Page<SitterCardPageData, SitterCardPageCustom>({
  async bookDirect() {
    const card = this.data.card;

    if (!card?.id || this.data.booking) {
      return;
    }

    tapFeedback();
    this.setData({ booking: true });

    try {
      const app = getApp<AppInstance>();
      app.globalData.ownerOverride = true;
      await app.ensureAuth();
      const params = [
        "mode=direct",
        `sitterId=${encodeURIComponent(card.id)}`,
        `sitterName=${encodeURIComponent(card.name)}`,
      ];
      void wx.navigateTo({
        url: `/pages/owner/publish/index?${params.join("&")}`,
      });
    } catch (error) {
      void wx.showToast({
        icon: "none",
        title: getErrorMessage(error, "预约跳转失败，请重试"),
      });
    } finally {
      this.setData({ booking: false });
    }
  },

  data: {
    booking: false,
    card: null,
    error: "",
    extraPetText: "10",
    feedText: "39",
    holidayText: "59",
    id: "",
    initial: "宠",
    loading: true,
    ratingText: "新入驻",
    skyline: createSkylineShellDefaults(),
    walkText: "49",
  },

  async loadCard() {
    this.setData({ error: "", loading: true });

    try {
      const card = await requestData(
        `/v1/public/sitters/${encodeURIComponent(this.data.id)}/card`,
        parsePublicSitterCard,
        { auth: false },
      );
      this.setData({
        card,
        error: "",
        extraPetText: money(card.extraPetPriceFen),
        feedText: money(card.feedBasePriceFen),
        holidayText: money(card.holidayPriceFen),
        initial: (card.name || "宠").slice(0, 1),
        loading: false,
        ratingText: card.rating > 0 ? card.rating.toFixed(1) : "新入驻",
        walkText: money(card.walkBasePriceFen),
      });
    } catch (error) {
      this.setData({
        error: getErrorMessage(error, "该宠护师名片暂时无法查看"),
        loading: false,
      });
    }
  },

  onLoad(options) {
    skylineBindings.get(this)?.();
    skylineBindings.set(this, bindSkylineShell(this));

    const id = options.id ? decodeURIComponent(options.id) : "";

    if (!id) {
      this.setData({ error: "缺少宠护师名片编号", loading: false });
      return;
    }

    this.setData({ id });
    void this.loadCard();
  },

  onShareAppMessage() {
    const card = this.data.card;

    if (card) {
      const area = card.serviceCommunity ? `${card.serviceCommunity} · ` : "";

      return {
        imageUrl: card.avatar || "",
        path: `/pages/sitter-card/index?id=${encodeURIComponent(card.id)}`,
        title: `${area}${card.name}（${card.personaLabel}）上门喂猫 ¥${this.data.feedText}起`,
      };
    }

    return {
      path: "/pages/owner/home/index",
      title: "喂宠到家 · 邻里上门宠护师名片",
    };
  },

  onUnload() {
    skylineBindings.get(this)?.();
    skylineBindings.delete(this);
  },

  openReport(event) {
    const code = event.currentTarget.dataset.code || "";

    if (!code) {
      return;
    }

    tapFeedback();
    void wx.navigateTo({
      url: `/pages/report/index?code=${encodeURIComponent(code)}`,
    });
  },
});
