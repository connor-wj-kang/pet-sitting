import type { SitterVisit } from "../../../utils/v2/types.js";

import { getErrorMessage } from "../../../utils/api.js";
import {
  deleteScheduleVisit,
  fetchVisitAccess,
  updateScheduleVisit,
  uploadSchedulePhoto,
} from "../../../utils/v2/api.js";
import { formatCnDate } from "../../../utils/v2/calendar.js";
import {
  applyVisitDeleted,
  applyVisitUpdated,
  bindModalShell,
  createModalPageData,
  createModalPageRuntime,
  getScheduleSnapshot,
  getTripForVisit,
  getVisitById,
  navigateBackModal,
  navigateToModalPage,
  openLocationOrCopyAddress,
  safeDecodeParam,
  subscribeScheduleStore,
} from "../../../utils/v2/modal-route.js";
import {
  formatYuan,
  stepYuanText,
  yuanToFen,
} from "../../../utils/v2/schedule-helpers.js";
import {
  chooseCompressedImages,
  tapFeedback,
} from "../../../utils/wx-compat.js";

type ConfirmActionMode = "" | "delete" | "discard";
type IndexDataset = { index?: number | string };
type SavingAction = "" | "done" | "schedule";
type ScheduleFieldDataset = { field?: string };
type StepDataset = { delta?: number | string };
type VisitDetailPageData = ReturnType<typeof createModalPageData> & {
  accessCode: string;
  accessHint: string;
  accessLoading: boolean;
  accessRevealed: boolean;
  confirmLabel: string;
  confirmMessage: string;
  confirmMode: ConfirmActionMode;
  dateLabel: string;
  doneChecklistCount: number;
  editDate: string;
  editNote: string;
  editStartTime: string;
  isDone: boolean;
  rateDraftYuanText: string;
  rateEditorOpen: boolean;
  rateLabel: string;
  saving: boolean;
  savingAction: SavingAction;
  scheduleEditorOpen: boolean;
  tripSummary: string;
  uploadingPhotos: boolean;
  visit: null | SitterVisit;
};
type VisitDetailPageInstance = {
  data: VisitDetailPageData;
  setData: (patch: Partial<VisitDetailPageData>) => void;
};
type VisitDetailRuntime = {
  accessRequestId: number;
  nested: boolean;
  shell: null | ReturnType<typeof bindModalShell>;
  syncedVisitId: string;
  unsubscribeStore: (() => void) | null;
  visitId: string;
};

const EMPTY_CONFIRM_SHEET: {
  confirmLabel: string;
  confirmMessage: string;
  confirmMode: ConfirmActionMode;
} = {
  confirmLabel: "",
  confirmMessage: "",
  confirmMode: "",
};
const UNSAVED_EXIT_MESSAGE = "当前有未保存的上门信息修改，确定离开吗？";
const MAX_VISIT_PHOTOS = 6;
const INITIAL_ACCESS_STATE = {
  accessCode: "",
  accessLoading: false,
  accessRevealed: false,
};
const SCHEDULE_FIELD_KEYS: Record<
  string,
  "editDate" | "editNote" | "editStartTime"
> = {
  date: "editDate",
  note: "editNote",
  startTime: "editStartTime",
};

const runtime = createModalPageRuntime<VisitDetailRuntime>(() => ({
  accessRequestId: 0,
  nested: false,
  shell: null,
  syncedVisitId: "",
  unsubscribeStore: null,
  visitId: "",
}));

const nextAccessRequestId = (page: object): number => {
  const current = runtime.get(page);
  current.accessRequestId += 1;

  return current.accessRequestId;
};

const isValidIndex = (index: number, length: number): boolean =>
  Number.isInteger(index) && index >= 0 && index < length;

const showToast = (page: VisitDetailPageInstance, message: string): void => {
  runtime.peek(page)?.shell?.showToast(message);
};

const hasUnsavedChanges = (
  data: Pick<
    VisitDetailPageData,
    | "editDate"
    | "editNote"
    | "editStartTime"
    | "rateDraftYuanText"
    | "rateEditorOpen"
    | "scheduleEditorOpen"
    | "visit"
  >,
): boolean => {
  const visit = data.visit;

  if (!visit) {
    return false;
  }

  const isScheduleDirty =
    data.scheduleEditorOpen &&
    (data.editDate !== visit.date ||
      data.editStartTime !== visit.start ||
      data.editNote !== visit.note);
  const isRateDirty =
    data.rateEditorOpen &&
    visit.status !== "done" &&
    data.rateDraftYuanText !== formatYuan(visit.rateFen);

  return isScheduleDirty || isRateDirty;
};

const setExitAlert = (
  page: VisitDetailPageInstance,
  enabled: boolean,
): void => {
  runtime.peek(page)?.shell?.setExitAlert(enabled, UNSAVED_EXIT_MESSAGE);
};

const syncExitAlert = (page: VisitDetailPageInstance): void => {
  setExitAlert(page, hasUnsavedChanges(page.data));
};

const syncVisitDetail = (
  page: VisitDetailPageInstance,
  resetDrafts: boolean,
): void => {
  const pageRuntime = runtime.get(page);
  const visit = getVisitById(pageRuntime.visitId);

  if (!visit) {
    pageRuntime.syncedVisitId = "";
    nextAccessRequestId(page);
    setExitAlert(page, false);
    page.setData({
      ...EMPTY_CONFIRM_SHEET,
      ...INITIAL_ACCESS_STATE,
      accessHint: "",
      dateLabel: "",
      doneChecklistCount: 0,
      isDone: false,
      rateEditorOpen: false,
      rateLabel: "¥0",
      scheduleEditorOpen: false,
      tripSummary: "",
      visit: null,
    });
    return;
  }

  const linkedTrip = getTripForVisit(visit);
  const isSwitchingVisit =
    resetDrafts || pageRuntime.syncedVisitId !== visit.id;

  if (isSwitchingVisit) {
    pageRuntime.syncedVisitId = visit.id;
    nextAccessRequestId(page);
  }

  const yuanText = formatYuan(visit.rateFen);
  const isDone = visit.status === "done";
  const keepScheduleDraft = !isSwitchingVisit && page.data.scheduleEditorOpen;
  const keepRateDraft =
    !isSwitchingVisit && page.data.rateEditorOpen && !isDone;

  page.setData({
    ...(isSwitchingVisit
      ? {
          ...EMPTY_CONFIRM_SHEET,
          ...INITIAL_ACCESS_STATE,
          rateEditorOpen: false,
          scheduleEditorOpen: false,
        }
      : {}),
    ...(keepScheduleDraft
      ? {}
      : {
          editDate: visit.date,
          editNote: visit.note,
          editStartTime: visit.start,
        }),
    ...(keepRateDraft
      ? {}
      : {
          rateDraftYuanText: yuanText,
          ...(isDone ? { rateEditorOpen: false } : {}),
        }),
    accessHint:
      visit.accessHint ||
      (!isSwitchingVisit && page.data.accessRevealed && page.data.accessHint
        ? page.data.accessHint
        : "入户方式待补充"),
    dateLabel: formatCnDate(visit.date),
    doneChecklistCount: visit.checklist.filter((item) => item.done).length,
    isDone,
    rateLabel: `¥${yuanText}`,
    tripSummary: linkedTrip
      ? `共${String(linkedTrip.visitIds.length)}次 · 合计¥${formatYuan(linkedTrip.totalFen)}`
      : "",
    visit,
  });
  syncExitAlert(page);
};

const patchVisit = async (
  page: VisitDetailPageInstance,
  visitId: string,
  input: Parameters<typeof updateScheduleVisit>[1],
  toastMessage: string,
  extraPatch?: Partial<VisitDetailPageData>,
  action: SavingAction = "",
): Promise<void> => {
  page.setData({ saving: true, savingAction: action });

  try {
    const result = await updateScheduleVisit(visitId, input);

    if (runtime.peek(page)) {
      page.setData({ ...extraPatch, saving: false, savingAction: "" });
    }

    applyVisitUpdated({ trip: result.trip, visit: result.visit });

    if (runtime.peek(page)) {
      if (toastMessage) {
        showToast(page, toastMessage);
      }

      syncExitAlert(page);
    }
  } catch (error) {
    if (runtime.peek(page)) {
      page.setData({ saving: false, savingAction: "" });
      showToast(page, getErrorMessage(error, "更新上门记录失败"));
    }
  }
};

const toggleAccessCode = async (
  page: VisitDetailPageInstance,
  visitId: string,
): Promise<void> => {
  const data = page.data;

  if (data.accessLoading) {
    return;
  }

  if (data.accessRevealed) {
    nextAccessRequestId(page);
    page.setData({ accessCode: "", accessRevealed: false });
    return;
  }

  const requestId = nextAccessRequestId(page);
  page.setData({ accessLoading: true });

  try {
    const secret = await fetchVisitAccess(visitId);
    const currentRuntime = runtime.peek(page);

    if (currentRuntime && currentRuntime.accessRequestId === requestId) {
      page.setData({
        accessCode: secret.accessCode,
        accessHint: secret.accessHint || data.accessHint,
        accessLoading: false,
        accessRevealed: true,
      });
    }
  } catch (error) {
    const currentRuntime = runtime.peek(page);

    if (currentRuntime && currentRuntime.accessRequestId === requestId) {
      page.setData({ accessLoading: false });
      showToast(page, getErrorMessage(error, "读取门禁信息失败"));
    }
  }
};

const bootVisitDetail = (page: VisitDetailPageInstance): void => {
  void runtime.get(page).shell?.runBoot("加载上门详情失败，请重试", () => {
    syncVisitDetail(page, true);
  });
};

const initialVisitDetailData: VisitDetailPageData = {
  ...createModalPageData(),
  ...EMPTY_CONFIRM_SHEET,
  ...INITIAL_ACCESS_STATE,
  accessHint: "",
  dateLabel: "",
  doneChecklistCount: 0,
  editDate: "",
  editNote: "",
  editStartTime: "",
  isDone: false,
  rateDraftYuanText: "",
  rateEditorOpen: false,
  rateLabel: "¥0",
  saving: false,
  savingAction: "",
  scheduleEditorOpen: false,
  tripSummary: "",
  uploadingPhotos: false,
  visit: null,
};

Page({
  data: initialVisitDetailData,

  onAddPhotos() {
    const data = this.data;
    const visit = data.visit;

    if (!visit || data.uploadingPhotos || data.saving) {
      return;
    }

    const remainingSlots = MAX_VISIT_PHOTOS - visit.photoPaths.length;

    if (remainingSlots <= 0) {
      showToast(this, `最多上传 ${String(MAX_VISIT_PHOTOS)} 张打卡照片`);
      return;
    }

    tapFeedback();
    chooseCompressedImages({
      count: remainingSlots,
      onSelect: (paths) => {
        if (paths.length === 0) {
          return;
        }

        void (async () => {
          this.setData({ uploadingPhotos: true });

          try {
            const addedPaths: string[] = [];

            for (const filePath of paths) {
              addedPaths.push((await uploadSchedulePhoto(filePath)).path);
            }

            if (!runtime.peek(this)) {
              return;
            }

            this.setData({ uploadingPhotos: false });
            const basePaths = this.data.visit?.photoPaths ?? visit.photoPaths;
            await patchVisit(
              this,
              visit.id,
              {
                photoPaths: [...basePaths, ...addedPaths].slice(
                  0,
                  MAX_VISIT_PHOTOS,
                ),
              },
              `已添加 ${String(addedPaths.length)} 张现场照片`,
            );
          } catch (error) {
            if (runtime.peek(this)) {
              this.setData({ uploadingPhotos: false });
              showToast(this, getErrorMessage(error, "上传照片失败，请重试"));
            }
          }
        })();
      },
      onUnsupported: () => {
        showToast(this, "当前环境暂不支持选择照片");
      },
      sourceType: ["camera", "album"],
    });
  },

  onApplyRate() {
    const data = this.data;
    const visit = data.visit;

    if (!visit || data.saving || visit.status === "done") {
      return;
    }

    const rateFen = yuanToFen(data.rateDraftYuanText);

    if (rateFen < 100) {
      showToast(this, "单次价格需不低于 1 元");
      return;
    }

    tapFeedback();
    void patchVisit(
      this,
      visit.id,
      { rateFen },
      `已调整 ${visit.pet} 单价为 ¥${formatYuan(rateFen)}`,
      { rateEditorOpen: false },
    );
  },

  onClose() {
    if (this.data.saving || this.data.uploadingPhotos) {
      return;
    }

    tapFeedback();

    if (hasUnsavedChanges(this.data)) {
      this.setData({
        confirmLabel: "放弃修改",
        confirmMessage: "放弃未保存的时间、备注或改价修改？",
        confirmMode: "discard",
      });
    } else {
      setExitAlert(this, false);
      navigateBackModal(1);
    }
  },

  async onConfirm(event: { type: string }) {
    const data = this.data;
    const mode = data.confirmMode;
    const visit = data.visit;
    this.setData(EMPTY_CONFIRM_SHEET);

    if (event.type !== "confirm") {
      return;
    }

    if (mode === "discard") {
      tapFeedback();
      setExitAlert(this, false);
      this.setData({ rateEditorOpen: false, scheduleEditorOpen: false });
      navigateBackModal(1);
    } else if (
      mode === "delete" &&
      visit &&
      !data.saving &&
      !data.uploadingPhotos
    ) {
      const nested = runtime.get(this).nested;
      tapFeedback();
      this.setData({ saving: true });

      try {
        const result = await deleteScheduleVisit(visit.id);

        if (runtime.peek(this)) {
          setExitAlert(this, false);
          this.setData({
            rateEditorOpen: false,
            saving: false,
            scheduleEditorOpen: false,
          });
        }

        applyVisitDeleted({
          deletedVisitId: result.deletedVisitId || visit.id,
          nested,
          toastMessage: `已删除 ${visit.pet} 的上门安排`,
          trip: result.trip,
        });

        if (runtime.peek(this)) {
          navigateBackModal(1);
        }
      } catch (error) {
        if (runtime.peek(this)) {
          this.setData({ saving: false });
          showToast(this, getErrorMessage(error, "删除上门安排失败"));
        }
      }
    }
  },

  onLoad(options) {
    const pageRuntime = runtime.get(this);
    pageRuntime.visitId = safeDecodeParam(options.id);
    pageRuntime.nested = options.nested === "1";
    pageRuntime.syncedVisitId = "";
    pageRuntime.shell?.unbind();
    pageRuntime.shell = bindModalShell(this);
    pageRuntime.unsubscribeStore?.();
    pageRuntime.unsubscribeStore = subscribeScheduleStore(() => {
      if (!this.data.loading) {
        syncVisitDetail(this, false);
      }
    });

    if (getScheduleSnapshot().loaded) {
      syncVisitDetail(this, true);
    } else if (pageRuntime.visitId) {
      bootVisitDetail(this);
    }
  },

  onNavigateLocation() {
    const visit = this.data.visit;

    if (!visit) {
      return;
    }

    tapFeedback();
    openLocationOrCopyAddress({
      address: (visit.address || visit.area).trim(),
      emptyMessage: "该上门记录暂无地址",
      latitude: visit.latitude,
      longitude: visit.longitude,
      name: visit.area || visit.owner,
      onToast: (message) => {
        showToast(this, message);
      },
    });
  },

  onOpenReportShare() {
    const visit = this.data.visit;

    if (!visit) {
      return;
    }

    tapFeedback();
    navigateToModalPage(
      `/pages/v2/share/index?kind=report&id=${encodeURIComponent(visit.id)}&nested=1`,
      { nested: true },
    );
  },

  onPreviewPhoto(event: { currentTarget: { dataset: IndexDataset } }) {
    const visit = this.data.visit;
    const index = Number(event.currentTarget.dataset.index);

    if (!visit || !isValidIndex(index, visit.photoUrls.length)) {
      return;
    }

    const current = visit.photoUrls[index];

    if (current) {
      tapFeedback();
      void wx.previewImage({ current, urls: visit.photoUrls });
    }
  },

  onRateInput(event: { detail: { value: string } }) {
    this.setData({ rateDraftYuanText: event.detail.value });
    syncExitAlert(this);
  },

  onReady() {
    runtime.peek(this)?.shell?.sync();
  },

  onRemovePhoto(event: { currentTarget: { dataset: IndexDataset } }) {
    const data = this.data;
    const visit = data.visit;
    const index = Number(event.currentTarget.dataset.index);

    if (
      !visit ||
      data.saving ||
      !isValidIndex(index, visit.photoPaths.length)
    ) {
      return;
    }

    tapFeedback();
    void patchVisit(
      this,
      visit.id,
      {
        photoPaths: visit.photoPaths.filter(
          (_, photoIndex) => photoIndex !== index,
        ),
      },
      "已移除照片",
    );
  },

  onRequestDelete() {
    const data = this.data;
    const visit = data.visit;

    if (!visit || data.saving || data.uploadingPhotos) {
      return;
    }

    tapFeedback();
    this.setData({
      confirmLabel: "删除此次上门",
      confirmMessage: `确定删除「${visit.pet}」${formatCnDate(visit.date)} ${visit.start} 的上门安排？`,
      confirmMode: "delete",
    });
  },

  onRetry() {
    tapFeedback();
    bootVisitDetail(this);
  },

  onSaveSchedule() {
    const data = this.data;
    const visit = data.visit;

    if (!visit || data.saving) {
      return;
    }

    const date = data.editDate.trim();
    const start = data.editStartTime.trim();

    if (!date || !start) {
      showToast(this, "请选择上门日期与时间");
      return;
    }

    tapFeedback();
    void patchVisit(
      this,
      visit.id,
      { date, note: data.editNote.trim(), start },
      "已更新上门时间与备注",
      { scheduleEditorOpen: false },
      "schedule",
    );
  },

  onScheduleFieldChange(event: {
    currentTarget: { dataset: ScheduleFieldDataset };
    detail: { value: string };
  }) {
    const key = SCHEDULE_FIELD_KEYS[event.currentTarget.dataset.field ?? ""];

    if (key) {
      this.setData({ [key]: event.detail.value });
      syncExitAlert(this);
    }
  },

  onShow() {
    const pageRuntime = runtime.peek(this);
    pageRuntime?.shell?.onShow();

    if (!this.data.loading && getScheduleSnapshot().loaded) {
      syncVisitDetail(this, false);
    }
  },

  onStepRate(event: { currentTarget: { dataset: StepDataset } }) {
    const delta = Number(event.currentTarget.dataset.delta);

    if (!this.data.visit || !Number.isFinite(delta)) {
      return;
    }

    tapFeedback();
    this.setData({
      rateDraftYuanText: stepYuanText(this.data.rateDraftYuanText, delta),
    });
    syncExitAlert(this);
  },

  onToastDismiss() {
    runtime.peek(this)?.shell?.dismissToast();
  },

  onToggleAccessCode() {
    const visit = this.data.visit;

    if (!visit || this.data.accessLoading) {
      return;
    }

    tapFeedback();
    void toggleAccessCode(this, visit.id);
  },

  onToggleChecklistItem(event: { currentTarget: { dataset: IndexDataset } }) {
    const data = this.data;
    const visit = data.visit;
    const index = Number(event.currentTarget.dataset.index);

    if (!visit || data.saving || !isValidIndex(index, visit.checklist.length)) {
      return;
    }

    tapFeedback();
    void patchVisit(
      this,
      visit.id,
      {
        checklist: visit.checklist.map((item, itemIndex) =>
          itemIndex === index ? { ...item, done: !item.done } : item,
        ),
      },
      "",
    );
  },

  async onToggleDone() {
    const data = this.data;
    const visit = data.visit;

    if (!visit || data.saving || data.uploadingPhotos || data.loading) {
      return;
    }

    tapFeedback();
    const nextDone = visit.status !== "done";
    await patchVisit(
      this,
      visit.id,
      { status: nextDone ? "done" : "upcoming" },
      `${visit.pet}${nextDone ? " 已完成" : " 已重开"}`,
      undefined,
      "done",
    );
  },

  onTogglePaid() {
    const data = this.data;
    const visit = data.visit;

    if (!visit || data.saving) {
      return;
    }

    tapFeedback();
    void patchVisit(
      this,
      visit.id,
      { paid: !visit.paid },
      !visit.paid ? "已标记为已收款" : "已改回待收款",
    );
  },

  onToggleRateEditor() {
    const visit = this.data.visit;

    if (!visit || visit.status === "done") {
      return;
    }

    tapFeedback();
    this.setData({
      rateDraftYuanText: formatYuan(visit.rateFen),
      rateEditorOpen: !this.data.rateEditorOpen,
    });
    syncExitAlert(this);
  },

  onToggleScheduleEditor() {
    const visit = this.data.visit;

    if (!visit) {
      return;
    }

    tapFeedback();
    const nextOpen = !this.data.scheduleEditorOpen;
    this.setData({
      ...(nextOpen
        ? {
            editDate: visit.date,
            editNote: visit.note,
            editStartTime: visit.start,
          }
        : {}),
      scheduleEditorOpen: nextOpen,
    });
    syncExitAlert(this);
  },

  onUnload() {
    const pageRuntime = runtime.peek(this);

    if (pageRuntime) {
      pageRuntime.accessRequestId += 1;
      pageRuntime.shell?.unbind();
      pageRuntime.unsubscribeStore?.();
      runtime.delete(this);
    }
  },
});
