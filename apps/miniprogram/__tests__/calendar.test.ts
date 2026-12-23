import {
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
} from "@miniprogram/utils/calendar.js";
import { describe, expect, it } from "vitest";

describe("calendar utilities", () => {
  it("computes Shanghai dates and minutes across UTC midnight", () => {
    const utcLate = Date.UTC(2030, 5, 15, 17, 30, 0);
    expect(getTodayIso(utcLate)).toBe("2030-06-16");
    expect(getNowMinutes(utcLate)).toBe(90);

    const utcMorning = Date.UTC(2030, 5, 15, 1, 5, 0);
    expect(getTodayIso(utcMorning)).toBe("2030-06-15");
    expect(getNowMinutes(utcMorning)).toBe(9 * 60 + 5);
  });

  it("formats minutes, ISO dates, Chinese dates, and month labels safely", () => {
    expect(formatMinutesLabel(0)).toBe("00:00");
    expect(formatMinutesLabel(9 * 60 + 5)).toBe("09:05");
    expect(formatMinutesLabel(-50)).toBe("00:00");
    expect(formatMinutesLabel(9999)).toBe("23:59");

    expect(formatIsoDate(parseIsoDate("2030-06-15"))).toBe("2030-06-15");
    expect(formatIsoDate(parseIsoDate("not-a-date"))).toBe("1970-01-01");
    expect(formatCnDate("2030-06-05")).toBe("6月5日");
    expect(formatMonthLabel("2030-06-15")).toBe("2030年6月");
    expect(formatMonthLabel("2030-12")).toBe("2030年12月");
    expect(formatMonthLabel("invalid")).toBe("");
  });

  it("handles addDays and Monday-start startOfWeek across month/year boundaries", () => {
    expect(addDays("2030-01-31", 1)).toBe("2030-02-01");
    expect(addDays("2030-03-01", -1)).toBe("2030-02-28");
    expect(addDays("2030-12-31", 1)).toBe("2031-01-01");

    expect(startOfWeek("2030-06-10")).toBe("2030-06-10");
    expect(startOfWeek("2030-06-15")).toBe("2030-06-10");
    expect(startOfWeek("2030-06-16")).toBe("2030-06-10");
    expect(WEEKDAYS).toHaveLength(7);
    expect(WEEKDAYS[0]?.shortLabel).toBe("一");
    expect(WEEKDAYS[6]?.shortLabel).toBe("日");
  });

  it("parses HH:mm strings to minutes and rejects out-of-range values", () => {
    expect(timeToMinutes("09:30")).toBe(570);
    expect(timeToMinutes("9:05")).toBe(545);
    expect(timeToMinutes("23:59")).toBe(1439);
    expect(timeToMinutes("24:00")).toBe(0);
    expect(timeToMinutes("12:60")).toBe(0);
    expect(timeToMinutes("invalid")).toBe(0);
  });

  it("builds week header columns and week day cells with up to 3 dot tones", () => {
    const headers = buildWeekHeaderColumns("2030-06-10", "2030-06-15");
    expect(headers).toHaveLength(7);
    expect(headers.find((col) => col.isToday)?.date).toBe("2030-06-15");
    expect(headers.find((col) => col.isToday)?.label).toBe("六");

    const cells = buildWeekDays("2030-06-10", "2030-06-15", "2030-06-15", [
      { date: "2030-06-15", dotTone: "alert", status: "PENDING" },
      { date: "2030-06-15", dotTone: "active", status: "IN_SERVICE" },
      { date: "2030-06-15", status: "COMPLETED" },
      { date: "2030-06-15", status: "PENDING" },
      { date: "2030-06-16", status: "done" },
      { date: "2030-06-16", status: "upcoming" },
    ]);

    expect(cells).toHaveLength(7);
    const saturday = cells[5];
    expect(saturday?.isSelected).toBe(true);
    expect(saturday?.isToday).toBe(true);
    expect(saturday?.visitCount).toBe(4);
    expect(saturday?.dots).toEqual([
      { tone: "alert" },
      { tone: "active" },
      { tone: "done" },
    ]);

    const sunday = cells[6];
    expect(sunday?.visitCount).toBe(2);
    expect(sunday?.dots).toEqual([{ tone: "done" }, { tone: "active" }]);
  });

  it("normalizes circular 3-slot indices and resolves deltas in both directions", () => {
    expect(normalizeWeekSlotIndex(0)).toBe(0);
    expect(normalizeWeekSlotIndex(1)).toBe(1);
    expect(normalizeWeekSlotIndex(2)).toBe(2);
    expect(normalizeWeekSlotIndex(3)).toBe(0);
    expect(normalizeWeekSlotIndex(-1)).toBe(2);
    expect(normalizeWeekSlotIndex(Number.NaN)).toBe(0);

    expect(resolveCircularWeekDelta(0, 1)).toBe(1);
    expect(resolveCircularWeekDelta(1, 2)).toBe(1);
    expect(resolveCircularWeekDelta(2, 0)).toBe(1);
    expect(resolveCircularWeekDelta(0, 2)).toBe(-1);
    expect(resolveCircularWeekDelta(2, 1)).toBe(-1);
    expect(resolveCircularWeekDelta(1, 0)).toBe(-1);
    expect(resolveCircularWeekDelta(1, 1)).toBe(0);
  });

  it("builds 3 circular week carousel panes centered around activeSlot", () => {
    const panes = buildWeekCarouselPanes(
      "2030-06-10",
      1,
      "2030-06-15",
      "2030-06-15",
      [],
    );

    expect(panes.map((pane) => pane.weekStart)).toEqual([
      "2030-06-03",
      "2030-06-10",
      "2030-06-17",
    ]);
  });

  it("plans smooth adjacent and multi-week carousel jumps", () => {
    const stayPlan = planWeekCarouselJump(
      "2030-06-10",
      1,
      "2030-06-10",
      "2030-06-15",
      "2030-06-15",
      [],
    );
    expect(stayPlan.direction).toBe(0);
    expect(stayPlan.nextSlot).toBe(1);
    expect(stayPlan.needsRefresh).toBe(false);

    const nextPlan = planWeekCarouselJump(
      "2030-06-10",
      1,
      "2030-06-17",
      "2030-06-22",
      "2030-06-15",
      [],
    );
    expect(nextPlan.direction).toBe(1);
    expect(nextPlan.nextSlot).toBe(2);
    expect(nextPlan.needsRefresh).toBe(false);
    expect(nextPlan.panes[2]?.weekStart).toBe("2030-06-17");

    const farBackPlan = planWeekCarouselJump(
      "2030-07-08",
      2,
      "2030-06-10",
      "2030-06-15",
      "2030-06-15",
      [],
    );
    expect(farBackPlan.direction).toBe(-1);
    expect(farBackPlan.nextSlot).toBe(1);
    expect(farBackPlan.needsRefresh).toBe(true);
    expect(farBackPlan.panes[2]?.weekStart).toBe("2030-07-08");
    expect(farBackPlan.panes[1]?.weekStart).toBe("2030-06-10");
    expect(farBackPlan.panes[0]?.weekStart).toBe("2030-06-03");
    expect(
      farBackPlan.panes[1]?.days.some(
        (day) => day.date === "2030-06-15" && day.isSelected,
      ),
    ).toBe(true);
    expect(farBackPlan.panes[2]?.days.some((day) => day.isSelected)).toBe(
      false,
    );
  });
});
