import type {
  SitterClient,
  SitterServiceRate,
  SitterTrip,
  SitterVisit,
  TwoWeekGridCell,
} from "@miniprogram/utils/v2/types.js";

import {
  addDays,
  getTodayIso,
  startOfWeek,
} from "@miniprogram/utils/v2/calendar.js";
import { afterEach, describe, expect, it, vi } from "vitest";

type BasePage<TData extends Record<string, unknown>> = {
  data: TData;
  setData: (patch: Partial<TData>) => void;
};

type BookingPage = BasePage<{
  autofillSummary: string;
  calendarCells: TwoWeekGridCell[];
  calendarRangeLabel: string;
  calendarStartDate: string;
  clientId: string;
  conflictWarning: string;
  dateCountSummary: string;
  discardSheetOpen: boolean;
  exactTime: string;
  frequency: string;
  hasSelectedClient: boolean;
  isDirty: boolean;
  isRateOverridden: boolean;
  loadError: string;
  loading: boolean;
  moreOptionsOpen: boolean;
  moreOptionsSummary: string;
  note: string;
  paid: boolean;
  petOptions: Array<{
    checked: boolean;
    id: string;
    name: string;
    speciesLabel: string;
  }>;
  rateYuanText: string;
  recentClients: Array<{
    id: string;
    owner: string;
    petsLabel: string;
    selected: boolean;
  }>;
  recurringDays: number[];
  recurringWeekdayOptions: Array<{
    dow: number;
    label: string;
    selected: boolean;
  }>;
  recurringWeeks: number;
  searchMatches: Array<{
    compound: string;
    id: string;
    owner: string;
    petsLabel: string;
  }>;
  searchQuery: string;
  selectedDates: string[];
  selectedPetIds: string[];
  selectedWindows: string[];
  serviceChips: Array<{ name: string; rateLabel: string; selected: boolean }>;
  serviceHint: string;
  serviceName: string;
  submitDisabled: boolean;
  submitLabel: string;
  submitting: boolean;
  toast: { message: string; visible: boolean };
  windowChips: Array<{
    hoursLabel: string;
    id: string;
    label: string;
    selected: boolean;
  }>;
}> & {
  onApplyHolidayRate: () => void;
  onClearExactTime: () => void;
  onClearSearch: () => void;
  onClose: () => void;
  onDiscard: (e: { type: string }) => void;
  onEmptyQuickAdd: () => void;
  onEmptyShareIntake: () => void;
  onExactTimeChange: (e: { detail: { value: string } }) => void;
  onLoad: (options: Record<string, string | undefined>) => void;
  onNoteInput: (e: { detail: { value: string } }) => void;
  onQuickAddClient: () => void;
  onQuickAddFromSearch: () => void;
  onRateInput: (e: { detail: { value: string } }) => void;
  onReady: () => void;
  onResetRate: () => void;
  onRetry: () => void;
  onSearchInput: (e: { detail: { value: string } }) => void;
  onSelectClient: (e: { currentTarget: { dataset: { id?: string } } }) => void;
  onSelectDate: (e: { currentTarget: { dataset: { date?: string } } }) => void;
  onSelectFrequency: (e: {
    currentTarget: { dataset: { frequency?: string } };
  }) => void;
  onSelectPaidStatus: (e: {
    currentTarget: { dataset: { paid?: string } };
  }) => void;
  onSelectRecurringWeeks: (e: {
    currentTarget: { dataset: { weeks?: number | string } };
  }) => void;
  onSelectService: (e: {
    currentTarget: { dataset: { name?: string } };
  }) => void;
  onShiftCalendar: (e: {
    currentTarget: { dataset: { days?: number | string } };
  }) => void;
  onShow: () => void;
  onStepRate: (e: {
    currentTarget: { dataset: { delta?: number | string } };
  }) => void;
  onSubmit: () => Promise<void>;
  onToastDismiss: () => void;
  onToggleMoreOptions: () => void;
  onTogglePet: (e: { currentTarget: { dataset: { id?: string } } }) => void;
  onToggleWeekday: (e: {
    currentTarget: { dataset: { dow?: number | string } };
  }) => void;
  onToggleWindow: (e: { currentTarget: { dataset: { id?: string } } }) => void;
  onUnload: () => void;
};

type ClientEditPage = BasePage<{
  canSave: boolean;
  defaultRateYuanText: string;
  isDirty: boolean;
  isEditMode: boolean;
  owner: string;
  petDrafts: Array<{
    breed: string;
    id?: string;
    key: string;
    name: string;
    species: string;
  }>;
  saving: boolean;
  selectAfterCreate: boolean;
  toast: { message: string; visible: boolean };
}> & {
  onFieldInput: (e: {
    currentTarget: { dataset: { field?: string } };
    detail: { value: string };
  }) => void;
  onLoad: (options: Record<string, string | undefined>) => void;
  onPetFieldInput: (e: {
    currentTarget: { dataset: { field?: string; index?: number } };
    detail: { value: string };
  }) => void;
  onSave: () => Promise<void>;
  onSelectSpecies: (e: {
    currentTarget: { dataset: { index?: number; species?: string } };
  }) => void;
  onUnload: () => void;
};

type WxRequestOptions = {
  data?: unknown;
  method?: string;
  success?: (res: { data?: unknown; statusCode: number }) => void;
  url: string;
};

const flushMicrotasks = async () => {
  for (let i = 0; i < 8; i += 1) {
    await Promise.resolve();
  }
};

const sampleServices: SitterServiceRate[] = [
  {
    durationMinutes: 30,
    id: "s1",
    isCustom: false,
    name: "上门喂猫",
    rateFen: 6800,
    sortOrder: 0,
  },
  {
    durationMinutes: 45,
    id: "s2",
    isCustom: false,
    name: "上门遛狗",
    rateFen: 8800,
    sortOrder: 1,
  },
];

const sampleClient: SitterClient = {
  accessHint: "入户密码锁",
  compound: "绿城桂花城",
  defaultChecklist: ["喂粮换水", "铲猫砂"],
  defaultRateFen: 6800,
  hasAccessCode: true,
  id: "c1",
  lastService: "上门喂猫",
  latitude: 30.28,
  longitude: 120.12,
  owner: "林薇",
  pets: [
    { breed: "英短", id: "p1", name: "年糕", species: "cat" },
    { breed: "布偶", id: "p2", name: "雪球", species: "cat" },
  ],
  phone: "13800001111",
  photoPath: "",
  photoUrl: "",
  unit: "3栋502",
  vet: "瑞鹏宠物医院",
};

const makeVisit = (
  id: string,
  date: string,
  start: string,
  overrides: Partial<SitterVisit> = {},
): SitterVisit => ({
  accessHint: "入户密码锁",
  address: "绿城桂花城 3栋502",
  area: "绿城桂花城",
  batchId: null,
  checklist: [{ done: false, text: "喂粮换水" }],
  clientId: "c1",
  date,
  durationMinutes: 30,
  hasAccessCode: true,
  id,
  invoiceShareCode: `inv_${id}`,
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
  start,
  status: "upcoming",
  tags: [],
  tripId: null,
  vet: "瑞鹏宠物医院",
  ...overrides,
});

const installBookingHarness = async (options?: {
  pageStackLength?: number;
  wxRequest?: ReturnType<typeof vi.fn<(opts: WxRequestOptions) => void>>;
}) => {
  vi.resetModules();
  const navigateTo = vi.fn();
  const navigateBack = vi.fn();
  const reLaunch = vi.fn();
  const enableAlertBeforeUnload = vi.fn();
  const disableAlertBeforeUnload = vi.fn();
  const wxRequest =
    options?.wxRequest ?? vi.fn<(opts: WxRequestOptions) => void>();
  let stackLen = options?.pageStackLength ?? 2;

  Object.assign(globalThis, {
    getApp: () => ({
      clearSession: vi.fn(),
      ensureAuth: vi.fn().mockResolvedValue("token-1"),
      globalData: { apiBase: "https://site.homepet.cn" },
    }),
    getCurrentPages: () =>
      Array.from({ length: stackLen }, (_, idx) => ({
        route: `page_${String(idx)}`,
      })),
    wx: {
      disableAlertBeforeUnload,
      enableAlertBeforeUnload,
      getAppBaseInfo: () => ({ theme: "light" }),
      getDeviceInfo: () => ({ model: "iPhone 15", platform: "ios" }),
      getMenuButtonBoundingClientRect: () => ({
        bottom: 90,
        height: 32,
        left: 294,
        right: 381,
        top: 58,
        width: 87,
      }),
      getSkylineInfoSync: () => ({
        isSupported: true,
        reason: "",
        version: "1.4.15",
      }),
      getStorageSync: () => "",
      getWindowInfo: () => ({
        safeArea: { bottom: 818, left: 0, right: 393, top: 59 },
        screenHeight: 852,
        screenWidth: 393,
        statusBarHeight: 59,
        windowHeight: 852,
        windowWidth: 393,
      }),
      navigateBack,
      navigateTo,
      reLaunch,
      request: wxRequest,
      setNavigationBarColor: vi.fn(),
      setStorageSync: vi.fn(),
      vibrateShort: vi.fn(),
    },
  });

  const loadPage = async <T extends BasePage<Record<string, unknown>>>(
    importer: () => Promise<unknown>,
  ): Promise<T> => {
    const box: { page: null | T } = { page: null };
    Object.assign(globalThis, {
      Page: (config: T) => {
        const data = structuredClone(config.data);
        box.page = Object.assign({}, config, {
          data,
          renderer: "skyline",
          setData(patch: Record<string, unknown>) {
            Object.assign(data, patch);
          },
        });
      },
    });
    await importer();

    if (!box.page) {
      throw new Error("Expected Page() to register a page");
    }

    return box.page;
  };

  const store = await import("@miniprogram/utils/v2/modal-route.js");
  store.resetScheduleStore();

  return {
    disableAlertBeforeUnload,
    enableAlertBeforeUnload,
    loadBookingPage: () =>
      loadPage<BookingPage>(
        () => import("@miniprogram/pages/v2/booking/index.js"),
      ),
    loadClientEditPage: () =>
      loadPage<ClientEditPage>(
        () => import("@miniprogram/pages/v2/client-edit/index.js"),
      ),
    navigateBack,
    navigateTo,
    reLaunch,
    setStackLength: (len: number) => {
      stackLen = len;
    },
    store,
    wxRequest,
  };
};

describe("pages/v2/booking Skyline Cupertino modal page", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "Page");
    Reflect.deleteProperty(globalThis, "getApp");
    Reflect.deleteProperty(globalThis, "getCurrentPages");
    Reflect.deleteProperty(globalThis, "wx");
    vi.resetModules();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("prefills decoded date & clientId query params and falls back to today for invalid dates", async () => {
    const today = getTodayIso();
    const targetDate = addDays(today, 2);
    const harness = await installBookingHarness();
    harness.store.syncScheduleSnapshot({
      clients: [sampleClient],
      loaded: true,
      loadedAt: Date.now(),
      services: sampleServices,
      visits: [],
    });

    const page = await harness.loadBookingPage();
    page.onLoad({
      clientId: encodeURIComponent("c1"),
      date: encodeURIComponent(targetDate),
    });

    expect(page.data.selectedDates).toEqual([targetDate]);
    expect(page.data.calendarStartDate).toBe(startOfWeek(targetDate));
    expect(page.data.clientId).toBe("c1");
    expect(page.data.hasSelectedClient).toBe(true);
    expect(page.data.selectedPetIds).toEqual(["p1", "p2"]);
    expect(page.data.serviceName).toBe("上门喂猫");
    expect(page.data.rateYuanText).toBe("68");
    expect(page.data.submitDisabled).toBe(false);
    expect(page.data.submitLabel).toBe("保存 1 次上门 · ¥68");
    expect(page.data.autofillSummary).toContain("绿城桂花城 3栋502");
    expect(page.data.autofillSummary).toContain("2项护理");
    expect(page.data.isDirty).toBe(false);
    expect(harness.enableAlertBeforeUnload).not.toHaveBeenCalled();

    page.onLoad({ date: "not-a-date" });
    expect(page.data.selectedDates).toEqual([today]);
    expect(page.data.calendarStartDate).toBe(startOfWeek(today));
    expect(page.data.clientId).toBe("");
    expect(page.data.submitDisabled).toBe(true);
    expect(page.data.submitLabel).toBe("请先选择客户");

    page.onUnload();
  });

  it("boots on cold start, supports retry after bootstrap error, and reLaunches when stack has 1 page", async () => {
    const today = getTodayIso();
    let failFirst = true;
    const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
      if (opts.url.endsWith("/v1/sitter/schedule/bootstrap")) {
        if (failFirst) {
          failFirst = false;
          opts.success?.({
            data: { error: { code: "ERR", message: "服务暂不可用" } },
            statusCode: 500,
          });
          return;
        }

        opts.success?.({
          data: {
            data: {
              clients: [sampleClient],
              services: sampleServices,
              sitter: { avatar: "", id: "st1", name: "小橘", verified: true },
              trips: [],
              visits: [],
            },
          },
          statusCode: 200,
        });
      }
    });

    const harness = await installBookingHarness({
      pageStackLength: 1,
      wxRequest,
    });
    const page = await harness.loadBookingPage();
    page.onLoad({ clientId: "c1", date: today });
    await flushMicrotasks();

    expect(page.data.loading).toBe(false);
    expect(page.data.loadError).toBe("服务暂不可用");

    page.onRetry();
    await flushMicrotasks();

    expect(page.data.loading).toBe(false);
    expect(page.data.loadError).toBe("");
    expect(page.data.clientId).toBe("c1");
    expect(page.data.recentClients).toHaveLength(1);

    page.onClose();
    expect(harness.reLaunch).toHaveBeenCalledWith({
      url: "/pages/v2/schedule/index",
    });

    page.onUnload();
  });

  it("supports live client search and reuses nested client-edit modal to create and auto-select a client", async () => {
    const createdClient: SitterClient = {
      accessHint: "",
      compound: "翠苑小区",
      defaultChecklist: ["遛弯30分钟", "换水擦爪", "拍视频反馈"],
      defaultRateFen: 8800,
      hasAccessCode: false,
      id: "c_new",
      lastService: "上门遛狗",
      latitude: null,
      longitude: null,
      owner: "王女士",
      pets: [{ breed: "", id: "p_new", name: "旺财", species: "dog" }],
      phone: "13900002222",
      photoPath: "",
      photoUrl: "",
      unit: "2栋101",
      vet: "",
    };
    const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
      if (opts.url.endsWith("/v1/sitter/schedule/clients")) {
        opts.success?.({ data: { data: createdClient }, statusCode: 200 });
      }
    });

    const harness = await installBookingHarness({
      pageStackLength: 3,
      wxRequest,
    });
    harness.store.syncScheduleSnapshot({
      clients: [sampleClient],
      loaded: true,
      loadedAt: Date.now(),
      services: sampleServices,
      visits: [],
    });

    const page = await harness.loadBookingPage();
    page.onLoad({});

    page.onQuickAddClient();
    expect(harness.navigateTo).toHaveBeenLastCalledWith({
      routeConfig: {
        fullscreenDrag: true,
        popGestureDirection: "vertical",
      },
      routeType: "wx://cupertino-modal-inside",
      url: "/pages/v2/client-edit/index?nested=1&pick=1",
    });

    page.onSearchInput({ detail: { value: "林薇" } });
    expect(page.data.searchMatches).toHaveLength(1);
    expect(page.data.searchMatches[0]?.id).toBe("c1");

    page.onSearchInput({ detail: { value: "王女士" } });
    expect(page.data.searchMatches).toHaveLength(0);

    page.onQuickAddFromSearch();
    expect(harness.navigateTo).toHaveBeenLastCalledWith({
      routeConfig: {
        fullscreenDrag: true,
        popGestureDirection: "vertical",
      },
      routeType: "wx://cupertino-modal-inside",
      url: `/pages/v2/client-edit/index?nested=1&pick=1&owner=${encodeURIComponent("王女士")}`,
    });
    expect(page.data.searchQuery).toBe("王女士");
    expect(harness.enableAlertBeforeUnload).not.toHaveBeenCalled();

    const edit = await harness.loadClientEditPage();
    edit.onLoad({
      nested: "1",
      owner: encodeURIComponent("王女士"),
      pick: "1",
    });
    expect(edit.data.isEditMode).toBe(false);
    expect(edit.data.selectAfterCreate).toBe(true);
    expect(edit.data.owner).toBe("王女士");
    expect(edit.data.canSave).toBe(false);
    expect(edit.data.isDirty).toBe(false);

    edit.onFieldInput({
      currentTarget: { dataset: { field: "phone" } },
      detail: { value: "13900002222" },
    });
    edit.onFieldInput({
      currentTarget: { dataset: { field: "compound" } },
      detail: { value: "翠苑小区" },
    });
    edit.onFieldInput({
      currentTarget: { dataset: { field: "unit" } },
      detail: { value: "2栋101" },
    });
    edit.onPetFieldInput({
      currentTarget: { dataset: { field: "name", index: 0 } },
      detail: { value: "旺财" },
    });
    edit.onSelectSpecies({
      currentTarget: { dataset: { index: 0, species: "dog" } },
    });
    edit.onFieldInput({
      currentTarget: { dataset: { field: "defaultRateYuanText" } },
      detail: { value: "88" },
    });
    expect(edit.data.canSave).toBe(true);

    await edit.onSave();

    expect(wxRequest).toHaveBeenCalledTimes(1);
    const reqArg = wxRequest.mock.calls[0]?.[0];
    expect(reqArg?.data).toMatchObject({
      compound: "翠苑小区",
      defaultRateFen: 8800,
      lastService: "上门遛狗",
      owner: "王女士",
      pets: [{ name: "旺财", species: "dog" }],
      phone: "13900002222",
      unit: "2栋101",
    });
    expect(harness.navigateBack).toHaveBeenCalledWith({ delta: 1 });
    expect(harness.store.getScheduleSnapshot().clients[0]?.id).toBe("c_new");
    expect(harness.store.consumeScheduleIntents()).toEqual([]);

    page.onShow();
    expect(page.data.clientId).toBe("c_new");
    expect(page.data.searchQuery).toBe("");
    expect(page.data.serviceName).toBe("上门遛狗");
    expect(page.data.rateYuanText).toBe("88");
    expect(page.data.isDirty).toBe(true);
    expect(page.data.toast).toEqual({
      message: "已新建并选中 王女士",
      visible: true,
    });
    expect(harness.enableAlertBeforeUnload).toHaveBeenLastCalledWith({
      message: "放弃当前未保存的排单草稿？",
    });

    harness.store.applyClientCreated(sampleClient, { selectForBooking: true });
    page.onLoad({});
    expect(harness.store.consumePendingBookingClientId()).toBe("");
    expect(page.data.clientId).toBe("");

    edit.onUnload();
    page.onUnload();
  });

  it("submits multi-day booking with holiday/stepper/paid/note, syncs applyBookingCreated, and pops back", async () => {
    const today = getTodayIso();
    const day1 = addDays(today, 1);
    const day2 = addDays(today, 2);
    const createdVisits: SitterVisit[] = [
      makeVisit("v_b1", day1, "08:30", {
        batchId: "batch_1",
        paid: true,
        rateFen: 9200,
        tripId: "trip_1",
      }),
      makeVisit("v_b2", day1, "18:00", {
        batchId: "batch_1",
        paid: true,
        rateFen: 9200,
        tripId: "trip_1",
      }),
      makeVisit("v_b3", day2, "08:30", {
        batchId: "batch_1",
        paid: true,
        rateFen: 9200,
        tripId: "trip_1",
      }),
      makeVisit("v_b4", day2, "18:00", {
        batchId: "batch_1",
        paid: true,
        rateFen: 9200,
        tripId: "trip_1",
      }),
    ];
    const createdTrip: SitterTrip = {
      batchId: "batch_1",
      clientId: "c1",
      id: "trip_1",
      invoiceShareCode: "inv_trip_1",
      owner: "林薇",
      paid: true,
      pet: "年糕",
      service: "上门喂猫",
      totalFen: 36800,
      visitIds: createdVisits.map((v) => v.id),
    };

    const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
      if (opts.url.endsWith("/v1/sitter/schedule/visits/batch")) {
        opts.success?.({
          data: {
            data: {
              batchId: "batch_1",
              trip: createdTrip,
              visits: createdVisits,
            },
          },
          statusCode: 200,
        });
      }
    });

    const harness = await installBookingHarness({
      pageStackLength: 3,
      wxRequest,
    });
    harness.store.syncScheduleSnapshot({
      clients: [sampleClient],
      loaded: true,
      loadedAt: Date.now(),
      services: sampleServices,
      visits: [],
    });

    const page = await harness.loadBookingPage();
    page.onLoad({ clientId: "c1", date: day1 });

    page.onTogglePet({ currentTarget: { dataset: { id: "p2" } } });
    expect(page.data.selectedPetIds).toEqual(["p1"]);

    page.onSelectFrequency({
      currentTarget: { dataset: { frequency: "multi" } },
    });
    page.onSelectDate({ currentTarget: { dataset: { date: day2 } } });
    page.onToggleWindow({ currentTarget: { dataset: { id: "evening" } } });
    page.onToggleMoreOptions();
    expect(page.data.moreOptionsOpen).toBe(true);

    page.onApplyHolidayRate();
    expect(page.data.isRateOverridden).toBe(true);
    expect(page.data.rateYuanText).toBe("82");

    page.onStepRate({ currentTarget: { dataset: { delta: 10 } } });
    expect(page.data.rateYuanText).toBe("92");

    page.onSelectPaidStatus({ currentTarget: { dataset: { paid: "1" } } });
    page.onNoteInput({ detail: { value: "早饭拌半片消炎药" } });

    expect(page.data.submitLabel).toBe("保存 4 次上门 · ¥368");
    expect(page.data.moreOptionsSummary).toBe("已收款 · ¥92/次 · 备注");

    await page.onSubmit();

    expect(wxRequest).toHaveBeenCalledTimes(1);
    const body = wxRequest.mock.calls[0]?.[0]?.data;
    expect(body).toEqual({
      clientId: "c1",
      dates: [day1, day2],
      note: "早饭拌半片消炎药",
      paid: true,
      petIds: ["p1"],
      rateFen: 9200,
      service: "上门喂猫",
      slots: [{ start: "08:30" }, { start: "18:00" }],
    });
    expect(harness.disableAlertBeforeUnload).toHaveBeenCalledTimes(1);
    expect(harness.navigateBack).toHaveBeenCalledWith({ delta: 1 });
    expect(harness.store.getScheduleSnapshot().visits).toHaveLength(4);
    expect(harness.store.getScheduleSnapshot().trips[0]?.id).toBe("trip_1");
    expect(harness.store.consumeScheduleIntents()).toEqual([
      {
        batchId: "batch_1",
        count: 4,
        targetDate: day1,
        type: "booking-created",
      },
    ]);

    page.onUnload();
  });

  it("supports recurring frequency, exact time override/clear, rate reset, and nested delta=2 pop", async () => {
    const today = getTodayIso();
    const createdVisit = makeVisit("v_rec", today, "10:15", {
      batchId: "batch_rec",
      service: "上门遛狗",
    });
    const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
      if (opts.url.endsWith("/v1/sitter/schedule/visits/batch")) {
        opts.success?.({
          data: {
            data: {
              batchId: "batch_rec",
              trip: null,
              visits: [createdVisit],
            },
          },
          statusCode: 200,
        });
      }
    });

    const harness = await installBookingHarness({
      pageStackLength: 3,
      wxRequest,
    });
    harness.store.syncScheduleSnapshot({
      clients: [sampleClient],
      loaded: true,
      loadedAt: Date.now(),
      services: sampleServices,
      visits: [],
    });

    const page = await harness.loadBookingPage();
    page.onLoad({ clientId: "c1", date: today, nested: "1" });

    page.onSelectService({ currentTarget: { dataset: { name: "上门遛狗" } } });
    expect(page.data.serviceName).toBe("上门遛狗");
    expect(page.data.rateYuanText).toBe("88");

    page.onStepRate({ currentTarget: { dataset: { delta: -10 } } });
    expect(page.data.rateYuanText).toBe("78");
    page.onResetRate();
    expect(page.data.isRateOverridden).toBe(false);
    expect(page.data.rateYuanText).toBe("88");

    page.onSelectFrequency({
      currentTarget: { dataset: { frequency: "recurring" } },
    });
    page.onToggleWeekday({ currentTarget: { dataset: { dow: 2 } } });
    page.onSelectRecurringWeeks({ currentTarget: { dataset: { weeks: 4 } } });
    expect(page.data.frequency).toBe("recurring");
    expect(page.data.recurringWeeks).toBe(4);
    expect(page.data.recurringDays).toContain(2);

    page.onExactTimeChange({ detail: { value: "10:15" } });
    expect(page.data.exactTime).toBe("10:15");
    expect(
      page.data.windowChips.find((windowChip) => windowChip.id === "morning")
        ?.selected,
    ).toBe(true);

    page.onClearExactTime();
    expect(page.data.exactTime).toBe("");

    page.onExactTimeChange({ detail: { value: "10:15" } });
    await page.onSubmit();

    const body = wxRequest.mock.calls[0]?.[0]?.data;
    expect(body).toMatchObject({
      clientId: "c1",
      rateFen: 8800,
      service: "上门遛狗",
      slots: [{ start: "10:15" }],
    });
    expect(harness.navigateBack).toHaveBeenCalledWith({ delta: 2 });

    page.onUnload();
  });

  it("detects window conflicts live and reacts to subscribeScheduleStore updates", async () => {
    const today = getTodayIso();
    const targetDate = addDays(today, 1);
    const harness = await installBookingHarness();
    harness.store.syncScheduleSnapshot({
      clients: [sampleClient],
      loaded: true,
      loadedAt: Date.now(),
      services: sampleServices,
      visits: [
        makeVisit("v1", targetDate, "08:00", { area: "绿城桂花城" }),
        makeVisit("v2", targetDate, "09:00", { area: "其他小区" }),
      ],
    });

    const page = await harness.loadBookingPage();
    page.onLoad({ clientId: "c1", date: targetDate });
    expect(page.data.conflictWarning).toBe("");

    harness.store.syncScheduleSnapshot({
      visits: [
        makeVisit("v1", targetDate, "08:00", { area: "绿城桂花城" }),
        makeVisit("v2", targetDate, "09:00", { area: "其他小区" }),
        makeVisit("v3", targetDate, "09:30", { area: "绿城桂花城" }),
      ],
    });
    expect(page.data.conflictWarning).toContain("早时段已有 3 单");
    expect(page.data.conflictWarning).toContain("含同小区 2 单");

    page.onToggleWindow({ currentTarget: { dataset: { id: "evening" } } });
    page.onToggleWindow({ currentTarget: { dataset: { id: "morning" } } });
    expect(page.data.conflictWarning).toBe("");

    page.onUnload();
  });

  it("opens nested client-edit and share intake modals from empty state", async () => {
    const harness = await installBookingHarness();
    harness.store.syncScheduleSnapshot({
      clients: [],
      loaded: true,
      loadedAt: Date.now(),
      services: sampleServices,
      visits: [],
    });

    const page = await harness.loadBookingPage();
    page.onLoad({});

    page.onEmptyShareIntake();
    expect(harness.navigateTo).toHaveBeenLastCalledWith({
      routeConfig: {
        fullscreenDrag: true,
        popGestureDirection: "vertical",
      },
      routeType: "wx://cupertino-modal-inside",
      url: "/pages/v2/share/index?kind=intake&nested=1",
    });

    page.onEmptyQuickAdd();
    expect(harness.navigateTo).toHaveBeenCalledTimes(2);
    expect(harness.navigateTo).toHaveBeenLastCalledWith({
      routeConfig: {
        fullscreenDrag: true,
        popGestureDirection: "vertical",
      },
      routeType: "wx://cupertino-modal-inside",
      url: "/pages/v2/client-edit/index?nested=1&pick=1",
    });

    page.onUnload();
  });

  it("guards dirty draft with exit alert and action sheet discard confirmation", async () => {
    const harness = await installBookingHarness();
    harness.store.syncScheduleSnapshot({
      clients: [sampleClient],
      loaded: true,
      loadedAt: Date.now(),
      services: sampleServices,
      visits: [],
    });

    const page = await harness.loadBookingPage();
    page.onLoad({});

    page.onClose();
    expect(page.data.discardSheetOpen).toBe(false);
    expect(harness.navigateBack).toHaveBeenCalledWith({ delta: 1 });

    harness.navigateBack.mockClear();
    page.onQuickAddClient();
    expect(page.data.isDirty).toBe(false);
    expect(harness.enableAlertBeforeUnload).not.toHaveBeenCalled();

    page.onSelectClient({ currentTarget: { dataset: { id: "c1" } } });
    expect(page.data.isDirty).toBe(true);
    expect(harness.enableAlertBeforeUnload).toHaveBeenCalledTimes(1);
    expect(harness.enableAlertBeforeUnload).toHaveBeenCalledWith({
      message: "放弃当前未保存的排单草稿？",
    });

    page.onClose();
    expect(page.data.discardSheetOpen).toBe(true);
    expect(harness.navigateBack).not.toHaveBeenCalled();

    page.onDiscard({ type: "cancel" });
    expect(page.data.discardSheetOpen).toBe(false);
    expect(page.data.isDirty).toBe(true);

    page.onClose();
    expect(page.data.discardSheetOpen).toBe(true);
    page.onDiscard({ type: "confirm" });
    expect(page.data.discardSheetOpen).toBe(false);
    expect(page.data.isDirty).toBe(false);
    expect(harness.disableAlertBeforeUnload).toHaveBeenCalledTimes(1);
    expect(harness.navigateBack).toHaveBeenCalledWith({ delta: 1 });

    page.onUnload();
  });

  it("handles invalid rate validation, submit failures, busy close guard, calendar shift, and >6 client selection", async () => {
    const today = getTodayIso();
    const extraClients: SitterClient[] = Array.from({ length: 7 }, (_, i) => ({
      ...sampleClient,
      id: `c_${String(i + 1)}`,
      owner: `家长${String(i + 1)}`,
    }));
    const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
      if (opts.url.endsWith("/v1/sitter/schedule/visits/batch")) {
        opts.success?.({
          data: { error: { code: "ERR", message: "时段冲突" } },
          statusCode: 500,
        });
      }
    });

    const harness = await installBookingHarness({ wxRequest });
    harness.store.syncScheduleSnapshot({
      clients: extraClients,
      loaded: true,
      loadedAt: Date.now(),
      services: sampleServices,
      visits: [],
    });

    const page = await harness.loadBookingPage();
    page.onLoad({ clientId: "c_7", date: today });
    page.onReady();
    page.onShow();

    expect(page.data.recentClients).toHaveLength(6);
    expect(page.data.recentClients[0]?.id).toBe("c_7");
    expect(page.data.recentClients[0]?.selected).toBe(true);

    const startBeforeShift = page.data.calendarStartDate;
    page.onShiftCalendar({ currentTarget: { dataset: { days: 14 } } });
    expect(page.data.calendarStartDate).toBe(addDays(startBeforeShift, 14));
    page.onShiftCalendar({ currentTarget: { dataset: { days: -14 } } });
    expect(page.data.calendarStartDate).toBe(startBeforeShift);

    page.onSearchInput({ detail: { value: "家长2" } });
    expect(page.data.searchMatches).toHaveLength(1);
    page.onClearSearch();
    expect(page.data.searchQuery).toBe("");
    expect(page.data.searchMatches).toHaveLength(0);

    page.onRateInput({ detail: { value: "0" } });
    await page.onSubmit();
    expect(wxRequest).not.toHaveBeenCalled();
    expect(page.data.toast).toEqual({
      message: "单次价格需不低于 1 元",
      visible: true,
    });
    page.onToastDismiss();
    expect(page.data.toast.visible).toBe(false);

    page.onResetRate();
    await page.onSubmit();
    expect(page.data.submitting).toBe(false);
    expect(page.data.toast).toEqual({ message: "时段冲突", visible: true });

    page.setData({ submitting: true });
    page.onClose();
    expect(page.data.discardSheetOpen).toBe(false);
    expect(harness.navigateBack).not.toHaveBeenCalled();
    page.setData({ submitting: false });

    page.onUnload();
  });
});
