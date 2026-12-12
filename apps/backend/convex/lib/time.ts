export const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;

export type ShanghaiDateParts = {
  day: number;
  hour: number;
  minute: number;
  month: number;
  second: number;
  weekday: number;
  year: number;
};

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_START_PATTERN = /^(\d{2}):(\d{2})(?:-(\d{2}):(\d{2}))?$/;
const WEEKDAY_LABELS = [
  "周日",
  "周一",
  "周二",
  "周三",
  "周四",
  "周五",
  "周六",
] as const;

const pad2 = (value: number): string => String(value).padStart(2, "0");

export const getShanghaiDateParts = (ms: number): ShanghaiDateParts => {
  const shifted = new Date(ms + SHANGHAI_OFFSET_MS);

  return {
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    month: shifted.getUTCMonth() + 1,
    second: shifted.getUTCSeconds(),
    weekday: shifted.getUTCDay(),
    year: shifted.getUTCFullYear(),
  };
};

export const getShanghaiDateString = (ms: number): string => {
  const parts = getShanghaiDateParts(ms);

  return `${String(parts.year)}-${pad2(parts.month)}-${pad2(parts.day)}`;
};

export const formatShanghaiDateTime = (ms: number): string => {
  const parts = getShanghaiDateParts(ms);

  return `${String(parts.year)}-${pad2(parts.month)}-${pad2(parts.day)} ${pad2(parts.hour)}:${pad2(parts.minute)}`;
};

export const parseShanghaiDateStartMs = (dateStr: string): null | number => {
  const match = DATE_PATTERN.exec(dateStr.trim());

  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  const utcMidnight = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
  const check = new Date(utcMidnight);

  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    return null;
  }

  return utcMidnight - SHANGHAI_OFFSET_MS;
};

export const parseShanghaiDateTimeMs = (
  dateStr: string,
  timeStr: string,
): null | number => {
  const dayStartMs = parseShanghaiDateStartMs(dateStr);

  if (dayStartMs === null) {
    return null;
  }

  const match = TIME_START_PATTERN.exec(timeStr.trim());

  if (!match) {
    return null;
  }

  const hour = Number(match[1]);
  const minute = Number(match[2]);

  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return null;
  }

  if (match[3] !== undefined && match[4] !== undefined) {
    const endHour = Number(match[3]);
    const endMinute = Number(match[4]);

    if (endHour < 0 || endHour > 23 || endMinute < 0 || endMinute > 59) {
      return null;
    }
  }

  return dayStartMs + (hour * 60 + minute) * 60 * 1000;
};

export const formatShanghaiMonthDay = (ms: number): string => {
  const parts = getShanghaiDateParts(ms);

  return `${String(parts.month)}月${String(parts.day)}日`;
};

export const formatShanghaiDateOption = (
  ms: number,
): { date: string; label: string; weekday: string } => {
  const parts = getShanghaiDateParts(ms);
  const weekday = WEEKDAY_LABELS[parts.weekday] ?? "周日";

  return {
    date: `${String(parts.year)}-${pad2(parts.month)}-${pad2(parts.day)}`,
    label: `${pad2(parts.month)}-${pad2(parts.day)}`,
    weekday,
  };
};

export const toIsoString = (ms: number): string => {
  return new Date(ms).toISOString();
};

export const toNullableIsoString = (
  ms: null | number | undefined,
): null | string => {
  if (ms === null || ms === undefined) {
    return null;
  }

  return new Date(ms).toISOString();
};
