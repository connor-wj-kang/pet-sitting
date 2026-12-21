import type { AppInstance } from "../../utils/api.js";
import type { CanvasLike } from "../../utils/sitter-posters.js";
import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../utils/skyline.js";

import {
  createApiError,
  getErrorMessage,
  isRecord,
  mediaUrl,
  requestData,
} from "../../utils/api.js";
import {
  formatPersonaLabel,
  renderVisitReportPoster,
} from "../../utils/sitter-posters.js";
import {
  bindSkylineShell,
  createSkylineShellDefaults,
} from "../../utils/skyline.js";
import { tapFeedback } from "../../utils/wx-compat.js";

type PublicReportDetail = {
  checkItems: string[];
  communityLabel: string;
  durationMinutes: number;
  locationLabel: string;
  note: string;
  ownerLabel: string;
  petName: string;
  petType: string;
  photoUrls: string[];
  shareCode: string;
  visitDate: string;
  visitTimeLabel: string;
};

type PublicReportPageCustom = {
  bookSameSitter: () => Promise<void>;
  getCanvasNode: (selector: string) => Promise<CanvasLike | null>;
  goSitterCard: () => void;
  loadReport: () => Promise<void>;
  previewPhoto: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { src?: string }
    >,
  ) => void;
  savePosterImage: () => Promise<void>;
};

type PublicReportPageData = {
  booking: boolean;
  code: string;
  error: string;
  feedPriceText: string;
  loading: boolean;
  petKindLabel: string;
  protectionNotice: string;
  report: null | PublicReportDetail;
  savingPoster: boolean;
  sitter: null | PublicSitterSummary;
  sitterInitial: string;
  skyline: SkylineShellState;
};

const skylineBindings = new WeakMap<object, SkylineShellBinding>();

type PublicReportPayload = {
  protectionNotice: string;
  report: PublicReportDetail;
  sitter: PublicSitterSummary;
};

type PublicSitterSummary = {
  avatar: string;
  doneCount: number;
  earlyBird: boolean;
  feedBasePriceFen: number;
  id: string;
  name: string;
  persona: string;
  personaLabel: string;
  rating: number;
  school: string;
  serviceCommunity: string;
  studentVerified: boolean;
  verified: boolean;
  walkBasePriceFen: number;
};

const formatFenAmount = (fen?: null | number): string => {
  const value = Number(fen || 0) / 100;

  return Number.isInteger(value) ? String(value) : value.toFixed(2);
};

const isCanvasLike = (value: unknown): value is CanvasLike =>
  isRecord(value) &&
  typeof value.getContext === "function" &&
  typeof value.createImage === "function";

const parsePublicReportPayload = (value: unknown): PublicReportPayload => {
  if (!isRecord(value) || !isRecord(value.report) || !isRecord(value.sitter)) {
    throw createApiError("上门报告格式不正确");
  }

  const r = value.report;
  const s = value.sitter;

  return {
    protectionNotice:
      typeof value.protectionNotice === "string"
        ? value.protectionNotice
        : "平台下单享微信资金托管、GPS打卡存证与入户意外保障（仅限小程序下单生效）",
    report: {
      checkItems: Array.isArray(r.checkItems)
        ? r.checkItems.filter(
            (item): item is string => typeof item === "string",
          )
        : [],
      communityLabel:
        typeof r.communityLabel === "string" ? r.communityLabel : "",
      durationMinutes:
        typeof r.durationMinutes === "number" ? r.durationMinutes : 30,
      locationLabel: typeof r.locationLabel === "string" ? r.locationLabel : "",
      note: typeof r.note === "string" ? r.note : "",
      ownerLabel: typeof r.ownerLabel === "string" ? r.ownerLabel : "",
      petName: typeof r.petName === "string" ? r.petName : "毛孩子",
      petType: typeof r.petType === "string" ? r.petType : "CAT",
      photoUrls: Array.isArray(r.photoUrls)
        ? r.photoUrls
            .filter((item): item is string => typeof item === "string")
            .map(mediaUrl)
        : [],
      shareCode: typeof r.shareCode === "string" ? r.shareCode : "",
      visitDate: typeof r.visitDate === "string" ? r.visitDate : "",
      visitTimeLabel:
        typeof r.visitTimeLabel === "string" ? r.visitTimeLabel : "",
    },
    sitter: {
      avatar: typeof s.avatar === "string" ? mediaUrl(s.avatar) : "",
      doneCount: typeof s.doneCount === "number" ? s.doneCount : 0,
      earlyBird: Boolean(s.earlyBird),
      feedBasePriceFen:
        typeof s.feedBasePriceFen === "number" ? s.feedBasePriceFen : 3900,
      id: typeof s.id === "string" ? s.id : "",
      name: typeof s.name === "string" ? s.name : "邻里宠护师",
      persona: typeof s.persona === "string" ? s.persona : "NEIGHBOR",
      personaLabel:
        typeof s.personaLabel === "string"
          ? s.personaLabel
          : formatPersonaLabel(
              typeof s.persona === "string" ? s.persona : "NEIGHBOR",
            ),
      rating: typeof s.rating === "number" ? s.rating : 0,
      school: typeof s.school === "string" ? s.school : "",
      serviceCommunity:
        typeof s.serviceCommunity === "string" ? s.serviceCommunity : "",
      studentVerified: Boolean(s.studentVerified),
      verified: Boolean(s.verified),
      walkBasePriceFen:
        typeof s.walkBasePriceFen === "number" ? s.walkBasePriceFen : 4900,
    },
  };
};

Page<PublicReportPageData, PublicReportPageCustom>({
  async bookSameSitter() {
    const sitter = this.data.sitter;

    if (!sitter?.id || this.data.booking) {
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
        `sitterId=${encodeURIComponent(sitter.id)}`,
        `sitterName=${encodeURIComponent(sitter.name)}`,
      ];
      void wx.navigateTo({
        url: `/pages/owner/publish/index?${params.join("&")}`,
      });
    } catch (error) {
      void wx.showToast({
        icon: "none",
        title: getErrorMessage(error, "请稍后重试预约"),
      });
    } finally {
      this.setData({ booking: false });
    }
  },

  data: {
    booking: false,
    code: "",
    error: "",
    feedPriceText: "39",
    loading: true,
    petKindLabel: "猫咪照护",
    protectionNotice: "",
    report: null,
    savingPoster: false,
    sitter: null,
    sitterInitial: "宠",
    skyline: createSkylineShellDefaults(),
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

  goSitterCard() {
    const sitter = this.data.sitter;

    if (!sitter?.id) {
      return;
    }

    tapFeedback();
    void wx.navigateTo({
      url: `/pages/sitter-card/index?id=${encodeURIComponent(sitter.id)}`,
    });
  },

  async loadReport() {
    this.setData({ error: "", loading: true });

    try {
      const payload = await requestData(
        `/v1/public/reports/${encodeURIComponent(this.data.code)}`,
        parsePublicReportPayload,
        { auth: false },
      );
      const petKindLabel =
        payload.report.petType === "DOG"
          ? "狗狗照护"
          : payload.report.petType === "OTHER"
            ? "萌宠照护"
            : "猫咪照护";
      this.setData({
        error: "",
        feedPriceText: formatFenAmount(payload.sitter.feedBasePriceFen),
        loading: false,
        petKindLabel,
        protectionNotice: payload.protectionNotice,
        report: payload.report,
        sitter: payload.sitter,
        sitterInitial: (payload.sitter.name || "宠").slice(0, 1),
      });
    } catch (error) {
      this.setData({
        error: getErrorMessage(error, "这份上门报告已失效或不可访问"),
        loading: false,
      });
    }
  },

  onLoad(options) {
    skylineBindings.get(this)?.();
    skylineBindings.set(this, bindSkylineShell(this));

    const code = options.code ? decodeURIComponent(options.code) : "";

    if (!code) {
      this.setData({ error: "未找到对应的上门照护报告", loading: false });
      return;
    }

    this.setData({ code });
    void this.loadReport();
  },

  onShareAppMessage() {
    const report = this.data.report;

    if (report) {
      return {
        imageUrl: report.photoUrls[0] || "",
        path: `/pages/report/index?code=${encodeURIComponent(report.shareCode || this.data.code)}`,
        title: `${report.petName} 的上门照护报告 · 已完成 ${String(report.checkItems.length)} 项打卡`,
      };
    }

    return {
      path: "/pages/owner/home/index",
      title: "喂宠到家 · 上门宠物照护报告卡",
    };
  },

  onUnload() {
    skylineBindings.get(this)?.();
    skylineBindings.delete(this);
  },

  previewPhoto(event) {
    const report = this.data.report;

    if (!report || report.photoUrls.length === 0) {
      return;
    }

    void wx.previewImage({
      current: event.currentTarget.dataset.src || report.photoUrls[0],
      urls: report.photoUrls,
    });
  },

  async savePosterImage() {
    const report = this.data.report;
    const sitter = this.data.sitter;

    if (!report || !sitter || this.data.savingPoster) {
      return;
    }

    tapFeedback();
    this.setData({ savingPoster: true });

    try {
      const canvas = await this.getCanvasNode("#publicReportCanvas");

      if (!canvas) {
        throw new Error("画布未就绪");
      }

      const filePath = await renderVisitReportPoster(canvas, {
        checkItems: report.checkItems,
        communityLabel: report.communityLabel,
        durationMinutes: report.durationMinutes,
        locationLabel: report.locationLabel,
        note: report.note,
        petName: report.petName,
        petType: report.petType,
        photoUrls: report.photoUrls,
        sitterName: sitter.name,
        sitterPersonaLabel: sitter.personaLabel,
        sitterVerified: sitter.verified,
        visitDate: report.visitDate,
        visitTimeLabel: report.visitTimeLabel,
      });
      await new Promise<void>((resolve, reject) => {
        wx.saveImageToPhotosAlbum({
          fail: reject,
          filePath,
          success: () => resolve(),
        });
      });
      void wx.showToast({ icon: "success", title: "精装长图已保存" });
    } catch {
      void wx.showToast({ icon: "none", title: "请授权相册后重试保存" });
    } finally {
      this.setData({ savingPoster: false });
    }
  },
});
