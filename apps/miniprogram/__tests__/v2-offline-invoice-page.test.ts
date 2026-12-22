import type {
  SitterClient,
  SitterOfflineInvoice,
  SitterServiceRate,
} from "@miniprogram/utils/v2/types.js";

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

type BasePage<TData extends Record<string, unknown>> = {
  data: TData;
  setData: (patch: Partial<TData>) => void;
};

type InvoiceDetailPage = BasePage<{
  canGoBack: boolean;
  code: string;
  dateSpanLabel: string;
  invoice: null | { kind: string; ownerName: string; paid: boolean };
  isOffline: boolean;
  lineRows: Array<{
    amountYuanText: string;
    id: string;
    metaLabel: string;
    name: string;
  }>;
  loadError: string;
  loading: boolean;
  noteText: string;
  rows: Array<{
    dateLabel: string;
    rateYuanText: string;
    startTime: string;
  }>;
  totalYuanText: string;
  visitCountLabel: string;
}> & {
  onCopy: () => void;
  onLoad: (options: Record<string, string | undefined>) => void;
  onRetry: () => void;
  onShareAppMessage: () => { path: string; title: string };
  onUnload: () => void;
};

type OfflineInvoicePage = BasePage<{
  canAddItem: boolean;
  canGoBackToClientStep: boolean;
  clientCountLabel: string;
  clientDeletedSnapshot: boolean;
  clientFilter: string;
  clientFilterChips: Array<{ active: boolean; id: string; label: string }>;
  clientId: string;
  clientQuery: string;
  clientRows: Array<{
    defaultRateText: string;
    id: string;
    isCurrent: boolean;
    owner: string;
  }>;
  confirmLabel: string;
  confirmMessage: string;
  confirmMode: string;
  endDate: string;
  endDateDisplay: string;
  hasClients: boolean;
  inputFocused: boolean;
  isDirty: boolean;
  isEditMode: boolean;
  itemCount: number;
  itemDrafts: Array<{
    id?: string;
    key: string;
    name: string;
    quantity: number;
    subtotalYuanText: string;
    unitRateYuanText: string;
  }>;
  keyboardInset: number;
  loadError: string;
  loading: boolean;
  modalTitle: string;
  note: string;
  noteCharCount: number;
  notFound: boolean;
  paid: boolean;
  petOptions: Array<{
    checked: boolean;
    id: string;
    name: string;
    speciesLabel: string;
  }>;
  selectedClientOwner: string;
  selectedClientPetSummary: string;
  selectedClientSub: string;
  selectedPetIds: string[];
  serviceDate: string;
  serviceDateDisplay: string;
  servicePresets: Array<{ name: string; rateFen: number; rateLabel: string }>;
  step: "client" | "details";
  submitDisabled: boolean;
  submitLabel: string;
  submitting: boolean;
  toast: { message: string; visible: boolean };
  totalFen: number;
  totalYuanText: string;
}> & {
  onAddBlankItem: () => void;
  onAddServicePreset: (e: {
    currentTarget: { dataset: { name?: string; rate?: number | string } };
  }) => void;
  onChangeClient: () => void;
  onClearEndDate: () => void;
  onClearSearch: () => void;
  onConfirmAction: (e: { type: string }) => Promise<void>;
  onEmptyQuickAdd: () => void;
  onEmptyResetFilter: () => void;
  onEmptyShareIntake: () => void;
  onEndDateChange: (e: { detail: { value: string } }) => void;
  onItemNameInput: (e: {
    currentTarget: { dataset: { index?: number | string } };
    detail: { value: string };
  }) => void;
  onItemRateInput: (e: {
    currentTarget: { dataset: { index?: number | string } };
    detail: { value: string };
  }) => void;
  onKeyboardHeightChange: (e: { detail: { height?: number } }) => void;
  onLeftTap: () => void;
  onLoad: (options?: Record<string, string | undefined>) => void;
  onNoteInput: (e: { detail: { value: string } }) => void;
  onQuickAddClient: () => void;
  onQuickAddFromSearch: () => void;
  onReady: () => void;
  onRemoveItem: (e: {
    currentTarget: { dataset: { index?: number | string } };
  }) => void;
  onRequestDelete: () => void;
  onRetry: () => void;
  onSearchBlur: () => void;
  onSearchCompositionEnd: (e: { detail: { value?: string } }) => void;
  onSearchCompositionStart: () => void;
  onSearchFocus: () => void;
  onSearchInput: (e: { detail: { value: string } }) => void;
  onSelectClient: (e: { currentTarget: { dataset: { id?: string } } }) => void;
  onSelectClientFilter: (e: {
    currentTarget: { dataset: { filter?: string } };
  }) => void;
  onSelectPaidStatus: (e: {
    currentTarget: { dataset: { paid?: string } };
  }) => void;
  onServiceDateChange: (e: { detail: { value: string } }) => void;
  onShow: () => void;
  onStepItemQty: (e: {
    currentTarget: {
      dataset: { delta?: number | string; index?: number | string };
    };
  }) => void;
  onStepItemRate: (e: {
    currentTarget: {
      dataset: { delta?: number | string; index?: number | string };
    };
  }) => void;
  onSubmit: () => Promise<void>;
  onToastDismiss: () => void;
  onTogglePet: (e: { currentTarget: { dataset: { id?: string } } }) => void;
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

const sampleCatClient: SitterClient = {
  accessHint: "指纹锁",
  compound: "绿城桂花城",
  defaultChecklist: ["喂粮换水"],
  defaultRateFen: 6800,
  hasAccessCode: true,
  id: "c1",
  lastService: "上门喂猫",
  latitude: 30.28,
  longitude: 120.12,
  owner: "林薇",
  pets: [
    { breed: "英短", id: "p1", name: "年糕", species: "cat" },
    { breed: "布偶", id: "p2", name: "汤圆", species: "cat" },
  ],
  phone: "13800001111",
  photoPath: "",
  photoUrl: "",
  unit: "3栋502",
  vet: "瑞鹏宠物医院",
};

const sampleDogClient: SitterClient = {
  ...sampleCatClient,
  compound: "万科西溪",
  defaultRateFen: 8800,
  id: "c2",
  lastService: "上门遛狗",
  owner: "陈明",
  pets: [{ breed: "柴犬", id: "p3", name: "豆包", species: "dog" }],
  phone: "13957109988",
  unit: "2栋101",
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
  {
    durationMinutes: 30,
    id: "s3",
    isCustom: true,
    name: "喂药特护",
    rateFen: 2000,
    sortOrder: 2,
  },
];

const sampleOfflineInvoice: SitterOfflineInvoice = {
  clientId: "c1",
  createdAt: 1000,
  endDate: "2030-06-18",
  id: "oi1",
  invoiceShareCode: "inv_oi1",
  items: [
    { id: "item1", name: "上门喂猫", quantity: 2, unitRateFen: 6800 },
    { id: "item2", name: "代购猫砂", quantity: 1, unitRateFen: 4500 },
  ],
  note: "含两袋膨润土猫砂",
  owner: "林薇",
  paid: false,
  paidAt: null,
  pet: "年糕 & 汤圆",
  petIds: ["p1", "p2"],
  service: "上门喂猫 等2项",
  serviceDate: "2030-06-15",
  totalFen: 18100,
  updatedAt: 2000,
};

const installHarness = async (options?: {
  wxRequest?: ReturnType<typeof vi.fn<(opts: WxRequestOptions) => void>>;
}) => {
  vi.resetModules();

  const navigateTo = vi.fn();
  const navigateBack = vi.fn();
  const reLaunch = vi.fn();
  const enableAlertBeforeUnload = vi.fn();
  const disableAlertBeforeUnload = vi.fn();
  const setClipboardData = vi.fn(
    (opts: { data: string; success?: () => void }) => {
      opts.success?.();
    },
  );
  const showToast = vi.fn();
  const ensureAuth = vi.fn().mockResolvedValue("token");
  const wxRequest =
    options?.wxRequest ?? vi.fn<(opts: WxRequestOptions) => void>();

  let lastConfig:
    null | (Record<string, unknown> & { data: Record<string, unknown> }) = null;
  let offlineInvoiceConfig:
    null | (Record<string, unknown> & { data: Record<string, unknown> }) = null;
  let invoiceConfig:
    null | (Record<string, unknown> & { data: Record<string, unknown> }) = null;

  const instantiatePage = <TPage>(
    config: Record<string, unknown> & { data: Record<string, unknown> },
  ): TPage => {
    const data = structuredClone(config.data);

    return Object.assign({}, config, {
      data,
      setData(patch: Record<string, unknown>) {
        Object.assign(data, patch);
      },
    }) as TPage;
  };

  Object.assign(globalThis, {
    getApp: () => ({
      clearSession: vi.fn(),
      ensureAuth,
      globalData: { apiBase: "https://site.homepet.cn" },
    }),
    getCurrentPages: () => [
      { route: "pages/v2/schedule/index" },
      { route: "pages/v2/offline-invoice/index" },
    ],
    Page: <TData extends Record<string, unknown>>(
      config: Record<string, unknown> & { data: TData },
    ) => {
      lastConfig = config;
    },
    wx: {
      disableAlertBeforeUnload,
      enableAlertBeforeUnload,
      getAppBaseInfo: () => ({ theme: "light" }),
      getDeviceInfo: () => ({ platform: "ios" }),
      getMenuButtonBoundingClientRect: () => ({
        bottom: 84,
        height: 32,
        left: 296,
        right: 383,
        top: 52,
        width: 87,
      }),
      getSkylineInfoSync: () => ({ isSupported: true }),
      getWindowInfo: () => ({
        safeArea: { bottom: 818, left: 0, right: 393, top: 59 },
        statusBarHeight: 47,
        windowHeight: 852,
        windowWidth: 393,
      }),
      navigateBack,
      navigateTo,
      offThemeChange: vi.fn(),
      offWindowResize: vi.fn(),
      onThemeChange: vi.fn(),
      onWindowResize: vi.fn(),
      reLaunch,
      request: wxRequest,
      setClipboardData,
      setNavigationBarColor: vi.fn(),
      showToast,
      vibrateShort: vi.fn(),
    },
  });

  const store = await import("@miniprogram/utils/v2/modal-route.js");
  store.resetScheduleStore();

  return {
    disableAlertBeforeUnload,
    enableAlertBeforeUnload,
    ensureAuth,
    loadInvoicePage: async (): Promise<InvoiceDetailPage> => {
      if (!invoiceConfig) {
        lastConfig = null;
        await import("@miniprogram/pages/v2/invoice/index.js");
        invoiceConfig = lastConfig;
      }

      if (!invoiceConfig) {
        throw new Error("invoice Page() was not registered");
      }

      return instantiatePage<InvoiceDetailPage>(invoiceConfig);
    },
    loadOfflineInvoicePage: async (): Promise<OfflineInvoicePage> => {
      if (!offlineInvoiceConfig) {
        lastConfig = null;
        await import("@miniprogram/pages/v2/offline-invoice/index.js");
        offlineInvoiceConfig = lastConfig;
      }

      if (!offlineInvoiceConfig) {
        throw new Error("offline-invoice Page() was not registered");
      }

      return instantiatePage<OfflineInvoicePage>(offlineInvoiceConfig);
    },
    navigateBack,
    navigateTo,
    setClipboardData,
    showToast,
    store,
    wxRequest,
  };
};

describe("pages/v2/offline-invoice & offline invoice viewer", () => {
  afterEach(() => {
    vi.useRealTimers();
    Reflect.deleteProperty(globalThis, "Page");
    Reflect.deleteProperty(globalThis, "getApp");
    Reflect.deleteProperty(globalThis, "getCurrentPages");
    Reflect.deleteProperty(globalThis, "wx");
    vi.restoreAllMocks();
  });

  it("handles Step 1 empty client state, quick-add return, search/filter, and direct advance to Step 2", async () => {
    const harness = await installHarness();
    harness.store.syncScheduleSnapshot({
      clients: [],
      loaded: true,
      loadedAt: Date.now(),
      offlineInvoices: [],
      services: sampleServices,
      sitter: { avatar: "", id: "st1", name: "林暖", verified: true },
      trips: [],
      visits: [],
    });

    const page = await harness.loadOfflineInvoicePage();
    page.onLoad({ month: "2030-07" });
    page.onReady();

    expect(page.data.step).toBe("client");
    expect(page.data.modalTitle).toBe("选择客户");
    expect(page.data.hasClients).toBe(false);
    expect(page.data.serviceDate).toBe("2030-07-01");

    page.onEmptyQuickAdd();
    expect(harness.navigateTo).toHaveBeenLastCalledWith(
      expect.objectContaining({
        routeType: "wx://cupertino-modal-inside",
        url: "/pages/v2/client-edit/index?nested=1&pick=1",
      }),
    );

    page.onEmptyShareIntake();
    expect(harness.navigateTo).toHaveBeenLastCalledWith(
      expect.objectContaining({
        routeType: "wx://cupertino-modal-inside",
        url: "/pages/v2/share/index?kind=intake&nested=1",
      }),
    );

    harness.store.applyClientCreated(sampleCatClient, {
      selectForBooking: true,
    });
    page.onShow();

    expect(page.data.step).toBe("details");
    expect(page.data.modalTitle).toBe("新建线下账单");
    expect(page.data.canGoBackToClientStep).toBe(true);
    expect(page.data.clientId).toBe("c1");
    expect(page.data.selectedClientOwner).toBe("林薇");
    expect(page.data.selectedPetIds).toEqual(["p1", "p2"]);
    expect(page.data.itemDrafts).toHaveLength(1);
    expect(page.data.itemDrafts[0]?.name).toBe("上门喂猫");
    expect(page.data.totalFen).toBe(6800);
    expect(page.data.toast.message).toBe("已新建并选中 林薇");

    harness.store.syncScheduleSnapshot({
      clients: [sampleCatClient, sampleDogClient],
    });
    page.onLeftTap();
    expect(page.data.step).toBe("client");
    expect(page.data.clientRows.find((r) => r.id === "c1")?.isCurrent).toBe(
      true,
    );

    page.onSelectClientFilter({
      currentTarget: { dataset: { filter: "dog" } },
    });
    expect(page.data.clientRows.map((r) => r.id)).toEqual(["c2"]);

    page.onSelectClientFilter({
      currentTarget: { dataset: { filter: "all" } },
    });
    page.onSearchFocus();
    expect(page.data.inputFocused).toBe(true);
    page.onSearchCompositionStart();
    page.onSearchInput({ detail: { value: "chen" } });
    expect(page.data.clientRows).toHaveLength(2);
    page.onSearchCompositionEnd({ detail: { value: "57109988" } });
    expect(page.data.clientRows.map((r) => r.id)).toEqual(["c2"]);

    page.onSearchInput({ detail: { value: "新家长" } });
    expect(page.data.clientRows).toHaveLength(0);
    page.onQuickAddFromSearch();
    expect(harness.navigateTo).toHaveBeenLastCalledWith(
      expect.objectContaining({
        routeType: "wx://cupertino-modal-inside",
        url: "/pages/v2/client-edit/index?nested=1&pick=1&owner=%E6%96%B0%E5%AE%B6%E9%95%BF",
      }),
    );

    page.onEmptyResetFilter();
    expect(page.data.clientQuery).toBe("");
    expect(page.data.clientRows).toHaveLength(2);

    page.onSearchInput({ detail: { value: "陈明" } });
    page.onClearSearch();
    expect(page.data.clientQuery).toBe("");
    page.onSearchBlur();
    expect(page.data.inputFocused).toBe(false);

    page.onKeyboardHeightChange({ detail: { height: 280 } });
    expect(page.data.keyboardInset).toBe(280);
    page.onKeyboardHeightChange({ detail: { height: 280 } });

    page.onSelectClient({ currentTarget: { dataset: { id: "c2" } } });
    expect(page.data.step).toBe("details");
    expect(page.data.clientId).toBe("c2");
    expect(page.data.itemDrafts[0]?.name).toBe("上门遛狗");
    expect(page.data.totalFen).toBe(8800);

    page.onUnload();
  });

  it("manages Step 2 presets, multi-line items, date range, payment status, note, and submits offline invoice", async () => {
    let submittedPayload: unknown = null;
    const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
      if (opts.url.endsWith("/v1/sitter/schedule/offline-invoices")) {
        submittedPayload = opts.data;
        opts.success?.({
          data: {
            data: {
              ...sampleOfflineInvoice,
              id: "oi_created",
              invoiceShareCode: "inv_created",
              paid: true,
              paidAt: Date.now(),
              totalFen: 17600,
            },
          },
          statusCode: 201,
        });
      }
    });

    const harness = await installHarness({ wxRequest });
    harness.store.syncScheduleSnapshot({
      clients: [sampleCatClient],
      loaded: true,
      loadedAt: Date.now(),
      offlineInvoices: [],
      services: sampleServices,
      sitter: { avatar: "", id: "st1", name: "林暖", verified: true },
      trips: [],
      visits: [],
    });

    const page = await harness.loadOfflineInvoicePage();
    page.onLoad({ clientId: "c1" });

    expect(page.data.step).toBe("details");
    expect(page.data.canGoBackToClientStep).toBe(false);
    expect(page.data.totalFen).toBe(6800);

    page.onTogglePet({ currentTarget: { dataset: { id: "p2" } } });
    expect(page.data.selectedPetIds).toEqual(["p1"]);
    page.onTogglePet({ currentTarget: { dataset: { id: "p1" } } });
    expect(page.data.submitDisabled).toBe(true);
    expect(page.data.submitLabel).toBe("请至少选择一只宠物");
    page.onTogglePet({ currentTarget: { dataset: { id: "p1" } } });
    expect(page.data.submitDisabled).toBe(false);

    page.onAddServicePreset({
      currentTarget: { dataset: { name: "上门喂猫", rate: 6800 } },
    });
    expect(page.data.itemDrafts).toHaveLength(1);
    expect(page.data.itemDrafts[0]?.quantity).toBe(2);
    expect(page.data.totalFen).toBe(13600);

    page.onAddServicePreset({
      currentTarget: { dataset: { name: "喂药特护", rate: 2000 } },
    });
    expect(page.data.itemDrafts).toHaveLength(2);
    expect(page.data.totalFen).toBe(15600);

    page.onStepItemRate({
      currentTarget: { dataset: { delta: 10, index: 1 } },
    });
    expect(page.data.itemDrafts[1]?.unitRateYuanText).toBe("30");
    page.onStepItemQty({ currentTarget: { dataset: { delta: 1, index: 1 } } });
    expect(page.data.itemDrafts[1]?.quantity).toBe(2);
    expect(page.data.totalFen).toBe(19600);

    page.onAddBlankItem();
    expect(page.data.itemDrafts).toHaveLength(3);
    expect(page.data.submitDisabled).toBe(true);
    expect(page.data.submitLabel).toBe("请填写收费项目名称");
    page.onItemNameInput({
      currentTarget: { dataset: { index: 2 } },
      detail: { value: "代购猫砂" },
    });
    page.onItemRateInput({
      currentTarget: { dataset: { index: 2 } },
      detail: { value: "25000" },
    });
    expect(page.data.submitDisabled).toBe(true);
    expect(page.data.submitLabel).toBe("单价需在 1 至 20000 元之间");
    page.onItemRateInput({
      currentTarget: { dataset: { index: 2 } },
      detail: { value: "15000" },
    });
    page.onStepItemQty({ currentTarget: { dataset: { delta: 19, index: 2 } } });
    expect(page.data.submitDisabled).toBe(true);
    expect(page.data.submitLabel).toBe("账单总额不能超过 200000 元");
    page.onItemRateInput({
      currentTarget: { dataset: { index: 2 } },
      detail: { value: "40" },
    });
    expect(page.data.submitDisabled).toBe(false);
    page.onRemoveItem({ currentTarget: { dataset: { index: 2 } } });
    expect(page.data.itemDrafts).toHaveLength(2);

    page.onServiceDateChange({ detail: { value: "2030-06-15" } });
    page.onEndDateChange({ detail: { value: "2030-06-14" } });
    expect(page.data.toast.message).toBe("结束日期不能早于服务日期");
    page.onEndDateChange({ detail: { value: "2030-06-15" } });
    expect(page.data.endDate).toBe("");
    page.onEndDateChange({ detail: { value: "2030-06-18" } });
    expect(page.data.endDate).toBe("2030-06-18");
    expect(page.data.endDateDisplay).toBe("2030年6月18日");
    page.onClearEndDate();
    expect(page.data.endDate).toBe("");
    page.onEndDateChange({ detail: { value: "2030-06-18" } });

    page.onSelectPaidStatus({ currentTarget: { dataset: { paid: "1" } } });
    expect(page.data.paid).toBe(true);

    page.onNoteInput({ detail: { value: "线下微信已结清" } });
    expect(page.data.noteCharCount).toBe(7);

    await page.onSubmit();
    expect(submittedPayload).toEqual({
      clientId: "c1",
      endDate: "2030-06-18",
      items: [
        { name: "上门喂猫", quantity: 2, unitRateFen: 6800 },
        { name: "喂药特护", quantity: 2, unitRateFen: 3000 },
      ],
      note: "线下微信已结清",
      paid: true,
      petIds: ["p1"],
      serviceDate: "2030-06-15",
    });
    expect(harness.store.getOfflineInvoiceById("oi_created")?.id).toBe(
      "oi_created",
    );
    expect(harness.store.consumeScheduleIntents()).toEqual([
      expect.objectContaining({ type: "offline-invoice-created" }),
    ]);
    expect(harness.navigateBack).toHaveBeenCalledWith({ delta: 1 });

    page.onUnload();
  });

  it("supports edit mode, deleted-client snapshot editing, discard guard, and delete flow", async () => {
    let updateBody: unknown = null;
    const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
      if (
        opts.url.endsWith("/v1/sitter/schedule/offline-invoices/oi1/update")
      ) {
        updateBody = opts.data;
        opts.success?.({
          data: {
            data: {
              ...sampleOfflineInvoice,
              endDate: null,
              note: "已修改备注",
              paid: true,
            },
          },
          statusCode: 200,
        });
      } else if (
        opts.url.endsWith("/v1/sitter/schedule/offline-invoices/oi1/delete")
      ) {
        opts.success?.({
          data: { data: { deletedInvoiceId: "oi1" } },
          statusCode: 200,
        });
      }
    });

    const harness = await installHarness({ wxRequest });
    harness.store.syncScheduleSnapshot({
      clients: [],
      loaded: true,
      loadedAt: Date.now(),
      offlineInvoices: [sampleOfflineInvoice],
      services: sampleServices,
      sitter: { avatar: "", id: "st1", name: "林暖", verified: true },
      trips: [],
      visits: [],
    });

    const page = await harness.loadOfflineInvoicePage();
    page.onLoad({ id: "oi1" });

    expect(page.data.isEditMode).toBe(true);
    expect(page.data.modalTitle).toBe("编辑线下账单");
    expect(page.data.clientDeletedSnapshot).toBe(true);
    expect(page.data.selectedClientSub).toBe("历史客户快照");
    expect(page.data.selectedClientPetSummary).toBe("年糕 & 汤圆");
    expect(page.data.totalFen).toBe(18100);
    expect(page.data.submitDisabled).toBe(false);

    page.onClearEndDate();
    page.onNoteInput({ detail: { value: "已修改备注" } });
    page.onSelectPaidStatus({ currentTarget: { dataset: { paid: "1" } } });
    expect(page.data.isDirty).toBe(true);
    expect(harness.enableAlertBeforeUnload).toHaveBeenCalled();

    page.onLeftTap();
    expect(page.data.confirmMode).toBe("discard");
    await page.onConfirmAction({ type: "cancel" });
    expect(page.data.confirmMode).toBe("");

    await page.onSubmit();
    expect(updateBody).toEqual({
      endDate: null,
      items: [
        { id: "item1", name: "上门喂猫", quantity: 2, unitRateFen: 6800 },
        { id: "item2", name: "代购猫砂", quantity: 1, unitRateFen: 4500 },
      ],
      note: "已修改备注",
      paid: true,
      serviceDate: "2030-06-15",
    });
    expect(harness.navigateBack).toHaveBeenCalledTimes(1);
    expect(harness.store.consumeScheduleIntents()).toEqual([
      { message: "已保存线下账单", type: "toast" },
    ]);

    const deletePage = await harness.loadOfflineInvoicePage();
    deletePage.onLoad({ id: "oi1" });
    deletePage.onRequestDelete();
    expect(deletePage.data.confirmMode).toBe("delete");
    await deletePage.onConfirmAction({ type: "confirm" });
    expect(harness.store.getOfflineInvoiceById("oi1")).toBeNull();
    expect(harness.store.consumeScheduleIntents()).toEqual([
      {
        deletedInvoiceId: "oi1",
        owner: "林薇",
        type: "offline-invoice-deleted",
      },
    ]);
    deletePage.onUnload();

    const missingPage = await harness.loadOfflineInvoicePage();
    missingPage.onLoad({ id: "missing_oi" });
    expect(missingPage.data.notFound).toBe(true);
    missingPage.onLeftTap();
    expect(harness.navigateBack).toHaveBeenCalled();
    missingPage.onUnload();
  });

  it("renders and copies offline invoices on pages/v2/invoice", async () => {
    const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
      if (opts.url.endsWith("/v1/public/invoices/inv_oi1")) {
        opts.success?.({
          data: {
            data: {
              endDate: "2030-06-18",
              items: [],
              kind: "offline",
              lineItems: [
                {
                  amountFen: 13600,
                  name: "上门喂猫",
                  quantity: 2,
                  unitRateFen: 6800,
                },
                {
                  amountFen: 4500,
                  name: "代购猫砂",
                  quantity: 1,
                  unitRateFen: 4500,
                },
              ],
              note: "线下转账已结清",
              ownerName: "林薇",
              paid: true,
              petNames: "年糕 & 汤圆",
              service: "上门喂猫 等2项",
              serviceDate: "2030-06-15",
              shareCode: "inv_oi1",
              sitterAvatar: "",
              sitterName: "林暖",
              totalFen: 18100,
            },
          },
          statusCode: 200,
        });
      }
    });

    const harness = await installHarness({ wxRequest });
    const page = await harness.loadInvoicePage();
    page.onLoad({ code: "inv_oi1" });
    await flushMicrotasks();

    expect(page.data.loading).toBe(false);
    expect(page.data.isOffline).toBe(true);
    expect(page.data.dateSpanLabel).toBe("6月15–18日");
    expect(page.data.visitCountLabel).toBe("共 2 项");
    expect(page.data.noteText).toBe("线下转账已结清");
    expect(page.data.lineRows).toEqual([
      {
        amountYuanText: "136",
        id: "上门喂猫_0",
        metaLabel: "¥68 × 2",
        name: "上门喂猫",
      },
      {
        amountYuanText: "45",
        id: "代购猫砂_1",
        metaLabel: "¥45 × 1",
        name: "代购猫砂",
      },
    ]);
    expect(page.onShareAppMessage()).toEqual({
      path: "/pages/v2/invoice/index?code=inv_oi1",
      title: "林薇 · 年糕 & 汤圆 的线下服务账单 ¥181",
    });

    page.onCopy();
    const copiedText = harness.setClipboardData.mock.calls[0]?.[0]?.data ?? "";
    expect(copiedText).toContain("【线下服务账单】林薇 · 年糕 & 汤圆");
    expect(copiedText).toContain("备注：线下转账已结清");
    page.onUnload();
  });

  it("enforces Apple HIG and Skyline layout contracts in offline-invoice WXML and WXSS", () => {
    const pageDir = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "..",
      "miniprogram",
      "pages",
      "v2",
      "offline-invoice",
    );
    const wxml = fs.readFileSync(path.join(pageDir, "index.wxml"), "utf8");
    const wxss = fs.readFileSync(path.join(pageDir, "index.wxss"), "utf8");

    expect(wxml).toContain('associative-container="pop-gesture"');
    expect(wxml).toContain(
      "left-text=\"{{canGoBackToClientStep ? '上一步' : ''}}\"",
    );
    expect(wxml).toContain('class="oi-quick-add-text v2-grow"');
    expect(wxml).toContain('class="v2-link oi-inline-link"');
    expect(wxml).not.toContain('class="v2-link v2-link-sm"');
    expect(wxml).toContain('type="digit"');
    expect(wxml).toContain("备注会展示在发给客户的账单中");
    expect(wxss).toContain('@import "../modal-shared.wxss";');
    expect(wxss).toContain(".oi-inline-link");
    expect(wxss).toContain("@media (prefers-color-scheme: dark)");
  });
});
