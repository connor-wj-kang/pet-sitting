import type { CanvasLike } from "../../../utils/moment-card.js";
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
} from "../../../utils/api.js";
import { tapFeedback } from "../../../utils/format.js";
import {
  formatPersonaLabel,
  renderVisitReportPoster,
  VISIT_CHECK_ITEM_PRESETS,
} from "../../../utils/sitter-posters.js";
import {
  bindSkylineShell,
  createSkylineShellDefaults,
} from "../../../utils/skyline.js";
import {
  chooseCompressedImages,
  getModalConfirmColor,
} from "../../../utils/wx-compat.js";

type CheckOption = {
  label: string;
  selected: boolean;
};

type CreatedReport = {
  checkItems: string[];
  communityLabel: string;
  durationMinutes: number;
  id: string;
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

type DraftPhoto = {
  path: string;
  url: string;
};

type ReportCreateCustom = {
  chooseLocationTag: () => void;
  choosePhotos: () => void;
  closePosterSheet: () => void;
  generatePoster: (report: CreatedReport) => Promise<void>;
  getCanvasNode: (selector: string) => Promise<CanvasLike | null>;
  goPublicReport: () => void;
  loadDefaults: () => Promise<void>;
  noop: () => void;
  onCommunityInput: (event: WechatMiniprogram.Input) => void;
  onNoteInput: (event: WechatMiniprogram.Input) => void;
  onOwnerLabelInput: (event: WechatMiniprogram.Input) => void;
  onPetNameInput: (event: WechatMiniprogram.Input) => void;
  onTimeLabelInput: (event: WechatMiniprogram.Input) => void;
  previewPoster: () => void;
  removePhoto: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { index?: number | string }
    >,
  ) => void;
  savePosterToAlbum: () => void;
  selectDuration: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { value?: number | string }
    >,
  ) => void;
  selectPetType: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { value?: string }
    >,
  ) => void;
  submitReport: () => Promise<void>;
  toggleCheckItem: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { label?: string }
    >,
  ) => void;
};

type ReportCreateData = {
  checkOptions: CheckOption[];
  communityLabel: string;
  createdReport: CreatedReport | null;
  durationMinutes: number;
  durationOptions: number[];
  locationLabel: string;
  note: string;
  ownerLabel: string;
  petName: string;
  petType: "CAT" | "DOG" | "OTHER";
  photos: DraftPhoto[];
  posterLoading: boolean;
  posterTempPath: string;
  showPosterSheet: boolean;
  sitterName: string;
  sitterPersonaLabel: string;
  sitterVerified: boolean;
  skyline: SkylineShellState;
  submitting: boolean;
  uploading: boolean;
  visitTimeLabel: string;
};

const skylineBindings = new WeakMap<object, SkylineShellBinding>();

const DEFAULT_CHECKED = new Set([
  "关门反锁确认",
  "已换鲜水",
  "已添粮喂食",
  "已清理猫砂",
]);
const DURATION_OPTIONS = [20, 30, 45, 60];

const buildCurrentTimeLabel = (): string => {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");

  return `${hh}:${mm} 上门打卡`;
};

const parseCreatedReport = (value: unknown): CreatedReport => {
  if (!isRecord(value) || typeof value.id !== "string") {
    throw createApiError("报告生成结果格式不正确");
  }

  return {
    checkItems: Array.isArray(value.checkItems)
      ? value.checkItems.filter(
          (item): item is string => typeof item === "string",
        )
      : [],
    communityLabel:
      typeof value.communityLabel === "string" ? value.communityLabel : "",
    durationMinutes:
      typeof value.durationMinutes === "number" ? value.durationMinutes : 30,
    id: value.id,
    locationLabel:
      typeof value.locationLabel === "string" ? value.locationLabel : "",
    note: typeof value.note === "string" ? value.note : "",
    ownerLabel: typeof value.ownerLabel === "string" ? value.ownerLabel : "",
    petName: typeof value.petName === "string" ? value.petName : "毛孩子",
    petType: typeof value.petType === "string" ? value.petType : "CAT",
    photoUrls: Array.isArray(value.photoUrls)
      ? value.photoUrls
          .filter((item): item is string => typeof item === "string")
          .map(mediaUrl)
      : [],
    shareCode: typeof value.shareCode === "string" ? value.shareCode : "",
    visitDate: typeof value.visitDate === "string" ? value.visitDate : "",
    visitTimeLabel:
      typeof value.visitTimeLabel === "string" ? value.visitTimeLabel : "",
  };
};

const parseCardDefaults = (
  value: unknown,
): {
  name: string;
  personaLabel: string;
  serviceCommunity: string;
  verified: boolean;
} => {
  if (!isRecord(value)) {
    return {
      name: "邻里宠护师",
      personaLabel: "同小区邻居",
      serviceCommunity: "",
      verified: false,
    };
  }

  return {
    name: typeof value.name === "string" ? value.name : "邻里宠护师",
    personaLabel:
      typeof value.personaLabel === "string"
        ? value.personaLabel
        : formatPersonaLabel(
            typeof value.persona === "string" ? value.persona : "NEIGHBOR",
          ),
    serviceCommunity:
      typeof value.serviceCommunity === "string" ? value.serviceCommunity : "",
    verified: Boolean(value.verified),
  };
};

const isCanvasLike = (value: unknown): value is CanvasLike =>
  isRecord(value) &&
  typeof value.getContext === "function" &&
  typeof value.createImage === "function";

Page<ReportCreateData, ReportCreateCustom>({
  chooseLocationTag() {
    tapFeedback();
    wx.chooseLocation({
      fail: (error) => {
        if ((error.errMsg || "").includes("cancel")) {
          return;
        }

        void wx.showToast({
          icon: "none",
          title: "未获取定位，也可以手动填写小区名",
        });
      },
      success: (res) => {
        const label = (res.name || res.address || "").trim();

        if (!label) {
          return;
        }

        this.setData({
          communityLabel: this.data.communityLabel || label,
          locationLabel: label,
        });
      },
    });
  },

  choosePhotos() {
    const remaining = 4 - this.data.photos.length;

    if (remaining <= 0 || this.data.uploading) {
      return;
    }

    tapFeedback();
    chooseCompressedImages({
      count: remaining,
      onSelect: (paths) => {
        if (paths.length === 0) {
          return;
        }

        this.setData({ uploading: true });
        void Promise.all(paths.map((filePath) => upload(filePath)))
          .then((uploaded) => {
            const next = this.data.photos.concat(
              uploaded.map((item) => ({
                path: item.path,
                url: mediaUrl(item.url),
              })),
            );
            this.setData({ photos: next.slice(0, 4) });
          })
          .catch((error: unknown) => {
            void wx.showToast({
              icon: "none",
              title: getErrorMessage(error, "图片上传失败"),
            });
          })
          .finally(() => {
            this.setData({ uploading: false });
          });
      },
      onUnsupported: () => {
        void wx.showToast({ icon: "none", title: "当前环境不支持选择图片" });
      },
      sourceType: ["camera", "album"],
    });
  },

  closePosterSheet() {
    this.setData({ showPosterSheet: false });
  },

  data: {
    checkOptions: VISIT_CHECK_ITEM_PRESETS.map((label) => ({
      label,
      selected: DEFAULT_CHECKED.has(label),
    })),
    communityLabel: "",
    createdReport: null,
    durationMinutes: 30,
    durationOptions: DURATION_OPTIONS,
    locationLabel: "",
    note: "",
    ownerLabel: "",
    petName: "",
    petType: "CAT",
    photos: [],
    posterLoading: false,
    posterTempPath: "",
    showPosterSheet: false,
    sitterName: "邻里宠护师",
    sitterPersonaLabel: "同小区邻居",
    sitterVerified: false,
    skyline: createSkylineShellDefaults(),
    submitting: false,
    uploading: false,
    visitTimeLabel: buildCurrentTimeLabel(),
  },

  async generatePoster(report) {
    this.setData({ posterLoading: true, posterTempPath: "" });

    try {
      const canvas = await this.getCanvasNode("#reportPosterCanvas");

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
        sitterName: this.data.sitterName,
        sitterPersonaLabel: this.data.sitterPersonaLabel,
        sitterVerified: this.data.sitterVerified,
        visitDate: report.visitDate,
        visitTimeLabel: report.visitTimeLabel,
      });
      this.setData({ posterLoading: false, posterTempPath: filePath });
    } catch {
      this.setData({ posterLoading: false });
      void wx.showToast({
        icon: "none",
        title: "海报生成失败，可直接转发卡片",
      });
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

  goPublicReport() {
    const code = this.data.createdReport?.shareCode || "";

    if (!code) {
      return;
    }

    tapFeedback();
    void wx.navigateTo({
      url: `/pages/report/index?code=${encodeURIComponent(code)}`,
    });
  },

  async loadDefaults() {
    try {
      const defaults = await requestData("/v1/sitter/card", parseCardDefaults);
      this.setData({
        communityLabel: this.data.communityLabel || defaults.serviceCommunity,
        sitterName: defaults.name,
        sitterPersonaLabel: defaults.personaLabel,
        sitterVerified: defaults.verified,
      });
    } catch {
      // WHY: Standalone report form still works with sensible defaults even if profile prefill fails.
    }
  },

  noop() {},

  onCommunityInput(event) {
    this.setData({ communityLabel: event.detail.value });
  },

  onLoad() {
    skylineBindings.get(this)?.();
    skylineBindings.set(this, bindSkylineShell(this));
    void this.loadDefaults();
  },

  onNoteInput(event) {
    this.setData({ note: event.detail.value });
  },

  onOwnerLabelInput(event) {
    this.setData({ ownerLabel: event.detail.value });
  },

  onPetNameInput(event) {
    this.setData({ petName: event.detail.value });
  },

  onShareAppMessage() {
    const report = this.data.createdReport;

    if (report?.shareCode) {
      return {
        imageUrl: report.photoUrls[0] || this.data.posterTempPath || "",
        path: `/pages/report/index?code=${encodeURIComponent(report.shareCode)}`,
        title: `${report.petName} 的上门照护报告已送达（已完成 ${String(report.checkItems.length)} 项打卡）`,
      };
    }

    return {
      path: "/pages/student/workbench/index",
      title: "喂宠到家 · 免费上门照护报告卡工具",
    };
  },

  onTimeLabelInput(event) {
    this.setData({ visitTimeLabel: event.detail.value });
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

  removePhoto(event) {
    const idx = Number(event.currentTarget.dataset.index);

    if (!Number.isInteger(idx) || idx < 0) {
      return;
    }

    tapFeedback();
    const next = this.data.photos.slice();
    next.splice(idx, 1);
    this.setData({ photos: next });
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
            content:
              "请在设置中开启「保存到相册」权限，即可保存精装上门报告图。",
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
        void wx.showToast({ icon: "success", title: "精装长图已存相册" });
      },
    });
  },

  selectDuration(event) {
    const value = Number(event.currentTarget.dataset.value);

    if (DURATION_OPTIONS.includes(value)) {
      tapFeedback();
      this.setData({ durationMinutes: value });
    }
  },

  selectPetType(event) {
    const value = event.currentTarget.dataset.value;

    if (value === "CAT" || value === "DOG" || value === "OTHER") {
      tapFeedback();
      this.setData({ petType: value });
    }
  },

  async submitReport() {
    if (this.data.submitting || this.data.uploading) {
      return;
    }

    const petName = this.data.petName.trim();

    if (!petName) {
      void wx.showToast({ icon: "none", title: "请填写毛孩子名字" });
      return;
    }

    const checkItems = this.data.checkOptions
      .filter((item) => item.selected)
      .map((item) => item.label);

    if (checkItems.length === 0) {
      void wx.showToast({ icon: "none", title: "请至少勾选一项照护打卡" });
      return;
    }

    tapFeedback();
    this.setData({ submitting: true });

    try {
      const created = await requestData(
        "/v1/sitter/reports",
        parseCreatedReport,
        {
          data: {
            checkItems,
            communityLabel: this.data.communityLabel.trim(),
            durationMinutes: this.data.durationMinutes,
            locationLabel: this.data.locationLabel.trim(),
            note: this.data.note.trim(),
            ownerLabel: this.data.ownerLabel.trim(),
            petName,
            petType: this.data.petType,
            photos: this.data.photos.map((item) => item.path),
            publicVisible: true,
            visitTimeLabel: this.data.visitTimeLabel.trim(),
          },
          method: "POST",
        },
      );
      this.setData({
        createdReport: created,
        showPosterSheet: true,
      });
      void this.generatePoster(created);
    } catch (error) {
      void wx.showToast({
        icon: "none",
        title: getErrorMessage(error, "生成报告失败"),
      });
    } finally {
      this.setData({ submitting: false });
    }
  },

  toggleCheckItem(event) {
    const label = event.currentTarget.dataset.label;

    if (!label) {
      return;
    }

    tapFeedback();
    this.setData({
      checkOptions: this.data.checkOptions.map((item) =>
        item.label === label ? { ...item, selected: !item.selected } : item,
      ),
    });
  },
});
