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
import {
  createModalPageRuntime,
  safeDecodeParam,
} from "../../utils/v2/modal-route.js";
import {
  formatYuan,
  getSitterMonogram,
} from "../../utils/v2/schedule-helpers.js";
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
  getCanvasNode: (selector: string) => Promise<CanvasLike | null>;
  loadReport: () => Promise<void>;
  onPreviewPhoto: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { src?: string }
    >,
  ) => void;
  onSavePosterImage: () => Promise<void>;
};

type PublicReportPageData = {
  canGoBack: boolean;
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

type PublicReportPayload = {
  protectionNotice: string;
  report: PublicReportDetail;
  sitter: PublicSitterSummary;
};

type PublicReportRuntime = {
  requestId: number;
  unbindSkyline: null | SkylineShellBinding;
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

const runtime = createModalPageRuntime<PublicReportRuntime>(() => ({
  requestId: 0,
  unbindSkyline: null,
}));

const isCanvasLike = (value: unknown): value is CanvasLike =>
  isRecord(value) &&
  typeof value.getContext === "function" &&
  typeof value.createImage === "function";

const parsePublicReportPayload = (value: unknown): PublicReportPayload => {
  if (!isRecord(value) || !isRecord(value.report) || !isRecord(value.sitter)) {
    throw createApiError("上门报告格式不正确");
  }

  const rawReport = value.report;
  const rawSitter = value.sitter;
  const persona =
    typeof rawSitter.persona === "string" ? rawSitter.persona : "NEIGHBOR";

  return {
    protectionNotice:
      typeof value.protectionNotice === "string"
        ? value.protectionNotice
        : "本报告由宠托师上门完成照护后生成，仅展示服务打卡记录与照片，不含门牌号及门禁密码。",
    report: {
      checkItems: Array.isArray(rawReport.checkItems)
        ? rawReport.checkItems.filter(
            (item): item is string => typeof item === "string",
          )
        : [],
      communityLabel:
        typeof rawReport.communityLabel === "string"
          ? rawReport.communityLabel
          : "",
      durationMinutes:
        typeof rawReport.durationMinutes === "number"
          ? rawReport.durationMinutes
          : 30,
      locationLabel:
        typeof rawReport.locationLabel === "string"
          ? rawReport.locationLabel
          : "",
      note: typeof rawReport.note === "string" ? rawReport.note : "",
      ownerLabel:
        typeof rawReport.ownerLabel === "string" ? rawReport.ownerLabel : "",
      petName:
        typeof rawReport.petName === "string" ? rawReport.petName : "毛孩子",
      petType:
        typeof rawReport.petType === "string" ? rawReport.petType : "CAT",
      photoUrls: Array.isArray(rawReport.photoUrls)
        ? rawReport.photoUrls
            .filter((item): item is string => typeof item === "string")
            .map(mediaUrl)
        : [],
      shareCode:
        typeof rawReport.shareCode === "string" ? rawReport.shareCode : "",
      visitDate:
        typeof rawReport.visitDate === "string" ? rawReport.visitDate : "",
      visitTimeLabel:
        typeof rawReport.visitTimeLabel === "string"
          ? rawReport.visitTimeLabel
          : "",
    },
    sitter: {
      avatar:
        typeof rawSitter.avatar === "string" ? mediaUrl(rawSitter.avatar) : "",
      doneCount:
        typeof rawSitter.doneCount === "number" ? rawSitter.doneCount : 0,
      earlyBird: Boolean(rawSitter.earlyBird),
      feedBasePriceFen:
        typeof rawSitter.feedBasePriceFen === "number"
          ? rawSitter.feedBasePriceFen
          : 3900,
      id: typeof rawSitter.id === "string" ? rawSitter.id : "",
      name: typeof rawSitter.name === "string" ? rawSitter.name : "邻里宠护师",
      persona,
      personaLabel:
        typeof rawSitter.personaLabel === "string"
          ? rawSitter.personaLabel
          : formatPersonaLabel(persona),
      rating: typeof rawSitter.rating === "number" ? rawSitter.rating : 0,
      school: typeof rawSitter.school === "string" ? rawSitter.school : "",
      serviceCommunity:
        typeof rawSitter.serviceCommunity === "string"
          ? rawSitter.serviceCommunity
          : "",
      studentVerified: Boolean(rawSitter.studentVerified),
      verified: Boolean(rawSitter.verified),
      walkBasePriceFen:
        typeof rawSitter.walkBasePriceFen === "number"
          ? rawSitter.walkBasePriceFen
          : 4900,
    },
  };
};

Page<PublicReportPageData, PublicReportPageCustom>({
  data: {
    canGoBack: false,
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

  async loadReport() {
    const pageRuntime = runtime.get(this);
    const requestId = pageRuntime.requestId + 1;
    pageRuntime.requestId = requestId;
    this.setData({ error: "", loading: true });

    try {
      const payload = await requestData(
        `/v1/public/reports/${encodeURIComponent(this.data.code)}`,
        parsePublicReportPayload,
        { auth: false },
      );
      const currentRuntime = runtime.peek(this);

      if (!currentRuntime || currentRuntime.requestId !== requestId) {
        return;
      }

      const petKindLabel =
        payload.report.petType === "DOG"
          ? "狗狗照护"
          : payload.report.petType === "OTHER"
            ? "萌宠照护"
            : "猫咪照护";
      this.setData({
        error: "",
        feedPriceText: formatYuan(payload.sitter.feedBasePriceFen),
        loading: false,
        petKindLabel,
        protectionNotice: payload.protectionNotice,
        report: payload.report,
        sitter: payload.sitter,
        sitterInitial: getSitterMonogram(payload.sitter.name),
      });
    } catch (error) {
      const currentRuntime = runtime.peek(this);

      if (!currentRuntime || currentRuntime.requestId !== requestId) {
        return;
      }

      this.setData({
        error: getErrorMessage(error, "这份上门报告已失效或不可访问"),
        loading: false,
      });
    }
  },

  onLoad(options) {
    const pageRuntime = runtime.get(this);
    pageRuntime.unbindSkyline?.();
    pageRuntime.unbindSkyline = bindSkylineShell(this);

    const code = safeDecodeParam(options.code);
    const canGoBack = getCurrentPages().length > 1;

    if (!code) {
      this.setData({
        canGoBack,
        error: "未找到对应的上门照护报告",
        loading: false,
      });
      return;
    }

    this.setData({ canGoBack, code });
    void this.loadReport();
  },

  onPreviewPhoto(event) {
    const report = this.data.report;

    if (!report || report.photoUrls.length === 0) {
      return;
    }

    void wx.previewImage({
      current: event.currentTarget.dataset.src || report.photoUrls[0],
      urls: report.photoUrls,
    });
  },

  async onSavePosterImage() {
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

      if (runtime.peek(this)) {
        void wx.showToast({ icon: "success", title: "精装长图已保存" });
      }
    } catch {
      if (runtime.peek(this)) {
        void wx.showToast({ icon: "none", title: "请授权相册后重试保存" });
      }
    } finally {
      if (runtime.peek(this)) {
        this.setData({ savingPoster: false });
      }
    }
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
      path: "/pages/v2/schedule/index",
      title: "宠托师日程 · 上门宠物照护报告卡",
    };
  },

  onUnload() {
    const pageRuntime = runtime.peek(this);

    if (!pageRuntime) {
      return;
    }

    pageRuntime.requestId += 1;
    pageRuntime.unbindSkyline?.();
    runtime.delete(this);
  },
});
