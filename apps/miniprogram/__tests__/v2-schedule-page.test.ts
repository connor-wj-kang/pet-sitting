import type {
  WeekCarouselPane,
  WeekHeaderColumn,
  WeekSlotIndex,
} from "@miniprogram/utils/v2/types.js";

import { afterEach, describe, expect, it, vi } from "vitest";

type SchedulePageData = {
  dows: WeekHeaderColumn[];
  hd: {
    back: boolean;
    dateLbl: string;
    mon: string;
    mono: string;
    title: string;
  };
  mAn: string;
  sel: string;
  tab: "billing" | "clients" | "today";
  tAn: string;
  today: string;
  wkIdx: WeekSlotIndex;
  wkP: WeekCarouselPane[];
  wkStart: string;
};

type SchedulePageInstance = {
  data: SchedulePageData;
  onAct: (event: {
    currentTarget: {
      dataset: {
        a?: string;
        count?: number;
        d?: number;
        date?: string;
      };
    };
  }) => void;
  onLoad: () => void;
  onTabChange: (event: { detail: { tab?: string } }) => void;
  onUnload: () => void;
  onWkChg: (event: {
    detail: { current: number; currentItemId: string; source: "" | "touch" };
  }) => void;
  onWkFin: (event: {
    detail: { current: number; currentItemId: string; source: "" | "touch" };
  }) => void;
  setData: (patch: Partial<SchedulePageData>, callback?: () => void) => void;
};

type WxRequestOptions = {
  success?: (response: { data?: unknown; statusCode: number }) => void;
};

const setupSchedulePage = async () => {
  vi.resetModules();

  const vibrateShort = vi.fn();
  const wxRequest = vi.fn<(options: WxRequestOptions) => void>((options) => {
    options.success?.({
      data: {
        data: {
          clients: [],
          services: [],
          sitter: { avatar: "", id: "s1", name: "林小橘", verified: true },
          trips: [],
          visits: [],
        },
      },
      statusCode: 200,
    });
  });

  const registered: { page: null | SchedulePageInstance } = { page: null };
  const setDataCalls: Array<Partial<SchedulePageData>> = [];

  Object.assign(globalThis, {
    getApp: () => ({
      clearSession: vi.fn(),
      ensureAuth: vi.fn().mockResolvedValue("token-1"),
      globalData: { apiBase: "https://site.homepet.cn" },
    }),
    Page: (config: SchedulePageInstance) => {
      const data = structuredClone(config.data);
      registered.page = Object.assign({}, config, {
        data,
        setData(patch: Partial<SchedulePageData>, callback?: () => void) {
          setDataCalls.push(patch);
          Object.assign(data, patch);
          callback?.();
        },
      });
    },
    wx: {
      getAppBaseInfo: () => ({ theme: "light" }),
      getMenuButtonBoundingClientRect: () => ({
        bottom: 92,
        height: 32,
        left: 280,
        right: 367,
        top: 60,
        width: 87,
      }),
      getSkylineInfoSync: () => ({ isSupported: true }),
      getWindowInfo: () => ({
        safeArea: { bottom: 812, height: 768, left: 0, right: 375, top: 44 },
        screenHeight: 812,
        screenWidth: 375,
        statusBarHeight: 44,
        windowHeight: 812,
        windowWidth: 375,
      }),
      offMenuButtonBoundingClientRectWeightChange: vi.fn(),
      offThemeChange: vi.fn(),
      offWindowResize: vi.fn(),
      onMenuButtonBoundingClientRectWeightChange: vi.fn(),
      onThemeChange: vi.fn(),
      onWindowResize: vi.fn(),
      request: wxRequest,
      setNavigationBarColor: vi.fn(),
      vibrateShort,
    },
  });

  await import("@miniprogram/pages/v2/schedule/index.js");

  if (!registered.page) {
    throw new Error("Schedule page did not register");
  }

  return { page: registered.page, setDataCalls, vibrateShort };
};

describe("miniprogram pages/v2/schedule week swipe carousel", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("switches weeks smoothly via circular touch swipes and syncs swiper index on settle", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2030-06-19T02:00:00.000Z"));

    const { page, setDataCalls, vibrateShort } = await setupSchedulePage();
    page.onLoad();
    await Promise.resolve();

    expect(page.data.today).toBe("2030-06-19");
    expect(page.data.wkStart).toBe("2030-06-17");
    expect(page.data.wkIdx).toBe(1);
    expect(page.data.wkP.map((pane) => pane.weekStart)).toEqual([
      "2030-06-10",
      "2030-06-17",
      "2030-06-24",
    ]);
    expect(page.data.dows[2]?.isToday).toBe(true);

    setDataCalls.length = 0;

    page.onWkChg({
      detail: { current: 2, currentItemId: "", source: "touch" },
    });

    expect(vibrateShort).toHaveBeenCalledTimes(1);
    expect(page.data.wkStart).toBe("2030-06-24");
    expect(page.data.sel).toBe("2030-06-26");
    expect(page.data.wkIdx).toBe(1);
    expect(setDataCalls.at(-1)?.wkIdx).toBeUndefined();
    expect(page.data.tAn).toBe("s-l1");
    expect(page.data.dows.every((col) => !col.isToday)).toBe(true);
    expect(page.data.wkP.map((pane) => pane.weekStart)).toEqual([
      "2030-07-01",
      "2030-06-17",
      "2030-06-24",
    ]);

    page.onWkChg({
      detail: { current: 0, currentItemId: "", source: "touch" },
    });
    expect(page.data.wkStart).toBe("2030-07-01");
    expect(page.data.sel).toBe("2030-07-03");
    expect(page.data.hd.mon).toBe("2030年7月");
    expect(page.data.mAn).toBe("s-l0");
    expect(page.data.tAn).toBe("s-l0");
    expect(page.data.wkP.map((pane) => pane.weekStart)).toEqual([
      "2030-07-01",
      "2030-07-08",
      "2030-06-24",
    ]);

    page.onWkFin({
      detail: { current: 2, currentItemId: "", source: "touch" },
    });
    expect(page.data.wkIdx).toBe(1);

    page.onWkFin({
      detail: { current: 0, currentItemId: "", source: "touch" },
    });
    expect(page.data.wkIdx).toBe(0);

    page.onWkChg({
      detail: { current: 2, currentItemId: "", source: "touch" },
    });
    expect(page.data.wkStart).toBe("2030-06-24");
    expect(page.data.sel).toBe("2030-06-26");
    expect(page.data.hd.mon).toBe("2030年6月");
    expect(page.data.mAn).toBe("s-r1");
    expect(page.data.tAn).toBe("s-r1");

    page.onWkChg({
      detail: { current: 1, currentItemId: "", source: "" },
    });
    expect(page.data.wkStart).toBe("2030-06-24");

    page.onUnload();
  });

  it("handles chevron navigation, stale-index priming, and multi-week jump back to today", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2030-06-19T02:00:00.000Z"));

    const { page, setDataCalls } = await setupSchedulePage();
    page.onLoad();
    await Promise.resolve();

    page.onWkChg({
      detail: { current: 2, currentItemId: "", source: "touch" },
    });
    expect(page.data.wkIdx).toBe(1);
    expect(page.data.wkStart).toBe("2030-06-24");

    setDataCalls.length = 0;
    page.onAct({
      currentTarget: { dataset: { a: "wk", d: -7 } },
    });
    expect(setDataCalls.map((call) => call.wkIdx)).toEqual([2, 1]);
    expect(page.data.wkIdx).toBe(1);
    expect(page.data.wkStart).toBe("2030-06-17");

    page.onAct({ currentTarget: { dataset: { a: "wk", d: 7 } } });
    page.onAct({ currentTarget: { dataset: { a: "wk", d: 7 } } });
    page.onAct({ currentTarget: { dataset: { a: "wk", d: 7 } } });
    expect(page.data.wkStart).toBe("2030-07-08");
    expect(page.data.wkIdx).toBe(1);

    page.onAct({ currentTarget: { dataset: { a: "today" } } });
    expect(page.data.wkStart).toBe("2030-06-17");
    expect(page.data.sel).toBe("2030-06-19");
    expect(page.data.wkIdx).toBe(0);
    expect(page.data.wkP.map((pane) => pane.weekStart)).toEqual([
      "2030-06-17",
      "2030-07-08",
      "2030-06-10",
    ]);

    page.onWkFin({
      detail: { current: 0, currentItemId: "", source: "" },
    });
    expect(page.data.wkP.map((pane) => pane.weekStart)).toEqual([
      "2030-06-17",
      "2030-06-24",
      "2030-06-10",
    ]);

    page.onAct({ currentTarget: { dataset: { a: "wk", d: 7 } } });
    page.onAct({ currentTarget: { dataset: { a: "wk", d: 7 } } });
    page.onAct({ currentTarget: { dataset: { a: "today" } } });
    expect(page.data.wkIdx).toBe(1);
    expect(page.data.wkP[2]?.weekStart).toBe("2030-07-01");

    vi.advanceTimersByTime(400);
    expect(page.data.wkP.map((pane) => pane.weekStart)).toEqual([
      "2030-06-10",
      "2030-06-17",
      "2030-06-24",
    ]);

    page.onTabChange({ detail: { tab: "clients" } });
    expect(page.data.tab).toBe("clients");
    page.onTabChange({ detail: { tab: "today" } });
    expect(page.data.tab).toBe("today");

    page.onUnload();
  });
});
