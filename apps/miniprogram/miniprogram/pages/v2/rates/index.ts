import type {
  SitterServiceRate,
  SitterServiceRateInput,
  SitterSummary,
} from "../../../utils/v2/types.js";

import { getErrorMessage } from "../../../utils/api.js";
import { saveServiceRates } from "../../../utils/v2/api.js";
import {
  applyServicesSaved,
  bindModalShell,
  createModalPageData,
  createModalPageRuntime,
  getScheduleSnapshot,
  navigateBackModal,
  subscribeScheduleStore,
} from "../../../utils/v2/modal-route.js";
import {
  formatYuan,
  getSitterMonogram,
  stepYuanText,
  validateServiceRateInput,
  yuanToFen,
} from "../../../utils/v2/schedule-helpers.js";
import { tapFeedback } from "../../../utils/wx-compat.js";

type IndexDataset = { index?: number | string };
type NewServiceFieldDataset = { field?: string };
type RatesPageData = ReturnType<typeof createModalPageData> & {
  addFormOpen: boolean;
  discardSheetOpen: boolean;
  isDirty: boolean;
  newDurationText: string;
  newRateYuanText: string;
  newServiceName: string;
  rateDrafts: ServiceRateDraft[];
  saving: boolean;
  sitter: null | SitterSummary;
  sitterAvatarError: boolean;
  sitterMonogram: string;
  sitterSubtitle: string;
};
type RatesPageInstance = {
  data: RatesPageData;
  setData: (patch: Partial<RatesPageData>) => void;
};
type RatesRuntime = {
  baselineSignature: string;
  shell: null | ReturnType<typeof bindModalShell>;
  unsubscribeStore: (() => void) | null;
};
type ServiceRateDraft = {
  durationMinutes: number;
  id?: string;
  isCustom: boolean;
  key: string;
  name: string;
  rateYuanText: string;
};
type StepDataset = { delta?: number | string; index?: number | string };

const UNSAVED_EXIT_MESSAGE = "当前有未保存的价目表修改，确定离开吗？";
const NEW_SERVICE_FIELD_KEYS: Record<
  string,
  "newDurationText" | "newRateYuanText" | "newServiceName"
> = {
  duration: "newDurationText",
  name: "newServiceName",
  rate: "newRateYuanText",
};
const EMPTY_NEW_SERVICE_FORM = {
  addFormOpen: false,
  newDurationText: "30",
  newRateYuanText: "98",
  newServiceName: "",
};

const runtime = createModalPageRuntime<RatesRuntime>(() => ({
  baselineSignature: "[]",
  shell: null,
  unsubscribeStore: null,
}));

const isValidIndex = (index: number, length: number): boolean =>
  Number.isInteger(index) && index >= 0 && index < length;

const toRateDrafts = (
  services: readonly SitterServiceRate[],
): ServiceRateDraft[] =>
  services.map((service, index) => ({
    durationMinutes: service.durationMinutes,
    id: service.id,
    isCustom: service.isCustom,
    key: service.id || `service_${String(index)}`,
    name: service.name,
    rateYuanText: formatYuan(service.rateFen),
  }));

const serializeRateDrafts = (drafts: readonly ServiceRateDraft[]): string =>
  JSON.stringify(
    drafts.map((item) => ({
      durationMinutes: item.durationMinutes,
      id: item.id ?? "",
      isCustom: item.isCustom,
      name: item.name,
      rateYuanText: item.rateYuanText,
    })),
  );

const buildSitterHeaderState = (
  sitter: null | SitterSummary,
  previousAvatar?: string,
) => {
  const name = sitter?.name.trim() ?? "";

  return {
    ...(sitter?.avatar !== previousAvatar ? { sitterAvatarError: false } : {}),
    sitter,
    sitterMonogram: getSitterMonogram(name),
    sitterSubtitle: name ? `${name} · 独立宠托师` : "独立宠托师",
  };
};

const showToast = (page: RatesPageInstance, message: string): void => {
  runtime.peek(page)?.shell?.showToast(message);
};

const setExitAlert = (page: RatesPageInstance, enabled: boolean): void => {
  runtime.peek(page)?.shell?.setExitAlert(enabled, UNSAVED_EXIT_MESSAGE);
};

const syncDirtyState = (
  page: RatesPageInstance,
  rateDrafts: readonly ServiceRateDraft[],
  addFormOpen: boolean,
  newServiceName: string,
): boolean => {
  const isDirty =
    serializeRateDrafts(rateDrafts) !== runtime.get(page).baselineSignature ||
    (addFormOpen && newServiceName.trim().length > 0);
  setExitAlert(page, isDirty);

  return isDirty;
};

const initRates = (page: RatesPageInstance): void => {
  const snapshot = getScheduleSnapshot();
  const rateDrafts = toRateDrafts(snapshot.services);
  runtime.get(page).baselineSignature = serializeRateDrafts(rateDrafts);
  setExitAlert(page, false);
  page.setData({
    ...EMPTY_NEW_SERVICE_FORM,
    ...buildSitterHeaderState(snapshot.sitter),
    discardSheetOpen: false,
    isDirty: false,
    loadError: "",
    loading: false,
    rateDrafts,
    saving: false,
    sitterAvatarError: false,
  });
};

const bootRates = (page: RatesPageInstance): void => {
  void runtime.get(page).shell?.runBoot("加载价目表失败，请重试", () => {
    initRates(page);
  });
};

const initialRatesData: RatesPageData = {
  ...createModalPageData(),
  ...EMPTY_NEW_SERVICE_FORM,
  discardSheetOpen: false,
  isDirty: false,
  rateDrafts: [],
  saving: false,
  sitter: null,
  sitterAvatarError: false,
  sitterMonogram: "宠",
  sitterSubtitle: "独立宠托师",
};

Page({
  data: initialRatesData,

  onAddCustomService() {
    const data = this.data;
    const name = data.newServiceName.trim();
    const rawDuration = Number(data.newDurationText.trim());
    const durationMinutes =
      Number.isFinite(rawDuration) && rawDuration > 0
        ? Math.round(rawDuration)
        : 0;
    const rateFen = yuanToFen(data.newRateYuanText);
    const validation = validateServiceRateInput({
      durationMinutes,
      name,
      rateFen,
    });

    if (!validation.valid) {
      showToast(this, validation.error);
      return;
    }

    if (data.rateDrafts.some((item) => item.name.trim() === name)) {
      showToast(this, "该服务名称已存在");
      return;
    }

    tapFeedback();
    const rateDrafts: ServiceRateDraft[] = [
      ...data.rateDrafts,
      {
        durationMinutes,
        isCustom: true,
        key: `custom_${String(Date.now())}_${String(data.rateDrafts.length)}`,
        name,
        rateYuanText: formatYuan(rateFen),
      },
    ];
    this.setData({
      ...EMPTY_NEW_SERVICE_FORM,
      isDirty: syncDirtyState(this, rateDrafts, false, ""),
      rateDrafts,
    });
  },

  onAvatarError() {
    this.setData({ sitterAvatarError: true });
  },

  onClose() {
    if (this.data.saving) {
      return;
    }

    tapFeedback();

    if (this.data.isDirty) {
      this.setData({ discardSheetOpen: true });
    } else {
      navigateBackModal(1);
    }
  },

  onConfirmDiscard(event: { type: string }) {
    this.setData({ discardSheetOpen: false });

    if (event.type === "confirm") {
      setExitAlert(this, false);
      this.setData({ isDirty: false });
      navigateBackModal(1);
    }
  },

  onDeleteCustomService(event: { currentTarget: { dataset: IndexDataset } }) {
    const data = this.data;
    const index = Number(event.currentTarget.dataset.index);

    if (
      !isValidIndex(index, data.rateDrafts.length) ||
      !data.rateDrafts[index]?.isCustom ||
      data.rateDrafts.length <= 1
    ) {
      return;
    }

    tapFeedback();
    const rateDrafts = data.rateDrafts.filter(
      (_, itemIndex) => itemIndex !== index,
    );
    this.setData({
      isDirty: syncDirtyState(
        this,
        rateDrafts,
        data.addFormOpen,
        data.newServiceName,
      ),
      rateDrafts,
    });
  },

  onLoad() {
    const pageRuntime = runtime.get(this);
    pageRuntime.shell?.unbind();
    pageRuntime.shell = bindModalShell(this);
    pageRuntime.unsubscribeStore?.();
    pageRuntime.unsubscribeStore = subscribeScheduleStore((snapshot) => {
      if (!this.data.loading) {
        this.setData(
          buildSitterHeaderState(snapshot.sitter, this.data.sitter?.avatar),
        );
      }
    });

    if (getScheduleSnapshot().loaded) {
      initRates(this);
    } else {
      bootRates(this);
    }
  },

  onNewServiceInput(event: {
    currentTarget: { dataset: NewServiceFieldDataset };
    detail: { value: string };
  }) {
    const data = this.data;
    const fieldKey =
      NEW_SERVICE_FIELD_KEYS[event.currentTarget.dataset.field ?? ""];

    if (!fieldKey) {
      return;
    }

    const value = event.detail.value;
    const nextServiceName =
      fieldKey === "newServiceName" ? value : data.newServiceName;
    this.setData({
      [fieldKey]: value,
      isDirty: syncDirtyState(
        this,
        data.rateDrafts,
        data.addFormOpen,
        nextServiceName,
      ),
    });
  },

  onRateInput(event: {
    currentTarget: { dataset: IndexDataset };
    detail: { value: string };
  }) {
    const data = this.data;
    const index = Number(event.currentTarget.dataset.index);

    if (!isValidIndex(index, data.rateDrafts.length)) {
      return;
    }

    const rateDrafts = data.rateDrafts.map((item, itemIndex) =>
      itemIndex === index
        ? { ...item, rateYuanText: event.detail.value }
        : item,
    );
    this.setData({
      isDirty: syncDirtyState(
        this,
        rateDrafts,
        data.addFormOpen,
        data.newServiceName,
      ),
      rateDrafts,
    });
  },

  onReady() {
    runtime.peek(this)?.shell?.sync();
  },

  onRetry() {
    tapFeedback();
    bootRates(this);
  },

  async onSave() {
    const data = this.data;

    if (
      data.saving ||
      data.rateDrafts.length === 0 ||
      data.loading ||
      data.loadError
    ) {
      return;
    }

    const payload: SitterServiceRateInput[] = [];

    for (const draft of data.rateDrafts) {
      const rateFen = yuanToFen(draft.rateYuanText);
      const validation = validateServiceRateInput({
        durationMinutes: draft.durationMinutes,
        name: draft.name,
        rateFen,
      });

      if (!validation.valid) {
        showToast(this, `${draft.name || "服务项目"}：${validation.error}`);
        return;
      }

      payload.push({
        durationMinutes: draft.durationMinutes,
        ...(draft.id ? { id: draft.id } : {}),
        isCustom: draft.isCustom,
        name: draft.name.trim(),
        rateFen,
      });
    }

    tapFeedback();
    this.setData({ saving: true });

    try {
      const result = await saveServiceRates(payload);

      if (runtime.peek(this)) {
        setExitAlert(this, false);
        this.setData({ isDirty: false, saving: false });
      }

      applyServicesSaved(result.services);

      if (runtime.peek(this)) {
        navigateBackModal(1);
      }
    } catch (error) {
      if (runtime.peek(this)) {
        this.setData({ saving: false });
        showToast(this, getErrorMessage(error, "保存价目表失败，请重试"));
      }
    }
  },

  onShow() {
    runtime.peek(this)?.shell?.onShow();
  },

  onStepRate(event: { currentTarget: { dataset: StepDataset } }) {
    const data = this.data;
    const index = Number(event.currentTarget.dataset.index);
    const delta = Number(event.currentTarget.dataset.delta);

    if (
      !isValidIndex(index, data.rateDrafts.length) ||
      !Number.isFinite(delta)
    ) {
      return;
    }

    tapFeedback();
    const rateDrafts = data.rateDrafts.map((item, itemIndex) =>
      itemIndex === index
        ? {
            ...item,
            rateYuanText: stepYuanText(item.rateYuanText, delta),
          }
        : item,
    );
    this.setData({
      isDirty: syncDirtyState(
        this,
        rateDrafts,
        data.addFormOpen,
        data.newServiceName,
      ),
      rateDrafts,
    });
  },

  onToastDismiss() {
    runtime.peek(this)?.shell?.dismissToast();
  },

  onToggleAddForm() {
    const data = this.data;
    tapFeedback();
    const addFormOpen = !data.addFormOpen;
    this.setData({
      addFormOpen,
      isDirty: syncDirtyState(
        this,
        data.rateDrafts,
        addFormOpen,
        data.newServiceName,
      ),
    });
  },

  onUnload() {
    const pageRuntime = runtime.peek(this);

    if (pageRuntime) {
      pageRuntime.shell?.unbind();
      pageRuntime.unsubscribeStore?.();
      runtime.delete(this);
    }
  },
});
