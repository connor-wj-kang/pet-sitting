import type { AppInstance, AuthProfile } from "../../../utils/api.js";
import type {
  WeekCarouselPane,
  WeekHeaderColumn,
  WeekSlotIndex,
} from "../../../utils/calendar.js";
import type {
  CalendarVisitItem,
  DayTimelineSummary,
  PendingTasksBanner,
  ScheduleNavLayout,
  TimelineItem,
} from "../../../utils/schedule-helpers.js";
import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../../utils/skyline.js";

import {
  getErrorMessage,
  mediaUrl,
  parseAuthProfile,
  requestData,
} from "../../../utils/api.js";
import {
  addDays,
  buildWeekCarouselPanes,
  buildWeekHeaderColumns,
  formatCnDate,
  formatMonthLabel,
  getNowMinutes,
  getTodayIso,
  normalizeWeekSlotIndex,
  planWeekCarouselJump,
  resolveCircularWeekDelta,
  startOfWeek,
} from "../../../utils/calendar.js";
import {
  decorateTask,
  parseTaskList,
  tapFeedback,
} from "../../../utils/format.js";
import {
  buildDayTimeline,
  buildFulfillUrl,
  buildPendingBanner,
  computeScheduleNavLayout,
  expandTasksToCalendarVisits,
  getSitterMonogram,
  openVisitNavigation,
} from "../../../utils/schedule-helpers.js";
import {
  bindSkylineShell,
  createSkylineShellDefaults,
} from "../../../utils/skyline.js";
import {
  getNavBarMetrics,
  getViewportMetrics,
  subscribeMenuButtonChange,
  subscribeThemeChange,
  subscribeWindowResize,
  syncVerticalBarTheme,
} from "../../../utils/wx-compat.js";

type ScheduleHeaderData = {
  dayTitle: string;
  monthLabel: string;
  selectedDateLabel: string;
  showBackToToday: boolean;
  sitterMonogram: string;
};

type TapEventWithDataset<D extends Record<string, unknown>> =
  WechatMiniprogram.TouchEvent<Record<string, never>, Record<string, never>, D>;

type TimelineAndWeekPatch = {
  fromTouchSwipe?: boolean;
  nowMinutes?: number;
  profile?: AuthProfile | null;
  selectedDate?: string;
  today?: string;
  visits?: CalendarVisitItem[];
  weekStartDate?: string;
};

type WorkbenchData = {
  avatarLoadFailed: boolean;
  header: ScheduleHeaderData;
  loaded: boolean;
  loadError: string;
  loading: boolean;
  monthAnimClass: string;
  navLayout: ScheduleNavLayout;
  pendingBanner: null | PendingTasksBanner;
  profile: AuthProfile | null;
  refreshing: boolean;
  selectedDate: string;
  sitterAvatar: string;
  skyline: SkylineShellState;
  timeline: DayTimelineSummary;
  timelineAnimClass: string;
  timelineItems: TimelineItem[];
  today: string;
  visits: CalendarVisitItem[];
  weekHeaders: WeekHeaderColumn[];
  weekPanes: WeekCarouselPane[];
  weekSlotIndex: WeekSlotIndex;
  weekStartDate: string;
};

type WorkbenchPage = {
  data: WorkbenchData;
  setData: (patch: Partial<WorkbenchData>, callback?: () => void) => void;
};

type WorkbenchPageCustom = {
  goCardEdit: () => void;
  goHall: () => void;
  goIdentity: () => void;
  goPendingBanner: () => void;
  goPlatformTasks: () => void;
  onJumpToday: () => void;
  onNavigateToVisit: (event: TapEventWithDataset<{ id?: string }>) => void;
  onOpenVisit: (event: TapEventWithDataset<{ id?: string }>) => void;
  onPullRefresh: () => Promise<void>;
  onRetryLoad: () => void;
  onSelectDay: (event: TapEventWithDataset<{ date?: string }>) => void;
  onShiftWeek: (event: TapEventWithDataset<{ delta?: number }>) => void;
  onSitterAvatarError: () => void;
  onWeekSwiperAnimationFinish: (
    event: WechatMiniprogram.SwiperAnimationFinish,
  ) => void;
  onWeekSwiperChange: (event: WechatMiniprogram.SwiperChange) => void;
};

type WorkbenchRuntime = {
  activeWeekSlot: WeekSlotIndex;
  cleanups: Array<() => void>;
  loading: boolean;
  needsWeekPaneRefresh: boolean;
  slideAnimToggle: boolean;
  unbindSkyline: null | SkylineShellBinding;
  weekRefreshTimer: null | ReturnType<typeof setTimeout>;
};

const INITIAL_TODAY = getTodayIso();
const INITIAL_WEEK_START = startOfWeek(INITIAL_TODAY);
const INITIAL_WEEK_SLOT: WeekSlotIndex = 1;

const runtimes = new WeakMap<object, WorkbenchRuntime>();

const getRuntime = (page: object): WorkbenchRuntime => {
  const existing = runtimes.get(page);

  if (existing) {
    return existing;
  }

  const created: WorkbenchRuntime = {
    activeWeekSlot: INITIAL_WEEK_SLOT,
    cleanups: [],
    loading: false,
    needsWeekPaneRefresh: false,
    slideAnimToggle: false,
    unbindSkyline: null,
    weekRefreshTimer: null,
  };
  runtimes.set(page, created);

  return created;
};

const clearWeekRefreshTimer = (runtime: WorkbenchRuntime): void => {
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

const syncNavLayout = (
  page: WorkbenchPage,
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

const flushPendingWeekSync = (page: WorkbenchPage): void => {
  const runtime = getRuntime(page);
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

const syncTimelineAndWeek = (
  page: WorkbenchPage,
  patch: TimelineAndWeekPatch = {},
  extraPatch: Partial<WorkbenchData> = {},
): void => {
  const runtime = getRuntime(page);
  const current = page.data;
  const selectedDate = patch.selectedDate ?? current.selectedDate;
  const profile = patch.profile !== undefined ? patch.profile : current.profile;
  const today = patch.today ?? current.today;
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
  let slotPatch: Partial<Pick<WorkbenchData, "weekSlotIndex">> = {};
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
    selectedDate,
    today,
    patch.nowMinutes ?? getNowMinutes(),
  );

  const dataPatch: Partial<WorkbenchData> = {
    ...extraPatch,
    header: {
      dayTitle: selectedDate === today ? "今天" : formatCnDate(selectedDate),
      monthLabel,
      selectedDateLabel: formatCnDate(selectedDate),
      showBackToToday:
        selectedDate !== today || weekStartDate !== startOfWeek(today),
      sitterMonogram: getSitterMonogram(profile?.name),
    },
    monthAnimClass,
    selectedDate,
    timeline,
    timelineAnimClass,
    timelineItems: timeline.items,
    today,
    ...(patch.visits !== undefined ? { visits } : {}),
    weekHeaders: buildWeekHeaderColumns(weekStartDate, today),
    weekPanes,
    ...slotPatch,
    weekStartDate,
  };

  page.setData(
    dataPatch,
    deferredSlot === null
      ? undefined
      : () => {
          if (getRuntime(page).activeWeekSlot === deferredSlot) {
            page.setData({ weekSlotIndex: deferredSlot });
          }
        },
  );
};

const loadSchedule = async (
  page: WorkbenchPage,
  silent = false,
): Promise<void> => {
  const runtime = getRuntime(page);

  if (runtime.loading) {
    return;
  }

  runtime.loading = true;

  if (!silent && !page.data.loaded) {
    page.setData({ loadError: "", loading: true });
  }

  try {
    const [profile, rawTasks] = await Promise.all([
      requestData("/v1/auth/me", parseAuthProfile),
      requestData("/v1/student/tasks", parseTaskList),
    ]);
    getApp<AppInstance>().setProfile(profile);

    const decoratedTasks = rawTasks.map(decorateTask);
    const visits = expandTasksToCalendarVisits(decoratedTasks);
    const pendingBanner = buildPendingBanner(decoratedTasks);
    const today = getTodayIso();
    const wasLoaded = page.data.loaded;
    const nextAvatar = mediaUrl(profile.avatar);

    syncTimelineAndWeek(
      page,
      {
        nowMinutes: getNowMinutes(),
        profile,
        selectedDate: wasLoaded ? page.data.selectedDate : today,
        today,
        visits,
        weekStartDate: wasLoaded ? page.data.weekStartDate : startOfWeek(today),
      },
      {
        avatarLoadFailed:
          nextAvatar !== page.data.sitterAvatar
            ? false
            : page.data.avatarLoadFailed,
        loaded: true,
        loadError: "",
        loading: false,
        pendingBanner,
        profile,
        sitterAvatar: nextAvatar,
      },
    );
  } catch (error) {
    const message = getErrorMessage(error, "日程加载失败，请稍后重试");

    if (page.data.loaded) {
      void wx.showToast({ icon: "none", title: message });
    } else {
      page.setData({ loadError: message, loading: false });
    }
  } finally {
    runtime.loading = false;
  }
};

const initialData: WorkbenchData = {
  avatarLoadFailed: false,
  header: {
    dayTitle: "今天",
    monthLabel: formatMonthLabel(INITIAL_TODAY),
    selectedDateLabel: formatCnDate(INITIAL_TODAY),
    showBackToToday: false,
    sitterMonogram: "宠",
  },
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
  pendingBanner: null,
  profile: null,
  refreshing: false,
  selectedDate: INITIAL_TODAY,
  sitterAvatar: "",
  skyline: createSkylineShellDefaults(),
  timeline: buildDayTimeline([], INITIAL_TODAY, INITIAL_TODAY, 600),
  timelineAnimClass: "",
  timelineItems: [],
  today: INITIAL_TODAY,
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

Page<WorkbenchData, WorkbenchPageCustom>({
  data: initialData,

  goCardEdit() {
    tapFeedback();
    void wx.navigateTo({ url: "/pages/student/card-edit/index" });
  },

  goHall() {
    tapFeedback();
    void wx.reLaunch({ url: "/pages/student/hall/index" });
  },

  goIdentity() {
    tapFeedback();
    void wx.navigateTo({ url: "/pages/identity/index" });
  },

  goPendingBanner() {
    const banner = this.data.pendingBanner;

    if (!banner) {
      return;
    }

    tapFeedback();

    if (banner.singleTaskId) {
      void wx.navigateTo({
        url: `/pages/student/task/index?id=${encodeURIComponent(banner.singleTaskId)}`,
      });
      return;
    }

    void wx.navigateTo({ url: "/pages/student/tasks/index" });
  },

  goPlatformTasks() {
    tapFeedback();
    void wx.navigateTo({ url: "/pages/student/tasks/index" });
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
    const runtime = getRuntime(this);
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

    const today = getTodayIso();

    if (today !== this.data.today) {
      syncTimelineAndWeek(this, {
        nowMinutes: getNowMinutes(),
        selectedDate: today,
        today,
        weekStartDate: startOfWeek(today),
      });
    }

    void loadSchedule(this, false);
  },

  onNavigateToVisit(event) {
    const visitId = event.currentTarget.dataset.id ?? "";
    const visit = this.data.visits.find((entry) => entry.id === visitId);

    if (!visit) {
      return;
    }

    tapFeedback();
    openVisitNavigation(visit);
  },

  onOpenVisit(event) {
    const visitId = event.currentTarget.dataset.id ?? "";
    const visit = this.data.visits.find((entry) => entry.id === visitId);

    if (!visit || !visit.orderId) {
      return;
    }

    tapFeedback();
    void wx.navigateTo({
      url: buildFulfillUrl(visit.orderId, visit.dayIndex),
    });
  },

  async onPullRefresh() {
    if (this.data.refreshing) {
      return;
    }

    this.setData({ refreshing: true });

    try {
      await loadSchedule(this, true);
    } finally {
      this.setData({ refreshing: false });
    }
  },

  onReady() {
    syncNavLayout(this);
  },

  onRetryLoad() {
    tapFeedback();
    void loadSchedule(this, false);
  },

  onSelectDay(event) {
    const date = event.currentTarget.dataset.date ?? "";

    if (!date) {
      return;
    }

    tapFeedback();
    syncTimelineAndWeek(this, {
      nowMinutes: getNowMinutes(),
      selectedDate: date,
    });
  },

  onShareAppMessage() {
    const profile = this.data.profile;

    if (profile?.id && profile.isSitter) {
      const name = (profile.name ?? "").trim() || "邻里宠护师";

      return {
        path: `/pages/sitter-card/index?id=${encodeURIComponent(profile.id)}`,
        title: `${name}的宠护师名片 · 上门喂猫遛狗预约`,
      };
    }

    return {
      path: "/pages/student/verify/index?entry=recruit",
      title: "喂宠到家 · 宠护师日程与同小区上门接单工具",
    };
  },

  onShiftWeek(event) {
    const deltaDays = Number(event.currentTarget.dataset.delta ?? 0);

    if (!deltaDays) {
      return;
    }

    tapFeedback();
    syncTimelineAndWeek(this, {
      nowMinutes: getNowMinutes(),
      selectedDate: addDays(this.data.selectedDate, deltaDays),
      weekStartDate: addDays(this.data.weekStartDate, deltaDays),
    });
  },

  onShow() {
    syncNavLayout(this);
    syncVerticalBarTheme();

    if (this.data.loaded) {
      syncTimelineAndWeek(this, {
        nowMinutes: getNowMinutes(),
        today: getTodayIso(),
      });
      void loadSchedule(this, true);
    }
  },

  onSitterAvatarError() {
    if (!this.data.avatarLoadFailed) {
      this.setData({ avatarLoadFailed: true });
    }
  },

  onUnload() {
    const runtime = runtimes.get(this);

    if (!runtime) {
      return;
    }

    runtime.unbindSkyline?.();

    for (const cleanup of runtime.cleanups) {
      cleanup();
    }

    clearWeekRefreshTimer(runtime);
    runtimes.delete(this);
  },

  onWeekSwiperAnimationFinish(event) {
    if (
      normalizeWeekSlotIndex(event.detail.current) ===
      getRuntime(this).activeWeekSlot
    ) {
      flushPendingWeekSync(this);
    }
  },

  onWeekSwiperChange(event) {
    if (event.detail.source !== "touch") {
      return;
    }

    const runtime = getRuntime(this);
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
