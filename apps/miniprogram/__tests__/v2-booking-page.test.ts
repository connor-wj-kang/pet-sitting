import type {
  SitterClient,
  SitterServiceRate,
  SitterTrip,
  SitterVisit,
  TwoWeekGridCell,
} from "@miniprogram/utils/v2/types.js";

import { addDays, getTodayIso } from "@miniprogram/utils/v2/calendar.js";
import { afterEach, describe, expect, it, vi } from "vitest";

type BasePage<TData extends Record<string, unknown>> = {
  data: TData;
  setData: (patch: Partial<TData>) => void;
};

type BookingPage = BasePage<{
  bd: string;
  cc: TwoWeekGridCell[];
  cd: boolean;
  cfl: string;
  cid: string;
  cl: string;
  cnt: string;
  cr: string;
  cs: string;
  dd: Array<{ c: string; id: string; o: string; p: string }>;
  dir: boolean;
  dis: boolean;
  drf: number;
  dts: string[];
  err: string;
  et: string;
  fr: string;
  hc: boolean;
  hs: string;
  loading: boolean;
  mo: boolean;
  ms: string;
  nt: string;
  pc: Array<{ c: boolean; id: string; n: string; sp: string }>;
  pd: boolean;
  pids: string[];
  rc: Array<{ id: string; o: string; p: string; s: boolean }>;
  rd: number[];
  rdv: Array<{ d: number; l: string; s: boolean }>;
  ro: boolean;
  rw: number;
  ry: string;
  sc: Array<{ n: string; r: string; s: boolean }>;
  sh: string;
  sq: string;
  sub: boolean;
  svc: string;
  tst: { msg: string; vis: boolean };
  wc: Array<{ h: string; id: string; l: string; s: boolean }>;
  wins: string[];
}> & {
  onAct: (e: {
    currentTarget: { dataset: { a?: string; v?: number | string } };
  }) => void;
  onClose: () => void;
  onDiscard: (e: { type: string }) => void;
  onEmptyQa: () => void;
  onEmptyShare: () => void;
  onInp: (e: {
    currentTarget: { dataset: { f?: string } };
    detail: { value: string };
  }) => void;
  onLoad: (options: Record<string, string | undefined>) => void;
  onReady: () => void;
  onRetry: () => void;
  onShow: () => void;
  onSubmit: () => Promise<void>;
  onToastDismiss: () => void;
  onUnload: () => void;
};

type ClientEditPage = BasePage<{
  dir: boolean;
  ie: boolean;
  ok: boolean;
  ow: string;
  pk: boolean;
  pts: Array<{ b: string; id?: string; k: string; n: string; s: string }>;
  ry: string;
  sv: boolean;
  tst: { msg: string; vis: boolean };
}> & {
  onAct: (e: {
    currentTarget: { dataset: { a?: string; i?: number } };
  }) => void;
  onInp: (e: {
    currentTarget: { dataset: { f?: string; i?: number } };
    detail: { value: string };
  }) => void;
  onLoad: (options: Record<string, string | undefined>) => void;
  onSave: () => Promise<void>;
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

    expect(page.data.bd).toBe(targetDate);
    expect(page.data.dts).toEqual([targetDate]);
    expect(page.data.cid).toBe("c1");
    expect(page.data.hc).toBe(true);
    expect(page.data.pids).toEqual(["p1", "p2"]);
    expect(page.data.svc).toBe("上门喂猫");
    expect(page.data.ry).toBe("68");
    expect(page.data.cd).toBe(false);
    expect(page.data.cl).toBe("保存 1 次上门 · ¥68");
    expect(page.data.hs).toContain("绿城桂花城 3栋502");
    expect(page.data.hs).toContain("2项护理");
    expect(page.data.dir).toBe(false);
    expect(harness.enableAlertBeforeUnload).not.toHaveBeenCalled();

    page.onLoad({ date: "not-a-date" });
    expect(page.data.bd).toBe(today);
    expect(page.data.cid).toBe("");
    expect(page.data.cd).toBe(true);
    expect(page.data.cl).toBe("请先选择客户");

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
    expect(page.data.err).toBe("服务暂不可用");

    page.onRetry();
    await flushMicrotasks();

    expect(page.data.loading).toBe(false);
    expect(page.data.err).toBe("");
    expect(page.data.cid).toBe("c1");
    expect(page.data.rc).toHaveLength(1);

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

    page.onAct({ currentTarget: { dataset: { a: "qa" } } });
    expect(harness.navigateTo).toHaveBeenLastCalledWith({
      routeConfig: {
        fullscreenDrag: true,
        popGestureDirection: "vertical",
      },
      routeType: "wx://cupertino-modal-inside",
      url: "/pages/v2/client-edit/index?nested=1&pick=1",
    });

    page.onInp({
      currentTarget: { dataset: { f: "q" } },
      detail: { value: "林薇" },
    });
    expect(page.data.dd).toHaveLength(1);
    expect(page.data.dd[0]?.id).toBe("c1");

    page.onInp({
      currentTarget: { dataset: { f: "q" } },
      detail: { value: "王女士" },
    });
    expect(page.data.dd).toHaveLength(0);

    page.onAct({ currentTarget: { dataset: { a: "qaf" } } });
    expect(harness.navigateTo).toHaveBeenLastCalledWith({
      routeConfig: {
        fullscreenDrag: true,
        popGestureDirection: "vertical",
      },
      routeType: "wx://cupertino-modal-inside",
      url: `/pages/v2/client-edit/index?nested=1&pick=1&owner=${encodeURIComponent("王女士")}`,
    });
    expect(page.data.sq).toBe("王女士");
    expect(harness.enableAlertBeforeUnload).not.toHaveBeenCalled();

    const edit = await harness.loadClientEditPage();
    edit.onLoad({
      nested: "1",
      owner: encodeURIComponent("王女士"),
      pick: "1",
    });
    expect(edit.data.ie).toBe(false);
    expect(edit.data.pk).toBe(true);
    expect(edit.data.ow).toBe("王女士");
    expect(edit.data.ok).toBe(false);
    expect(edit.data.dir).toBe(false);

    edit.onInp({
      currentTarget: { dataset: { f: "tel" } },
      detail: { value: "13900002222" },
    });
    edit.onInp({
      currentTarget: { dataset: { f: "cmp" } },
      detail: { value: "翠苑小区" },
    });
    edit.onInp({
      currentTarget: { dataset: { f: "un" } },
      detail: { value: "2栋101" },
    });
    edit.onInp({
      currentTarget: { dataset: { f: "pn", i: 0 } },
      detail: { value: "旺财" },
    });
    edit.onAct({ currentTarget: { dataset: { a: "sp:dog", i: 0 } } });
    edit.onInp({
      currentTarget: { dataset: { f: "ry" } },
      detail: { value: "88" },
    });
    expect(edit.data.ok).toBe(true);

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
    expect(page.data.cid).toBe("c_new");
    expect(page.data.sq).toBe("");
    expect(page.data.svc).toBe("上门遛狗");
    expect(page.data.ry).toBe("88");
    expect(page.data.dir).toBe(true);
    expect(page.data.tst).toEqual({
      msg: "已新建并选中 王女士",
      vis: true,
    });
    expect(harness.enableAlertBeforeUnload).toHaveBeenLastCalledWith({
      message: "放弃当前未保存的排单草稿？",
    });

    harness.store.applyClientCreated(sampleClient, { selectForBooking: true });
    page.onLoad({});
    expect(harness.store.consumePendingBookingClientId()).toBe("");
    expect(page.data.cid).toBe("");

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

    page.onAct({ currentTarget: { dataset: { a: "pet:p2" } } });
    expect(page.data.pids).toEqual(["p1"]);

    page.onAct({ currentTarget: { dataset: { a: "fr:multi" } } });
    page.onAct({ currentTarget: { dataset: { a: `day:${day2}` } } });
    page.onAct({ currentTarget: { dataset: { a: "win:evening" } } });
    page.onAct({ currentTarget: { dataset: { a: "mo" } } });
    expect(page.data.mo).toBe(true);

    page.onAct({ currentTarget: { dataset: { a: "hol" } } });
    expect(page.data.ro).toBe(true);
    expect(page.data.ry).toBe("82");

    page.onAct({ currentTarget: { dataset: { a: "st:10" } } });
    expect(page.data.ry).toBe("92");

    page.onAct({ currentTarget: { dataset: { a: "pd:1" } } });
    page.onInp({
      currentTarget: { dataset: { f: "n" } },
      detail: { value: "早饭拌半片消炎药" },
    });

    expect(page.data.cl).toBe("保存 4 次上门 · ¥368");
    expect(page.data.ms).toBe("已收款 · ¥92/次 · 备注");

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

    page.onAct({ currentTarget: { dataset: { a: "svc", v: "上门遛狗" } } });
    expect(page.data.svc).toBe("上门遛狗");
    expect(page.data.ry).toBe("88");

    page.onAct({ currentTarget: { dataset: { a: "st:-10" } } });
    expect(page.data.ry).toBe("78");
    page.onAct({ currentTarget: { dataset: { a: "rst" } } });
    expect(page.data.ro).toBe(false);
    expect(page.data.ry).toBe("88");

    page.onAct({ currentTarget: { dataset: { a: "fr:recurring" } } });
    page.onAct({ currentTarget: { dataset: { a: "dow:2" } } });
    page.onAct({ currentTarget: { dataset: { a: "wks:4" } } });
    expect(page.data.fr).toBe("recurring");
    expect(page.data.rw).toBe(4);
    expect(page.data.rd).toContain(2);

    page.onInp({
      currentTarget: { dataset: { f: "e" } },
      detail: { value: "10:15" },
    });
    expect(page.data.et).toBe("10:15");
    expect(page.data.wc.find((w) => w.id === "morning")?.s).toBe(true);

    page.onAct({ currentTarget: { dataset: { a: "clrx" } } });
    expect(page.data.et).toBe("");

    page.onInp({
      currentTarget: { dataset: { f: "e" } },
      detail: { value: "10:15" },
    });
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
    expect(page.data.cfl).toBe("");

    harness.store.syncScheduleSnapshot({
      visits: [
        makeVisit("v1", targetDate, "08:00", { area: "绿城桂花城" }),
        makeVisit("v2", targetDate, "09:00", { area: "其他小区" }),
        makeVisit("v3", targetDate, "09:30", { area: "绿城桂花城" }),
      ],
    });
    expect(page.data.cfl).toContain("早时段已有 3 单");
    expect(page.data.cfl).toContain("含同小区 2 单");

    page.onAct({ currentTarget: { dataset: { a: "win:evening" } } });
    page.onAct({ currentTarget: { dataset: { a: "win:morning" } } });
    expect(page.data.cfl).toBe("");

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

    page.onEmptyShare();
    expect(harness.navigateTo).toHaveBeenLastCalledWith({
      routeConfig: {
        fullscreenDrag: true,
        popGestureDirection: "vertical",
      },
      routeType: "wx://cupertino-modal-inside",
      url: "/pages/v2/share/index?kind=intake&nested=1",
    });

    page.onEmptyQa();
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
    expect(page.data.dis).toBe(false);
    expect(harness.navigateBack).toHaveBeenCalledWith({ delta: 1 });

    harness.navigateBack.mockClear();
    page.onAct({ currentTarget: { dataset: { a: "qa" } } });
    expect(page.data.dir).toBe(false);
    expect(harness.enableAlertBeforeUnload).not.toHaveBeenCalled();

    page.onAct({ currentTarget: { dataset: { a: "c:c1" } } });
    expect(page.data.dir).toBe(true);
    expect(harness.enableAlertBeforeUnload).toHaveBeenCalledTimes(1);
    expect(harness.enableAlertBeforeUnload).toHaveBeenCalledWith({
      message: "放弃当前未保存的排单草稿？",
    });

    page.onClose();
    expect(page.data.dis).toBe(true);
    expect(harness.navigateBack).not.toHaveBeenCalled();

    page.onDiscard({ type: "cancel" });
    expect(page.data.dis).toBe(false);
    expect(page.data.dir).toBe(true);

    page.onClose();
    expect(page.data.dis).toBe(true);
    page.onDiscard({ type: "confirm" });
    expect(page.data.dis).toBe(false);
    expect(page.data.dir).toBe(false);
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

    expect(page.data.rc).toHaveLength(6);
    expect(page.data.rc[0]?.id).toBe("c_7");
    expect(page.data.rc[0]?.s).toBe(true);

    const startBeforeShift = page.data.cs;
    page.onAct({ currentTarget: { dataset: { a: "sh:14" } } });
    expect(page.data.cs).toBe(addDays(startBeforeShift, 14));
    page.onAct({ currentTarget: { dataset: { a: "sh:-14" } } });
    expect(page.data.cs).toBe(startBeforeShift);

    page.onInp({
      currentTarget: { dataset: { f: "q" } },
      detail: { value: "家长2" },
    });
    expect(page.data.dd).toHaveLength(1);
    page.onAct({ currentTarget: { dataset: { a: "clrq" } } });
    expect(page.data.sq).toBe("");
    expect(page.data.dd).toHaveLength(0);

    page.onInp({
      currentTarget: { dataset: { f: "r" } },
      detail: { value: "0" },
    });
    await page.onSubmit();
    expect(wxRequest).not.toHaveBeenCalled();
    expect(page.data.tst).toEqual({
      msg: "单次价格需不低于 1 元",
      vis: true,
    });
    page.onToastDismiss();
    expect(page.data.tst.vis).toBe(false);

    page.onAct({ currentTarget: { dataset: { a: "rst" } } });
    await page.onSubmit();
    expect(page.data.sub).toBe(false);
    expect(page.data.tst).toEqual({ msg: "时段冲突", vis: true });

    page.setData({ sub: true });
    page.onClose();
    expect(page.data.dis).toBe(false);
    expect(harness.navigateBack).not.toHaveBeenCalled();
    page.setData({ sub: false });

    page.onUnload();
  });
});
