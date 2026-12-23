export type CalendarDotTone = "active" | "alert" | "done";

export type WeekCarouselPane = {
  days: WeekDayCell[];
  slot: WeekSlotIndex;
  weekStart: string;
};

export type WeekHeaderColumn = {
  date: string;
  dow: number;
  isToday: boolean;
  label: string;
};

export type WeekSlotIndex = 0 | 1 | 2;

type CalendarVisitLike = {
  date: string;
  dotTone?: CalendarDotTone;
  status?: string;
};

type WeekDayCell = {
  date: string;
  dayNumber: number;
  dots: Array<{ tone: CalendarDotTone }>;
  dowLabel: string;
  isSelected: boolean;
  isToday: boolean;
  visitCount: number;
};

type WeekdayOption = {
  dow: number;
  fullLabel: string;
  shortLabel: string;
};

type WeekJumpPlan = {
  direction: -1 | 0 | 1;
  needsRefresh: boolean;
  nextSlot: WeekSlotIndex;
  panes: WeekCarouselPane[];
};

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;
const WEEK_CAROUSEL_SLOTS: readonly WeekSlotIndex[] = [0, 1, 2];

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

const formatMonthLabel = (isoOrMonth: string): string => {
  const match = /^(\d{4})-(\d{2})/.exec(isoOrMonth.trim());

  if (!match) {
    return "";
  }

  return `${match[1]}年${String(Number(match[2]))}月`;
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

const resolveVisitDotTone = (visit: CalendarVisitLike): CalendarDotTone => {
  if (visit.dotTone) {
    return visit.dotTone;
  }

  if (visit.status === "COMPLETED" || visit.status === "done") {
    return "done";
  }

  return "active";
};

const buildWeekDays = (
  weekStartIso: string,
  selectedDate: string,
  todayIso: string,
  visits: readonly CalendarVisitLike[],
): WeekDayCell[] => {
  const cells: WeekDayCell[] = [];

  for (let index = 0; index < 7; index += 1) {
    const date = addDays(weekStartIso, index);
    const parsed = parseIsoDate(date);
    const dayVisits = visits.filter((visit) => visit.date === date);
    const weekday = WEEKDAYS[index];
    const dots: Array<{ tone: CalendarDotTone }> = dayVisits
      .slice(0, 3)
      .map((visit) => ({ tone: resolveVisitDotTone(visit) }));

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
  visits: readonly CalendarVisitLike[],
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
  visits: readonly CalendarVisitLike[],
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

export {
  addDays,
  buildWeekCarouselPanes,
  buildWeekDays,
  buildWeekHeaderColumns,
  formatCnDate,
  formatIsoDate,
  formatMinutesLabel,
  formatMonthLabel,
  getNowMinutes,
  getTodayIso,
  normalizeWeekSlotIndex,
  parseIsoDate,
  planWeekCarouselJump,
  resolveCircularWeekDelta,
  startOfWeek,
  timeToMinutes,
  WEEKDAYS,
};
