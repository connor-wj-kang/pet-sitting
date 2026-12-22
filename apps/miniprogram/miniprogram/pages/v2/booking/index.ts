import type { V2ScheduleSnapshot } from "../../../utils/v2/modal-route.js";
import type {
  BookingFrequency,
  PetSpecies,
  SitterClient,
  SitterServiceRate,
  TwoWeekGridCell,
  VisitWindowId,
} from "../../../utils/v2/types.js";

import { getErrorMessage } from "../../../utils/api.js";
import { createVisitBatch } from "../../../utils/v2/api.js";
import {
  addDays,
  buildTwoWeekGrid,
  detectWindowConflict,
  expandRecurringDates,
  formatCnDate,
  formatDateSpan,
  getTodayIso,
  getWindowForTime,
  startOfWeek,
  VISIT_WINDOWS,
  WEEKDAYS,
} from "../../../utils/v2/calendar.js";
import {
  applyBookingCreated,
  bindModalShell,
  consumePendingBookingClientId,
  createModalPageData,
  createModalPageRuntime,
  getScheduleSnapshot,
  navigateBackModal,
  navigateToModalPage,
  safeDecodeParam,
  subscribeScheduleStore,
} from "../../../utils/v2/modal-route.js";
import {
  formatYuan,
  stepYuanText,
  validateVisitBatchInput,
  yuanToFen,
} from "../../../utils/v2/schedule-helpers.js";
import { tapFeedback } from "../../../utils/wx-compat.js";

type BookingDerivedData = {
  autofillSummary: string;
  calendarCells: TwoWeekGridCell[];
  calendarRangeLabel: string;
  conflictWarning: string;
  dateCountSummary: string;
  hasSelectedClient: boolean;
  moreOptionsSummary: string;
  petOptions: PetCheckOption[];
  recentClients: RecentClientChip[];
  recurringWeekdayOptions: RecurringWeekdayOption[];
  searchMatches: ClientSearchOption[];
  serviceChips: ServiceRateChip[];
  serviceHint: string;
  submitDisabled: boolean;
  submitLabel: string;
  windowChips: VisitWindowChip[];
};

type BookingDraftState = {
  calendarStartDate: string;
  clientId: string;
  discardSheetOpen: boolean;
  exactTime: string;
  frequency: BookingFrequency;
  isDirty: boolean;
  isRateOverridden: boolean;
  moreOptionsOpen: boolean;
  note: string;
  paid: boolean;
  rateYuanText: string;
  recurringDays: number[];
  recurringWeeks: number;
  searchQuery: string;
  selectedDates: string[];
  selectedPetIds: string[];
  selectedWindows: VisitWindowId[];
  serviceName: string;
  submitting: boolean;
};

type BookingPageData = BookingDerivedData &
  BookingDraftState &
  ReturnType<typeof createModalPageData> & {
    weekdayHeaders: string[];
  };

type BookingPageInstance = {
  data: BookingPageData;
  setData: (patch: Partial<BookingPageData>) => void;
};

type BookingRuntime = {
  baseDate: string;
  defaultRateFen: number;
  nested: boolean;
  prefillClientId: string;
  prefillDate: string;
  shell: null | ReturnType<typeof bindModalShell>;
  unsubscribe: (() => void) | null;
};

type ClientSearchOption = {
  compound: string;
  id: string;
  owner: string;
  petsLabel: string;
};

type PetCheckOption = {
  checked: boolean;
  id: string;
  name: string;
  speciesLabel: string;
};

type RecentClientChip = {
  id: string;
  owner: string;
  petsLabel: string;
  photoUrl: string;
  selected: boolean;
  species: PetSpecies;
};

type RecurringWeekdayOption = {
  dow: number;
  label: string;
  selected: boolean;
};

type ServiceRateChip = {
  name: string;
  rateLabel: string;
  selected: boolean;
};

type VisitWindowChip = {
  hoursLabel: string;
  id: VisitWindowId;
  label: string;
  selected: boolean;
};

const EXIT_ALERT_MESSAGE = "放弃当前未保存的排单草稿？";
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_RATE_FEN = 6800;

const isVisitWindowId = (value: string): value is VisitWindowId =>
  value === "morning" ||
  value === "midday" ||
  value === "afternoon" ||
  value === "evening";

const toggleSelection = <T>(
  items: readonly T[],
  value: T,
  minCount = 0,
): T[] =>
  items.includes(value)
    ? items.length > minCount
      ? items.filter((item) => item !== value)
      : [...items]
    : [...items, value];

const bookingRuntimes = createModalPageRuntime<BookingRuntime>(() => ({
  baseDate: "",
  defaultRateFen: DEFAULT_RATE_FEN,
  nested: false,
  prefillClientId: "",
  prefillDate: "",
  shell: null,
  unsubscribe: null,
}));

const createBookingDraft = (
  baseDate = "",
  client: null | SitterClient = null,
  serviceName = "上门喂猫",
  defaultRateFen = DEFAULT_RATE_FEN,
): BookingDraftState => ({
  calendarStartDate: baseDate ? startOfWeek(baseDate) : "",
  clientId: client ? client.id : "",
  discardSheetOpen: false,
  exactTime: "",
  frequency: "once",
  isDirty: false,
  isRateOverridden: false,
  moreOptionsOpen: false,
  note: "",
  paid: false,
  rateYuanText: formatYuan(defaultRateFen),
  recurringDays: [1, 3, 5],
  recurringWeeks: 2,
  searchQuery: "",
  selectedDates: baseDate ? [baseDate] : [],
  selectedPetIds: client ? client.pets.map((pet) => pet.id) : [],
  selectedWindows: ["morning"],
  serviceName,
  submitting: false,
});

const setExitGuard = (page: BookingPageInstance, enabled: boolean): void => {
  bookingRuntimes.peek(page)?.shell?.setExitAlert(enabled, EXIT_ALERT_MESSAGE);
};

const showToast = (page: BookingPageInstance, message: string): void => {
  bookingRuntimes.peek(page)?.shell?.showToast(message);
};

const findClient = (
  clients: readonly SitterClient[],
  clientId: string,
): null | SitterClient =>
  clientId ? (clients.find((client) => client.id === clientId) ?? null) : null;

const resolveDefaultService = (
  client: null | SitterClient,
  services: readonly SitterServiceRate[],
): string =>
  client?.lastService ||
  (client?.pets[0]?.species === "dog"
    ? "上门遛狗"
    : (services[0]?.name ?? "上门喂猫"));

const resolveServiceRateFen = (
  client: null | SitterClient,
  serviceName: string,
  services: readonly SitterServiceRate[],
): number => {
  const clientRateFen =
    client && client.defaultRateFen > 0 ? client.defaultRateFen : 0;

  return (
    (client?.lastService === serviceName ? clientRateFen : 0) ||
    services.find((service) => service.name === serviceName)?.rateFen ||
    clientRateFen ||
    services[0]?.rateFen ||
    DEFAULT_RATE_FEN
  );
};

const resolveEffectiveDates = (
  data: Pick<
    BookingPageData,
    "frequency" | "recurringDays" | "recurringWeeks" | "selectedDates"
  >,
  baseDate: string,
  todayIso: string,
): string[] => {
  if (data.frequency !== "recurring") {
    return data.selectedDates.slice().sort();
  }

  return expandRecurringDates(
    baseDate >= todayIso ? baseDate : todayIso,
    data.recurringDays,
    data.recurringWeeks,
  );
};

const resolveEffectiveSlots = (
  data: Pick<BookingPageData, "exactTime" | "selectedWindows">,
): Array<{ start: string }> =>
  data.exactTime
    ? [{ start: data.exactTime }]
    : VISIT_WINDOWS.filter((windowOption) =>
        data.selectedWindows.includes(windowOption.id),
      ).map((windowOption) => ({
        start: windowOption.defaultStart,
      }));

const buildDerived = (
  data: BookingPageData,
  baseDate: string,
  snapshot: V2ScheduleSnapshot,
  todayIso: string,
): BookingDerivedData => {
  const allClients = snapshot.clients;
  const selectedClient = findClient(allClients, data.clientId);
  const activePetIds = selectedClient
    ? data.selectedPetIds.filter((petId) =>
        selectedClient.pets.some((pet) => pet.id === petId),
      )
    : [];
  const normalizedQuery = data.searchQuery.trim().toLowerCase();
  const effectiveDates = resolveEffectiveDates(data, baseDate, todayIso);
  const effectiveSlots = resolveEffectiveSlots(data);
  const calendarStartDate = data.calendarStartDate || startOfWeek(todayIso);
  const exactWindowId = data.exactTime
    ? getWindowForTime(data.exactTime).id
    : null;
  const rateFen = yuanToFen(data.rateYuanText);
  const visitCount = effectiveDates.length * effectiveSlots.length;
  const submitDisabled =
    data.submitting ||
    !selectedClient ||
    activePetIds.length === 0 ||
    visitCount === 0;
  const submitLabel = data.submitting
    ? "保存中..."
    : !selectedClient
      ? "请先选择客户"
      : activePetIds.length === 0 || visitCount === 0
        ? "请选择宠物与日期"
        : `保存 ${String(visitCount)} 次上门 · ¥${formatYuan(visitCount * rateFen)}`;
  const topClients = allClients.slice(0, 6);
  const recentClients =
    selectedClient &&
    !topClients.some((client) => client.id === selectedClient.id)
      ? [selectedClient, ...allClients.slice(0, 5)]
      : topClients;

  return {
    autofillSummary: selectedClient
      ? [
          `${selectedClient.compound} ${selectedClient.unit}`.trim(),
          selectedClient.accessHint,
          `${String(selectedClient.defaultChecklist.length)}项护理`,
          `¥${formatYuan(selectedClient.defaultRateFen)}`,
        ]
          .filter(Boolean)
          .join(" · ")
      : "",
    calendarCells: buildTwoWeekGrid(
      calendarStartDate,
      data.selectedDates,
      todayIso,
    ),
    calendarRangeLabel: `${formatCnDate(calendarStartDate)} – ${formatCnDate(addDays(calendarStartDate, 13))}`,
    conflictWarning:
      detectWindowConflict(
        snapshot.visits,
        effectiveDates,
        effectiveSlots,
        selectedClient?.compound,
      )?.message ?? "",
    dateCountSummary:
      effectiveDates.length > 0
        ? `${String(effectiveDates.length)}天 · ${formatDateSpan(effectiveDates)}`
        : "请选择日期",
    hasSelectedClient: selectedClient !== null,
    moreOptionsSummary: `${data.paid ? "已收款" : "待收款"} · ¥${formatYuan(rateFen)}/次${data.note.trim() ? " · 备注" : ""}`,
    petOptions: selectedClient
      ? selectedClient.pets.map((pet) => ({
          checked: activePetIds.includes(pet.id),
          id: pet.id,
          name: pet.name,
          speciesLabel: pet.species === "cat" ? "猫" : "狗",
        }))
      : [],
    recentClients: recentClients.map((client) => ({
      id: client.id,
      owner: client.owner,
      petsLabel: `${client.pets[0]?.name ?? ""}${client.pets.length > 1 ? ` +${String(client.pets.length - 1)}` : ""}`,
      photoUrl: client.photoUrl,
      selected: client.id === data.clientId,
      species: client.pets[0]?.species ?? "cat",
    })),
    recurringWeekdayOptions: WEEKDAYS.map((weekday) => ({
      dow: weekday.dow,
      label: weekday.fullLabel,
      selected: data.recurringDays.includes(weekday.dow),
    })),
    searchMatches: normalizedQuery
      ? allClients
          .filter((client) =>
            `${client.owner} ${client.compound} ${client.unit} ${client.pets.map((pet) => pet.name).join(" ")}`
              .toLowerCase()
              .includes(normalizedQuery),
          )
          .slice(0, 5)
          .map((client) => ({
            compound: client.compound,
            id: client.id,
            owner: client.owner,
            petsLabel: client.pets.map((pet) => pet.name).join(" & "),
          }))
      : [],
    serviceChips: snapshot.services.map((service) => ({
      name: service.name,
      rateLabel: `¥${formatYuan(
        selectedClient &&
          selectedClient.lastService === service.name &&
          selectedClient.defaultRateFen > 0
          ? selectedClient.defaultRateFen
          : service.rateFen,
      )}`,
      selected: service.name === data.serviceName,
    })),
    serviceHint: selectedClient
      ? `已默认${selectedClient.owner}上次服务`
      : "点击选择服务",
    submitDisabled,
    submitLabel,
    windowChips: VISIT_WINDOWS.map((windowOption) => ({
      hoursLabel: windowOption.hoursLabel,
      id: windowOption.id,
      label: windowOption.label,
      selected: exactWindowId
        ? exactWindowId === windowOption.id
        : data.selectedWindows.includes(windowOption.id),
    })),
  };
};

const applyPatch = (
  page: BookingPageInstance,
  patch: Partial<BookingPageData>,
  syncAlert = true,
): void => {
  const runtime = bookingRuntimes.get(page);
  const nextData: BookingPageData = { ...page.data, ...patch };
  const derived = buildDerived(
    nextData,
    runtime.baseDate,
    getScheduleSnapshot(),
    getTodayIso(),
  );

  if (syncAlert) {
    setExitGuard(page, nextData.isDirty);
  }

  page.setData({ ...patch, ...derived });
};

const syncDerived = (page: BookingPageInstance): void => {
  const runtime = bookingRuntimes.get(page);
  page.setData(
    buildDerived(
      page.data,
      runtime.baseDate,
      getScheduleSnapshot(),
      getTodayIso(),
    ),
  );
};

const markDraftChanged = (
  page: BookingPageInstance,
  patch: Partial<BookingPageData>,
): void => {
  applyPatch(page, { ...patch, isDirty: true });
};

const selectClient = (
  page: BookingPageInstance,
  client: SitterClient,
): void => {
  const runtime = bookingRuntimes.get(page);
  const snapshot = getScheduleSnapshot();
  const serviceName = resolveDefaultService(client, snapshot.services);
  const defaultRateFen = resolveServiceRateFen(
    client,
    serviceName,
    snapshot.services,
  );
  runtime.defaultRateFen = defaultRateFen;
  markDraftChanged(page, {
    clientId: client.id,
    ...(!page.data.isRateOverridden
      ? { rateYuanText: formatYuan(defaultRateFen) }
      : {}),
    searchQuery: "",
    selectedPetIds: client.pets.map((pet) => pet.id),
    serviceName,
  });
};

const initDraft = (page: BookingPageInstance): void => {
  const runtime = bookingRuntimes.get(page);
  const snapshot = getScheduleSnapshot();
  const todayIso = getTodayIso();
  const baseDate = runtime.prefillDate || todayIso;
  const client = findClient(snapshot.clients, runtime.prefillClientId);
  const serviceName = resolveDefaultService(client, snapshot.services);
  const defaultRateFen = resolveServiceRateFen(
    client,
    serviceName,
    snapshot.services,
  );
  runtime.baseDate = baseDate;
  runtime.defaultRateFen = defaultRateFen;

  applyPatch(page, {
    ...createBookingDraft(baseDate, client, serviceName, defaultRateFen),
    loadError: "",
    loading: false,
  });
};

const boot = (page: BookingPageInstance): void => {
  void bookingRuntimes
    .peek(page)
    ?.shell?.runBoot("加载排单数据失败，请重试", () => {
      initDraft(page);
    });
};

const openClientAdd = (prefillOwner = ""): void => {
  const queryParams = ["nested=1", "pick=1"];

  if (prefillOwner) {
    queryParams.push(`owner=${encodeURIComponent(prefillOwner)}`);
  }

  navigateToModalPage(`/pages/v2/client-edit/index?${queryParams.join("&")}`, {
    nested: true,
  });
};

const openIntakeShare = (): void => {
  navigateToModalPage("/pages/v2/share/index?kind=intake&nested=1", {
    nested: true,
  });
};

const initialBookingData: BookingPageData = {
  ...createModalPageData(),
  ...createBookingDraft(),
  autofillSummary: "",
  calendarCells: [],
  calendarRangeLabel: "",
  conflictWarning: "",
  dateCountSummary: "1天",
  hasSelectedClient: false,
  moreOptionsSummary: "待收款 · ¥68/次",
  petOptions: [],
  recentClients: [],
  recurringWeekdayOptions: [],
  searchMatches: [],
  serviceChips: [],
  serviceHint: "点击选择服务",
  submitDisabled: true,
  submitLabel: "请先选择客户",
  weekdayHeaders: WEEKDAYS.map((weekday) => weekday.shortLabel),
  windowChips: [],
};

Page({
  data: initialBookingData,

  onApplyHolidayRate() {
    const runtime = bookingRuntimes.get(this);
    tapFeedback();
    markDraftChanged(this, {
      isRateOverridden: true,
      rateYuanText: formatYuan(
        Math.max(100, Math.round((runtime.defaultRateFen * 1.2) / 100) * 100),
      ),
    });
  },

  onClearExactTime() {
    tapFeedback();
    markDraftChanged(this, { exactTime: "" });
  },

  onClearSearch() {
    applyPatch(this, { searchQuery: "" }, false);
  },

  onClose() {
    const data = this.data;

    if (data.submitting) {
      return;
    }

    tapFeedback();

    if (data.isDirty) {
      this.setData({ discardSheetOpen: true });
    } else {
      navigateBackModal(1);
    }
  },

  onDiscard(event: { type: string }) {
    if (event.type === "confirm") {
      setExitGuard(this, false);
      this.setData({ discardSheetOpen: false, isDirty: false });
      navigateBackModal(1);
    } else {
      this.setData({ discardSheetOpen: false });
    }
  },

  onEmptyQuickAdd() {
    openClientAdd();
  },

  onEmptyShareIntake() {
    openIntakeShare();
  },

  onExactTimeChange(event: { detail: { value: string } }) {
    const value = event.detail.value;

    if (value) {
      tapFeedback();
      markDraftChanged(this, { exactTime: value });
    }
  },

  onLoad(options) {
    const runtime = bookingRuntimes.get(this);
    const rawDate = safeDecodeParam(options.date);
    runtime.prefillDate = ISO_DATE_PATTERN.test(rawDate) ? rawDate : "";
    runtime.prefillClientId = safeDecodeParam(options.clientId);
    runtime.nested = options.nested === "1";
    consumePendingBookingClientId();
    runtime.shell?.unbind();
    runtime.shell = bindModalShell(this);
    runtime.unsubscribe?.();
    runtime.unsubscribe = subscribeScheduleStore(() => {
      if (!this.data.loading && !this.data.loadError) {
        syncDerived(this);
      }
    });

    if (getScheduleSnapshot().loaded) {
      initDraft(this);
    } else {
      boot(this);
    }
  },

  onNoteInput(event: { detail: { value: string } }) {
    markDraftChanged(this, { note: event.detail.value });
  },

  onQuickAddClient() {
    tapFeedback();
    openClientAdd();
  },

  onQuickAddFromSearch() {
    tapFeedback();
    openClientAdd(this.data.searchQuery.trim());
  },

  onRateInput(event: { detail: { value: string } }) {
    markDraftChanged(this, {
      isRateOverridden: true,
      rateYuanText: event.detail.value,
    });
  },

  onReady() {
    bookingRuntimes.peek(this)?.shell?.sync();
  },

  onResetRate() {
    const runtime = bookingRuntimes.get(this);
    tapFeedback();
    markDraftChanged(this, {
      isRateOverridden: false,
      rateYuanText: formatYuan(runtime.defaultRateFen),
    });
  },

  onRetry() {
    tapFeedback();
    boot(this);
  },

  onSearchInput(event: { detail: { value: string } }) {
    applyPatch(this, { searchQuery: event.detail.value }, false);
  },

  onSelectClient(event: { currentTarget: { dataset: { id?: string } } }) {
    const clientId = event.currentTarget.dataset.id ?? "";
    const client = findClient(getScheduleSnapshot().clients, clientId);

    if (client) {
      tapFeedback();
      selectClient(this, client);
    }
  },

  onSelectDate(event: { currentTarget: { dataset: { date?: string } } }) {
    const date = event.currentTarget.dataset.date ?? "";

    if (!date) {
      return;
    }

    tapFeedback();
    markDraftChanged(this, {
      selectedDates:
        this.data.frequency === "once"
          ? [date]
          : toggleSelection(this.data.selectedDates, date).sort(),
    });
  },

  onSelectFrequency(event: {
    currentTarget: { dataset: { frequency?: string } };
  }) {
    const frequency = event.currentTarget.dataset.frequency ?? "";

    if (
      frequency !== "once" &&
      frequency !== "multi" &&
      frequency !== "recurring"
    ) {
      return;
    }

    const runtime = bookingRuntimes.get(this);
    tapFeedback();
    markDraftChanged(this, {
      frequency,
      selectedDates:
        frequency === "once"
          ? [this.data.selectedDates[0] ?? (runtime.baseDate || getTodayIso())]
          : this.data.selectedDates,
    });
  },

  onSelectPaidStatus(event: { currentTarget: { dataset: { paid?: string } } }) {
    tapFeedback();
    markDraftChanged(this, { paid: event.currentTarget.dataset.paid === "1" });
  },

  onSelectRecurringWeeks(event: {
    currentTarget: { dataset: { weeks?: number | string } };
  }) {
    const weeks = Number(event.currentTarget.dataset.weeks);

    if (weeks === 2 || weeks === 4) {
      tapFeedback();
      markDraftChanged(this, { recurringWeeks: weeks });
    }
  },

  onSelectService(event: { currentTarget: { dataset: { name?: string } } }) {
    const serviceName = event.currentTarget.dataset.name ?? "";

    if (!serviceName) {
      return;
    }

    const runtime = bookingRuntimes.get(this);
    const snapshot = getScheduleSnapshot();
    const defaultRateFen = resolveServiceRateFen(
      findClient(snapshot.clients, this.data.clientId),
      serviceName,
      snapshot.services,
    );
    runtime.defaultRateFen = defaultRateFen;
    tapFeedback();
    markDraftChanged(this, {
      ...(!this.data.isRateOverridden
        ? { rateYuanText: formatYuan(defaultRateFen) }
        : {}),
      serviceName,
    });
  },

  onShiftCalendar(event: {
    currentTarget: { dataset: { days?: number | string } };
  }) {
    const deltaDays = Number(event.currentTarget.dataset.days);

    if (!Number.isFinite(deltaDays)) {
      return;
    }

    tapFeedback();
    applyPatch(
      this,
      {
        calendarStartDate: addDays(
          this.data.calendarStartDate || startOfWeek(getTodayIso()),
          deltaDays,
        ),
      },
      false,
    );
  },

  onShow() {
    const runtime = bookingRuntimes.peek(this);
    runtime?.shell?.onShow();

    if (
      !this.data.loading &&
      !this.data.loadError &&
      getScheduleSnapshot().loaded
    ) {
      const pickedClientId = consumePendingBookingClientId();
      const pickedClient = pickedClientId
        ? findClient(getScheduleSnapshot().clients, pickedClientId)
        : null;

      if (pickedClient) {
        selectClient(this, pickedClient);
        showToast(this, `已新建并选中 ${pickedClient.owner}`);
      } else {
        syncDerived(this);
      }
    }
  },

  onStepRate(event: {
    currentTarget: { dataset: { delta?: number | string } };
  }) {
    const deltaYuan = Number(event.currentTarget.dataset.delta);

    if (!Number.isFinite(deltaYuan)) {
      return;
    }

    tapFeedback();
    markDraftChanged(this, {
      isRateOverridden: true,
      rateYuanText: stepYuanText(this.data.rateYuanText, deltaYuan),
    });
  },

  async onSubmit() {
    const data = this.data;

    if (data.submitDisabled || data.submitting) {
      return;
    }

    const runtime = bookingRuntimes.get(this);
    const snapshot = getScheduleSnapshot();
    const client = findClient(snapshot.clients, data.clientId);
    const activePetIds = client
      ? data.selectedPetIds.filter((petId) =>
          client.pets.some((pet) => pet.id === petId),
        )
      : [];
    const dates = resolveEffectiveDates(data, runtime.baseDate, getTodayIso());
    const baseInput = {
      clientId: data.clientId,
      dates,
      petIds: activePetIds,
      rateFen: yuanToFen(data.rateYuanText),
      service: data.serviceName,
      slots: resolveEffectiveSlots(data),
    };
    const validation = validateVisitBatchInput(baseInput);

    if (!validation.valid) {
      showToast(this, validation.error);
      return;
    }

    const nested = runtime.nested;
    tapFeedback();
    applyPatch(this, { submitting: true }, false);

    try {
      const response = await createVisitBatch({
        ...baseInput,
        note: data.note.trim(),
        paid: data.paid,
      });

      if (bookingRuntimes.has(this)) {
        setExitGuard(this, false);
        this.setData({ isDirty: false, submitting: false });
      }

      applyBookingCreated({
        batchId: response.batchId,
        dates,
        trip: response.trip,
        visits: response.visits,
      });

      if (bookingRuntimes.has(this)) {
        navigateBackModal(nested ? 2 : 1);
      }
    } catch (error) {
      if (bookingRuntimes.has(this)) {
        applyPatch(this, { submitting: false }, false);
        showToast(this, getErrorMessage(error, "保存排单失败，请重试"));
      }
    }
  },

  onToastDismiss() {
    bookingRuntimes.peek(this)?.shell?.dismissToast();
  },

  onToggleMoreOptions() {
    tapFeedback();
    this.setData({ moreOptionsOpen: !this.data.moreOptionsOpen });
  },

  onTogglePet(event: { currentTarget: { dataset: { id?: string } } }) {
    const petId = event.currentTarget.dataset.id ?? "";

    if (!petId) {
      return;
    }

    tapFeedback();
    markDraftChanged(this, {
      selectedPetIds: toggleSelection(this.data.selectedPetIds, petId),
    });
  },

  onToggleWeekday(event: {
    currentTarget: { dataset: { dow?: number | string } };
  }) {
    const dow = Number(event.currentTarget.dataset.dow);

    if (!Number.isInteger(dow) || dow < 0 || dow > 6) {
      return;
    }

    tapFeedback();
    markDraftChanged(this, {
      recurringDays: toggleSelection(this.data.recurringDays, dow, 1),
    });
  },

  onToggleWindow(event: { currentTarget: { dataset: { id?: string } } }) {
    const windowId = event.currentTarget.dataset.id ?? "";

    if (!isVisitWindowId(windowId)) {
      return;
    }

    tapFeedback();
    markDraftChanged(this, {
      exactTime: "",
      selectedWindows: this.data.exactTime
        ? [windowId]
        : toggleSelection(this.data.selectedWindows, windowId, 1),
    });
  },

  onUnload() {
    const runtime = bookingRuntimes.peek(this);

    if (runtime) {
      consumePendingBookingClientId();
      runtime.shell?.unbind();
      runtime.unsubscribe?.();
      bookingRuntimes.delete(this);
    }
  },
});
