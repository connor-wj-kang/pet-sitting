import type {
  BatchVisitSlotInput,
  SitterVisit,
  TwoWeekGridCell,
  VisitWindowOption,
  WeekCarouselPane,
  WeekDayCell,
  WeekdayOption,
  WeekHeaderColumn,
  WeekJumpPlan,
  WeekSlotIndex,
  WindowConflict,
} from "./types.js";

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;
const CONFLICT_THRESHOLD = 3;

const MORNING_WINDOW: VisitWindowOption = {
  defaultStart: "08:30",
  endMinutes: 11 * 60,
  hoursLabel: "07:00–10:00",
  id: "morning",
  label: "早时段",
  startMinutes: 7 * 60,
};

const EVENING_WINDOW: VisitWindowOption = {
  defaultStart: "18:00",
  endMinutes: 21 * 60,
  hoursLabel: "17:00–20:00",
  id: "evening",
  label: "晚时段",
  startMinutes: 17 * 60,
};

const VISIT_WINDOWS: readonly VisitWindowOption[] = [
  MORNING_WINDOW,
  {
    defaultStart: "12:30",
    endMinutes: 14 * 60,
    hoursLabel: "11:00–14:00",
    id: "midday",
    label: "午时段",
    startMinutes: 11 * 60,
  },
  {
    defaultStart: "15:30",
    endMinutes: 17 * 60,
    hoursLabel: "14:00–17:00",
    id: "afternoon",
    label: "下午",
    startMinutes: 14 * 60,
  },
  EVENING_WINDOW,
];

const WEEKDAYS: readonly WeekdayOption[] = [
  { dow: 1, fullLabel: "周一", shortLabel: "一" },
  { dow: 2, fullLabel: "周二", shortLabel: "二" },
  { dow: 3, fullLabel: "周三", shortLabel: "三" },
  { dow: 4, fullLabel: "周四", shortLabel: "四" },
  { dow: 5, fullLabel: "周五", shortLabel: "五" },
  { dow: 6, fullLabel: "周六", shortLabel: "六" },
  { dow: 0, fullLabel: "周日", shortLabel: "日" },
];

const padTwo = (value: number): string => String(value).padStart(2, "0");

const getTodayIso = (nowMs: number = Date.now()): string => {
  const shanghai = new Date(nowMs + SHANGHAI_OFFSET_MS);

  return `${String(shanghai.getUTCFullYear())}-${padTwo(shanghai.getUTCMonth() + 1)}-${padTwo(shanghai.getUTCDate())}`;
};

const getNowMinutes = (nowMs: number = Date.now()): number => {
  const shanghai = new Date(nowMs + SHANGHAI_OFFSET_MS);

  return shanghai.getUTCHours() * 60 + shanghai.getUTCMinutes();
};

const formatMinutesLabel = (minutes: number): string => {
  const safe = Math.max(0, Math.min(23 * 60 + 59, Math.floor(minutes)));
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;

  return `${padTwo(hours)}:${padTwo(mins)}`;
};

const parseIsoDate = (iso: string): Date => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());

  if (!match) {
    return new Date(Date.UTC(1970, 0, 1));
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  return new Date(Date.UTC(year, month - 1, day));
};

const formatIsoDate = (date: Date): string =>
  `${String(date.getUTCFullYear())}-${padTwo(date.getUTCMonth() + 1)}-${padTwo(date.getUTCDate())}`;

const addDays = (iso: string, days: number): string => {
  const date = parseIsoDate(iso);
  date.setUTCDate(date.getUTCDate() + days);

  return formatIsoDate(date);
};

const startOfWeek = (iso: string): string => {
  const date = parseIsoDate(iso);
  const dow = date.getUTCDay();
  const offset = dow === 0 ? -6 : 1 - dow;
  date.setUTCDate(date.getUTCDate() + offset);

  return formatIsoDate(date);
};

const formatCnDate = (iso: string): string => {
  const date = parseIsoDate(iso);

  return `${String(date.getUTCMonth() + 1)}月${String(date.getUTCDate())}日`;
};

const formatDateSpan = (dates: readonly string[]): string => {
  const uniqueSorted = Array.from(new Set(dates.filter(Boolean))).sort();

  if (uniqueSorted.length === 0) {
    return "";
  }

  const firstIso = uniqueSorted[0];
  const lastIso = uniqueSorted[uniqueSorted.length - 1];

  if (!firstIso || !lastIso) {
    return "";
  }

  if (firstIso === lastIso) {
    return formatCnDate(firstIso);
  }

  const firstDate = parseIsoDate(firstIso);
  const lastDate = parseIsoDate(lastIso);

  if (
    firstDate.getUTCFullYear() === lastDate.getUTCFullYear() &&
    firstDate.getUTCMonth() === lastDate.getUTCMonth()
  ) {
    return `${String(firstDate.getUTCMonth() + 1)}月${String(firstDate.getUTCDate())}–${String(lastDate.getUTCDate())}日`;
  }

  return `${formatCnDate(firstIso)}–${formatCnDate(lastIso)}`;
};

const getMonthKey = (iso: string): string => {
  const match = /^(\d{4}-\d{2})/.exec(iso.trim());

  return match?.[1] ?? "";
};

const formatMonthLabel = (isoOrMonth: string): string => {
  const match = /^(\d{4})-(\d{2})/.exec(isoOrMonth.trim());

  if (!match) {
    return "";
  }

  return `${match[1]}年${String(Number(match[2]))}月`;
};

const shiftMonth = (monthKey: string, deltaMonths: number): string => {
  const match = /^(\d{4})-(\d{2})/.exec(monthKey.trim());

  if (!match) {
    return monthKey;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const shifted = new Date(Date.UTC(year, month - 1 + deltaMonths, 1));

  return `${String(shifted.getUTCFullYear())}-${padTwo(shifted.getUTCMonth() + 1)}`;
};

const timeToMinutes = (hhmm: string): number => {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());

  if (!match) {
    return 0;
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
    return 0;
  }

  return hours * 60 + minutes;
};

const getWindowForTime = (hhmm: string): VisitWindowOption => {
  const minutes = timeToMinutes(hhmm);

  for (const option of VISIT_WINDOWS) {
    if (minutes >= option.startMinutes && minutes < option.endMinutes) {
      return option;
    }
  }

  return minutes < MORNING_WINDOW.startMinutes
    ? MORNING_WINDOW
    : EVENING_WINDOW;
};

const buildWeekDays = (
  weekStartIso: string,
  selectedDate: string,
  todayIso: string,
  visits: readonly SitterVisit[],
): WeekDayCell[] => {
  const cells: WeekDayCell[] = [];

  for (let index = 0; index < 7; index += 1) {
    const date = addDays(weekStartIso, index);
    const parsed = parseIsoDate(date);
    const dayVisits = visits.filter((visit) => visit.date === date);
    const weekday = WEEKDAYS[index];
    const dots: Array<{ tone: "active" | "done" | "meds" }> = dayVisits
      .slice(0, 3)
      .map((visit) => {
        if (visit.status === "done") {
          return { tone: "done" };
        }

        if (visit.tags.includes("meds")) {
          return { tone: "meds" };
        }

        return { tone: "active" };
      });

    cells.push({
      date,
      dayNumber: parsed.getUTCDate(),
      dots,
      dowLabel: weekday ? weekday.shortLabel : "",
      isSelected: date === selectedDate,
      isToday: date === todayIso,
      visitCount: dayVisits.length,
    });
  }

  return cells;
};

const WEEK_CAROUSEL_SLOTS: readonly WeekSlotIndex[] = [0, 1, 2];

const normalizeWeekSlotIndex = (index: number): WeekSlotIndex => {
  const normalized = Number.isFinite(index)
    ? ((Math.trunc(index) % 3) + 3) % 3
    : 0;

  return normalized === 1 ? 1 : normalized === 2 ? 2 : 0;
};

const resolveCircularWeekDelta = (
  fromSlot: WeekSlotIndex,
  toSlot: WeekSlotIndex,
): -1 | 0 | 1 => {
  const step = (toSlot - fromSlot + 3) % 3;

  return step === 1 ? 1 : step === 2 ? -1 : 0;
};

const buildWeekHeaderColumns = (
  weekStartIso: string,
  todayIso: string,
): WeekHeaderColumn[] =>
  WEEKDAYS.map((weekday, index) => {
    const date = addDays(weekStartIso, index);

    return {
      date,
      dow: weekday.dow,
      isToday: date === todayIso,
      label: weekday.shortLabel,
    };
  });

const buildWeekCarouselPanes = (
  weekStartIso: string,
  activeSlot: WeekSlotIndex,
  selectedDate: string,
  todayIso: string,
  visits: readonly SitterVisit[],
): WeekCarouselPane[] =>
  WEEK_CAROUSEL_SLOTS.map((slot) => {
    const weekDelta = resolveCircularWeekDelta(activeSlot, slot);
    const weekStart =
      weekDelta === 0 ? weekStartIso : addDays(weekStartIso, weekDelta * 7);

    return {
      days: buildWeekDays(weekStart, selectedDate, todayIso, visits),
      slot,
      weekStart,
    };
  });

const planWeekCarouselJump = (
  currentWeekStart: string,
  currentSlot: WeekSlotIndex,
  targetWeekStart: string,
  selectedDate: string,
  todayIso: string,
  visits: readonly SitterVisit[],
): WeekJumpPlan => {
  const direction: -1 | 0 | 1 =
    targetWeekStart === currentWeekStart
      ? 0
      : targetWeekStart > currentWeekStart
        ? 1
        : -1;
  const nextSlot = normalizeWeekSlotIndex(currentSlot + direction);
  const needsRefresh =
    direction !== 0 &&
    targetWeekStart !== addDays(currentWeekStart, direction * 7);
  const oppositeWeekStart = needsRefresh
    ? addDays(targetWeekStart, direction * 7)
    : "";

  return {
    direction,
    needsRefresh,
    nextSlot,
    panes: needsRefresh
      ? WEEK_CAROUSEL_SLOTS.map((slot) => {
          const weekStart =
            slot === currentSlot
              ? currentWeekStart
              : slot === nextSlot
                ? targetWeekStart
                : oppositeWeekStart;

          return {
            days: buildWeekDays(
              weekStart,
              slot === nextSlot ? selectedDate : "",
              todayIso,
              visits,
            ),
            slot,
            weekStart,
          };
        })
      : buildWeekCarouselPanes(
          targetWeekStart,
          nextSlot,
          selectedDate,
          todayIso,
          visits,
        ),
  };
};

const buildTwoWeekGrid = (
  startIso: string,
  selectedDates: readonly string[],
  todayIso: string,
): TwoWeekGridCell[] => {
  const selectedSet = new Set(selectedDates);
  const cells: TwoWeekGridCell[] = [];

  for (let index = 0; index < 14; index += 1) {
    const date = addDays(startIso, index);
    const parsed = parseIsoDate(date);
    cells.push({
      date,
      dayNumber: parsed.getUTCDate(),
      isSelected: selectedSet.has(date),
      isToday: date === todayIso,
    });
  }

  return cells;
};

const expandRecurringDates = (
  startIso: string,
  weekdays: readonly number[],
  weeks: number,
): string[] => {
  const safeWeeks = Math.max(1, Math.min(12, Math.floor(weeks)));
  const dowSet = new Set(weekdays);
  const dates: string[] = [];

  for (let offset = 0; offset < safeWeeks * 7; offset += 1) {
    const iso = addDays(startIso, offset);

    if (dowSet.has(parseIsoDate(iso).getUTCDay())) {
      dates.push(iso);
    }
  }

  return dates;
};

const detectWindowConflict = (
  visits: readonly SitterVisit[],
  dates: readonly string[],
  slots: readonly BatchVisitSlotInput[],
  compound?: string,
): null | WindowConflict => {
  const normalizedCompound = (compound ?? "").trim();

  for (const date of dates) {
    for (const slot of slots) {
      const windowOption = getWindowForTime(slot.start);
      const existing = visits.filter((visit) => {
        if (visit.date !== date) {
          return false;
        }

        const visitMins = timeToMinutes(visit.start);

        return (
          visitMins >= windowOption.startMinutes &&
          visitMins < windowOption.endMinutes
        );
      });

      if (existing.length >= CONFLICT_THRESHOLD) {
        const sameCompoundCount = normalizedCompound
          ? existing.filter((visit) => visit.area === normalizedCompound).length
          : 0;
        const suffix =
          sameCompoundCount > 0
            ? `（含同小区 ${String(sameCompoundCount)} 单）`
            : "";

        return {
          count: existing.length,
          date,
          message: `${formatCnDate(date)} ${windowOption.label}已有 ${String(existing.length)} 单${suffix}`,
          sameCompoundCount,
          windowId: windowOption.id,
          windowLabel: windowOption.label,
        };
      }
    }
  }

  return null;
};

export {
  addDays,
  buildTwoWeekGrid,
  buildWeekCarouselPanes,
  buildWeekDays,
  buildWeekHeaderColumns,
  detectWindowConflict,
  expandRecurringDates,
  formatCnDate,
  formatDateSpan,
  formatIsoDate,
  formatMinutesLabel,
  formatMonthLabel,
  getMonthKey,
  getNowMinutes,
  getTodayIso,
  getWindowForTime,
  normalizeWeekSlotIndex,
  parseIsoDate,
  planWeekCarouselJump,
  resolveCircularWeekDelta,
  shiftMonth,
  startOfWeek,
  timeToMinutes,
  VISIT_WINDOWS,
  WEEKDAYS,
};
