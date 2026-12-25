import type { CanvasLike } from "../../../utils/moment-card.js";
import type {
  SitterPersonaCode,
  SitterPersonaOption,
} from "../../../utils/sitter-posters.js";
import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../../utils/skyline.js";

import {
  createApiError,
  getErrorMessage,
  isRecord,
  mediaUrl,
  requestData,
  upload,
  uploadVideo,
} from "../../../utils/api.js";
import { tapFeedback } from "../../../utils/format.js";
import {
  formatPersonaLabel,
  renderSitterCardPoster,
  SITTER_PERSONA_OPTIONS,
  SITTER_TAG_PRESETS,
} from "../../../utils/sitter-posters.js";
import {
  bindSkylineShell,
  createSkylineShellDefaults,
} from "../../../utils/skyline.js";
import {
  chooseShortVideo,
  getModalConfirmColor,
} from "../../../utils/wx-compat.js";

type CardEditCustom = {
  chooseIntroVideo: () => void;
  closePosterSheet: () => void;
  generateCardPoster: () => Promise<void>;
  getCanvasNode: (selector: string) => Promise<CanvasLike | null>;
  goPublicPreview: () => void;
  loadCard: () => Promise<void>;
  noop: () => void;
  onCommunityInput: (event: WechatMiniprogram.Input) => void;
  onIntroInput: (event: WechatMiniprogram.Input) => void;
  onPriceInput: (
    event: WechatMiniprogram.CustomEvent<
      { value: string },
      Record<string, never>,
      { field?: string }
    >,
  ) => void;
  previewPoster: () => void;
  removeIntroVideo: () => void;
  saveAndGeneratePoster: () => Promise<void>;
  saveCard: (silent?: boolean) => Promise<boolean>;
  savePosterToAlbum: () => void;
  selectPersona: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { code?: string }
    >,
  ) => void;
  selectRadius: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { value?: number | string }
    >,
  ) => void;
  toggleTag: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { label?: string }
    >,
  ) => void;
};

type CardEditData = {
  avatar: string;
  doneCount: number;
  error: string;
  extraPetPriceYuan: string;
  feedPriceYuan: string;
  holidayPriceYuan: string;
  intro: string;
  introVideoDurationSec: number;
  introVideoPath: string;
  introVideoUrl: string;
  loading: boolean;
  name: string;
  persona: SitterPersonaCode;
  personaOptions: SitterPersonaOption[];
  posterLoading: boolean;
  posterTempPath: string;
  radiusOptions: number[];
  saving: boolean;
  school: string;
  serviceCommunity: string;
  serviceRadiusKm: number;
  showPosterSheet: boolean;
  sitterId: string;
  skyline: SkylineShellState;
  studentVerified: boolean;
  tagOptions: TagOption[];
  uploadingVideo: boolean;
  verified: boolean;
  walkPriceYuan: string;
};

const skylineBindings = new WeakMap<object, SkylineShellBinding>();

type PriceField =
  "extraPetPriceYuan" | "feedPriceYuan" | "holidayPriceYuan" | "walkPriceYuan";

type SitterCardPayload = {
  avatar: string;
  doneCount: number;
  extraPetPriceFen: number;
  feedBasePriceFen: number;
  holidayPriceFen: number;
  id: string;
  intro: string;
  introVideoDurationSec: number;
  introVideoPath: string;
  introVideoUrl: string;
  name: string;
  persona: SitterPersonaCode;
  school: string;
  serviceCommunity: string;
  serviceRadiusKm: number;
  sitterTags: string[];
  studentVerified: boolean;
  verified: boolean;
  walkBasePriceFen: number;
};

type TagOption = {
  label: string;
  selected: boolean;
};

const RADIUS_OPTIONS = [1, 2, 3, 5, 10, 20];

const isPersonaCode = (value: unknown): value is SitterPersonaCode =>
  value === "HOMEMAKER" ||
  value === "NEIGHBOR" ||
  value === "PRO_SITTER" ||
  value === "STUDENT";

const isPriceField = (value: unknown): value is PriceField =>
  value === "extraPetPriceYuan" ||
  value === "feedPriceYuan" ||
  value === "holidayPriceYuan" ||
  value === "walkPriceYuan";

const isCanvasLike = (value: unknown): value is CanvasLike =>
  isRecord(value) &&
  typeof value.getContext === "function" &&
  typeof value.createImage === "function";

const parseSitterCardPayload = (value: unknown): SitterCardPayload => {
  if (!isRecord(value) || typeof value.id !== "string") {
    throw createApiError("名片资料格式不正确");
  }

  return {
    avatar: typeof value.avatar === "string" ? mediaUrl(value.avatar) : "",
    doneCount: typeof value.doneCount === "number" ? value.doneCount : 0,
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
    introVideoPath:
      typeof value.introVideoPath === "string" ? value.introVideoPath : "",
    introVideoUrl:
      typeof value.introVideoUrl === "string" ? value.introVideoUrl : "",
    name: typeof value.name === "string" ? value.name : "邻里宠护师",
    persona: isPersonaCode(value.persona) ? value.persona : "NEIGHBOR",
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

const yuanStringToFen = (raw: string, fallbackFen: number): number => {
  const num = Number(raw);

  if (!Number.isFinite(num) || num < 0) {
    return fallbackFen;
  }

  return Math.round(num) * 100;
};

Page<CardEditData, CardEditCustom>({
  chooseIntroVideo() {
    if (this.data.uploadingVideo) {
      return;
    }

    tapFeedback();
    chooseShortVideo({
      maxDuration: 30,
      onSelect: ({ durationSec, tempFilePath, thumbTempFilePath }) => {
        this.setData({ uploadingVideo: true });
        void (async () => {
          if (thumbTempFilePath) {
            await upload(thumbTempFilePath, 1);
          }

          return await uploadVideo(tempFilePath);
        })()
          .then((uploaded) => {
            this.setData({
              introVideoDurationSec: durationSec,
              introVideoPath: uploaded.path,
              introVideoUrl: mediaUrl(uploaded.url),
            });
            void wx.showToast({ icon: "success", title: "介绍视频已上传" });
          })
          .catch((error: unknown) => {
            void wx.showToast({
              icon: "none",
              title: getErrorMessage(error, "视频上传失败"),
            });
          })
          .finally(() => {
            this.setData({ uploadingVideo: false });
          });
      },
      onUnsupported: () => {
        void wx.showToast({
          icon: "none",
          title: "当前微信版本暂不支持录视频",
        });
      },
      sourceType: ["camera", "album"],
    });
  },

  closePosterSheet() {
    this.setData({ showPosterSheet: false });
  },

  data: {
    avatar: "",
    doneCount: 0,
    error: "",
    extraPetPriceYuan: "10",
    feedPriceYuan: "39",
    holidayPriceYuan: "59",
    intro: "",
    introVideoDurationSec: 0,
    introVideoPath: "",
    introVideoUrl: "",
    loading: true,
    name: "",
    persona: "NEIGHBOR",
    personaOptions: SITTER_PERSONA_OPTIONS,
    posterLoading: false,
    posterTempPath: "",
    radiusOptions: RADIUS_OPTIONS,
    saving: false,
    school: "",
    serviceCommunity: "",
    serviceRadiusKm: 5,
    showPosterSheet: false,
    sitterId: "",
    skyline: createSkylineShellDefaults(),
    studentVerified: false,
    tagOptions: SITTER_TAG_PRESETS.map((label) => ({ label, selected: false })),
    uploadingVideo: false,
    verified: false,
    walkPriceYuan: "49",
  },

  async generateCardPoster() {
    this.setData({
      posterLoading: true,
      posterTempPath: "",
      showPosterSheet: true,
    });

    try {
      const canvas = await this.getCanvasNode("#cardPosterCanvas");

      if (!canvas) {
        throw new Error("画布未就绪");
      }

      const selectedTags = this.data.tagOptions
        .filter((item) => item.selected)
        .map((item) => item.label);
      const filePath = await renderSitterCardPoster(canvas, {
        avatar: this.data.avatar,
        doneCount: this.data.doneCount,
        extraPetPriceFen: yuanStringToFen(this.data.extraPetPriceYuan, 1000),
        feedBasePriceFen: yuanStringToFen(this.data.feedPriceYuan, 3900),
        hasIntroVideo: Boolean(this.data.introVideoUrl),
        holidayPriceFen: yuanStringToFen(this.data.holidayPriceYuan, 5900),
        intro: this.data.intro,
        name: this.data.name,
        persona: this.data.persona,
        personaLabel: formatPersonaLabel(this.data.persona),
        school: this.data.school,
        serviceCommunity: this.data.serviceCommunity,
        serviceRadiusKm: this.data.serviceRadiusKm,
        sitterTags: selectedTags,
        studentVerified: this.data.studentVerified,
        verified: this.data.verified,
        walkBasePriceFen: yuanStringToFen(this.data.walkPriceYuan, 4900),
      });
      this.setData({ posterLoading: false, posterTempPath: filePath });
    } catch {
      this.setData({ posterLoading: false });
      void wx.showToast({ icon: "none", title: "海报生成失败，请稍后重试" });
    }
  },

  getCanvasNode(selector) {
    return new Promise((resolve) => {
      this.createSelectorQuery()
        .select(selector)
        .fields({ node: true, size: true })
        .exec((res: unknown) => {
          const first: unknown = Array.isArray(res) ? res[0] : null;
          const node = isRecord(first) ? first.node : null;
          resolve(isCanvasLike(node) ? node : null);
        });
    });
  },

  goPublicPreview() {
    if (!this.data.sitterId) {
      return;
    }

    tapFeedback();
    void wx.navigateTo({
      url: `/pages/sitter-card/index?id=${encodeURIComponent(this.data.sitterId)}`,
    });
  },

  async loadCard() {
    this.setData({ error: "", loading: true });

    try {
      const card = await requestData("/v1/sitter/card", parseSitterCardPayload);
      const selectedSet = new Set(card.sitterTags);
      this.setData({
        avatar: card.avatar,
        doneCount: card.doneCount,
        error: "",
        extraPetPriceYuan: String(Math.round(card.extraPetPriceFen / 100)),
        feedPriceYuan: String(Math.round(card.feedBasePriceFen / 100)),
        holidayPriceYuan: String(Math.round(card.holidayPriceFen / 100)),
        intro: card.intro,
        introVideoDurationSec: card.introVideoDurationSec,
        introVideoPath: card.introVideoPath,
        introVideoUrl: card.introVideoUrl,
        loading: false,
        name: card.name,
        persona: card.persona,
        school: card.school,
        serviceCommunity: card.serviceCommunity,
        serviceRadiusKm: card.serviceRadiusKm,
        sitterId: card.id,
        studentVerified: card.studentVerified,
        tagOptions: SITTER_TAG_PRESETS.map((label) => ({
          label,
          selected: selectedSet.has(label),
        })),
        verified: card.verified,
        walkPriceYuan: String(Math.round(card.walkBasePriceFen / 100)),
      });
    } catch (error) {
      this.setData({
        error: getErrorMessage(error, "名片加载失败"),
        loading: false,
      });
    }
  },

  noop() {},

  onCommunityInput(event) {
    this.setData({ serviceCommunity: event.detail.value });
  },

  onIntroInput(event) {
    this.setData({ intro: event.detail.value });
  },

  onLoad() {
    skylineBindings.get(this)?.();
    skylineBindings.set(this, bindSkylineShell(this));
    void this.loadCard();
  },

  onPriceInput(event) {
    const field = event.currentTarget.dataset.field;

    if (isPriceField(field)) {
      this.setData({ [field]: event.detail.value });
    }
  },

  onShareAppMessage() {
    if (this.data.sitterId) {
      const area = this.data.serviceCommunity
        ? `${this.data.serviceCommunity} · `
        : "";

      return {
        imageUrl: this.data.posterTempPath || this.data.avatar || "",
        path: `/pages/sitter-card/index?id=${encodeURIComponent(this.data.sitterId)}`,
        title: `${area}${this.data.name || "邻里宠护师"}（${formatPersonaLabel(this.data.persona)}）上门喂猫 ¥${this.data.feedPriceYuan}起`,
      };
    }

    return {
      path: "/pages/student/workbench/index",
      title: "喂宠到家 · 邻里宠护师公开名片",
    };
  },

  onUnload() {
    skylineBindings.get(this)?.();
    skylineBindings.delete(this);
  },

  previewPoster() {
    if (!this.data.posterTempPath) {
      return;
    }

    void wx.previewImage({
      current: this.data.posterTempPath,
      urls: [this.data.posterTempPath],
    });
  },

  removeIntroVideo() {
    tapFeedback();
    this.setData({
      introVideoDurationSec: 0,
      introVideoPath: "",
      introVideoUrl: "",
    });
  },

  async saveAndGeneratePoster() {
    const ok = await this.saveCard(true);

    if (ok) {
      await this.generateCardPoster();
    }
  },

  async saveCard(silent = false) {
    if (this.data.saving || this.data.uploadingVideo) {
      return false;
    }

    const feedBasePriceFen = yuanStringToFen(this.data.feedPriceYuan, 3900);
    const walkBasePriceFen = yuanStringToFen(this.data.walkPriceYuan, 4900);
    const extraPetPriceFen = yuanStringToFen(this.data.extraPetPriceYuan, 1000);
    const holidayPriceFen = yuanStringToFen(this.data.holidayPriceYuan, 5900);

    if (feedBasePriceFen < 1000 || walkBasePriceFen < 1000) {
      void wx.showToast({ icon: "none", title: "基础服务价请设为 10 元以上" });
      return false;
    }

    const sitterTags = this.data.tagOptions
      .filter((item) => item.selected)
      .map((item) => item.label);

    tapFeedback();
    this.setData({ saving: true });

    try {
      const updated = await requestData(
        "/v1/sitter/card",
        parseSitterCardPayload,
        {
          data: {
            extraPetPriceFen,
            feedBasePriceFen,
            holidayPriceFen,
            intro: this.data.intro.trim(),
            introVideo: this.data.introVideoPath,
            ...(this.data.introVideoPath
              ? { introVideoDurationSec: this.data.introVideoDurationSec || 15 }
              : {}),
            serviceCommunity: this.data.serviceCommunity.trim(),
            serviceRadiusKm: this.data.serviceRadiusKm,
            sitterPersona: this.data.persona,
            sitterTags,
            walkBasePriceFen,
          },
          method: "POST",
        },
      );
      this.setData({
        introVideoPath: updated.introVideoPath,
        introVideoUrl: updated.introVideoUrl,
        sitterId: updated.id,
      });

      if (!silent) {
        void wx.showToast({ icon: "success", title: "名片设置已保存" });
      }

      return true;
    } catch (error) {
      void wx.showToast({
        icon: "none",
        title: getErrorMessage(error, "保存失败"),
      });
      return false;
    } finally {
      this.setData({ saving: false });
    }
  },

  savePosterToAlbum() {
    const filePath = this.data.posterTempPath;

    if (!filePath) {
      return;
    }

    tapFeedback();
    wx.saveImageToPhotosAlbum({
      fail: (err) => {
        if ((err.errMsg || "").includes("auth deny")) {
          wx.showModal({
            confirmColor: getModalConfirmColor("sage"),
            confirmText: "去开启",
            content: "请在设置中开启「保存到相册」权限，即可保存名片海报。",
            success: (res) => {
              if (res.confirm) {
                void wx.openSetting({});
              }
            },
            title: "需要相册权限",
          });
          return;
        }

        void wx.showToast({ icon: "none", title: "保存已取消" });
      },
      filePath,
      success: () => {
        void wx.showToast({ icon: "success", title: "名片海报已存相册" });
      },
    });
  },

  selectPersona(event) {
    const code = event.currentTarget.dataset.code;

    if (isPersonaCode(code)) {
      tapFeedback();
      this.setData({ persona: code });
    }
  },

  selectRadius(event) {
    const value = Number(event.currentTarget.dataset.value);

    if (RADIUS_OPTIONS.includes(value)) {
      tapFeedback();
      this.setData({ serviceRadiusKm: value });
    }
  },

  toggleTag(event) {
    const label = event.currentTarget.dataset.label;

    if (!label) {
      return;
    }

    const selectedCount = this.data.tagOptions.filter((t) => t.selected).length;
    const target = this.data.tagOptions.find((t) => t.label === label);

    if (!target) {
      return;
    }

    if (!target.selected && selectedCount >= 6) {
      void wx.showToast({ icon: "none", title: "最多选择 6 个特色标签" });
      return;
    }

    tapFeedback();
    this.setData({
      tagOptions: this.data.tagOptions.map((item) =>
        item.label === label ? { ...item, selected: !item.selected } : item,
      ),
    });
  },
});
