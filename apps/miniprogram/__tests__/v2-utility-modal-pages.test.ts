import type {
  SitterClient,
  SitterOfflineInvoice,
  SitterServiceRate,
  SitterTrip,
  SitterVisit,
} from "@miniprogram/utils/v2/types.js";

import { afterEach, describe, expect, it, vi } from "vitest";

type BasePage<TData extends Record<string, unknown>> = {
  data: TData;
  setData: (patch: Partial<TData>) => void;
};

type RatesPage = BasePage<{
  addFormOpen: boolean;
  discardSheetOpen: boolean;
  isDirty: boolean;
  loadError: string;
  loading: boolean;
  newDurationText: string;
  newRateYuanText: string;
  newServiceName: string;
  rateDrafts: Array<{
    durationMinutes: number;
    id?: string;
    isCustom: boolean;
    key: string;
    name: string;
    rateYuanText: string;
  }>;
  saving: boolean;
  sitterAvatarError: boolean;
  sitterMonogram: string;
  sitterSubtitle: string;
  toast: { message: string; visible: boolean };
}> & {
  onAddCustomService: () => void;
  onAvatarError: () => void;
  onClose: () => void;
  onConfirmDiscard: (e: { type: string }) => void;
  onDeleteCustomService: (e: {
    currentTarget: { dataset: { index?: number } };
  }) => void;
  onLoad: () => void;
  onNewServiceInput: (e: {
    currentTarget: { dataset: { field?: string } };
    detail: { value: string };
  }) => void;
  onRateInput: (e: {
    currentTarget: { dataset: { index?: number } };
    detail: { value: string };
  }) => void;
  onReady: () => void;
  onRetry: () => void;
  onSave: () => Promise<void>;
  onShow: () => void;
  onStepRate: (e: {
    currentTarget: { dataset: { delta?: number; index?: number } };
  }) => void;
  onToastDismiss: () => void;
  onToggleAddForm: () => void;
  onUnload: () => void;
};

type SearchPage = BasePage<{
  activeFilter: string;
  billingRows: Array<{
    countText: string;
    id: string;
    kind: string;
    owner: string;
    paid: boolean;
    pet: string;
    totalYuanText: string;
  }>;
  busyBillingId: string;
  clientRows: Array<{
    id: string;
    nextVisitLabel: string;
    overflowCount: number;
    owner: string;
  }>;
  countSummaryText: string;
  emptyState: {
    actionKind: string;
    actionLabel: string;
    secondaryKind: string;
    secondaryLabel: string;
    title: string;
  };
  filterChips: Array<{ active: boolean; id: string; label: string }>;
  focusInput: boolean;
  hasResults: boolean;
  inputFocused: boolean;
  keyboardInset: number;
  loadError: string;
  loading: boolean;
  query: string;
  recentQueries: string[];
  scope: string;
  scopeMeta: { placeholder: string; title: string };
  showRecents: boolean;
  toast: { message: string; visible: boolean };
  unpaidSummaryText: string;
  visitRows: Array<{
    area: string;
    dateLabel: string;
    id: string;
    isDone: boolean;
    owner: string;
    pet: string;
    photoUrl: string;
    service: string;
    species: string;
    startTime: string;
  }>;
}> & {
  onClear: () => void;
  onClearRecents: () => void;
  onClose: () => void;
  onCompositionEnd: (e: { detail: { value?: string } }) => void;
  onCompositionStart: () => void;
  onConfirm: (e: { detail: { value?: string } }) => void;
  onEmptyAction: () => void;
  onEmptySecondary: () => void;
  onInput: (e: { detail: { value: string } }) => void;
  onInputBlur: () => void;
  onInputFocus: () => void;
  onKeyboardHeightChange: (e: { detail: { height?: number } }) => void;
  onLoad: (opts?: Record<string, string | undefined>) => void;
  onOpenClient: (e: { currentTarget: { dataset: { id?: string } } }) => void;
  onOpenInvoiceShare: (e: {
    currentTarget: { dataset: { id?: string; kind?: string } };
  }) => void;
  onOpenOfflineInvoice: (e: {
    currentTarget: { dataset: { id?: string } };
  }) => void;
  onOpenVisit: (e: { currentTarget: { dataset: { id?: string } } }) => void;
  onReady: () => void;
  onRetry: () => void;
  onSelectFilter: (e: {
    currentTarget: { dataset: { filter?: string } };
  }) => void;
  onSelectRecent: (e: {
    currentTarget: { dataset: { query?: string } };
  }) => void;
  onShow: () => void;
  onToastDismiss: () => void;
  onTogglePaid: (e: {
    currentTarget: { dataset: { id?: string; kind?: string } };
  }) => Promise<void>;
  onUnload: () => void;
};

type SharePage = BasePage<{
  checklistLines: string[];
  ctaLabel: string;
  description: string;
  headline: string;
  isFatalError: boolean;
  kicker: string;
  loadError: string;
  loading: boolean;
  photoUrls: string[];
  previewPath: string;
  rows: Array<{ accent?: boolean; label: string; value: string }>;
  title: string;
}> & {
  onClose: () => void;
  onErrorAction: () => void;
  onLoad: (opts: Record<string, string | undefined>) => void;
  onPreview: () => void;
  onPreviewPhoto: (e: { currentTarget: { dataset: { url?: string } } }) => void;
  onReady: () => void;
  onShareAppMessage: () => { imageUrl?: string; path: string; title: string };
  onShow: () => void;
  onUnload: () => void;
};

type WxRequestOptions = {
  data?: unknown;
  fail?: (err: { errMsg: string }) => void;
  method?: string;
  success?: (res: { data?: unknown; statusCode: number }) => void;
  url: string;
};

const flushMicrotasks = async () => {
  for (let i = 0; i < 10; i += 1) {
    await Promise.resolve();
  }
};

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
  pets: [{ breed: "英短", id: "p1", name: "年糕", species: "cat" }],
  phone: "13800001111",
  photoPath: "",
  photoUrl: "",
  unit: "3栋502",
  vet: "瑞鹏宠物医院",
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
    isCustom: true,
    name: "上门遛狗",
    rateFen: 8800,
    sortOrder: 1,
  },
];

const sampleVisit1: SitterVisit = {
  accessHint: "入户密码锁",
  address: "绿城桂花城 3栋502",
  area: "绿城桂花城",
  batchId: null,
  checklist: [
    { done: true, text: "喂粮换水" },
    { done: false, text: "铲猫砂" },
  ],
  clientId: "c1",
  date: "2030-06-16",
  durationMinutes: 30,
  hasAccessCode: true,
  id: "v1",
  invoiceShareCode: "inv_v1",
  latitude: 30.28,
  longitude: 120.12,
  note: "早饭拌半片益生菌",
  owner: "林薇",
  paid: false,
  pet: "年糕",
  petIds: ["p1"],
  photoPath: "",
  photoPaths: ["storage:p1", "storage:p2"],
  photoUrl: "https://api.homepet.cn/api/storage/avatar.jpg",
  photoUrls: [
    "https://api.homepet.cn/api/storage/pic1.jpg",
    "https://api.homepet.cn/api/storage/pic2.jpg",
  ],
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

const sampleVisit2: SitterVisit = {
  ...sampleVisit1,
  address: "万科西溪 2栋101",
  area: "万科西溪",
  checklist: [{ done: true, text: "遛弯30分钟" }],
  date: "2030-06-17",
  id: "v2",
  invoiceShareCode: "inv_v2",
  note: "",
  owner: "陈明",
  paid: true,
  pet: "豆包",
  photoUrls: [],
  rateFen: 8800,
  service: "上门遛狗",
  species: "dog",
  start: "18:30",
  status: "done",
  tripId: "t1",
};

const sampleVisit3: SitterVisit = {
  ...sampleVisit2,
  date: "2030-06-18",
  id: "v3",
  invoiceShareCode: "inv_v3",
  start: "18:30",
  status: "upcoming",
  tripId: "t1",
};

const sampleTrip: SitterTrip = {
  batchId: "b1",
  clientId: "c1",
  id: "t1",
  invoiceShareCode: "inv_trip_1",
  owner: "陈明",
  paid: false,
  pet: "豆包",
  service: "上门遛狗",
  totalFen: 17600,
  visitIds: ["v2", "v3"],
};

const installHarness = async (options?: {
  pageStackLength?: number;
  wxRequest?: ReturnType<typeof vi.fn<(opts: WxRequestOptions) => void>>;
}) => {
  vi.resetModules();
  const navigateTo = vi.fn();
  const navigateBack = vi.fn();
  const reLaunch = vi.fn();
  const previewImage = vi.fn();
  const enableAlertBeforeUnload = vi.fn();
  const disableAlertBeforeUnload = vi.fn();
  const storage = new Map<string, unknown>();
  const ensureAuth = vi.fn().mockResolvedValue("token-1");
  const wxRequest =
    options?.wxRequest ?? vi.fn<(opts: WxRequestOptions) => void>();

  let stackLen = options?.pageStackLength ?? 2;

  Object.assign(globalThis, {
    getApp: () => ({
      clearSession: vi.fn(),
      ensureAuth,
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
      getStorageSync: (key: string) => storage.get(key) ?? "",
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
      previewImage,
      reLaunch,
      removeStorageSync: (key: string) => {
        storage.delete(key);
      },
      request: wxRequest,
      setNavigationBarColor: vi.fn(),
      setStorageSync: (key: string, value: unknown) => {
        storage.set(key, value);
      },
      vibrateShort: vi.fn(),
    },
  });

  const createPageLoader = <T extends BasePage<Record<string, unknown>>>(
    importer: () => Promise<unknown>,
  ) => {
    let cached: null | T = null;

    return async (): Promise<T> => {
      if (!cached) {
        const box: { config: null | T } = { config: null };
        Object.assign(globalThis, {
          Page: (config: T) => {
            box.config = config;
          },
        });
        await importer();

        if (!box.config) {
          throw new Error("Expected Page() to register a page instance");
        }

        cached = box.config;
      }

      const data = structuredClone(cached.data);

      return Object.assign({}, cached, {
        data,
        renderer: "skyline",
        setData(patch: Record<string, unknown>) {
          Object.assign(data, patch);
        },
      });
    };
  };

  const loadRatesPage = createPageLoader<RatesPage>(
    () => import("@miniprogram/pages/v2/rates/index.js"),
  );
  const loadSearchPage = createPageLoader<SearchPage>(
    () => import("@miniprogram/pages/v2/search/index.js"),
  );
  const loadSharePage = createPageLoader<SharePage>(
    () => import("@miniprogram/pages/v2/share/index.js"),
  );

  const store = await import("@miniprogram/utils/v2/modal-route.js");
  store.resetScheduleStore();

  return {
    disableAlertBeforeUnload,
    enableAlertBeforeUnload,
    ensureAuth,
    loadRatesPage,
    loadSearchPage,
    loadSharePage,
    navigateBack,
    navigateTo,
    previewImage,
    reLaunch,
    setStackLength: (len: number) => {
      stackLen = len;
    },
    store,
    wxRequest,
  };
};

describe("v2 utility Cupertino modal pages (search, rates, share)", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "Page");
    Reflect.deleteProperty(globalThis, "getApp");
    Reflect.deleteProperty(globalThis, "getCurrentPages");
    Reflect.deleteProperty(globalThis, "wx");
    vi.resetModules();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe("pages/v2/search", () => {
    it("filters visits, clears query, navigates to nested visit-detail, and syncs live store updates", async () => {
      const harness = await installHarness();
      harness.store.syncScheduleSnapshot({
        clients: [sampleClient],
        loaded: true,
        loadedAt: Date.now(),
        services: sampleServices,
        sitter: { avatar: "", id: "st1", name: "林暖", verified: true },
        trips: [sampleTrip],
        visits: [sampleVisit2, sampleVisit1],
      });

      const page = await harness.loadSearchPage();
      page.onLoad();
      page.onReady();

      expect(page.data.visitRows.map((row) => row.id)).toEqual(["v1", "v2"]);
      expect(page.data.visitRows[0]?.pet).toBe("年糕");
      expect(page.data.visitRows[1]?.isDone).toBe(true);

      page.onInput({ detail: { value: "桂花城" } });
      expect(page.data.query).toBe("桂花城");
      expect(page.data.visitRows.map((row) => row.id)).toEqual(["v1"]);

      page.onOpenVisit({ currentTarget: { dataset: { id: "v1" } } });
      expect(harness.navigateTo).toHaveBeenCalledWith({
        routeConfig: {
          fullscreenDrag: false,
          popGestureDirection: "multi",
        },
        routeType: "wx://cupertino-modal-inside",
        url: "/pages/v2/visit-detail/index?id=v1&nested=1",
      });

      harness.store.applyVisitUpdated({
        visit: { ...sampleVisit1, status: "done" },
      });
      expect(page.data.query).toBe("桂花城");
      expect(page.data.visitRows).toHaveLength(1);
      expect(page.data.visitRows[0]?.isDone).toBe(true);

      harness.store.applyVisitDeleted({
        deletedVisitId: "v1",
        nested: true,
        toastMessage: "已删除年糕的上门记录",
      });
      expect(page.data.query).toBe("桂花城");
      expect(page.data.visitRows).toHaveLength(0);

      page.onShow();
      expect(page.data.toast).toEqual({
        message: "已删除年糕的上门记录",
        visible: true,
      });
      page.onToastDismiss();
      expect(page.data.toast.visible).toBe(false);

      page.onClear();
      expect(page.data.query).toBe("");
      expect(page.data.visitRows.map((row) => row.id)).toEqual(["v2"]);

      page.onClose();
      expect(harness.navigateBack).toHaveBeenCalledWith({ delta: 1 });

      page.onUnload();
    });

    it("cold-starts via bootstrap and recovers cleanly on retry", async () => {
      let attempt = 0;
      const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
        if (opts.url.endsWith("/v1/sitter/schedule/bootstrap")) {
          attempt += 1;

          if (attempt === 1) {
            opts.fail?.({ errMsg: "network timeout" });
            return;
          }

          opts.success?.({
            data: {
              data: {
                clients: [sampleClient],
                services: sampleServices,
                sitter: { avatar: "", id: "st1", name: "林暖", verified: true },
                trips: [],
                visits: [sampleVisit1],
              },
            },
            statusCode: 200,
          });
        }
      });

      const harness = await installHarness({ pageStackLength: 1, wxRequest });
      const page = await harness.loadSearchPage();
      page.onLoad();
      await flushMicrotasks();

      expect(page.data.loading).toBe(false);
      expect(page.data.loadError).toBe("network timeout");
      expect(page.data.visitRows).toHaveLength(0);

      page.onRetry();
      await flushMicrotasks();

      expect(page.data.loadError).toBe("");
      expect(page.data.visitRows.map((row) => row.id)).toEqual(["v1"]);

      page.onClose();
      expect(harness.reLaunch).toHaveBeenCalledWith({
        url: "/pages/v2/schedule/index",
      });

      page.onUnload();
    });

    it("supports contextual Clients search with filters, recents, IME composition, keyboard clearance, and zero-results recovery", async () => {
      const harness = await installHarness();
      const dogClient: SitterClient = {
        ...sampleClient,
        compound: "西溪诚园",
        defaultRateFen: 8800,
        id: "c2",
        owner: "陈女士",
        pets: [{ breed: "比格", id: "p2", name: "巴尼", species: "dog" }],
        phone: "139-1111-2222",
      };
      harness.store.syncScheduleSnapshot({
        clients: [sampleClient, dogClient],
        loaded: true,
        loadedAt: Date.now(),
        services: sampleServices,
        sitter: { avatar: "", id: "st1", name: "林暖", verified: true },
        trips: [],
        visits: [sampleVisit1],
      });

      const page = await harness.loadSearchPage();
      page.onLoad({ scope: "clients" });
      page.onReady();

      expect(page.data.scope).toBe("clients");
      expect(page.data.scopeMeta.title).toBe("搜索客户");
      expect(page.data.clientRows.map((row) => row.id)).toEqual(["c1", "c2"]);

      page.onInputFocus();
      expect(page.data.inputFocused).toBe(true);
      page.onKeyboardHeightChange({ detail: { height: 292 } });
      expect(page.data.keyboardInset).toBe(292);
      page.onKeyboardHeightChange({ detail: { height: 292 } });
      expect(page.data.keyboardInset).toBe(292);
      page.onKeyboardHeightChange({ detail: { height: 0 } });
      expect(page.data.keyboardInset).toBe(0);
      page.onInputBlur();
      expect(page.data.inputFocused).toBe(false);

      page.onCompositionStart();
      page.onInput({ detail: { value: "b" } });
      expect(page.data.clientRows).toHaveLength(2);
      page.onCompositionEnd({ detail: { value: "巴尼" } });
      expect(page.data.clientRows.map((row) => row.id)).toEqual(["c2"]);

      page.onSelectFilter({ currentTarget: { dataset: { filter: "cat" } } });
      expect(page.data.hasResults).toBe(false);
      expect(page.data.emptyState.actionKind).toBe("reset-filter");
      expect(page.data.emptyState.secondaryKind).toBe("clear");

      page.onEmptyAction();
      expect(page.data.activeFilter).toBe("all");
      expect(page.data.query).toBe("巴尼");
      expect(page.data.clientRows.map((row) => row.id)).toEqual(["c2"]);

      page.onOpenClient({ currentTarget: { dataset: { id: "c2" } } });
      expect(harness.navigateTo).toHaveBeenCalledWith({
        routeConfig: {
          fullscreenDrag: false,
          popGestureDirection: "multi",
        },
        routeType: "wx://cupertino-modal-inside",
        url: "/pages/v2/client-profile/index?id=c2",
      });
      expect(page.data.recentQueries).toEqual(["巴尼"]);

      page.onSelectFilter({ currentTarget: { dataset: { filter: "cat" } } });
      page.onEmptySecondary();
      expect(page.data.query).toBe("");
      expect(page.data.activeFilter).toBe("all");
      expect(page.data.showRecents).toBe(true);

      page.onSelectRecent({ currentTarget: { dataset: { query: "巴尼" } } });
      expect(page.data.query).toBe("巴尼");
      page.onClear();
      expect(page.data.showRecents).toBe(true);
      page.onClearRecents();
      expect(page.data.recentQueries).toEqual([]);
      expect(page.data.showRecents).toBe(false);

      page.onUnload();
    });

    it("supports contextual Invoices search across months with inline paid toggle and invoice sharing", async () => {
      let paidUpdateCalls = 0;
      const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
        if (opts.url.endsWith("/v1/sitter/schedule/trips/t1/paid")) {
          paidUpdateCalls += 1;
          opts.success?.({
            data: {
              data: {
                trip: { ...sampleTrip, paid: true },
                visitIds: ["v2", "v3"],
              },
            },
            statusCode: 200,
          });
          return;
        }

        if (opts.url.endsWith("/v1/sitter/schedule/visits/v1/update")) {
          paidUpdateCalls += 1;
          opts.fail?.({ errMsg: "收款状态更新失败" });
        }
      });

      const harness = await installHarness({ wxRequest });
      harness.store.syncScheduleSnapshot({
        clients: [sampleClient],
        loaded: true,
        loadedAt: Date.now(),
        services: sampleServices,
        sitter: { avatar: "", id: "st1", name: "林暖", verified: true },
        trips: [sampleTrip],
        visits: [sampleVisit1, sampleVisit2, sampleVisit3],
      });

      const page = await harness.loadSearchPage();
      page.onLoad({ scope: "billing" });

      expect(page.data.scope).toBe("billing");
      expect(page.data.scopeMeta.title).toBe("搜索账单");
      expect(page.data.billingRows.map((row) => row.id)).toEqual(["t1", "v1"]);
      expect(page.data.unpaidSummaryText).toBe("待收 ¥244");

      page.onConfirm({ detail: { value: "陈明" } });
      expect(page.data.billingRows.map((row) => row.id)).toEqual(["t1"]);
      expect(page.data.recentQueries).toEqual(["陈明"]);

      await page.onTogglePaid({
        currentTarget: { dataset: { id: "t1", kind: "trip" } },
      });
      expect(paidUpdateCalls).toBe(1);
      expect(page.data.billingRows[0]?.paid).toBe(true);
      expect(page.data.toast.message).toBe("已标记 陈明 已收款 ¥176");
      expect(harness.store.getTripById("t1")?.paid).toBe(true);

      page.onOpenInvoiceShare({
        currentTarget: { dataset: { id: "t1", kind: "trip" } },
      });
      expect(harness.navigateTo).toHaveBeenCalledWith({
        routeConfig: {
          fullscreenDrag: false,
          popGestureDirection: "multi",
        },
        routeType: "wx://cupertino-modal-inside",
        url: "/pages/v2/share/index?kind=invoice&id=t1&billKind=trip",
      });

      page.onClear();
      await page.onTogglePaid({
        currentTarget: { dataset: { id: "v1", kind: "visit" } },
      });
      expect(paidUpdateCalls).toBe(2);
      expect(page.data.toast.message).toBe("收款状态更新失败");
      expect(page.data.busyBillingId).toBe("");

      page.onUnload();
    });

    it("supports offline invoices inside billing search with inline paid toggle and nested edit navigation", async () => {
      const sampleOffline: SitterOfflineInvoice = {
        clientId: "c1",
        endDate: "2030-06-21",
        id: "oi_search_1",
        invoiceShareCode: "inv_oi_s1",
        items: [{ id: "i1", name: "代购猫砂", quantity: 1, unitRateFen: 4500 }],
        note: "线下结清",
        owner: "林薇",
        paid: false,
        paidAt: null,
        pet: "年糕",
        petIds: ["p1"],
        service: "代购猫砂",
        serviceDate: "2030-06-20",
        totalFen: 4500,
      };
      const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
        if (
          opts.url.endsWith(
            "/v1/sitter/schedule/offline-invoices/oi_search_1/update",
          )
        ) {
          opts.success?.({
            data: { data: { ...sampleOffline, paid: true, paidAt: 1000 } },
            statusCode: 200,
          });
        }
      });

      const harness = await installHarness({ wxRequest });
      harness.store.syncScheduleSnapshot({
        clients: [sampleClient],
        loaded: true,
        loadedAt: Date.now(),
        offlineInvoices: [sampleOffline],
        services: sampleServices,
        sitter: { avatar: "", id: "st1", name: "林暖", verified: true },
        trips: [],
        visits: [],
      });

      const page = await harness.loadSearchPage();
      page.onLoad({ scope: "billing" });
      expect(page.data.billingRows.map((row) => row.id)).toEqual([
        "oi_search_1",
      ]);

      page.onOpenOfflineInvoice({
        currentTarget: { dataset: { id: "oi_search_1" } },
      });
      expect(harness.navigateTo).toHaveBeenLastCalledWith({
        routeConfig: {
          fullscreenDrag: false,
          popGestureDirection: "multi",
        },
        routeType: "wx://cupertino-modal-inside",
        url: "/pages/v2/offline-invoice/index?id=oi_search_1&nested=1",
      });

      await page.onTogglePaid({
        currentTarget: { dataset: { id: "oi_search_1", kind: "offline" } },
      });
      expect(page.data.billingRows[0]?.paid).toBe(true);
      expect(harness.store.getOfflineInvoiceById("oi_search_1")?.paid).toBe(
        true,
      );
      page.onUnload();
    });
  });

  describe("pages/v2/rates", () => {
    it("supports stepper edits, custom service add/remove, dirty discard guard, and saving to store", async () => {
      const updatedServices: SitterServiceRate[] = [
        {
          durationMinutes: 30,
          id: "s1",
          isCustom: false,
          name: "上门喂猫",
          rateFen: 7800,
          sortOrder: 0,
        },
        {
          durationMinutes: 40,
          id: "s3",
          isCustom: true,
          name: "喂药特护",
          rateFen: 12000,
          sortOrder: 1,
        },
      ];
      let savedBody: unknown = null;
      const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
        if (opts.url.endsWith("/v1/sitter/schedule/services")) {
          savedBody = opts.data;
          opts.success?.({
            data: { data: { services: updatedServices } },
            statusCode: 200,
          });
        }
      });

      const harness = await installHarness({ wxRequest });
      harness.store.syncScheduleSnapshot({
        clients: [sampleClient],
        loaded: true,
        loadedAt: Date.now(),
        services: sampleServices,
        sitter: {
          avatar: "https://api.homepet.cn/api/storage/sitter.jpg",
          id: "st1",
          name: "林暖",
          verified: true,
        },
        trips: [],
        visits: [],
      });

      const page = await harness.loadRatesPage();
      page.onLoad();
      page.onReady();

      expect(page.data.sitterSubtitle).toBe("林暖 · 独立宠托师");
      expect(page.data.sitterMonogram).toBe("林");
      expect(page.data.rateDrafts).toHaveLength(2);
      expect(page.data.isDirty).toBe(false);
      expect(harness.enableAlertBeforeUnload).not.toHaveBeenCalled();

      page.onAvatarError();
      expect(page.data.sitterAvatarError).toBe(true);

      page.onStepRate({ currentTarget: { dataset: { delta: 10, index: 0 } } });
      expect(page.data.rateDrafts[0]?.rateYuanText).toBe("78");
      expect(page.data.isDirty).toBe(true);
      expect(harness.enableAlertBeforeUnload).toHaveBeenCalledWith({
        message: "当前有未保存的价目表修改，确定离开吗？",
      });

      page.onStepRate({
        currentTarget: { dataset: { delta: -10, index: 0 } },
      });
      expect(page.data.rateDrafts[0]?.rateYuanText).toBe("68");
      expect(page.data.isDirty).toBe(false);
      expect(harness.disableAlertBeforeUnload).toHaveBeenCalledTimes(1);

      page.onRateInput({
        currentTarget: { dataset: { index: 0 } },
        detail: { value: "78" },
      });
      expect(page.data.isDirty).toBe(true);

      page.onDeleteCustomService({ currentTarget: { dataset: { index: 1 } } });
      expect(page.data.rateDrafts).toHaveLength(1);

      page.onToggleAddForm();
      expect(page.data.addFormOpen).toBe(true);

      page.onNewServiceInput({
        currentTarget: { dataset: { field: "name" } },
        detail: { value: "上门喂猫" },
      });
      page.onAddCustomService();
      expect(page.data.toast.message).toBe("该服务名称已存在");
      expect(page.data.rateDrafts).toHaveLength(1);

      page.onNewServiceInput({
        currentTarget: { dataset: { field: "name" } },
        detail: { value: "喂药特护" },
      });
      page.onNewServiceInput({
        currentTarget: { dataset: { field: "duration" } },
        detail: { value: "40" },
      });
      page.onNewServiceInput({
        currentTarget: { dataset: { field: "rate" } },
        detail: { value: "120" },
      });
      page.onAddCustomService();
      expect(page.data.addFormOpen).toBe(false);
      expect(page.data.rateDrafts).toHaveLength(2);
      expect(page.data.rateDrafts[1]?.name).toBe("喂药特护");

      harness.store.syncScheduleSnapshot({
        sitter: { avatar: "", id: "st1", name: "小橘", verified: true },
      });
      expect(page.data.sitterSubtitle).toBe("小橘 · 独立宠托师");
      expect(page.data.rateDrafts[1]?.name).toBe("喂药特护");

      page.onClose();
      expect(page.data.discardSheetOpen).toBe(true);
      page.onConfirmDiscard({ type: "cancel" });
      expect(page.data.discardSheetOpen).toBe(false);
      expect(harness.navigateBack).not.toHaveBeenCalled();

      await page.onSave();
      expect(savedBody).toEqual({
        services: [
          {
            durationMinutes: 30,
            id: "s1",
            isCustom: false,
            name: "上门喂猫",
            rateFen: 7800,
          },
          {
            durationMinutes: 40,
            isCustom: true,
            name: "喂药特护",
            rateFen: 12000,
          },
        ],
      });
      expect(harness.disableAlertBeforeUnload).toHaveBeenCalledTimes(2);
      expect(harness.navigateBack).toHaveBeenCalledWith({ delta: 1 });
      expect(harness.store.getScheduleSnapshot().services).toEqual(
        updatedServices,
      );
      expect(harness.store.consumeScheduleIntents()).toEqual([
        { message: "已更新标准价目表", type: "toast" },
      ]);

      page.onUnload();
    });

    it("confirms discard exit when dirty and supports cold-start bootstrap", async () => {
      const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
        if (opts.url.endsWith("/v1/sitter/schedule/bootstrap")) {
          opts.success?.({
            data: {
              data: {
                clients: [],
                services: sampleServices,
                sitter: { avatar: "", id: "st1", name: "林暖", verified: true },
                trips: [],
                visits: [],
              },
            },
            statusCode: 200,
          });
        }
      });

      const harness = await installHarness({ wxRequest });
      const page = await harness.loadRatesPage();
      page.onLoad();
      await flushMicrotasks();

      expect(page.data.loading).toBe(false);
      expect(page.data.rateDrafts).toHaveLength(2);

      page.onToggleAddForm();
      page.onNewServiceInput({
        currentTarget: { dataset: { field: "name" } },
        detail: { value: "未提交草稿" },
      });
      expect(page.data.isDirty).toBe(true);

      page.onClose();
      expect(page.data.discardSheetOpen).toBe(true);
      page.onConfirmDiscard({ type: "confirm" });
      expect(harness.disableAlertBeforeUnload).toHaveBeenCalledTimes(1);
      expect(harness.navigateBack).toHaveBeenCalledWith({ delta: 1 });

      page.onUnload();
    });

    it("validates invalid service prices and recovers cleanly when save fails", async () => {
      const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
        if (opts.url.endsWith("/v1/sitter/schedule/services")) {
          opts.fail?.({ errMsg: "保存接口异常" });
        }
      });

      const harness = await installHarness({ wxRequest });
      harness.store.syncScheduleSnapshot({
        clients: [],
        loaded: true,
        loadedAt: Date.now(),
        services: sampleServices,
        sitter: { avatar: "", id: "st1", name: "林暖", verified: true },
        trips: [],
        visits: [],
      });

      const page = await harness.loadRatesPage();
      page.onLoad();

      page.onDeleteCustomService({ currentTarget: { dataset: { index: 0 } } });
      expect(page.data.rateDrafts).toHaveLength(2);

      page.onRateInput({
        currentTarget: { dataset: { index: 0 } },
        detail: { value: "0" },
      });
      await page.onSave();
      expect(page.data.toast.message).toContain("上门喂猫");
      expect(wxRequest).not.toHaveBeenCalled();

      page.onRateInput({
        currentTarget: { dataset: { index: 0 } },
        detail: { value: "75" },
      });
      await page.onSave();
      expect(page.data.saving).toBe(false);
      expect(page.data.toast.message).toBe("保存接口异常");
      expect(harness.navigateBack).not.toHaveBeenCalled();

      page.onToastDismiss();
      expect(page.data.toast.visible).toBe(false);
      page.onUnload();
    });
  });

  describe("pages/v2/share", () => {
    it("generates intake card, handles retry on error, shares natively, and previews via default horizontal push", async () => {
      let attempt = 0;
      const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
        if (opts.url.endsWith("/v1/sitter/schedule/intake-invites")) {
          attempt += 1;

          if (attempt === 1) {
            opts.fail?.({ errMsg: "生成超时" });
            return;
          }

          opts.success?.({
            data: {
              data: {
                code: "intake_abc",
                expiresAt: 1999999999000,
                sitterName: "林暖",
              },
            },
            statusCode: 200,
          });
        }
      });

      const harness = await installHarness({ wxRequest });
      const page = await harness.loadSharePage();
      page.onLoad({ kind: "intake" });
      await flushMicrotasks();

      expect(page.data.loading).toBe(false);
      expect(page.data.loadError).toBe("生成超时");
      expect(page.data.isFatalError).toBe(false);
      expect(page.onShareAppMessage()).toEqual({
        path: "/pages/v2/schedule/index",
        title: "宠托师日程 · 专业上门喂宠排单助手",
      });

      page.onErrorAction();
      await flushMicrotasks();

      expect(harness.ensureAuth).toHaveBeenCalled();
      expect(page.data.loadError).toBe("");
      expect(page.data.isFatalError).toBe(false);
      expect(page.data.title).toBe("转发建档卡片");
      expect(page.data.ctaLabel).toBe("转发建档卡片给家长");
      expect(page.data.previewPath).toBe(
        "/pages/v2/intake/index?code=intake_abc",
      );
      const intakeShare = page.onShareAppMessage();
      expect(intakeShare).toEqual({
        path: "/pages/v2/intake/index?code=intake_abc",
        title: "林暖 邀请你填写宠物档案",
      });
      expect("imageUrl" in intakeShare).toBe(false);

      page.onPreview();
      expect(harness.navigateTo).toHaveBeenCalledWith({
        url: "/pages/v2/intake/index?code=intake_abc",
      });

      page.onClose();
      expect(harness.navigateBack).toHaveBeenCalledWith({ delta: 1 });

      page.onUnload();
    });

    it("generates visit report card, syncs reportShareCode into store, and supports photo preview", async () => {
      const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
        if (opts.url.endsWith("/v1/sitter/schedule/visits/v1/report")) {
          opts.success?.({
            data: {
              data: {
                reportId: "rep_1",
                shareCode: "rep_code_1",
              },
            },
            statusCode: 200,
          });
        }
      });

      const harness = await installHarness({ wxRequest });
      harness.store.syncScheduleSnapshot({
        clients: [sampleClient],
        loaded: true,
        loadedAt: Date.now(),
        services: sampleServices,
        sitter: { avatar: "", id: "st1", name: "林暖", verified: true },
        trips: [],
        visits: [sampleVisit1],
      });

      const page = await harness.loadSharePage();
      page.onLoad({ id: "v1", kind: "report" });
      await flushMicrotasks();

      expect(page.data.loading).toBe(false);
      expect(page.data.loadError).toBe("");
      expect(page.data.title).toBe("转发喂养报告");
      expect(page.data.headline).toBe("年糕 状态良好（已完成 1/2 项）");
      expect(page.data.checklistLines).toEqual(["✓ 喂粮换水", "○ 铲猫砂"]);
      expect(page.data.photoUrls).toEqual([
        "https://api.homepet.cn/api/storage/pic1.jpg",
        "https://api.homepet.cn/api/storage/pic2.jpg",
      ]);
      expect(harness.store.getVisitById("v1")?.reportShareCode).toBe(
        "rep_code_1",
      );
      expect(page.onShareAppMessage()).toEqual({
        imageUrl: "https://api.homepet.cn/api/storage/pic1.jpg",
        path: "/pages/report/index?code=rep_code_1",
        title: "年糕 的上门喂养报告 · 6月16日",
      });

      page.onPreviewPhoto({
        currentTarget: {
          dataset: { url: "https://api.homepet.cn/api/storage/pic2.jpg" },
        },
      });
      expect(harness.previewImage).toHaveBeenCalledWith({
        current: "https://api.homepet.cn/api/storage/pic2.jpg",
        urls: [
          "https://api.homepet.cn/api/storage/pic1.jpg",
          "https://api.homepet.cn/api/storage/pic2.jpg",
        ],
      });

      page.onPreview();
      expect(harness.navigateTo).toHaveBeenCalledWith({
        url: "/pages/report/index?code=rep_code_1",
      });

      page.onUnload();
    });

    it("renders trip and single-visit invoice cards, supports cold-start boot, and handles invalid params", async () => {
      const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
        if (opts.url.endsWith("/v1/sitter/schedule/bootstrap")) {
          opts.success?.({
            data: {
              data: {
                clients: [sampleClient],
                services: sampleServices,
                sitter: { avatar: "", id: "st1", name: "林暖", verified: true },
                trips: [sampleTrip],
                visits: [sampleVisit1, sampleVisit2, sampleVisit3],
              },
            },
            statusCode: 200,
          });
        }
      });

      const harness = await installHarness({ wxRequest });

      const tripPage = await harness.loadSharePage();
      tripPage.onLoad({ billKind: "trip", id: "t1", kind: "invoice" });
      await flushMicrotasks();

      expect(tripPage.data.loading).toBe(false);
      expect(tripPage.data.title).toBe("转发行程账单");
      expect(tripPage.data.ctaLabel).toBe("转发账单卡片给 陈明");
      expect(tripPage.data.rows).toEqual([
        { label: "服务项目", value: "上门遛狗 × 2次" },
        { accent: true, label: "合计金额", value: "¥176" },
        { label: "当前状态", value: "待微信转账" },
      ]);
      const tripShare = tripPage.onShareAppMessage();
      expect(tripShare).toEqual({
        path: "/pages/v2/invoice/index?code=inv_trip_1",
        title: "陈明 · 豆包 的上门服务账单 ¥176",
      });
      expect("imageUrl" in tripShare).toBe(false);

      tripPage.onPreview();
      expect(harness.navigateTo).toHaveBeenCalledWith({
        url: "/pages/v2/invoice/index?code=inv_trip_1",
      });
      tripPage.onUnload();

      const visitInvoicePage = await harness.loadSharePage();
      visitInvoicePage.onLoad({ id: "v1", kind: "invoice" });
      expect(visitInvoicePage.data.loading).toBe(false);
      expect(visitInvoicePage.data.title).toBe("转发上门账单");
      expect(visitInvoicePage.onShareAppMessage().path).toBe(
        "/pages/v2/invoice/index?code=inv_v1",
      );
      visitInvoicePage.onUnload();

      harness.store.syncScheduleSnapshot({
        offlineInvoices: [
          {
            clientId: "c1",
            endDate: "2030-06-21",
            id: "oi_share_1",
            invoiceShareCode: "inv_oi_share_1",
            items: [
              { id: "i1", name: "上门喂猫", quantity: 2, unitRateFen: 6800 },
            ],
            note: "",
            owner: "林薇",
            paid: false,
            paidAt: null,
            pet: "年糕",
            petIds: ["p1"],
            service: "上门喂猫",
            serviceDate: "2030-06-20",
            totalFen: 13600,
          },
        ],
      });
      const offlineSharePage = await harness.loadSharePage();
      offlineSharePage.onLoad({
        billKind: "offline",
        id: "oi_share_1",
        kind: "invoice",
      });
      expect(offlineSharePage.data.loading).toBe(false);
      expect(offlineSharePage.data.title).toBe("转发线下账单");
      expect(offlineSharePage.data.rows).toEqual([
        { label: "服务项目", value: "上门喂猫" },
        { label: "服务日期", value: "6月20–21日" },
        { accent: true, label: "合计金额", value: "¥136" },
        { label: "当前状态", value: "待微信转账" },
      ]);
      expect(offlineSharePage.onShareAppMessage()).toEqual({
        path: "/pages/v2/invoice/index?code=inv_oi_share_1",
        title: "林薇 · 年糕 的线下服务账单 ¥136",
      });
      offlineSharePage.onUnload();

      const invalidPage = await harness.loadSharePage();
      invalidPage.onLoad({});
      expect(invalidPage.data.loadError).toBe("缺少分享参数，请返回重试");
      expect(invalidPage.data.isFatalError).toBe(true);
      expect(invalidPage.onShareAppMessage().path).toBe(
        "/pages/v2/schedule/index",
      );
      harness.navigateBack.mockClear();
      invalidPage.onErrorAction();
      expect(harness.navigateBack).toHaveBeenCalledWith({ delta: 1 });
      invalidPage.onUnload();

      const missingIdInvoicePage = await harness.loadSharePage();
      missingIdInvoicePage.onLoad({ kind: "invoice" });
      expect(missingIdInvoicePage.data.loadError).toBe(
        "未指定账单记录，请返回重试",
      );
      expect(missingIdInvoicePage.data.isFatalError).toBe(true);
      missingIdInvoicePage.onUnload();

      const missingIdReportPage = await harness.loadSharePage();
      missingIdReportPage.onLoad({ kind: "report" });
      expect(missingIdReportPage.data.loadError).toBe(
        "未指定上门记录，请返回重试",
      );
      expect(missingIdReportPage.data.isFatalError).toBe(true);
      missingIdReportPage.onUnload();

      const missingInvoicePage = await harness.loadSharePage();
      missingInvoicePage.onLoad({ id: "missing_bill", kind: "invoice" });
      await flushMicrotasks();
      expect(missingInvoicePage.data.loadError).toBe("该账单暂不可转发");
      expect(missingInvoicePage.data.isFatalError).toBe(false);
      missingInvoicePage.onUnload();
    });

    it("refetches stale loaded invoice snapshots missing invoiceShareCode and recovers on retry", async () => {
      let bootstrapCall = 0;
      const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
        if (opts.url.endsWith("/v1/sitter/schedule/bootstrap")) {
          bootstrapCall += 1;

          if (bootstrapCall === 1) {
            opts.success?.({
              data: {
                data: {
                  clients: [sampleClient],
                  services: sampleServices,
                  sitter: {
                    avatar: "",
                    id: "st1",
                    name: "林暖",
                    verified: true,
                  },
                  trips: [],
                  visits: [{ ...sampleVisit1, invoiceShareCode: "" }],
                },
              },
              statusCode: 200,
            });
            return;
          }

          opts.success?.({
            data: {
              data: {
                clients: [sampleClient],
                services: sampleServices,
                sitter: { avatar: "", id: "st1", name: "林暖", verified: true },
                trips: [],
                visits: [sampleVisit1],
              },
            },
            statusCode: 200,
          });
        }
      });

      const harness = await installHarness({ wxRequest });
      harness.store.syncScheduleSnapshot({
        clients: [sampleClient],
        loaded: true,
        loadedAt: Date.now(),
        services: sampleServices,
        sitter: { avatar: "", id: "st1", name: "林暖", verified: true },
        trips: [],
        visits: [{ ...sampleVisit1, invoiceShareCode: "" }],
      });

      const page = await harness.loadSharePage();
      page.onLoad({ billKind: "visit", id: "v1", kind: "invoice" });
      await flushMicrotasks();

      expect(bootstrapCall).toBe(1);
      expect(page.data.loadError).toBe("该账单暂不可转发");
      expect(page.data.isFatalError).toBe(false);

      page.onErrorAction();
      await flushMicrotasks();

      expect(bootstrapCall).toBe(2);
      expect(page.data.loadError).toBe("");
      expect(page.data.isFatalError).toBe(false);
      expect(page.onShareAppMessage()).toEqual({
        path: "/pages/v2/invoice/index?code=inv_v1",
        title: "林薇 · 年糕 的上门服务账单 ¥68",
      });
      page.onUnload();
    });

    it("ignores stale async share responses after unload and handles missing cold-start report visits", async () => {
      const pendingInvite: { current: null | WxRequestOptions } = {
        current: null,
      };
      const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
        if (opts.url.endsWith("/v1/sitter/schedule/intake-invites")) {
          pendingInvite.current = opts;
          return;
        }

        if (opts.url.endsWith("/v1/sitter/schedule/bootstrap")) {
          opts.success?.({
            data: {
              data: {
                clients: [],
                services: [],
                sitter: { avatar: "", id: "st1", name: "林暖", verified: true },
                trips: [],
                visits: [],
              },
            },
            statusCode: 200,
          });
        }
      });

      const harness = await installHarness({ wxRequest });

      const intakePage = await harness.loadSharePage();
      intakePage.onLoad({ kind: "intake" });
      await flushMicrotasks();
      expect(intakePage.data.loading).toBe(true);
      intakePage.onUnload();

      pendingInvite.current?.success?.({
        data: {
          data: {
            code: "late_code",
            expiresAt: 1999999999000,
            sitterName: "林暖",
          },
        },
        statusCode: 200,
      });
      await flushMicrotasks();
      expect(intakePage.data.previewPath).toBe("");

      const missingReportPage = await harness.loadSharePage();
      missingReportPage.onLoad({ id: "nonexistent_visit", kind: "report" });
      await flushMicrotasks();
      expect(missingReportPage.data.loading).toBe(false);
      expect(missingReportPage.data.loadError).toBe(
        "未找到对应的上门记录，可能已被删除",
      );
      missingReportPage.onUnload();
    });
  });
});
