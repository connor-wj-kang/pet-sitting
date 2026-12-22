import type { AppInstance } from "../../../utils/api.js";
import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../../utils/skyline.js";
import type { ScheduleNavLayout } from "../../../utils/v2/schedule-helpers.js";
import type {
  BillingFilter,
  ClientListItem,
  DayTimelineSummary,
  MonthlyBillingSummary,
  ScheduleTab,
  SitterClient,
  SitterOfflineInvoice,
  SitterServiceRate,
  SitterSummary,
  SitterTrip,
  SitterVisit,
  TimelineItem,
  WeekCarouselPane,
  WeekHeaderColumn,
  WeekSlotIndex,
} from "../../../utils/v2/types.js";

import { getErrorMessage } from "../../../utils/api.js";
import {
  bindSkylineShell,
  createSkylineShellDefaults,
} from "../../../utils/skyline.js";
import {
  fetchScheduleBootstrap,
  restoreOfflineInvoice,
  restoreScheduleClient,
  undoVisitBatch,
  updateOfflineInvoice,
  updateScheduleVisit,
  updateTripPaid,
} from "../../../utils/v2/api.js";
import {
  addDays,
  buildWeekCarouselPanes,
  buildWeekHeaderColumns,
  formatCnDate,
  formatMonthLabel,
  getMonthKey,
  getNowMinutes,
  getTodayIso,
  normalizeWeekSlotIndex,
  planWeekCarouselJump,
  resolveCircularWeekDelta,
  shiftMonth,
  startOfWeek,
} from "../../../utils/v2/calendar.js";
import {
  consumeScheduleIntents,
  createModalPageRuntime,
  getScheduleSnapshot,
  navigateToModalPage,
  openLocationOrCopyAddress,
  syncScheduleSnapshot,
  upsertById,
} from "../../../utils/v2/modal-route.js";
import {
  buildClientList,
  buildDayTimeline,
  buildMonthlyBilling,
  computeScheduleNavLayout,
  formatYuan,
  getSitterMonogram,
} from "../../../utils/v2/schedule-helpers.js";
import {
  getNavBarMetrics,
  getViewportMetrics,
  subscribeMenuButtonChange,
  subscribeThemeChange,
  subscribeWindowResize,
  syncVerticalBarTheme,
  tapFeedback,
} from "../../../utils/wx-compat.js";

type CustomEventWithDetail<D extends Record<string, unknown>> =
  WechatMiniprogram.CustomEvent<D>;

type ScheduleData = {
  avatarLoadFailed: boolean;
  billingFilter: BillingFilter;
  billingMonth: string;
  billingSummary: MonthlyBillingSummary;
  busyBillingId: string;
  busyVisitId: string;
  clientRows: ClientListItem[];
  clients: SitterClient[];
  dockMinimized: boolean;
  header: {
    dayTitle: string;
    monthLabel: string;
    selectedDateLabel: string;
    showBackToToday: boolean;
    sitterMonogram: string;
  };
  highlightedClientId: string;
  loaded: boolean;
  loadError: string;
  loading: boolean;
  monthAnimClass: string;
  navLayout: ScheduleNavLayout;
  offlineInvoices: SitterOfflineInvoice[];
  refreshing: boolean;
  scrollTop: number;
  selectedDate: string;
  services: SitterServiceRate[];
  sitter: null | SitterSummary;
  skyline: SkylineShellState;
  tab: ScheduleTab;
  timeline: DayTimelineSummary;
  timelineAnimClass: string;
  timelineItems: TimelineItem[];
  toast: {
    actionText: string;
    message: string;
    visible: boolean;
  };
  today: string;
  trips: SitterTrip[];
  visits: SitterVisit[];
  weekHeaders: WeekHeaderColumn[];
  weekPanes: WeekCarouselPane[];
  weekSlotIndex: WeekSlotIndex;
  weekStartDate: string;
};

type SchedulePage = {
  data: ScheduleData;
  setData: (patch: Partial<ScheduleData>, callback?: () => void) => void;
};

type ScheduleRuntime = {
  activeWeekSlot: WeekSlotIndex;
  cleanups: Array<() => void>;
  highlightTimer: null | ReturnType<typeof setTimeout>;
  lastScrollTime: number;
  lastScrollTop: number;
  loadedAt: number;
  loading: boolean;
  needsWeekPaneRefresh: boolean;
  slideAnimToggle: boolean;
  syncedStoreVersion: number;
  toastAction: null | ToastAction;
  toastTimer: null | ReturnType<typeof setTimeout>;
  unbindSkyline: null | SkylineShellBinding;
  weekRefreshTimer: null | ReturnType<typeof setTimeout>;
};

type ScheduleSyncPatch = Partial<
  Pick<
    ScheduleData,
    | "billingFilter"
    | "billingMonth"
    | "clients"
    | "offlineInvoices"
    | "selectedDate"
    | "sitter"
    | "today"
    | "trips"
    | "visits"
    | "weekStartDate"
  >
> & {
  fromTouchSwipe?: boolean;
  nowMinutes?: number;
  skipStore?: boolean;
};

type TapEventWithDataset<D extends Record<string, unknown>> =
  WechatMiniprogram.TouchEvent<Record<string, never>, Record<string, never>, D>;

type TimelineAndWeekPatch = {
  fromTouchSwipe?: boolean;
  nowMinutes?: number;
  selectedDate?: string;
  sitter?: null | SitterSummary;
  today?: string;
  trips?: SitterTrip[];
  visits?: SitterVisit[];
  weekStartDate?: string;
};

type ToastAction =
  | { batchId: string; label: string; type: "undo-batch" }
  | { clientId: string; label: string; owner: string; type: "restore-client" }
  | { clientId: string; label: string; type: "book-client" }
  | {
      invoiceId: string;
      label: string;
      owner: string;
      type: "restore-offline-invoice";
    }
  | { invoiceId: string; label: string; type: "share-offline-invoice" };

const INITIAL_TODAY = getTodayIso();
const INITIAL_WEEK_START = startOfWeek(INITIAL_TODAY);
const INITIAL_MONTH_KEY = getMonthKey(INITIAL_TODAY);
const INITIAL_WEEK_SLOT: WeekSlotIndex = 1;

const runtimeStore = createModalPageRuntime<ScheduleRuntime>(() => ({
  activeWeekSlot: INITIAL_WEEK_SLOT,
  cleanups: [],
  highlightTimer: null,
  lastScrollTime: 0,
  lastScrollTop: 0,
  loadedAt: 0,
  loading: false,
  needsWeekPaneRefresh: false,
  slideAnimToggle: false,
  syncedStoreVersion: 0,
  toastAction: null,
  toastTimer: null,
  unbindSkyline: null,
  weekRefreshTimer: null,
}));

const clearWeekRefreshTimer = (runtime: ScheduleRuntime): void => {
  if (runtime.weekRefreshTimer !== null) {
    clearTimeout(runtime.weekRefreshTimer);
    runtime.weekRefreshTimer = null;
  }
};

const buildSlideAnimClass = (forward: boolean, toggle: boolean): string =>
  forward
    ? toggle
      ? "slide-left-b"
      : "slide-left-a"
    : toggle
      ? "slide-right-b"
      : "slide-right-a";

const clearToast = (page: SchedulePage): void => {
  const runtime = runtimeStore.get(page);

  if (runtime.toastTimer !== null) {
    clearTimeout(runtime.toastTimer);
    runtime.toastTimer = null;
  }

  runtime.toastAction = null;
  page.setData({ toast: { actionText: "", message: "", visible: false } });
};

const showToast = (
  page: SchedulePage,
  message: string,
  action: null | ToastAction = null,
): void => {
  const runtime = runtimeStore.get(page);

  if (runtime.toastTimer !== null) {
    clearTimeout(runtime.toastTimer);
  }

  runtime.toastAction = action;
  page.setData({
    toast: {
      actionText: action ? action.label : "",
      message,
      visible: true,
    },
  });
  runtime.toastTimer = setTimeout(
    () => {
      runtime.toastTimer = null;
      runtime.toastAction = null;
      page.setData({ toast: { actionText: "", message: "", visible: false } });
    },
    action ? 5500 : 3200,
  );
};

const syncStoreFromPage = (page: SchedulePage): void => {
  const runtime = runtimeStore.get(page);
  runtime.syncedStoreVersion = syncScheduleSnapshot({
    clients: page.data.clients,
    loaded: page.data.loaded,
    loadedAt: runtime.loadedAt,
    offlineInvoices: page.data.offlineInvoices,
    services: page.data.services,
    sitter: page.data.sitter,
    trips: page.data.trips,
    visits: page.data.visits,
  }).version;
};

const openModal = (page: SchedulePage, url: string): void => {
  syncStoreFromPage(page);
  navigateToModalPage(url);
};

const openBookingModal = (
  page: SchedulePage,
  date: string,
  clientId = "",
): void => {
  const queryParts: string[] = [];
  const targetDate = date || page.data.selectedDate;

  if (targetDate) {
    queryParts.push(`date=${encodeURIComponent(targetDate)}`);
  }

  if (clientId) {
    queryParts.push(`clientId=${encodeURIComponent(clientId)}`);
  }

  openModal(
    page,
    queryParts.length > 0
      ? `/pages/v2/booking/index?${queryParts.join("&")}`
      : "/pages/v2/booking/index",
  );
};

const openClientModal = (page: SchedulePage, clientId?: string): void => {
  openModal(
    page,
    clientId
      ? `/pages/v2/client-profile/index?id=${encodeURIComponent(clientId)}`
      : "/pages/v2/client-edit/index",
  );
};

const openOfflineInvoiceModal = (
  page: SchedulePage,
  options?: { id?: string; month?: string },
): void => {
  const queryParts: string[] = [];

  if (options?.id) {
    queryParts.push(`id=${encodeURIComponent(options.id)}`);
  } else if (options?.month) {
    queryParts.push(`month=${encodeURIComponent(options.month)}`);
  }

  openModal(
    page,
    queryParts.length > 0
      ? `/pages/v2/offline-invoice/index?${queryParts.join("&")}`
      : "/pages/v2/offline-invoice/index",
  );
};

const openShareModal = (
  page: SchedulePage,
  kind: "intake" | "invoice" | "report",
  entityId = "",
  billingKind = "",
): void => {
  if (kind === "intake") {
    openModal(page, "/pages/v2/share/index?kind=intake");
    return;
  }

  if (!entityId) {
    return;
  }

  if (kind === "report") {
    openModal(
      page,
      `/pages/v2/share/index?kind=report&id=${encodeURIComponent(entityId)}`,
    );
    return;
  }

  const billingItem = page.data.billingSummary.items.find(
    (entry) =>
      entry.id === entityId && (!billingKind || entry.kind === billingKind),
  );

  if (billingItem && !billingItem.invoiceShareCode) {
    showToast(page, "该账单暂不可转发");
    return;
  }

  const resolvedKind =
    billingItem?.kind ??
    (billingKind === "offline" ||
    billingKind === "trip" ||
    billingKind === "visit"
      ? billingKind
      : "");
  const suffix = resolvedKind
    ? `&billKind=${encodeURIComponent(resolvedKind)}`
    : "";
  openModal(
    page,
    `/pages/v2/share/index?kind=invoice&id=${encodeURIComponent(entityId)}${suffix}`,
  );
};

const syncNavLayout = (
  page: SchedulePage,
  windowWidth?: number,
  windowHeight?: number,
): void => {
  page.setData({
    navLayout: computeScheduleNavLayout(
      getNavBarMetrics(20, windowWidth),
      windowWidth !== undefined && windowHeight !== undefined
        ? getViewportMetrics({ windowHeight, windowWidth })
        : getViewportMetrics(),
    ),
  });
};

const flushPendingWeekSync = (page: SchedulePage): void => {
  const runtime = runtimeStore.get(page);
  const current = page.data;
  clearWeekRefreshTimer(runtime);

  if (
    current.weekSlotIndex === runtime.activeWeekSlot &&
    !runtime.needsWeekPaneRefresh
  ) {
    return;
  }

  const needsRefresh = runtime.needsWeekPaneRefresh;
  runtime.needsWeekPaneRefresh = false;
  page.setData({
    ...(needsRefresh
      ? {
          weekPanes: buildWeekCarouselPanes(
            current.weekStartDate,
            runtime.activeWeekSlot,
            current.selectedDate,
            current.today,
            current.visits,
          ),
        }
      : {}),
    weekSlotIndex: runtime.activeWeekSlot,
  });
};

const buildTimelineAndWeekUpdate = (
  page: SchedulePage,
  patch: TimelineAndWeekPatch,
): {
  dataPatch: Partial<ScheduleData>;
  deferredSlot: null | WeekSlotIndex;
} => {
  const runtime = runtimeStore.get(page);
  const current = page.data;
  const selectedDate = patch.selectedDate ?? current.selectedDate;
  const sitter = patch.sitter !== undefined ? patch.sitter : current.sitter;
  const today = patch.today ?? current.today;
  const trips = patch.trips ?? current.trips;
  const visits = patch.visits ?? current.visits;
  const weekStartDate = patch.weekStartDate ?? current.weekStartDate;
  const monthLabel = formatMonthLabel(selectedDate);
  const dateChanged = selectedDate !== current.selectedDate;
  const monthChanged = monthLabel !== current.header.monthLabel;

  if (dateChanged || monthChanged) {
    runtime.slideAnimToggle = !runtime.slideAnimToggle;
  }

  const timelineAnimClass = dateChanged
    ? buildSlideAnimClass(
        selectedDate > current.selectedDate,
        runtime.slideAnimToggle,
      )
    : current.timelineAnimClass;
  const monthAnimClass = monthChanged
    ? buildSlideAnimClass(
        selectedDate >= current.selectedDate,
        runtime.slideAnimToggle,
      )
    : current.monthAnimClass;

  let weekPanes: WeekCarouselPane[];
  let slotPatch: Partial<Pick<ScheduleData, "weekSlotIndex">> = {};
  let deferredSlot: null | WeekSlotIndex = null;

  if (patch.fromTouchSwipe === true) {
    weekPanes = buildWeekCarouselPanes(
      weekStartDate,
      runtime.activeWeekSlot,
      selectedDate,
      today,
      visits,
    );
  } else {
    const prevSlot = runtime.activeWeekSlot;
    const plan = planWeekCarouselJump(
      current.weekStartDate,
      prevSlot,
      weekStartDate,
      selectedDate,
      today,
      visits,
    );
    runtime.activeWeekSlot = plan.nextSlot;
    weekPanes = plan.panes;
    clearWeekRefreshTimer(runtime);
    runtime.needsWeekPaneRefresh = plan.needsRefresh;

    if (runtime.needsWeekPaneRefresh) {
      runtime.weekRefreshTimer = setTimeout(
        () => flushPendingWeekSync(page),
        360,
      );
    }

    if (weekStartDate !== current.weekStartDate) {
      if (
        plan.nextSlot === current.weekSlotIndex &&
        prevSlot !== plan.nextSlot
      ) {
        slotPatch = { weekSlotIndex: prevSlot };
        deferredSlot = plan.nextSlot;
      } else {
        slotPatch = { weekSlotIndex: plan.nextSlot };
      }
    }
  }

  const timeline = buildDayTimeline(
    visits,
    trips,
    selectedDate,
    today,
    patch.nowMinutes ?? getNowMinutes(),
  );

  return {
    dataPatch: {
      header: {
        dayTitle: selectedDate === today ? "今天" : formatCnDate(selectedDate),
        monthLabel,
        selectedDateLabel: formatCnDate(selectedDate),
        showBackToToday:
          selectedDate !== today || weekStartDate !== startOfWeek(today),
        sitterMonogram: getSitterMonogram(sitter?.name),
      },
      monthAnimClass,
      selectedDate,
      timeline,
      timelineAnimClass,
      timelineItems: timeline.items,
      today,
      weekHeaders: buildWeekHeaderColumns(weekStartDate, today),
      weekPanes,
      ...slotPatch,
      weekStartDate,
    },
    deferredSlot,
  };
};

const applyScheduleSetData = (
  page: SchedulePage,
  dataPatch: Partial<ScheduleData>,
  deferredSlot: null | WeekSlotIndex,
): void => {
  page.setData(
    dataPatch,
    deferredSlot === null
      ? undefined
      : () => {
          if (runtimeStore.get(page).activeWeekSlot === deferredSlot) {
            page.setData({ weekSlotIndex: deferredSlot });
          }
        },
  );
};

const syncBillingView = (
  page: SchedulePage,
  patch: { billingFilter?: BillingFilter; billingMonth?: string },
): void => {
  const current = page.data;
  const billingFilter = patch.billingFilter ?? current.billingFilter;
  const billingMonth = patch.billingMonth ?? current.billingMonth;
  page.setData({
    billingFilter,
    billingMonth,
    billingSummary: buildMonthlyBilling(
      current.visits,
      current.trips,
      billingMonth,
      billingFilter,
      current.offlineInvoices,
    ),
  });
};

const syncTimelineAndWeek = (
  page: SchedulePage,
  patch: TimelineAndWeekPatch = {},
): void => {
  const current = page.data;
  const { dataPatch, deferredSlot } = buildTimelineAndWeekUpdate(page, patch);
  const nextToday = patch.today ?? current.today;

  if (nextToday !== current.today) {
    dataPatch.clientRows = buildClientList(
      current.clients,
      current.visits,
      "",
      nextToday,
    );
  }

  applyScheduleSetData(page, dataPatch, deferredSlot);
};

const syncDerivedViews = (
  page: SchedulePage,
  patch: ScheduleSyncPatch = {},
): void => {
  const current = page.data;
  const billingFilter = patch.billingFilter ?? current.billingFilter;
  const billingMonth = patch.billingMonth ?? current.billingMonth;
  const clients = patch.clients ?? current.clients;
  const offlineInvoices = patch.offlineInvoices ?? current.offlineInvoices;
  const sitter = patch.sitter !== undefined ? patch.sitter : current.sitter;
  const today = patch.today ?? current.today;
  const trips = patch.trips ?? current.trips;
  const visits = patch.visits ?? current.visits;

  const { dataPatch, deferredSlot } = buildTimelineAndWeekUpdate(page, {
    fromTouchSwipe: patch.fromTouchSwipe,
    nowMinutes: patch.nowMinutes,
    selectedDate: patch.selectedDate,
    sitter,
    today,
    trips,
    visits,
    weekStartDate: patch.weekStartDate,
  });

  const nextPatch: Partial<ScheduleData> = {
    ...dataPatch,
    ...(patch.clients !== undefined ? { clients } : {}),
    ...(patch.offlineInvoices !== undefined ? { offlineInvoices } : {}),
    ...(patch.sitter !== undefined ? { sitter } : {}),
    ...(patch.trips !== undefined ? { trips } : {}),
    ...(patch.visits !== undefined ? { visits } : {}),
  };

  if (
    patch.billingFilter !== undefined ||
    patch.billingMonth !== undefined ||
    patch.offlineInvoices !== undefined ||
    patch.trips !== undefined ||
    patch.visits !== undefined
  ) {
    nextPatch.billingFilter = billingFilter;
    nextPatch.billingMonth = billingMonth;
    nextPatch.billingSummary = buildMonthlyBilling(
      visits,
      trips,
      billingMonth,
      billingFilter,
      offlineInvoices,
    );
  }

  if (
    patch.clients !== undefined ||
    patch.visits !== undefined ||
    today !== current.today
  ) {
    nextPatch.clientRows = buildClientList(clients, visits, "", today);
  }

  applyScheduleSetData(page, nextPatch, deferredSlot);

  if (!patch.skipStore && page.data.loaded) {
    syncStoreFromPage(page);
  }
};

const loadBootstrap = async (
  page: SchedulePage,
  silent = false,
): Promise<void> => {
  const runtime = runtimeStore.get(page);

  if (runtime.loading) {
    return;
  }

  runtime.loading = true;

  if (!silent && !page.data.loaded) {
    page.setData({ loadError: "", loading: true });
  }

  try {
    await getApp<AppInstance>().ensureAuth();
    const bootstrap = await fetchScheduleBootstrap();
    const today = getTodayIso();
    const wasLoaded = page.data.loaded;
    runtime.loadedAt = Date.now();
    page.setData({
      avatarLoadFailed: false,
      loaded: true,
      loadError: "",
      loading: false,
      services: bootstrap.services,
    });
    syncDerivedViews(page, {
      billingMonth: wasLoaded ? page.data.billingMonth : getMonthKey(today),
      clients: bootstrap.clients,
      nowMinutes: getNowMinutes(),
      offlineInvoices: bootstrap.offlineInvoices,
      selectedDate: wasLoaded ? page.data.selectedDate : today,
      sitter: bootstrap.sitter,
      today,
      trips: bootstrap.trips,
      visits: bootstrap.visits,
      weekStartDate: wasLoaded ? page.data.weekStartDate : startOfWeek(today),
    });
  } catch (error) {
    const message = getErrorMessage(error, "日程加载失败，请稍后重试");

    if (page.data.loaded) {
      showToast(page, message);
    } else {
      page.setData({ loadError: message, loading: false });
    }
  } finally {
    runtime.loading = false;
  }
};

const initialData: ScheduleData = {
  avatarLoadFailed: false,
  billingFilter: "all",
  billingMonth: INITIAL_MONTH_KEY,
  billingSummary: buildMonthlyBilling([], [], INITIAL_MONTH_KEY, "all"),
  busyBillingId: "",
  busyVisitId: "",
  clientRows: [],
  clients: [],
  dockMinimized: false,
  header: {
    dayTitle: "今天",
    monthLabel: formatMonthLabel(INITIAL_TODAY),
    selectedDateLabel: formatCnDate(INITIAL_TODAY),
    showBackToToday: false,
    sitterMonogram: "宠",
  },
  highlightedClientId: "",
  loaded: false,
  loadError: "",
  loading: true,
  monthAnimClass: "",
  navLayout: computeScheduleNavLayout(
    {
      capsuleHeight: 32,
      capsuleRightInset: 104,
      capsuleTop: 26,
      navBottomPadding: 8,
    },
    {
      safeAreaBottom: 0,
      safeAreaLeft: 0,
      safeAreaRight: 0,
    },
  ),
  offlineInvoices: [],
  refreshing: false,
  scrollTop: 0,
  selectedDate: INITIAL_TODAY,
  services: [],
  sitter: null,
  skyline: createSkylineShellDefaults(),
  tab: "today",
  timeline: buildDayTimeline([], [], INITIAL_TODAY, INITIAL_TODAY, 600),
  timelineAnimClass: "",
  timelineItems: [],
  toast: { actionText: "", message: "", visible: false },
  today: INITIAL_TODAY,
  trips: [],
  visits: [],
  weekHeaders: buildWeekHeaderColumns(INITIAL_WEEK_START, INITIAL_TODAY),
  weekPanes: buildWeekCarouselPanes(
    INITIAL_WEEK_START,
    INITIAL_WEEK_SLOT,
    INITIAL_TODAY,
    INITIAL_TODAY,
    [],
  ),
  weekSlotIndex: INITIAL_WEEK_SLOT,
  weekStartDate: INITIAL_WEEK_START,
};

Page({
  data: initialData,

  onDockAdd() {
    if (this.data.tab === "clients") {
      openClientModal(this);
    } else if (this.data.tab === "billing") {
      openOfflineInvoiceModal(this, { month: this.data.billingMonth });
    } else {
      openBookingModal(this, this.data.selectedDate);
    }
  },

  onJumpToday() {
    tapFeedback();
    const today = getTodayIso();
    syncTimelineAndWeek(this, {
      nowMinutes: getNowMinutes(),
      selectedDate: today,
      today,
      weekStartDate: startOfWeek(today),
    });
  },

  onLoad() {
    const runtime = runtimeStore.get(this);
    runtime.unbindSkyline?.();
    runtime.unbindSkyline = bindSkylineShell(this);
    syncNavLayout(this);
    syncVerticalBarTheme();
    runtime.cleanups = [
      subscribeWindowResize((metrics) =>
        syncNavLayout(this, metrics.windowWidth, metrics.windowHeight),
      ),
      subscribeMenuButtonChange(() => syncNavLayout(this)),
      subscribeThemeChange((theme) => syncVerticalBarTheme(theme)),
    ];
    void loadBootstrap(this);
  },

  onNavigateToVisit(event: TapEventWithDataset<{ id?: string }>) {
    const visitId = event.currentTarget.dataset.id ?? "";
    const visit = this.data.visits.find((entry) => entry.id === visitId);

    if (!visit) {
      return;
    }

    tapFeedback();
    openLocationOrCopyAddress({
      address: visit.address || visit.area,
      copiedMessage: "已复制地址，可粘贴至地图导航",
      emptyMessage: "该客户尚未填写小区地址",
      latitude: visit.latitude,
      longitude: visit.longitude,
      name: visit.area || visit.owner,
      onToast: (message) => showToast(this, message),
      scale: 16,
    });
  },

  onOpenClient(event: TapEventWithDataset<{ id?: string }>) {
    const clientId = event.currentTarget.dataset.id ?? "";

    if (!clientId) {
      return;
    }

    tapFeedback();
    openClientModal(this, clientId);
  },

  onOpenIntakeShare() {
    tapFeedback();
    openShareModal(this, "intake");
  },

  onOpenInvoiceShare(
    event: TapEventWithDataset<{ id?: string; kind?: string }>,
  ) {
    const billingId = event.currentTarget.dataset.id ?? "";

    if (!billingId) {
      return;
    }

    tapFeedback();
    openShareModal(
      this,
      "invoice",
      billingId,
      event.currentTarget.dataset.kind ?? "",
    );
  },

  onOpenOfflineInvoice(event: TapEventWithDataset<{ id?: string }>) {
    const invoiceId = event.currentTarget.dataset.id ?? "";

    if (!invoiceId) {
      return;
    }

    tapFeedback();
    openOfflineInvoiceModal(this, { id: invoiceId });
  },

  onOpenRates() {
    tapFeedback();
    openModal(this, "/pages/v2/rates/index");
  },

  onOpenReportShare(event: TapEventWithDataset<{ id?: string }>) {
    const visitId = event.currentTarget.dataset.id ?? "";

    if (!visitId) {
      return;
    }

    tapFeedback();
    openShareModal(this, "report", visitId);
  },

  onOpenSearch() {
    openModal(
      this,
      `/pages/v2/search/index?scope=${encodeURIComponent(this.data.tab)}`,
    );
  },

  onOpenVisit(event: TapEventWithDataset<{ id?: string }>) {
    const visitId = event.currentTarget.dataset.id ?? "";

    if (!visitId) {
      return;
    }

    tapFeedback();
    openModal(
      this,
      `/pages/v2/visit-detail/index?id=${encodeURIComponent(visitId)}`,
    );
  },

  async onPullRefresh() {
    this.setData({ refreshing: true });

    try {
      await loadBootstrap(this, true);
    } finally {
      this.setData({ refreshing: false });
    }
  },

  onReady() {
    syncNavLayout(this);
  },

  onRetryLoad() {
    tapFeedback();
    void loadBootstrap(this);
  },

  onScroll(event: WechatMiniprogram.ScrollViewScroll) {
    const runtime = runtimeStore.get(this);
    const now = Date.now();

    if (now - runtime.lastScrollTime < 60) {
      return;
    }

    runtime.lastScrollTime = now;
    const top = Math.max(0, event.detail.scrollTop);
    const delta = top - runtime.lastScrollTop;
    runtime.lastScrollTop = top;
    const nextMinimized =
      top <= 24
        ? false
        : top > 90 && delta > 6
          ? true
          : delta < -6
            ? false
            : this.data.dockMinimized;

    if (nextMinimized !== this.data.dockMinimized) {
      this.setData({ dockMinimized: nextMinimized });
    }
  },

  onSelectBillingFilter(event: TapEventWithDataset<{ filter?: string }>) {
    const filter = event.currentTarget.dataset.filter;

    if (
      (filter === "all" || filter === "unpaid" || filter === "paid") &&
      filter !== this.data.billingFilter
    ) {
      tapFeedback();
      syncBillingView(this, { billingFilter: filter });
    }
  },

  onSelectDay(event: TapEventWithDataset<{ count?: number; date?: string }>) {
    const date = event.currentTarget.dataset.date ?? "";

    if (!date) {
      return;
    }

    tapFeedback();

    if (
      date === this.data.selectedDate &&
      Number(event.currentTarget.dataset.count ?? 0) === 0
    ) {
      openBookingModal(this, date);
    } else {
      syncTimelineAndWeek(this, {
        nowMinutes: getNowMinutes(),
        selectedDate: date,
      });
    }
  },

  onShareAppMessage() {
    return {
      path: "/pages/v2/schedule/index",
      title: "宠托师日程 · 专业上门喂宠排单助手",
    };
  },

  onShiftBillingMonth(event: TapEventWithDataset<{ delta?: number }>) {
    const delta = Number(event.currentTarget.dataset.delta ?? 0);

    if (!delta) {
      return;
    }

    tapFeedback();
    syncBillingView(this, {
      billingMonth: shiftMonth(this.data.billingMonth, delta),
    });
  },

  onShiftWeek(event: TapEventWithDataset<{ delta?: number }>) {
    const deltaDays = Number(event.currentTarget.dataset.delta ?? 0);

    if (!deltaDays) {
      return;
    }

    tapFeedback();
    syncTimelineAndWeek(this, {
      selectedDate: addDays(this.data.selectedDate, deltaDays),
      weekStartDate: addDays(this.data.weekStartDate, deltaDays),
    });
  },

  onShow() {
    syncNavLayout(this);
    syncVerticalBarTheme();

    const runtime = runtimeStore.get(this);
    const snapshot = getScheduleSnapshot();

    if (snapshot.loaded && snapshot.version !== runtime.syncedStoreVersion) {
      runtime.syncedStoreVersion = snapshot.version;
      this.setData({
        ...(this.data.loaded
          ? {}
          : { loaded: true, loadError: "", loading: false }),
        services: snapshot.services,
      });
      syncDerivedViews(this, {
        clients: snapshot.clients,
        nowMinutes: getNowMinutes(),
        offlineInvoices: snapshot.offlineInvoices,
        sitter: snapshot.sitter,
        skipStore: true,
        today: getTodayIso(),
        trips: snapshot.trips,
        visits: snapshot.visits,
      });
    } else if (this.data.loaded) {
      syncTimelineAndWeek(this, {
        nowMinutes: getNowMinutes(),
        today: getTodayIso(),
      });
    }

    for (const intent of consumeScheduleIntents()) {
      if (intent.type === "booking-created") {
        const targetDate = intent.targetDate || this.data.selectedDate;
        const targetMonth = getMonthKey(targetDate) || this.data.billingMonth;
        this.setData({ dockMinimized: false, tab: "today" });
        syncDerivedViews(this, {
          billingMonth: targetMonth,
          selectedDate: targetDate,
          skipStore: true,
          weekStartDate: startOfWeek(targetDate),
        });
        showToast(
          this,
          intent.count > 1
            ? `已添加 ${String(intent.count)} 次上门至 ${formatCnDate(targetDate)}`
            : `已添加至 ${formatCnDate(targetDate)}`,
          intent.batchId
            ? { batchId: intent.batchId, label: "撤销", type: "undo-batch" }
            : null,
        );
      } else if (intent.type === "client-deleted") {
        if (intent.hasSurvivingTrip) {
          void loadBootstrap(this, true);
        }

        if (intent.deletedClientId) {
          showToast(this, `已删除 ${intent.owner}`, {
            clientId: intent.deletedClientId,
            label: "撤销",
            owner: intent.owner,
            type: "restore-client",
          });
        }
      } else if (intent.type === "client-saved") {
        if (!intent.isEdit) {
          if (runtime.highlightTimer !== null) {
            clearTimeout(runtime.highlightTimer);
          }

          this.setData({ highlightedClientId: intent.client.id });
          runtime.highlightTimer = setTimeout(() => {
            runtime.highlightTimer = null;
            this.setData({ highlightedClientId: "" });
          }, 2000);
          showToast(this, `已新建客户 ${intent.client.owner}`, {
            clientId: intent.client.id,
            label: "立即排单",
            type: "book-client",
          });
        } else if (intent.updatedVisitIds.length > 0) {
          void loadBootstrap(this, true);
        }
      } else if (intent.type === "offline-invoice-created") {
        const targetMonth =
          getMonthKey(intent.invoice.serviceDate) || this.data.billingMonth;
        const currentFilter = this.data.billingFilter;
        const nextFilter: BillingFilter =
          (currentFilter === "paid" && !intent.invoice.paid) ||
          (currentFilter === "unpaid" && intent.invoice.paid)
            ? "all"
            : currentFilter;
        this.setData({ dockMinimized: false, tab: "billing" });
        syncDerivedViews(this, {
          billingFilter: nextFilter,
          billingMonth: targetMonth,
          skipStore: true,
        });
        showToast(
          this,
          `已添加 ${intent.invoice.owner} 的线下账单 ¥${formatYuan(intent.invoice.totalFen)}`,
          intent.invoice.invoiceShareCode
            ? {
                invoiceId: intent.invoice.id,
                label: "发账单",
                type: "share-offline-invoice",
              }
            : null,
        );
      } else if (intent.type === "offline-invoice-deleted") {
        if (intent.deletedInvoiceId) {
          showToast(this, `已删除 ${intent.owner} 的线下账单`, {
            invoiceId: intent.deletedInvoiceId,
            label: "撤销",
            owner: intent.owner,
            type: "restore-offline-invoice",
          });
        }
      } else {
        showToast(this, intent.message);
      }
    }

    if (this.data.loaded && Date.now() - runtime.loadedAt > 30000) {
      void loadBootstrap(this, true);
    }
  },

  onSitterAvatarError() {
    if (!this.data.avatarLoadFailed) {
      this.setData({ avatarLoadFailed: true });
    }
  },

  onTabChange(event: CustomEventWithDetail<{ tab?: string }>) {
    const nextTab = event.detail.tab;

    if (
      (nextTab === "today" || nextTab === "clients" || nextTab === "billing") &&
      nextTab !== this.data.tab
    ) {
      runtimeStore.get(this).lastScrollTop = 0;
      flushPendingWeekSync(this);
      this.setData({ dockMinimized: false, scrollTop: 0, tab: nextTab });
    }
  },

  async onToastAction() {
    const action = runtimeStore.get(this).toastAction;
    clearToast(this);

    if (!action) {
      return;
    }

    tapFeedback();

    if (action.type === "book-client") {
      openBookingModal(this, this.data.selectedDate, action.clientId);
      return;
    }

    if (action.type === "share-offline-invoice") {
      openShareModal(this, "invoice", action.invoiceId, "offline");
      return;
    }

    try {
      if (action.type === "undo-batch") {
        const result = await undoVisitBatch(action.batchId);
        const removedVisitIds = new Set(result.removedVisitIds);
        syncDerivedViews(this, {
          trips: result.removedTripId
            ? this.data.trips.filter((trip) => trip.id !== result.removedTripId)
            : this.data.trips,
          visits: this.data.visits.filter(
            (visit) => !removedVisitIds.has(visit.id),
          ),
        });
        showToast(this, "已撤销此次排单");
      } else if (action.type === "restore-offline-invoice") {
        const restored = await restoreOfflineInvoice(action.invoiceId);
        syncDerivedViews(this, {
          offlineInvoices: upsertById(
            this.data.offlineInvoices,
            restored,
            true,
          ),
        });
        showToast(this, `已恢复 ${action.owner} 的线下账单`);
      } else {
        await restoreScheduleClient(action.clientId);
        await loadBootstrap(this, true);
        showToast(this, `已恢复客户 ${action.owner}`);
      }
    } catch (error) {
      showToast(this, getErrorMessage(error, "操作失败，请重试"));
    }
  },

  onToastDismiss() {
    clearToast(this);
  },

  async onTogglePaid(
    event: TapEventWithDataset<{ id?: string; kind?: string }>,
  ) {
    const billingId = event.currentTarget.dataset.id ?? "";
    const billingKind = event.currentTarget.dataset.kind ?? "";
    const item = this.data.billingSummary.items.find(
      (entry) => entry.id === billingId && entry.kind === billingKind,
    );

    if (!item || this.data.busyBillingId) {
      return;
    }

    tapFeedback();
    const nextPaid = !item.paid;
    this.setData({ busyBillingId: billingId });

    try {
      if (item.kind === "offline") {
        const updated = await updateOfflineInvoice(item.id, { paid: nextPaid });
        syncDerivedViews(this, {
          offlineInvoices: upsertById(this.data.offlineInvoices, updated, true),
        });
      } else if (item.kind === "trip") {
        const result = await updateTripPaid(item.id, nextPaid);
        const updatedVisitIds = new Set(result.visitIds);
        syncDerivedViews(this, {
          trips: upsertById(this.data.trips, result.trip, true),
          visits: this.data.visits.map((visit) =>
            updatedVisitIds.has(visit.id)
              ? { ...visit, paid: nextPaid }
              : visit,
          ),
        });
      } else {
        const result = await updateScheduleVisit(item.id, { paid: nextPaid });
        syncDerivedViews(this, {
          trips: upsertById(this.data.trips, result.trip, true),
          visits: upsertById(this.data.visits, result.visit),
        });
      }

      showToast(
        this,
        nextPaid
          ? `已标记 ${item.owner} 已收款 ¥${item.totalYuanText}`
          : `已标记 ${item.owner} 为待收款`,
      );
    } catch (error) {
      showToast(this, getErrorMessage(error, "更新收款状态失败"));
    } finally {
      this.setData({ busyBillingId: "" });
    }
  },

  onUnload() {
    const runtime = runtimeStore.peek(this);

    if (!runtime) {
      return;
    }

    runtime.unbindSkyline?.();

    for (const cleanup of runtime.cleanups) {
      cleanup();
    }

    if (runtime.toastTimer !== null) {
      clearTimeout(runtime.toastTimer);
    }

    if (runtime.highlightTimer !== null) {
      clearTimeout(runtime.highlightTimer);
    }

    clearWeekRefreshTimer(runtime);
    runtimeStore.delete(this);
  },

  async onVisitStatus(
    event: TapEventWithDataset<{ id?: string; mode?: string }>,
  ) {
    const visitId = event.currentTarget.dataset.id ?? "";
    const visit = this.data.visits.find((entry) => entry.id === visitId);

    if (!visit || this.data.busyVisitId) {
      return;
    }

    tapFeedback();
    const nextStatus =
      event.currentTarget.dataset.mode === "advance"
        ? visit.status === "live"
          ? "done"
          : "live"
        : visit.status === "done"
          ? "upcoming"
          : "done";
    this.setData({ busyVisitId: visitId });

    try {
      const result = await updateScheduleVisit(visitId, { status: nextStatus });
      syncDerivedViews(this, {
        trips: upsertById(this.data.trips, result.trip, true),
        visits: upsertById(this.data.visits, result.visit),
      });
      showToast(
        this,
        nextStatus === "live"
          ? `已开始上门 · ${visit.pet}`
          : nextStatus === "done"
            ? `${visit.pet} 已完成打卡`
            : `${visit.pet} 已重开`,
      );
    } catch (error) {
      showToast(this, getErrorMessage(error, "更新状态失败"));
    } finally {
      this.setData({ busyVisitId: "" });
    }
  },

  onWeekSwiperAnimationFinish(event: WechatMiniprogram.SwiperAnimationFinish) {
    if (
      normalizeWeekSlotIndex(event.detail.current) ===
      runtimeStore.get(this).activeWeekSlot
    ) {
      flushPendingWeekSync(this);
    }
  },

  onWeekSwiperChange(event: WechatMiniprogram.SwiperChange) {
    if (event.detail.source !== "touch") {
      return;
    }

    const runtime = runtimeStore.get(this);
    const nextSlot = normalizeWeekSlotIndex(event.detail.current);
    const weekDelta = resolveCircularWeekDelta(
      runtime.activeWeekSlot,
      nextSlot,
    );

    if (weekDelta === 0) {
      return;
    }

    clearWeekRefreshTimer(runtime);
    runtime.needsWeekPaneRefresh = false;
    runtime.activeWeekSlot = nextSlot;
    tapFeedback();
    syncTimelineAndWeek(this, {
      fromTouchSwipe: true,
      nowMinutes: getNowMinutes(),
      selectedDate: addDays(this.data.selectedDate, weekDelta * 7),
      weekStartDate: addDays(this.data.weekStartDate, weekDelta * 7),
    });
  },
});
