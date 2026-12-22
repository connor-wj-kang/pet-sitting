import type {
  BillingFilter,
  ClientListItem,
  MonthlyBillingSummary,
  SitterClient,
  SitterOfflineInvoice,
  SitterServiceRate,
  SitterTrip,
  SitterVisit,
  WeekCarouselPane,
  WeekHeaderColumn,
  WeekSlotIndex,
} from "@miniprogram/utils/v2/types.js";

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

type SchedulePageData = {
  billingFilter: BillingFilter;
  billingMonth: string;
  billingSummary: MonthlyBillingSummary;
  busyVisitId: string;
  clientRows: ClientListItem[];
  clients: SitterClient[];
  header: {
    dayTitle: string;
    monthLabel: string;
    selectedDateLabel: string;
    showBackToToday: boolean;
    sitterMonogram: string;
  };
  highlightedClientId: string;
  loaded: boolean;
  monthAnimClass: string;
  offlineInvoices: SitterOfflineInvoice[];
  selectedDate: string;
  services: SitterServiceRate[];
  tab: "billing" | "clients" | "today";
  timelineAnimClass: string;
  toast: { actionText: string; message: string; visible: boolean };
  today: string;
  trips: SitterTrip[];
  visits: SitterVisit[];
  weekHeaders: WeekHeaderColumn[];
  weekPanes: WeekCarouselPane[];
  weekSlotIndex: WeekSlotIndex;
  weekStartDate: string;
};

type SchedulePageInstance = {
  data: SchedulePageData;
  onDockAdd: () => void;
  onJumpToday: () => void;
  onLoad: () => void;
  onNavigateToVisit: (event: {
    currentTarget: { dataset: { id?: string } };
  }) => void;
  onOpenClient: (event: {
    currentTarget: { dataset: { id?: string } };
  }) => void;
  onOpenIntakeShare: () => void;
  onOpenInvoiceShare: (event: {
    currentTarget: { dataset: { id?: string; kind?: string } };
  }) => void;
  onOpenOfflineInvoice: (event: {
    currentTarget: { dataset: { id?: string } };
  }) => void;
  onOpenRates: () => void;
  onOpenReportShare: (event: {
    currentTarget: { dataset: { id?: string } };
  }) => void;
  onOpenSearch: () => void;
  onOpenVisit: (event: { currentTarget: { dataset: { id?: string } } }) => void;
  onSelectBillingFilter: (event: {
    currentTarget: { dataset: { filter?: string } };
  }) => void;
  onSelectDay: (event: {
    currentTarget: { dataset: { count?: number; date?: string } };
  }) => void;
  onShareAppMessage: () => { path: string; title: string };
  onShiftBillingMonth: (event: {
    currentTarget: { dataset: { delta?: number } };
  }) => void;
  onShiftWeek: (event: {
    currentTarget: { dataset: { delta?: number } };
  }) => void;
  onShow: () => void;
  onTabChange: (event: { detail: { tab?: string } }) => void;
  onToastAction: () => Promise<void>;
  onToastDismiss: () => void;
  onTogglePaid: (event: {
    currentTarget: { dataset: { id?: string; kind?: string } };
  }) => Promise<void>;
  onUnload: () => void;
  onVisitStatus: (event: {
    currentTarget: { dataset: { id?: string; mode?: string } };
  }) => Promise<void>;
  onWeekSwiperAnimationFinish: (event: {
    detail: { current: number; currentItemId: string; source: "" | "touch" };
  }) => void;
  onWeekSwiperChange: (event: {
    detail: { current: number; currentItemId: string; source: "" | "touch" };
  }) => void;
  setData: (patch: Partial<SchedulePageData>, callback?: () => void) => void;
};

type WxRequestOptions = {
  data?: unknown;
  method?: string;
  success?: (response: { data?: unknown; statusCode: number }) => void;
  url: string;
};

const sampleClient: SitterClient = {
  accessHint: "密码锁",
  compound: "桂花城",
  defaultChecklist: ["喂粮换水"],
  defaultRateFen: 6800,
  hasAccessCode: true,
  id: "c1",
  lastService: "上门喂猫",
  latitude: 30.28,
  longitude: 120.12,
  owner: "林薇",
  pets: [{ breed: "英短", id: "p1", name: "年糕", species: "cat" }],
  phone: "13800001111",
  photoPath: "",
  photoUrl: "",
  unit: "3栋502",
  vet: "瑞鹏宠物医院",
};

const sampleVisit: SitterVisit = {
  accessHint: "密码锁",
  address: "桂花城 3栋502",
  area: "桂花城",
  batchId: "b1",
  checklist: [{ done: false, text: "喂粮换水" }],
  clientId: "c1",
  date: "2030-06-19",
  durationMinutes: 30,
  hasAccessCode: true,
  id: "v1",
  invoiceShareCode: "inv_v1",
  latitude: 30.28,
  longitude: 120.12,
  note: "",
  owner: "林薇",
  paid: false,
  pet: "年糕",
  petIds: ["p1"],
  photoPath: "",
  photoPaths: [],
  photoUrl: "",
  photoUrls: [],
  rateFen: 6800,
  reportShareCode: "",
  service: "上门喂猫",
  species: "cat",
  start: "09:00",
  status: "upcoming",
  tags: [],
  tripId: null,
  vet: "瑞鹏宠物医院",
};

const sampleService: SitterServiceRate = {
  durationMinutes: 30,
  id: "srv1",
  isCustom: false,
  name: "上门喂猫",
  rateFen: 6800,
  sortOrder: 0,
};

const setupSchedulePage = async (options?: {
  bootstrap?: {
    clients?: SitterClient[];
    offlineInvoices?: SitterOfflineInvoice[];
    services?: SitterServiceRate[];
    trips?: SitterTrip[];
    visits?: SitterVisit[];
  };
  onRequest?: (opts: WxRequestOptions) => boolean;
}) => {
  vi.resetModules();

  const navigateTo = vi.fn();
  const openLocation = vi.fn();
  const setClipboardData = vi.fn();
  const vibrateShort = vi.fn();
  const wxRequest = vi.fn<(req: WxRequestOptions) => void>((req) => {
    if (options?.onRequest?.(req)) {
      return;
    }

    req.success?.({
      data: {
        data: {
          clients: options?.bootstrap?.clients ?? [],
          offlineInvoices: options?.bootstrap?.offlineInvoices ?? [],
          services: options?.bootstrap?.services ?? [],
          sitter: { avatar: "", id: "s1", name: "林小橘", verified: true },
          trips: options?.bootstrap?.trips ?? [],
          visits: options?.bootstrap?.visits ?? [],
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
      getStorageSync: () => "",
      getWindowInfo: () => ({
        safeArea: { bottom: 812, height: 768, left: 0, right: 375, top: 44 },
        screenHeight: 812,
        screenWidth: 375,
        statusBarHeight: 44,
        windowHeight: 812,
        windowWidth: 375,
      }),
      navigateTo,
      offMenuButtonBoundingClientRectWeightChange: vi.fn(),
      offThemeChange: vi.fn(),
      offWindowResize: vi.fn(),
      onMenuButtonBoundingClientRectWeightChange: vi.fn(),
      onThemeChange: vi.fn(),
      onWindowResize: vi.fn(),
      openLocation,
      request: wxRequest,
      setClipboardData,
      setNavigationBarColor: vi.fn(),
      vibrateShort,
    },
  });

  const store = await import("@miniprogram/utils/v2/modal-route.js");
  store.resetScheduleStore();
  await import("@miniprogram/pages/v2/schedule/index.js");

  if (!registered.page) {
    throw new Error("Schedule page did not register");
  }

  return {
    navigateTo,
    openLocation,
    page: registered.page,
    setClipboardData,
    setDataCalls,
    store,
    vibrateShort,
  };
};

describe("miniprogram pages/v2/schedule week swipe carousel and Cupertino modal routing", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "Page");
    Reflect.deleteProperty(globalThis, "getApp");
    Reflect.deleteProperty(globalThis, "wx");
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
    expect(page.data.weekStartDate).toBe("2030-06-17");
    expect(page.data.weekSlotIndex).toBe(1);
    expect(page.data.weekPanes.map((pane) => pane.weekStart)).toEqual([
      "2030-06-10",
      "2030-06-17",
      "2030-06-24",
    ]);
    expect(page.data.weekHeaders[2]?.isToday).toBe(true);

    setDataCalls.length = 0;

    page.onWeekSwiperChange({
      detail: { current: 2, currentItemId: "", source: "touch" },
    });

    expect(vibrateShort).toHaveBeenCalledTimes(1);
    expect(page.data.weekStartDate).toBe("2030-06-24");
    expect(page.data.selectedDate).toBe("2030-06-26");
    expect(page.data.weekSlotIndex).toBe(1);
    expect(setDataCalls.at(-1)?.weekSlotIndex).toBeUndefined();
    expect(page.data.timelineAnimClass).toBe("slide-left-b");
    expect(page.data.weekHeaders.every((col) => !col.isToday)).toBe(true);
    expect(page.data.weekPanes.map((pane) => pane.weekStart)).toEqual([
      "2030-07-01",
      "2030-06-17",
      "2030-06-24",
    ]);

    page.onWeekSwiperChange({
      detail: { current: 0, currentItemId: "", source: "touch" },
    });
    expect(page.data.weekStartDate).toBe("2030-07-01");
    expect(page.data.selectedDate).toBe("2030-07-03");
    expect(page.data.header.monthLabel).toBe("2030年7月");
    expect(page.data.monthAnimClass).toBe("slide-left-a");
    expect(page.data.timelineAnimClass).toBe("slide-left-a");
    expect(page.data.weekPanes.map((pane) => pane.weekStart)).toEqual([
      "2030-07-01",
      "2030-07-08",
      "2030-06-24",
    ]);

    page.onWeekSwiperAnimationFinish({
      detail: { current: 2, currentItemId: "", source: "touch" },
    });
    expect(page.data.weekSlotIndex).toBe(1);

    page.onWeekSwiperAnimationFinish({
      detail: { current: 0, currentItemId: "", source: "touch" },
    });
    expect(page.data.weekSlotIndex).toBe(0);

    page.onWeekSwiperChange({
      detail: { current: 2, currentItemId: "", source: "touch" },
    });
    expect(page.data.weekStartDate).toBe("2030-06-24");
    expect(page.data.selectedDate).toBe("2030-06-26");
    expect(page.data.header.monthLabel).toBe("2030年6月");
    expect(page.data.monthAnimClass).toBe("slide-right-b");
    expect(page.data.timelineAnimClass).toBe("slide-right-b");

    page.onWeekSwiperChange({
      detail: { current: 1, currentItemId: "", source: "" },
    });
    expect(page.data.weekStartDate).toBe("2030-06-24");

    page.onUnload();
  });

  it("handles chevron navigation, stale-index priming, and multi-week jump back to today", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2030-06-19T02:00:00.000Z"));

    const { page, setDataCalls } = await setupSchedulePage();
    page.onLoad();
    await Promise.resolve();

    page.onWeekSwiperChange({
      detail: { current: 2, currentItemId: "", source: "touch" },
    });
    expect(page.data.weekSlotIndex).toBe(1);
    expect(page.data.weekStartDate).toBe("2030-06-24");

    setDataCalls.length = 0;
    page.onShiftWeek({
      currentTarget: { dataset: { delta: -7 } },
    });
    expect(setDataCalls.map((call) => call.weekSlotIndex)).toEqual([2, 1]);
    expect(page.data.weekSlotIndex).toBe(1);
    expect(page.data.weekStartDate).toBe("2030-06-17");

    page.onShiftWeek({ currentTarget: { dataset: { delta: 7 } } });
    page.onShiftWeek({ currentTarget: { dataset: { delta: 7 } } });
    page.onShiftWeek({ currentTarget: { dataset: { delta: 7 } } });
    expect(page.data.weekStartDate).toBe("2030-07-08");
    expect(page.data.weekSlotIndex).toBe(1);

    page.onJumpToday();
    expect(page.data.weekStartDate).toBe("2030-06-17");
    expect(page.data.selectedDate).toBe("2030-06-19");
    expect(page.data.weekSlotIndex).toBe(0);
    expect(page.data.weekPanes.map((pane) => pane.weekStart)).toEqual([
      "2030-06-17",
      "2030-07-08",
      "2030-06-10",
    ]);

    page.onWeekSwiperAnimationFinish({
      detail: { current: 0, currentItemId: "", source: "" },
    });
    expect(page.data.weekPanes.map((pane) => pane.weekStart)).toEqual([
      "2030-06-17",
      "2030-06-24",
      "2030-06-10",
    ]);

    page.onShiftWeek({ currentTarget: { dataset: { delta: 7 } } });
    page.onShiftWeek({ currentTarget: { dataset: { delta: 7 } } });
    page.onJumpToday();
    expect(page.data.weekSlotIndex).toBe(1);
    expect(page.data.weekPanes[2]?.weekStart).toBe("2030-07-01");

    vi.advanceTimersByTime(400);
    expect(page.data.weekPanes.map((pane) => pane.weekStart)).toEqual([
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

  it("navigates directly to all 7 Cupertino modal pages and syncs saved services, booking intents, and undo batch", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2030-06-19T02:00:00.000Z"));

    const noShareVisit: SitterVisit = {
      ...sampleVisit,
      id: "v_no_code",
      invoiceShareCode: "",
    };
    const { navigateTo, openLocation, page, store } = await setupSchedulePage({
      bootstrap: {
        clients: [sampleClient],
        services: [sampleService],
        visits: [sampleVisit, noShareVisit],
      },
      onRequest: (req) => {
        if (req.url.endsWith("/v1/sitter/schedule/batches/b_new/undo")) {
          req.success?.({
            data: {
              data: {
                removedTripId: null,
                removedVisitIds: ["v_new_1"],
              },
            },
            statusCode: 200,
          });
          return true;
        }

        return false;
      },
    });

    page.onLoad();
    for (let i = 0; i < 6; i += 1) {
      await Promise.resolve();
    }

    expect(page.data.loaded).toBe(true);
    expect(page.onShareAppMessage()).toEqual({
      path: "/pages/v2/schedule/index",
      title: "宠托师日程 · 专业上门喂宠排单助手",
    });

    const expectCupertino = (url: string) => {
      expect(navigateTo).toHaveBeenLastCalledWith({
        routeConfig: {
          fullscreenDrag: false,
          popGestureDirection: "multi",
        },
        routeType: "wx://cupertino-modal",
        url,
      });
    };

    page.onOpenRates();
    expectCupertino("/pages/v2/rates/index");

    page.onOpenSearch();
    expectCupertino("/pages/v2/search/index?scope=today");

    page.onTabChange({ detail: { tab: "clients" } });
    page.onOpenSearch();
    expectCupertino("/pages/v2/search/index?scope=clients");

    page.onDockAdd();
    expectCupertino("/pages/v2/client-edit/index");

    page.onTabChange({ detail: { tab: "billing" } });
    page.onOpenSearch();
    expectCupertino("/pages/v2/search/index?scope=billing");

    page.onDockAdd();
    expectCupertino("/pages/v2/offline-invoice/index?month=2030-06");

    page.onOpenOfflineInvoice({ currentTarget: { dataset: { id: "oi1" } } });
    expectCupertino("/pages/v2/offline-invoice/index?id=oi1");

    page.onTabChange({ detail: { tab: "today" } });

    page.onOpenClient({ currentTarget: { dataset: { id: "c1" } } });
    expectCupertino("/pages/v2/client-profile/index?id=c1");

    page.onDockAdd();
    expectCupertino("/pages/v2/booking/index?date=2030-06-19");

    page.onSelectDay({
      currentTarget: { dataset: { count: 0, date: "2030-06-19" } },
    });
    expectCupertino("/pages/v2/booking/index?date=2030-06-19");

    page.onOpenVisit({ currentTarget: { dataset: { id: "v1" } } });
    expectCupertino("/pages/v2/visit-detail/index?id=v1");

    page.onNavigateToVisit({ currentTarget: { dataset: { id: "v1" } } });
    expect(openLocation).toHaveBeenCalledWith(
      expect.objectContaining({
        address: "桂花城 3栋502",
        latitude: 30.28,
        longitude: 120.12,
        name: "桂花城",
        scale: 16,
      }),
    );

    page.onOpenIntakeShare();
    expectCupertino("/pages/v2/share/index?kind=intake");

    page.onOpenReportShare({ currentTarget: { dataset: { id: "v1" } } });
    expectCupertino("/pages/v2/share/index?kind=report&id=v1");

    page.onOpenInvoiceShare({
      currentTarget: { dataset: { id: "v1", kind: "visit" } },
    });
    expectCupertino("/pages/v2/share/index?kind=invoice&id=v1&billKind=visit");

    const callsBeforeBlocked = navigateTo.mock.calls.length;
    page.onOpenInvoiceShare({
      currentTarget: {
        dataset: { id: "v_no_code", kind: "visit" },
      },
    });
    expect(navigateTo).toHaveBeenCalledTimes(callsBeforeBlocked);
    expect(page.data.toast.message).toBe("该账单暂不可转发");

    const updatedServices: SitterServiceRate[] = [
      { ...sampleService, rateFen: 8800 },
    ];
    store.applyServicesSaved(updatedServices);
    page.onShow();
    expect(page.data.services).toEqual(updatedServices);
    expect(page.data.toast.message).toBe("已更新标准价目表");

    page.onOpenRates();
    expect(store.getScheduleSnapshot().services).toEqual(updatedServices);

    const newVisit: SitterVisit = {
      ...sampleVisit,
      batchId: "b_new",
      date: "2030-06-25",
      id: "v_new_1",
    };
    store.applyBookingCreated({
      batchId: "b_new",
      dates: ["2030-06-25"],
      visits: [newVisit],
    });
    page.onTabChange({ detail: { tab: "clients" } });
    page.onShow();
    expect(page.data.tab).toBe("today");
    expect(page.data.selectedDate).toBe("2030-06-25");
    expect(page.data.toast).toEqual({
      actionText: "撤销",
      message: "已添加至 6月25日",
      visible: true,
    });

    await page.onToastAction();
    expect(page.data.visits.some((v) => v.id === "v_new_1")).toBe(false);
    expect(page.data.toast.message).toBe("已撤销此次排单");

    page.onUnload();
  });

  it("updates billing filters with targeted setData patches and consolidates client search into the dock", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2030-06-19T02:00:00.000Z"));

    const paidVisit: SitterVisit = {
      ...sampleVisit,
      id: "v_paid",
      paid: true,
    };
    const { page, setDataCalls } = await setupSchedulePage({
      bootstrap: {
        clients: [sampleClient],
        visits: [sampleVisit, paidVisit],
      },
    });

    page.onLoad();
    for (let i = 0; i < 6; i += 1) {
      await Promise.resolve();
    }

    expect(page.data.clientRows).toHaveLength(1);

    const scheduleDir = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "..",
      "miniprogram",
      "pages",
      "v2",
      "schedule",
    );
    const scheduleWxml = fs.readFileSync(
      path.join(scheduleDir, "index.wxml"),
      "utf8",
    );
    const scheduleWxss = fs.readFileSync(
      path.join(scheduleDir, "index.wxss"),
      "utf8",
    );
    expect(scheduleWxml).not.toContain("client-search-bar");
    expect(scheduleWxml).not.toContain("{{clients.length}}户");
    expect(scheduleWxml).not.toContain("onOpenNewClient");
    expect(scheduleWxss).not.toContain(".client-search-bar");

    setDataCalls.length = 0;
    page.onSelectBillingFilter({
      currentTarget: { dataset: { filter: "paid" } },
    });
    expect(page.data.billingFilter).toBe("paid");
    expect(page.data.billingSummary.items.map((item) => item.id)).toEqual([
      "v_paid",
    ]);
    expect(Object.keys(setDataCalls.at(-1) ?? {}).sort()).toEqual([
      "billingFilter",
      "billingMonth",
      "billingSummary",
    ]);

    page.onShiftBillingMonth({ currentTarget: { dataset: { delta: 1 } } });
    expect(page.data.billingMonth).toBe("2030-07");
    expect(Object.keys(setDataCalls.at(-1) ?? {}).sort()).toEqual([
      "billingFilter",
      "billingMonth",
      "billingSummary",
    ]);

    page.onUnload();
  });

  it("advances focus visit status and ignores re-entrant taps while busy", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2030-06-19T02:00:00.000Z"));

    const flushMicrotasks = async () => {
      for (let i = 0; i < 8; i += 1) {
        await Promise.resolve();
      }
    };

    let resolveStatusPatch:
      ((response: { data?: unknown; statusCode: number }) => void) | undefined;
    let statusPatchCalls = 0;

    const { page } = await setupSchedulePage({
      bootstrap: {
        visits: [sampleVisit],
      },
      onRequest: (req) => {
        if (req.url.endsWith("/v1/sitter/schedule/visits/v1/update")) {
          statusPatchCalls += 1;
          resolveStatusPatch = req.success;
          return true;
        }

        return false;
      },
    });

    page.onLoad();
    await flushMicrotasks();

    const firstTap = page.onVisitStatus({
      currentTarget: { dataset: { id: "v1", mode: "advance" } },
    });
    await flushMicrotasks();

    expect(page.data.busyVisitId).toBe("v1");
    expect(statusPatchCalls).toBe(1);

    await page.onVisitStatus({
      currentTarget: { dataset: { id: "v1", mode: "advance" } },
    });
    expect(statusPatchCalls).toBe(1);

    resolveStatusPatch?.({
      data: {
        data: {
          trip: null,
          visit: { ...sampleVisit, status: "live" },
        },
      },
      statusCode: 200,
    });
    await firstTap;

    expect(page.data.busyVisitId).toBe("");
    expect(page.data.visits[0]?.status).toBe("live");

    page.onUnload();
  });

  it("handles offline invoice creation, paid toggle, share toast action, and delete undo on billing tab", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2030-06-19T02:00:00.000Z"));

    const offlineInvoice: SitterOfflineInvoice = {
      clientId: "c1",
      endDate: null,
      id: "oi_1",
      invoiceShareCode: "inv_oi_1",
      items: [
        { id: "item1", name: "上门喂猫", quantity: 2, unitRateFen: 6800 },
      ],
      note: "",
      owner: "林薇",
      paid: false,
      paidAt: null,
      pet: "年糕",
      petIds: ["p1"],
      service: "上门喂猫",
      serviceDate: "2030-07-05",
      totalFen: 13600,
    };

    const { navigateTo, page, store } = await setupSchedulePage({
      bootstrap: {
        clients: [sampleClient],
        offlineInvoices: [],
        services: [sampleService],
        visits: [],
      },
      onRequest: (req) => {
        if (
          req.url.endsWith("/v1/sitter/schedule/offline-invoices/oi_1/update")
        ) {
          req.success?.({
            data: {
              data: { ...offlineInvoice, paid: true, paidAt: Date.now() },
            },
            statusCode: 200,
          });
          return true;
        }

        if (
          req.url.endsWith("/v1/sitter/schedule/offline-invoices/oi_1/restore")
        ) {
          req.success?.({
            data: { data: offlineInvoice },
            statusCode: 200,
          });
          return true;
        }

        return false;
      },
    });

    page.onLoad();
    for (let i = 0; i < 6; i += 1) {
      await Promise.resolve();
    }

    page.onTabChange({ detail: { tab: "billing" } });
    page.onSelectBillingFilter({
      currentTarget: { dataset: { filter: "paid" } },
    });

    store.applyOfflineInvoiceCreated(offlineInvoice);
    page.onShow();

    expect(page.data.tab).toBe("billing");
    expect(page.data.billingMonth).toBe("2030-07");
    expect(page.data.billingFilter).toBe("all");
    expect(page.data.billingSummary.items.map((item) => item.id)).toEqual([
      "oi_1",
    ]);
    expect(page.data.toast).toEqual({
      actionText: "发账单",
      message: "已添加 林薇 的线下账单 ¥136",
      visible: true,
    });

    await page.onToastAction();
    expect(navigateTo).toHaveBeenLastCalledWith(
      expect.objectContaining({
        routeType: "wx://cupertino-modal",
        url: "/pages/v2/share/index?kind=invoice&id=oi_1&billKind=offline",
      }),
    );

    await page.onTogglePaid({
      currentTarget: { dataset: { id: "oi_1", kind: "offline" } },
    });
    expect(page.data.offlineInvoices[0]?.paid).toBe(true);
    expect(page.data.billingSummary.paidCount).toBe(1);

    store.applyOfflineInvoiceDeleted({
      deletedInvoiceId: "oi_1",
      owner: "林薇",
    });
    page.onShow();
    expect(page.data.offlineInvoices).toHaveLength(0);
    expect(page.data.toast).toEqual({
      actionText: "撤销",
      message: "已删除 林薇 的线下账单",
      visible: true,
    });

    await page.onToastAction();
    expect(page.data.offlineInvoices.map((inv) => inv.id)).toEqual(["oi_1"]);
    expect(page.data.toast.message).toBe("已恢复 林薇 的线下账单");

    page.onUnload();
  });
});
