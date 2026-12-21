import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../../../miniprogram/utils/skyline.js";
import type { CanvasLike } from "../../../utils/moment-card.js";
import type {
  ReportCheckOption,
  ReportFieldErrors,
  ReportPetType,
  ReportReadiness,
} from "../../../utils/report-form.js";

import {
  createApiError,
  getErrorMessage,
  isRecord,
  mediaUrl,
  requestData,
  upload,
} from "../../../../miniprogram/utils/api.js";
import {
  formatPersonaLabel,
  renderVisitReportPoster,
  VISIT_CHECK_ITEM_PRESETS,
} from "../../../../miniprogram/utils/sitter-posters.js";
import {
  bindSkylineShell,
  createSkylineShellDefaults,
} from "../../../../miniprogram/utils/skyline.js";
import {
  chooseCompressedImages,
  getModalConfirmColor,
} from "../../../../miniprogram/utils/wx-compat.js";
import { tapFeedback } from "../../../utils/format.js";
import {
  buildCurrentTimeLabel,
  buildDefaultCheckOptions,
  buildReportReadiness,
  DURATION_OPTIONS,
  MAX_REPORT_PHOTOS,
  validateDoorPasswordSafe,
  validatePetName,
  validateReportForm,
} from "../../../utils/report-form.js";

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

type FocusedField =
  "" | "communityLabel" | "note" | "ownerLabel" | "petName" | "visitTimeLabel";

type ReportCreateCustom = {
  chooseLocationTag: () => void;
  choosePhotos: () => void;
  clearLocationTag: () => void;
  closePosterSheet: () => void;
  generatePoster: (report: CreatedReport) => Promise<void>;
  getCanvasNode: (selector: string) => Promise<CanvasLike | null>;
  goPublicReport: () => void;
  loadDefaults: () => Promise<void>;
  noop: () => void;
  onCommunityInput: (event: WechatMiniprogram.Input) => void;
  onFieldBlur: () => void;
  onFieldFocus: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { field?: string }
    >,
  ) => void;
  onNoteInput: (event: WechatMiniprogram.Input) => void;
  onOwnerLabelInput: (event: WechatMiniprogram.Input) => void;
  onPetNameInput: (event: WechatMiniprogram.Input) => void;
  onTimeLabelInput: (event: WechatMiniprogram.Input) => void;
  previewPhoto: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { index?: number | string }
    >,
  ) => void;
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
  syncFormState: (patch: Partial<ReportCreateData>) => void;
  toggleCheckItem: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { label?: string }
    >,
  ) => void;
};

type ReportCreateData = {
  checkError: boolean;
  checkOptions: ReportCheckOption[];
  communityLabel: string;
  createdReport: CreatedReport | null;
  durationMinutes: number;
  durationOptions: number[];
  focusedField: FocusedField;
  locationLabel: string;
  note: string;
  noteError: string;
  ownerLabel: string;
  ownerLabelError: string;
  petName: string;
  petNameError: string;
  petType: ReportPetType;
  photos: DraftPhoto[];
  posterLoading: boolean;
  posterTempPath: string;
  readiness: ReportReadiness;
  scrollIntoViewId: string;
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

const INITIAL_CHECK_OPTIONS = buildDefaultCheckOptions(
  VISIT_CHECK_ITEM_PRESETS,
);

const EMPTY_ERRORS: ReportFieldErrors = {
  checkError: false,
  noteError: "",
  ownerLabelError: "",
  petNameError: "",
};

const INITIAL_READINESS = buildReportReadiness({
  checkOptions: INITIAL_CHECK_OPTIONS,
  errors: EMPTY_ERRORS,
  note: "",
  petName: "",
  photoCount: 0,
  submitting: false,
  uploading: false,
});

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
    const remaining = MAX_REPORT_PHOTOS - this.data.photos.length;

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

        this.syncFormState({ uploading: true });
        void Promise.all(paths.map((filePath) => upload(filePath)))
          .then((uploaded) => {
            const next = this.data.photos
              .concat(
                uploaded.map((item) => ({
                  path: item.path,
                  url: mediaUrl(item.url),
                })),
              )
              .slice(0, MAX_REPORT_PHOTOS);
            this.syncFormState({ photos: next });
          })
          .catch((error: unknown) => {
            void wx.showToast({
              icon: "none",
              title: getErrorMessage(error, "图片上传失败"),
            });
          })
          .finally(() => {
            this.syncFormState({ uploading: false });
          });
      },
      onUnsupported: () => {
        void wx.showToast({ icon: "none", title: "当前环境不支持选择图片" });
      },
      sourceType: ["camera", "album"],
    });
  },

  clearLocationTag() {
    if (!this.data.locationLabel) {
      return;
    }

    tapFeedback();
    this.setData({ locationLabel: "" });
  },

  closePosterSheet() {
    this.setData({ showPosterSheet: false });
  },

  data: {
    checkError: false,
    checkOptions: INITIAL_CHECK_OPTIONS.map((item) => ({ ...item })),
    communityLabel: "",
    createdReport: null,
    durationMinutes: 30,
    durationOptions: DURATION_OPTIONS,
    focusedField: "",
    locationLabel: "",
    note: "",
    noteError: "",
    ownerLabel: "",
    ownerLabelError: "",
    petName: "",
    petNameError: "",
    petType: "CAT",
    photos: [],
    posterLoading: false,
    posterTempPath: "",
    readiness: INITIAL_READINESS,
    scrollIntoViewId: "",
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

  onFieldBlur() {
    if (this.data.focusedField) {
      this.setData({ focusedField: "" });
    }
  },

  onFieldFocus(event) {
    const field = event.currentTarget.dataset.field;

    if (
      field === "petName" ||
      field === "ownerLabel" ||
      field === "communityLabel" ||
      field === "visitTimeLabel" ||
      field === "note"
    ) {
      this.setData({ focusedField: field });
    }
  },

  onLoad() {
    skylineBindings.get(this)?.();
    skylineBindings.set(this, bindSkylineShell(this));
    void this.loadDefaults();
  },

  onNoteInput(event) {
    const note = event.detail.value;
    this.syncFormState({
      note,
      noteError: validateDoorPasswordSafe(note),
    });
  },

  onOwnerLabelInput(event) {
    const ownerLabel = event.detail.value;
    this.syncFormState({
      ownerLabel,
      ownerLabelError: validateDoorPasswordSafe(ownerLabel),
    });
  },

  onPetNameInput(event) {
    const petName = event.detail.value;
    const nextError = this.data.petNameError ? validatePetName(petName) : "";
    this.syncFormState({
      petName,
      petNameError: nextError,
    });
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

  previewPhoto(event) {
    const idx = Number(event.currentTarget.dataset.index);
    const current = this.data.photos[idx];

    if (!Number.isInteger(idx) || !current) {
      return;
    }

    tapFeedback();
    void wx.previewImage({
      current: current.url,
      urls: this.data.photos.map((item) => item.url),
    });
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

    if (!Number.isInteger(idx) || idx < 0 || idx >= this.data.photos.length) {
      return;
    }

    tapFeedback();
    const next = this.data.photos.slice();
    next.splice(idx, 1);
    this.syncFormState({ photos: next });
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

    const validation = validateReportForm({
      checkOptions: this.data.checkOptions,
      note: this.data.note,
      ownerLabel: this.data.ownerLabel,
      petName: this.data.petName,
    });

    if (validation.hasError) {
      this.syncFormState({
        checkError: validation.errors.checkError,
        noteError: validation.errors.noteError,
        ownerLabelError: validation.errors.ownerLabelError,
        petNameError: validation.errors.petNameError,
        scrollIntoViewId: "",
      });
      this.setData({ scrollIntoViewId: validation.firstErrorSectionId });
      void wx.showToast({
        icon: "none",
        title: validation.firstErrorMessage,
      });
      return;
    }

    const petName = this.data.petName.trim();
    const checkItems = this.data.checkOptions
      .filter((item) => item.selected)
      .map((item) => item.label);

    tapFeedback();
    this.syncFormState({
      checkError: false,
      noteError: "",
      ownerLabelError: "",
      petNameError: "",
      submitting: true,
    });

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
      this.syncFormState({ submitting: false });
    }
  },

  syncFormState(patch) {
    const checkOptions = patch.checkOptions ?? this.data.checkOptions;
    const note = patch.note ?? this.data.note;
    const petName = patch.petName ?? this.data.petName;
    const photos = patch.photos ?? this.data.photos;
    const submitting = patch.submitting ?? this.data.submitting;
    const uploading = patch.uploading ?? this.data.uploading;
    const errors: ReportFieldErrors = {
      checkError: patch.checkError ?? this.data.checkError,
      noteError: patch.noteError ?? this.data.noteError,
      ownerLabelError: patch.ownerLabelError ?? this.data.ownerLabelError,
      petNameError: patch.petNameError ?? this.data.petNameError,
    };

    const readiness = buildReportReadiness({
      checkOptions,
      errors,
      note,
      petName,
      photoCount: photos.length,
      submitting,
      uploading,
    });

    this.setData({
      ...patch,
      readiness,
    });
  },

  toggleCheckItem(event) {
    const label = event.currentTarget.dataset.label;

    if (!label) {
      return;
    }

    tapFeedback();
    const checkOptions = this.data.checkOptions.map((item) =>
      item.label === label ? { ...item, selected: !item.selected } : item,
    );
    const hasSelected = checkOptions.some((item) => item.selected);
    this.syncFormState({
      checkError: hasSelected ? false : this.data.checkError,
      checkOptions,
    });
  },
});
