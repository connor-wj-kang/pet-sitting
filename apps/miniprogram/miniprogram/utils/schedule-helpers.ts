import type { CalendarDotTone } from "./calendar.js";
import type { DecoratedTask } from "./format.js";

import { addDays, formatMinutesLabel, timeToMinutes } from "./calendar.js";

export type CalendarVisitItem = {
  abnormalLabel: "" | "申诉中" | "退款中";
  addressDetail: string;
  addressMasked: string;
  community: string;
  date: string;
  dayIndex: number;
  dotTone: CalendarDotTone;
  hasSpecialFlags: boolean;
  id: string;
  isAbnormal: boolean;
  latitude: null | number;
  locationName: string;
  longitude: null | number;
  note: string;
  orderId: string;
  orderStatus: string;
  ownerName: string;
  petName: string;
  petPhotoUrl: string;
  petSpecies: "cat" | "dog";
  serviceTitle: string;
  startTime: string;
  status: CalendarVisitStatus;
  taskId: string;
  timeWindow: string;
  visitStatus: CalendarVisitStatus;
  visitTotal: number;
};

export type DayTimelineSummary = {
  doneCount: number;
  isToday: boolean;
  items: TimelineItem[];
  nowLabel: string;
  progressText: string;
  showNowLineAtEnd: boolean;
  totalCount: number;
};

export type PendingTasksBanner = {
  count: number;
  headline: string;
  singleTaskId: null | string;
  subline: string;
  tone: PendingBannerTone;
};

export type ScheduleNavLayout = {
  barHeight: number;
  barStyle: string;
  bottomPadding: number;
  bottomSpacerStyle: string;
  topPadding: number;
  weekStripStyle: string;
};

export type TimelineItem = {
  countdownLabel: string;
  countdownTone: CountdownTone;
  cueLabel: string;
  cueTone: "" | "alert" | "multi";
  focusCtaLabel: string;
  focusSubtitle: string;
  id: string;
  isAbnormal: boolean;
  isDone: boolean;
  isFocus: boolean;
  isLive: boolean;
  rowSubtitle: string;
  showNowLineBefore: boolean;
  statusBadgeLabel: string;
  statusBadgeTone: StatusBadgeTone;
  visit: CalendarVisitItem;
};

type CalendarVisitStatus = "COMPLETED" | "IN_SERVICE" | "PENDING";

type CountdownTone = "abnormal" | "default" | "live" | "soon";

type PendingBannerTone = "amber" | "sage";

type ScheduleNavBarInput = {
  capsuleHeight: number;
  capsuleRightInset: number;
  capsuleTop: number;
  navBottomPadding: number;
};

type ScheduleViewportInput = {
  safeAreaBottom: number;
  safeAreaLeft: number;
  safeAreaRight: number;
};

type StatusBadgeTone = "abnormal" | "done" | "live" | "pending";

type VisitNavigationTarget = Pick<
  CalendarVisitItem,
  | "addressDetail"
  | "addressMasked"
  | "community"
  | "latitude"
  | "locationName"
  | "longitude"
>;

const CALENDAR_ORDER_STATUSES = new Set([
  "BOOKED",
  "COMPLETED",
  "DISPUTED",
  "IN_SERVICE",
  "PENDING_CONFIRM",
  "REFUNDING",
  "SETTLED",
]);

const DATE_ISO_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_START_TIME = "09:00";
const MIN_NAV_TOUCH_HEIGHT = 44;

const extractStartTime = (timeWindow?: string): string => {
  const trimmed = (timeWindow ?? "").trim();
  const match = /(\d{1,2}):(\d{2})/.exec(trimmed);

  if (!match) {
    return DEFAULT_START_TIME;
  }

  const hours = Number(match[1]);
  const minutes = Number(match[2]);

  if (
    !Number.isFinite(hours) ||
    !Number.isFinite(minutes) ||
    hours < 0 ||
    hours > 23 ||
    minutes < 0 ||
    minutes > 59
  ) {
    return DEFAULT_START_TIME;
  }

  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
};

const normalizePetSpecies = (species?: string): "cat" | "dog" => {
  const normalized = (species ?? "").trim().toLowerCase();

  if (
    normalized === "dog" ||
    normalized === "狗" ||
    normalized.includes("dog") ||
    normalized.includes("狗")
  ) {
    return "dog";
  }

  return "cat";
};

const normalizeVisitStatus = (status: string): CalendarVisitStatus => {
  if (status === "COMPLETED") {
    return "COMPLETED";
  }

  if (status === "IN_SERVICE") {
    return "IN_SERVICE";
  }

  return "PENDING";
};

const inferFallbackVisitStatus = (taskStatus: string): CalendarVisitStatus => {
  if (
    taskStatus === "COMPLETED" ||
    taskStatus === "SETTLED" ||
    taskStatus === "PENDING_CONFIRM"
  ) {
    return "COMPLETED";
  }

  if (taskStatus === "IN_SERVICE") {
    return "IN_SERVICE";
  }

  return "PENDING";
};

const resolveDotTone = (
  visitStatus: CalendarVisitStatus,
  isAbnormal: boolean,
  hasSpecialFlags: boolean,
): CalendarDotTone => {
  if (isAbnormal) {
    return "alert";
  }

  if (visitStatus === "COMPLETED") {
    return "done";
  }

  if (hasSpecialFlags) {
    return "alert";
  }

  return "active";
};

const buildVisitNote = (task: DecoratedTask, petFlags: string[]): string => {
  const parts: string[] = [];

  if (petFlags.length > 0) {
    parts.push(petFlags.join(" · "));
  }

  const taskNote = (task.note ?? "").trim();

  if (taskNote) {
    parts.push(taskNote);
  }

  const petNote = (task.pet.note ?? "").trim();

  if (petNote && petNote !== taskNote) {
    parts.push(petNote);
  }

  return parts.join(" · ");
};

const isEligibleCalendarTask = (task: DecoratedTask): boolean => {
  if (!CALENDAR_ORDER_STATUSES.has(task.status)) {
    return false;
  }

  if (!task.orderId && !task.order) {
    return false;
  }

  if (task.myBid && task.myBid.status !== "WON") {
    return false;
  }

  return true;
};

const expandTasksToCalendarVisits = (
  tasks: readonly DecoratedTask[],
): CalendarVisitItem[] => {
  const visits: CalendarVisitItem[] = [];

  for (const task of tasks) {
    if (!isEligibleCalendarTask(task)) {
      continue;
    }

    const orderId = (task.orderId || task.order?.id || "").trim();

    if (!orderId) {
      continue;
    }

    const taskId = (task.id ?? "").trim();
    const isAbnormal =
      task.status === "DISPUTED" || task.status === "REFUNDING";
    const abnormalLabel: "" | "申诉中" | "退款中" =
      task.status === "DISPUTED"
        ? "申诉中"
        : task.status === "REFUNDING"
          ? "退款中"
          : "";
    const petFlags = Array.isArray(task.pet.flags)
      ? task.pet.flags
          .map((flag) => flag.trim())
          .filter((flag) => flag.length > 0)
      : [];
    const hasSpecialFlags = petFlags.length > 0;
    const shared = {
      abnormalLabel,
      addressDetail: (task.addressDetail ?? "").trim(),
      addressMasked: (task.addressMasked ?? "").trim(),
      community: (task.community ?? "").trim(),
      hasSpecialFlags,
      isAbnormal,
      latitude:
        typeof task.latitude === "number" && Number.isFinite(task.latitude)
          ? task.latitude
          : null,
      locationName: (task.locationName ?? "").trim(),
      longitude:
        typeof task.longitude === "number" && Number.isFinite(task.longitude)
          ? task.longitude
          : null,
      note: buildVisitNote(task, petFlags),
      orderStatus: task.status,
      ownerName: (task.ownerName ?? "").trim(),
      petName: (task.pet.name ?? "").trim() || "毛孩子",
      petPhotoUrl: task.pet.image,
      petSpecies: normalizePetSpecies(task.pet.species),
      serviceTitle: task.serviceTitle || "上门照护",
      visitTotal: Math.max(
        1,
        Number.isFinite(task.visitDays) ? Math.trunc(task.visitDays) : 0,
        task.visits.length,
      ),
    };
    const serviceDate = (task.serviceDate ?? "").trim();

    if (task.visits.length > 0) {
      for (const rawVisit of task.visits) {
        const dayIndex =
          Number.isFinite(rawVisit.dayIndex) && rawVisit.dayIndex >= 1
            ? Math.trunc(rawVisit.dayIndex)
            : 1;
        const rawDate = rawVisit.visitDate.trim();
        const date = DATE_ISO_PATTERN.test(rawDate)
          ? rawDate
          : DATE_ISO_PATTERN.test(serviceDate)
            ? addDays(serviceDate, dayIndex - 1)
            : "";

        if (!date) {
          continue;
        }

        const timeWindow = (
          rawVisit.timeWindow ||
          task.timeWindow ||
          ""
        ).trim();
        const visitStatus = normalizeVisitStatus(rawVisit.status);

        visits.push({
          ...shared,
          date,
          dayIndex,
          dotTone: resolveDotTone(visitStatus, isAbnormal, hasSpecialFlags),
          id: rawVisit.id || `${orderId}:day-${String(dayIndex)}`,
          orderId: (rawVisit.orderId || orderId).trim(),
          startTime: extractStartTime(timeWindow),
          status: visitStatus,
          taskId: (rawVisit.taskId || taskId).trim(),
          timeWindow,
          visitStatus,
        });
      }
    } else if (DATE_ISO_PATTERN.test(serviceDate)) {
      const timeWindow = (task.timeWindow ?? "").trim();
      const visitStatus = inferFallbackVisitStatus(task.status);

      visits.push({
        ...shared,
        date: serviceDate,
        dayIndex: 1,
        dotTone: resolveDotTone(visitStatus, isAbnormal, hasSpecialFlags),
        id: `${orderId}:day-1`,
        orderId,
        startTime: extractStartTime(timeWindow),
        status: visitStatus,
        taskId,
        timeWindow,
        visitStatus,
      });
    }
  }

  return sortCalendarVisits(visits);
};

const sortCalendarVisits = (
  visits: readonly CalendarVisitItem[],
): CalendarVisitItem[] =>
  visits.slice().sort((left, right) => {
    const dateDiff = left.date.localeCompare(right.date);

    if (dateDiff !== 0) {
      return dateDiff;
    }

    const timeDiff =
      timeToMinutes(left.startTime) - timeToMinutes(right.startTime);

    if (timeDiff !== 0) {
      return timeDiff;
    }

    const dayDiff = left.dayIndex - right.dayIndex;

    if (dayDiff !== 0) {
      return dayDiff;
    }

    return left.id.localeCompare(right.id);
  });

const resolveFocusCtaLabel = (visit: CalendarVisitItem): string => {
  if (visit.isAbnormal) {
    return "查看申诉";
  }

  if (visit.visitStatus === "IN_SERVICE") {
    return "继续履约";
  }

  if (visit.visitStatus === "COMPLETED") {
    return "查看凭证";
  }

  return "开始上门";
};

const buildDayTimeline = (
  visits: readonly CalendarVisitItem[],
  selectedDate: string,
  todayIso: string,
  nowMinutes: number,
): DayTimelineSummary => {
  const isToday = selectedDate === todayIso;
  const dayVisits = sortCalendarVisits(
    visits.filter((visit) => visit.date === selectedDate),
  );
  const doneCount = dayVisits.filter(
    (visit) => visit.visitStatus === "COMPLETED",
  ).length;
  const focusVisit =
    dayVisits.find((visit) => visit.visitStatus === "IN_SERVICE") ??
    dayVisits.find((visit) => visit.visitStatus === "PENDING") ??
    dayVisits.find((visit) => visit.isAbnormal) ??
    null;

  let nowLinePlaced = false;
  const items: TimelineItem[] = dayVisits.map((visit) => {
    const visitMinutes = timeToMinutes(visit.startTime);
    const showNowLineBefore =
      isToday && !nowLinePlaced && visitMinutes >= nowMinutes;

    if (showNowLineBefore) {
      nowLinePlaced = true;
    }

    const isDone = visit.visitStatus === "COMPLETED";
    const isLive = visit.visitStatus === "IN_SERVICE";
    const isFocus = focusVisit !== null && focusVisit.id === visit.id;

    let countdownLabel = visit.timeWindow || visit.startTime;
    let countdownTone: CountdownTone = "default";

    if (visit.isAbnormal) {
      countdownLabel = visit.abnormalLabel;
      countdownTone = "abnormal";
    } else if (isLive) {
      countdownLabel = "服务中";
      countdownTone = "live";
    } else if (isDone) {
      countdownLabel = "已完成";
      countdownTone = "default";
    } else if (isToday) {
      const delta = visitMinutes - nowMinutes;

      if (delta > 0 && delta < 120) {
        countdownLabel = `${String(delta)}分钟后`;
        countdownTone = "soon";
      }
    }

    let cueLabel = "";
    let cueTone: "" | "alert" | "multi" = "";

    if (!isDone && visit.hasSpecialFlags) {
      cueLabel =
        visit.visitTotal > 1
          ? `第 ${String(visit.dayIndex)}/${String(visit.visitTotal)} 天 · 特殊照护`
          : "特殊照护";
      cueTone = "alert";
    } else if (visit.visitTotal > 1) {
      cueLabel = `第 ${String(visit.dayIndex)}/${String(visit.visitTotal)} 天`;
      cueTone = "multi";
    }

    let statusBadgeLabel = "待上门";
    let statusBadgeTone: StatusBadgeTone = "pending";

    if (visit.isAbnormal) {
      statusBadgeLabel = visit.abnormalLabel;
      statusBadgeTone = "abnormal";
    } else if (isLive) {
      statusBadgeLabel = "服务中";
      statusBadgeTone = "live";
    } else if (isDone) {
      statusBadgeLabel = "已完成";
      statusBadgeTone = "done";
    }

    const locationLabel = visit.community || visit.addressMasked;
    const daySpanLabel =
      visit.visitTotal > 1
        ? `第 ${String(visit.dayIndex)}/${String(visit.visitTotal)} 天`
        : "";
    const focusSubtitle = [locationLabel, daySpanLabel, visit.serviceTitle]
      .filter(Boolean)
      .join(" · ");
    const rowSubtitle = [visit.serviceTitle, locationLabel]
      .filter(Boolean)
      .join(" · ");

    return {
      countdownLabel,
      countdownTone,
      cueLabel,
      cueTone,
      focusCtaLabel: resolveFocusCtaLabel(visit),
      focusSubtitle,
      id: visit.id,
      isAbnormal: visit.isAbnormal,
      isDone,
      isFocus,
      isLive,
      rowSubtitle,
      showNowLineBefore,
      statusBadgeLabel,
      statusBadgeTone,
      visit,
    };
  });

  const totalCount = dayVisits.length;
  const progressText =
    totalCount === 0
      ? "暂无排单"
      : doneCount > 0
        ? `已完成 ${String(doneCount)}/${String(totalCount)} 趟`
        : `待上门 ${String(totalCount)} 趟`;
  const showNowLineAtEnd = isToday && totalCount > 0 && !nowLinePlaced;

  return {
    doneCount,
    isToday,
    items,
    nowLabel: formatMinutesLabel(nowMinutes),
    progressText,
    showNowLineAtEnd,
    totalCount,
  };
};

const formatSinglePendingSubline = (task: DecoratedTask): string => {
  const petName = (task.pet.name ?? "").trim();
  const community = (task.community ?? "").trim();
  const schedule = [
    (task.serviceDateText || task.serviceDate || "").trim(),
    (task.timeWindow ?? "").trim(),
  ]
    .filter(Boolean)
    .join(" ");

  return (
    [petName, community, schedule].filter(Boolean).join(" · ") ||
    "点击查看任务详情"
  );
};

const buildPendingBanner = (
  tasks: readonly DecoratedTask[],
): null | PendingTasksBanner => {
  const directInvites: DecoratedTask[] = [];
  const pendingPayments: DecoratedTask[] = [];
  const activeBids: DecoratedTask[] = [];

  for (const task of tasks) {
    if (task.mode === "direct" && task.status === "BIDDING" && !task.myBid) {
      directInvites.push(task);
    } else if (
      task.status === "PENDING_PAYMENT" &&
      task.myBid?.status === "WON"
    ) {
      pendingPayments.push(task);
    } else if (task.status === "BIDDING" && task.myBid?.status === "ACTIVE") {
      activeBids.push(task);
    }
  }

  const prioritized = [...directInvites, ...pendingPayments, ...activeBids];
  const count = prioritized.length;
  const firstTask = prioritized[0];

  if (count === 0 || !firstTask) {
    return null;
  }

  let headline = "报价中 · 等待宠主选择";
  let tone: PendingBannerTone = "sage";

  if (directInvites.length > 0) {
    headline = "指定直约待确认";
    tone = "amber";
  } else if (pendingPayments.length > 0) {
    headline = "已中选 · 待宠主付款";
    tone = "amber";
  }

  const summaryParts: string[] = [];

  if (directInvites.length > 0) {
    summaryParts.push(`直约 ${String(directInvites.length)}`);
  }

  if (pendingPayments.length > 0) {
    summaryParts.push(`待付款 ${String(pendingPayments.length)}`);
  }

  if (activeBids.length > 0) {
    summaryParts.push(`报价中 ${String(activeBids.length)}`);
  }

  const subline =
    count === 1
      ? formatSinglePendingSubline(firstTask)
      : summaryParts.length > 1
        ? `${summaryParts.join(" · ")} · 点击查看全部`
        : `共 ${String(count)} 笔待成单任务 · 点击查看全部`;

  return {
    count,
    headline,
    singleTaskId: count === 1 ? (firstTask.id ?? null) : null,
    subline,
    tone,
  };
};

const buildFulfillUrl = (orderId: string, dayIndex: number): string => {
  const safeDay =
    Number.isFinite(dayIndex) && dayIndex >= 1 ? Math.trunc(dayIndex) : 1;

  return `/pages/student/fulfill/index?id=${encodeURIComponent(orderId)}&day=${String(safeDay)}`;
};

const computeScheduleNavLayout = (
  nav: ScheduleNavBarInput,
  viewport: ScheduleViewportInput,
): ScheduleNavLayout => {
  const capsuleHeight = Math.max(1, Math.round(nav.capsuleHeight));
  const capsuleTop = Math.max(0, Math.round(nav.capsuleTop));
  const desiredBarHeight = Math.max(capsuleHeight, MIN_NAV_TOUCH_HEIGHT);
  const maxHalfExtra = Math.max(
    0,
    Math.min(Math.floor((desiredBarHeight - capsuleHeight) / 2), capsuleTop),
  );
  const barHeight = capsuleHeight + maxHalfExtra * 2;
  const topPadding = capsuleTop - maxHalfExtra;
  const bottomPadding = Math.max(
    2,
    Math.round(nav.navBottomPadding) - maxHalfExtra,
  );
  const leftInset = Math.max(16, viewport.safeAreaLeft + 16);
  const rightInset = Math.max(
    nav.capsuleRightInset,
    viewport.safeAreaRight + 16,
  );
  const weekSideInset = Math.max(
    10,
    viewport.safeAreaLeft + 8,
    viewport.safeAreaRight + 8,
  );

  return {
    barHeight,
    barStyle: `height:${String(barHeight)}px;padding-left:${String(leftInset)}px;padding-right:${String(rightInset)}px;`,
    bottomPadding,
    bottomSpacerStyle: `height:${String(24 + Math.min(16, Math.max(0, viewport.safeAreaBottom)))}px;`,
    topPadding,
    weekStripStyle: `padding-left:${String(weekSideInset)}px;padding-right:${String(weekSideInset)}px;`,
  };
};

const getSitterMonogram = (name?: null | string): string => {
  const trimmed = (name ?? "").trim();

  if (!trimmed) {
    return "宠";
  }

  return trimmed.slice(0, 1).toUpperCase();
};

const openVisitNavigation = (
  visit: VisitNavigationTarget,
  onToast?: (message: string) => void,
): void => {
  const notify =
    onToast ??
    ((title: string) => {
      void wx.showToast({ icon: "none", title });
    });
  const address =
    visit.addressDetail.trim() ||
    visit.community.trim() ||
    visit.addressMasked.trim();
  const copyAddress = (): void => {
    if (!address) {
      notify("暂未获取上门地址");
      return;
    }

    void wx.setClipboardData({
      data: address,
      fail: () => {
        notify("复制地址失败");
      },
      success: () => {
        notify("已复制地址，可粘贴至地图导航");
      },
    });
  };

  if (
    typeof visit.latitude === "number" &&
    Number.isFinite(visit.latitude) &&
    typeof visit.longitude === "number" &&
    Number.isFinite(visit.longitude)
  ) {
    void wx.openLocation({
      address,
      fail: copyAddress,
      latitude: visit.latitude,
      longitude: visit.longitude,
      name: visit.locationName.trim() || visit.community.trim() || address,
      scale: 16,
    });
  } else {
    copyAddress();
  }
};

export {
  buildDayTimeline,
  buildFulfillUrl,
  buildPendingBanner,
  computeScheduleNavLayout,
  expandTasksToCalendarVisits,
  extractStartTime,
  getSitterMonogram,
  openVisitNavigation,
  sortCalendarVisits,
};
