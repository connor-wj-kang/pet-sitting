import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../../../miniprogram/utils/skyline.js";

import {
  createApiError,
  getErrorCode,
  getErrorMessage,
  isRecord,
  mediaUrl,
  requestData,
} from "../../../../miniprogram/utils/api.js";
import {
  bindSkylineShell,
  createSkylineShellDefaults,
} from "../../../../miniprogram/utils/skyline.js";
import { BADGE_LABELS, tapFeedback } from "../../../utils/format.js";

type DecoratedMatchedSitter = MatchedSitterInput & {
  avatarUrl: string;
  badgeLabels: string[];
  distanceText: string;
  initial: string;
  introText: string;
  ratingText: string;
  reviews: SitterReview[];
};

type MatchedSitterInput = {
  avatar?: string;
  badges?: string[];
  distanceKm?: number;
  doneCount?: number;
  id: string;
  intro?: string;
  name: string;
  rating?: number;
  reviews?: SitterReview[];
  school?: string;
};

type OwnerAddressResponse = {
  community?: string;
  latitude?: number;
  locationName?: string;
  longitude?: number;
};

type SitterMatchResponse = {
  expandedTo10Km?: boolean;
  matchSummary?: string;
  originName?: string;
  searchRadiusKm?: number;
  sitters?: MatchedSitterInput[];
};

type SitterReview = {
  comment: string;
  dateText?: string;
  reviewerName?: string;
  stars: number;
};

type SittersPageCustom = {
  confirmChoice: () => void;
  goAddressManage: () => void;
  goOpenPublish: () => void;
  goSitterCard: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { id?: string }
    >,
  ) => void;
  loadMatch: (showLoading?: boolean) => Promise<void>;
  onRefresh: () => Promise<void>;
  retry: () => void;
  selectCategory: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { value?: string }
    >,
  ) => void;
  selectSitter: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { id?: string }
    >,
  ) => void;
};

type SittersPageData = {
  category: string;
  error: string;
  expandedTo10Km: boolean;
  loading: boolean;
  matchSummary: string;
  needAddress: boolean;
  originName: string;
  petId: string;
  refreshing: boolean;
  searchRadiusKm: number;
  selectedId: string;
  selectedSitter: DecoratedMatchedSitter | null;
  sitters: DecoratedMatchedSitter[];
  skyline: SkylineShellState;
};

const skylineBindings = new WeakMap<object, SkylineShellBinding>();

const isOwnerAddressResponse = (
  value: unknown,
): value is OwnerAddressResponse => isRecord(value);

const parseNullableOwnerAddress = (
  value: unknown,
): null | OwnerAddressResponse => {
  if (value === null || value === undefined) {
    return null;
  }

  if (!isOwnerAddressResponse(value)) {
    throw createApiError("地址数据格式不正确");
  }

  return value;
};

const isMatchedSitterInput = (value: unknown): value is MatchedSitterInput =>
  isRecord(value) &&
  typeof value.id === "string" &&
  typeof value.name === "string";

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

Page<SittersPageData, SittersPageCustom>({
  confirmChoice() {
    const chosen = this.data.selectedSitter;

    if (!chosen) {
      return;
    }

    tapFeedback();
    const params = [
      "mode=direct",
      `sitterId=${encodeURIComponent(chosen.id)}`,
      `sitterName=${encodeURIComponent(chosen.name)}`,
    ];

    if (this.data.category) {
      params.push(`category=${encodeURIComponent(this.data.category)}`);
    }

    if (this.data.petId) {
      params.push(`petId=${encodeURIComponent(this.data.petId)}`);
    }

    void wx.navigateTo({
      url: `/pages/owner/publish/index?${params.join("&")}`,
    });
  },

  data: {
    category: "",
    error: "",
    expandedTo10Km: false,
    loading: true,
    matchSummary: "",
    needAddress: false,
    originName: "",
    petId: "",
    refreshing: false,
    searchRadiusKm: 5,
    selectedId: "",
    selectedSitter: null,
    sitters: [],
    skyline: createSkylineShellDefaults(),
  },

  goAddressManage() {
    tapFeedback();
    void wx.reLaunch({ url: "/pages/owner/me/index?openAddress=1" });
  },

  goOpenPublish() {
    tapFeedback();
    void wx.navigateTo({
      url: `/pages/owner/publish/index?category=${this.data.category || "FEEDING"}`,
    });
  },

  goSitterCard(event) {
    const id = event.currentTarget.dataset.id || "";

    if (!id) {
      return;
    }

    tapFeedback();
    void wx.navigateTo({
      url: `/pages/sitter-card/index?id=${encodeURIComponent(id)}`,
    });
  },

  async loadMatch(showLoading = true) {
    if (showLoading) {
      this.setData({ error: "", loading: true, needAddress: false });
    }

    try {
      const addr = await requestData(
        "/v1/owner/address",
        parseNullableOwnerAddress,
      );

      if (!addr || !addr.latitude || !addr.longitude) {
        this.setData({
          loading: false,
          needAddress: true,
          selectedId: "",
          selectedSitter: null,
          sitters: [],
        });
        return;
      }

      const queryParts = [
        `lat=${encodeURIComponent(addr.latitude)}`,
        `lng=${encodeURIComponent(addr.longitude)}`,
      ];

      if (this.data.category) {
        queryParts.push(`category=${encodeURIComponent(this.data.category)}`);
      }

      const res = await requestData(
        `/v1/sitters/match?${queryParts.join("&")}`,
        parseSitterMatchResponse,
      );
      const sitters: DecoratedMatchedSitter[] = (res.sitters || []).map(
        (item) => ({
          ...item,
          avatarUrl: mediaUrl(item.avatar),
          badgeLabels: (item.badges || ["IDENTITY_VERIFIED"])
            .slice(0, 3)
            .map((code) => BADGE_LABELS[code] || code),
          distanceText: Number(item.distanceKm || 0).toFixed(1),
          initial: (item.name || "宠").slice(0, 1),
          introText:
            item.intro ||
            "已通过 18+ 实名核验，耐心细心，熟悉上门喂养与遛狗照护。",
          ratingText:
            item.rating && item.rating > 0
              ? Number(item.rating).toFixed(1)
              : "新入驻",
          reviews: item.reviews && item.reviews.length ? item.reviews : [],
        }),
      );
      const defaultPick =
        sitters.find((s) => s.id === this.data.selectedId) ||
        sitters[0] ||
        null;
      this.setData({
        error: "",
        expandedTo10Km: Boolean(res.expandedTo10Km),
        loading: false,
        matchSummary: res.matchSummary || "",
        needAddress: false,
        originName:
          res.originName ||
          addr.locationName ||
          addr.community ||
          "我的服务地址",
        searchRadiusKm: res.searchRadiusKm || 5,
        selectedId: defaultPick ? defaultPick.id : "",
        selectedSitter: defaultPick,
        sitters,
      });
    } catch (error) {
      if (getErrorCode(error) === "ADDRESS_REQUIRED") {
        this.setData({ loading: false, needAddress: true });
        return;
      }

      this.setData({
        error: getErrorMessage(error, "加载失败"),
        loading: false,
      });
    }
  },

  onLoad(options) {
    skylineBindings.get(this)?.();
    skylineBindings.set(this, bindSkylineShell(this));

    this.setData({
      category: options.category ? decodeURIComponent(options.category) : "",
      petId: options.petId ? decodeURIComponent(options.petId) : "",
      selectedId: options.sitterId ? decodeURIComponent(options.sitterId) : "",
    });
    void this.loadMatch();
  },

  async onRefresh() {
    if (this.data.refreshing) {
      return;
    }

    this.setData({ refreshing: true });

    try {
      await this.loadMatch(false);
    } finally {
      this.setData({ refreshing: false });
    }
  },

  onShow() {
    if (this.data.needAddress) {
      void this.loadMatch();
    }
  },

  onUnload() {
    skylineBindings.get(this)?.();
    skylineBindings.delete(this);
  },

  retry() {
    void this.loadMatch();
  },

  selectCategory(event) {
    tapFeedback();
    const value = event.currentTarget.dataset.value || "";

    if (value === this.data.category) {
      return;
    }

    this.setData({ category: value });
    void this.loadMatch();
  },

  selectSitter(event) {
    tapFeedback();
    const id = event.currentTarget.dataset.id || "";
    const selectedSitter = this.data.sitters.find((s) => s.id === id) || null;
    this.setData({ selectedId: id, selectedSitter });
  },
});
