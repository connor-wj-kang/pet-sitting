import { describe, expect, test } from "vitest";

import {
  formatShanghaiDateOption,
  formatShanghaiDateTime,
  formatShanghaiMonthDay,
  getShanghaiDateParts,
  getShanghaiDateString,
  parseShanghaiDateStartMs,
  parseShanghaiDateTimeMs,
  SHANGHAI_OFFSET_MS,
  toIsoString,
  toNullableIsoString,
} from "./time";

describe("lib/time", () => {
  test("converts timestamps to Asia/Shanghai date parts and strings", () => {
    const utcMs = Date.UTC(2026, 11, 10, 16, 30, 5);

    expect(SHANGHAI_OFFSET_MS).toBe(8 * 60 * 60 * 1000);
    expect(getShanghaiDateParts(utcMs)).toEqual({
      day: 11,
      hour: 0,
      minute: 30,
      month: 12,
      second: 5,
      weekday: 5,
      year: 2026,
    });
    expect(getShanghaiDateString(utcMs)).toBe("2026-12-11");
    expect(formatShanghaiDateTime(utcMs)).toBe("2026-12-11 00:30");
    expect(formatShanghaiMonthDay(utcMs)).toBe("12月11日");
    expect(formatShanghaiDateOption(utcMs)).toEqual({
      date: "2026-12-11",
      label: "12-11",
      weekday: "周五",
    });
  });

  test("parses valid and rejects invalid Shanghai dates", () => {
    const startMs = parseShanghaiDateStartMs("2026-12-11");

    expect(startMs).toBe(Date.UTC(2026, 11, 10, 16, 0, 0, 0));
    expect(parseShanghaiDateStartMs("2026-02-29")).toBeNull();
    expect(parseShanghaiDateStartMs("2026-13-01")).toBeNull();
    expect(parseShanghaiDateStartMs("2026-00-10")).toBeNull();
    expect(parseShanghaiDateStartMs("not-a-date")).toBeNull();
  });

  test("parses Shanghai date + time / timeWindow strings", () => {
    const expected =
      Date.UTC(2026, 11, 10, 16, 0, 0, 0) + (9 * 60 + 30) * 60 * 1000;

    expect(parseShanghaiDateTimeMs("2026-12-11", "09:30")).toBe(expected);
    expect(parseShanghaiDateTimeMs("2026-12-11", "09:30-11:30")).toBe(expected);
    expect(parseShanghaiDateTimeMs("2026-02-30", "09:30")).toBeNull();
    expect(parseShanghaiDateTimeMs("2026-12-11", "25:00")).toBeNull();
    expect(parseShanghaiDateTimeMs("2026-12-11", "09:30-25:00")).toBeNull();
    expect(parseShanghaiDateTimeMs("2026-12-11", "bad")).toBeNull();
  });

  test("formats ISO and nullable ISO timestamps", () => {
    const ms = Date.UTC(2026, 11, 10, 8, 0, 0, 0);

    expect(toIsoString(ms)).toBe("2026-12-10T08:00:00.000Z");
    expect(toNullableIsoString(ms)).toBe("2026-12-10T08:00:00.000Z");
    expect(toNullableIsoString(null)).toBeNull();
    expect(toNullableIsoString(undefined)).toBeNull();
  });
});
