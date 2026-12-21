import type { SitterVisit } from "@miniprogram/utils/v2/types.js";

import {
  addDays,
  buildTwoWeekGrid,
  buildWeekDays,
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
  parseIsoDate,
  shiftMonth,
  startOfWeek,
  timeToMinutes,
  VISIT_WINDOWS,
  WEEKDAYS,
} from "@miniprogram/utils/v2/calendar.js";
import { describe, expect, it, vi } from "vitest";

const makeVisit = (overrides: Partial<SitterVisit> = {}): SitterVisit => ({
  accessHint: "密码锁",
  address: "绿城桂花城 6栋1402",
  area: "绿城桂花城",
  batchId: null,
  checklist: [],
  clientId: "c1",
  date: "2030-06-15",
  durationMinutes: 30,
  hasAccessCode: true,
  id: "v1",
  invoiceShareCode: "inv_1",
  latitude: null,
  longitude: null,
  note: "",
  owner: "陈女士",
  paid: false,
  pet: "巴尼",
  petIds: ["p1"],
  photoPath: "",
  photoPaths: [],
  photoUrl: "",
  photoUrls: [],
  rateFen: 6800,
  reportShareCode: "",
  service: "上门喂猫",
  species: "cat",
  start: "08:30",
  status: "upcoming",
  tags: [],
  tripId: null,
  vet: "",
  ...overrides,
});

describe("miniprogram utils/v2/calendar", () => {
  it("resolves today ISO and current minutes in Asia/Shanghai regardless of UTC rollover", () => {
    const baseNow = Date.now();
    const expectedFromNow = new Date(baseNow + 8 * 60 * 60 * 1000);
    const expectedIso = `${String(expectedFromNow.getUTCFullYear())}-${String(expectedFromNow.getUTCMonth() + 1).padStart(2, "0")}-${String(expectedFromNow.getUTCDate()).padStart(2, "0")}`;
    expect(getTodayIso()).toBe(expectedIso);
    expect(getNowMinutes()).toBe(
      expectedFromNow.getUTCHours() * 60 + expectedFromNow.getUTCMinutes(),
    );

    vi.setSystemTime(Date.parse("2030-06-15T16:05:00.000Z"));
    expect(getTodayIso()).toBe("2030-06-16");
    expect(getNowMinutes()).toBe(5);
    expect(formatMinutesLabel(getNowMinutes())).toBe("00:05");
    expect(formatMinutesLabel(-10)).toBe("00:00");
    expect(formatMinutesLabel(25 * 60)).toBe("23:59");
  });

  it("parses, formats, adds days, and computes Monday week starts across year & leap boundaries", () => {
    const parsed = parseIsoDate("2032-02-28");
    expect(formatIsoDate(parsed)).toBe("2032-02-28");
    expect(formatIsoDate(parseIsoDate("invalid"))).toBe("1970-01-01");

    expect(addDays("2032-02-28", 1)).toBe("2032-02-29");
    expect(addDays("2032-02-28", 2)).toBe("2032-03-01");
    expect(addDays("2030-12-31", 1)).toBe("2031-01-01");
    expect(addDays("2030-01-01", -1)).toBe("2029-12-31");

    expect(startOfWeek("2030-06-17")).toBe("2030-06-17");
    expect(startOfWeek("2030-06-20")).toBe("2030-06-17");
    expect(startOfWeek("2030-06-23")).toBe("2030-06-17");
  });

  it("formats Chinese dates, date spans, month keys, and shifted months", () => {
    expect(formatCnDate("2030-06-05")).toBe("6月5日");
    expect(formatDateSpan([])).toBe("");
    expect(formatDateSpan(["2030-06-15"])).toBe("6月15日");
    expect(formatDateSpan(["2030-06-18", "2030-06-15", "2030-06-15"])).toBe(
      "6月15–18日",
    );
    expect(formatDateSpan(["2030-06-30", "2030-07-02"])).toBe("6月30日–7月2日");
    expect(formatDateSpan(["2030-12-30", "2031-01-02"])).toBe(
      "12月30日–1月2日",
    );

    expect(getMonthKey("2030-06-15")).toBe("2030-06");
    expect(getMonthKey("bad")).toBe("");
    expect(formatMonthLabel("2030-06")).toBe("2030年6月");
    expect(formatMonthLabel("2030-12-21")).toBe("2030年12月");
    expect(formatMonthLabel("bad")).toBe("");

    expect(shiftMonth("2030-12", 1)).toBe("2031-01");
    expect(shiftMonth("2030-01", -1)).toBe("2029-12");
    expect(shiftMonth("bad", 1)).toBe("bad");
  });

  it("converts HH:mm strings and maps times to the 4 visit windows", () => {
    expect(VISIT_WINDOWS).toHaveLength(4);
    expect(WEEKDAYS).toHaveLength(7);

    expect(timeToMinutes("08:30")).toBe(510);
    expect(timeToMinutes("00:00")).toBe(0);
    expect(timeToMinutes("23:59")).toBe(1439);
    expect(timeToMinutes("24:00")).toBe(0);
    expect(timeToMinutes("10:99")).toBe(0);
    expect(timeToMinutes("invalid")).toBe(0);

    expect(getWindowForTime("06:15").id).toBe("morning");
    expect(getWindowForTime("08:30").id).toBe("morning");
    expect(getWindowForTime("12:00").id).toBe("midday");
    expect(getWindowForTime("15:30").id).toBe("afternoon");
    expect(getWindowForTime("18:30").id).toBe("evening");
    expect(getWindowForTime("22:00").id).toBe("evening");
  });

  it("builds 7-day week strips with up to 3 prioritized dots and 14-day grids", () => {
    const visits = [
      makeVisit({ date: "2030-06-17", id: "v1", status: "done" }),
      makeVisit({
        date: "2030-06-17",
        id: "v2",
        status: "upcoming",
        tags: ["meds"],
      }),
      makeVisit({ date: "2030-06-17", id: "v3", status: "upcoming" }),
      makeVisit({ date: "2030-06-17", id: "v4", status: "upcoming" }),
    ];

    const week = buildWeekDays(
      "2030-06-17",
      "2030-06-18",
      "2030-06-17",
      visits,
    );
    expect(week).toHaveLength(7);
    expect(week[0]).toEqual({
      date: "2030-06-17",
      dayNumber: 17,
      dots: [{ tone: "done" }, { tone: "meds" }, { tone: "active" }],
      dowLabel: "一",
      isSelected: false,
      isToday: true,
      visitCount: 4,
    });
    expect(week[1]?.isSelected).toBe(true);
    expect(week[6]?.dowLabel).toBe("日");

    const grid = buildTwoWeekGrid(
      "2030-06-17",
      ["2030-06-17", "2030-06-25"],
      "2030-06-18",
    );
    expect(grid).toHaveLength(14);
    expect(grid[0]?.isSelected).toBe(true);
    expect(grid[1]?.isToday).toBe(true);
    expect(grid[8]?.isSelected).toBe(true);
    expect(grid[13]?.date).toBe("2030-06-30");
  });

  it("expands recurring weekday schedules and detects >= 3 visit window conflicts", () => {
    const recurring = expandRecurringDates("2030-06-17", [1, 3, 5], 2);
    expect(recurring).toEqual([
      "2030-06-17",
      "2030-06-19",
      "2030-06-21",
      "2030-06-24",
      "2030-06-26",
      "2030-06-28",
    ]);

    const twoVisits = [
      makeVisit({
        area: "绿城桂花城",
        date: "2030-06-17",
        id: "v1",
        start: "08:00",
      }),
      makeVisit({
        area: "万科翠苑",
        date: "2030-06-17",
        id: "v2",
        start: "09:30",
      }),
    ];
    expect(
      detectWindowConflict(
        twoVisits,
        ["2030-06-17"],
        [{ start: "08:30" }],
        "绿城桂花城",
      ),
    ).toBeNull();

    const threeVisits = [
      ...twoVisits,
      makeVisit({
        area: "绿城桂花城",
        date: "2030-06-17",
        id: "v3",
        start: "10:15",
      }),
    ];
    expect(
      detectWindowConflict(
        threeVisits,
        ["2030-06-17"],
        [{ start: "08:30" }],
        "绿城桂花城",
      ),
    ).toEqual({
      count: 3,
      date: "2030-06-17",
      message: "6月17日 早时段已有 3 单（含同小区 2 单）",
      sameCompoundCount: 2,
      windowId: "morning",
      windowLabel: "早时段",
    });

    expect(
      detectWindowConflict(
        threeVisits,
        ["2030-06-17"],
        [{ start: "08:30" }],
        "滨江金茂府",
      )?.message,
    ).toBe("6月17日 早时段已有 3 单");
  });
});
