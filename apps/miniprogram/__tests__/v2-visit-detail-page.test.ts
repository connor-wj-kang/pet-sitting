import type { SitterTrip, SitterVisit } from "@miniprogram/utils/v2/types.js";

import { afterEach, describe, expect, it, vi } from "vitest";

type BasePage<TData extends Record<string, unknown>> = {
  data: TData;
  setData: (patch: Partial<TData>) => void;
};

type VisitDetailPage = BasePage<{
  accessCode: string;
  accessHint: string;
  accessLoading: boolean;
  accessRevealed: boolean;
  confirmLabel: string;
  confirmMessage: string;
  confirmMode: string;
  dateLabel: string;
  doneChecklistCount: number;
  editDate: string;
  editNote: string;
  editStartTime: string;
  isDone: boolean;
  loadError: string;
  loading: boolean;
  rateDraftYuanText: string;
  rateEditorOpen: boolean;
  rateLabel: string;
  saving: boolean;
  savingAction: "" | "done" | "schedule";
  scheduleEditorOpen: boolean;
  toast: { message: string; visible: boolean };
  tripSummary: string;
  uploadingPhotos: boolean;
  visit: null | SitterVisit;
}> & {
  onAddPhotos: () => void;
  onApplyRate: () => void;
  onClose: () => void;
  onConfirm: (e: { type: string }) => Promise<void>;
  onLoad: (options: Record<string, string | undefined>) => void;
  onNavigateLocation: () => void;
  onOpenReportShare: () => void;
  onPreviewPhoto: (e: {
    currentTarget: { dataset: { index?: number | string } };
  }) => void;
  onRateInput: (e: { detail: { value: string } }) => void;
  onReady: () => void;
  onRemovePhoto: (e: {
    currentTarget: { dataset: { index?: number | string } };
  }) => void;
  onRequestDelete: () => void;
  onRetry: () => void;
  onSaveSchedule: () => void;
  onScheduleFieldChange: (e: {
    currentTarget: { dataset: { field?: string } };
    detail: { value: string };
  }) => void;
  onShow: () => void;
  onStepRate: (e: {
    currentTarget: { dataset: { delta?: number | string } };
  }) => void;
  onToastDismiss: () => void;
  onToggleAccessCode: () => void;
  onToggleChecklistItem: (e: {
    currentTarget: { dataset: { index?: number | string } };
  }) => void;
  onToggleDone: () => Promise<void>;
  onTogglePaid: () => void;
  onToggleRateEditor: () => void;
  onToggleScheduleEditor: () => void;
  onUnload: () => void;
};

type WxRequestOptions = {
  data?: unknown;
  fail?: (err: { errMsg: string }) => void;
  method?: string;
  success?: (res: { data?: unknown; statusCode: number }) => void;
  url: string;
};

type WxUploadOptions = {
  fail?: (err: { errMsg: string }) => void;
  filePath: string;
  success?: (res: { data: string; statusCode: number }) => void;
  url: string;
};

const flushMicrotasks = async () => {
  for (let i = 0; i < 8; i += 1) {
    await Promise.resolve();
  }
};

const sampleTrip: SitterTrip = {
  batchId: "b1",
  clientId: "c1",
  id: "t1",
  invoiceShareCode: "inv_t1",
  owner: "林薇",
  paid: false,
  pet: "年糕",
  service: "上门喂猫",
  totalFen: 13600,
  visitIds: ["v1", "v2"],
};

const sampleVisit: SitterVisit = {
  accessHint: "入户密码锁",
  address: "绿城桂花城 3栋502",
  area: "绿城桂花城",
  batchId: "b1",
  checklist: [
    { done: false, text: "喂粮换水" },
    { done: true, text: "铲猫砂" },
  ],
  clientId: "c1",
  date: "2030-06-16",
  durationMinutes: 30,
  hasAccessCode: true,
  id: "v1",
  invoiceShareCode: "inv_1",
  latitude: 30.28,
  longitude: 120.12,
  note: "早饭拌半片益生菌",
  owner: "林薇",
  paid: false,
  pet: "年糕",
  petIds: ["p1"],
  photoPath: "",
  photoPaths: ["storage:p_1"],
  photoUrl: "",
  photoUrls: ["https://api.homepet.cn/api/storage/p_1"],
  rateFen: 6800,
  reportShareCode: "",
  service: "上门喂猫",
  species: "cat",
  start: "09:00",
  status: "upcoming",
  tags: [],
  tripId: "t1",
  vet: "瑞鹏宠物医院",
};

const installPageHarness = async (options?: {
  chooseMediaFiles?: string[];
  openLocationFail?: boolean;
  pageStackLength?: number;
  wxRequest?: ReturnType<typeof vi.fn<(opts: WxRequestOptions) => void>>;
  wxUpload?: ReturnType<typeof vi.fn<(opts: WxUploadOptions) => void>>;
}) => {
  vi.resetModules();
  const navigateTo = vi.fn();
  const navigateBack = vi.fn();
  const reLaunch = vi.fn();
  const enableAlertBeforeUnload = vi.fn();
  const disableAlertBeforeUnload = vi.fn();
  const previewImage = vi.fn();
  const vibrateShort = vi.fn();
  const openLocation = vi.fn(
    (opts: { fail?: () => void; success?: () => void }) => {
      if (options?.openLocationFail) {
        opts.fail?.();
      } else {
        opts.success?.();
      }
    },
  );
  const setClipboardData = vi.fn(
    (opts: { data: string; success?: () => void }) => {
      opts.success?.();
    },
  );
  const chooseMedia = vi.fn(
    (opts: {
      success?: (res: { tempFiles: Array<{ tempFilePath: string }> }) => void;
    }) => {
      const files = options?.chooseMediaFiles ?? ["/tmp/checkin-1.jpg"];
      opts.success?.({
        tempFiles: files.map((tempFilePath) => ({ tempFilePath })),
      });
    },
  );
  const compressImage = vi.fn(
    (opts: {
      src: string;
      success?: (res: { tempFilePath: string }) => void;
    }) => {
      opts.success?.({ tempFilePath: opts.src });
    },
  );
  const wxRequest =
    options?.wxRequest ?? vi.fn<(opts: WxRequestOptions) => void>();
  const wxUpload =
    options?.wxUpload ??
    vi.fn<(opts: WxUploadOptions) => void>((opts) => {
      opts.success?.({
        data: JSON.stringify({
          data: {
            path: "storage:p_new",
            storageId: "p_new",
            url: "https://api.homepet.cn/api/storage/p_new",
          },
        }),
        statusCode: 200,
      });
    });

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
      chooseMedia,
      compressImage,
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
      openLocation,
      previewImage,
      reLaunch,
      request: wxRequest,
      setClipboardData,
      setNavigationBarColor: vi.fn(),
      setStorageSync: vi.fn(),
      uploadFile: wxUpload,
      vibrateShort,
    },
  });

  let registeredConfig: null | VisitDetailPage = null;

  const loadVisitDetailPage = async (): Promise<VisitDetailPage> => {
    if (!registeredConfig) {
      Object.assign(globalThis, {
        Page: (config: VisitDetailPage) => {
          registeredConfig = config;
        },
      });
      await import("@miniprogram/pages/v2/visit-detail/index.js");
    }

    if (!registeredConfig) {
      throw new Error("Expected Page() to register visit-detail page");
    }

    const data = structuredClone(registeredConfig.data);

    return Object.assign({}, registeredConfig, {
      data,
      renderer: "skyline",
      setData(patch: Record<string, unknown>) {
        Object.assign(data, patch);
      },
    });
  };

  const store = await import("@miniprogram/utils/v2/modal-route.js");
  store.resetScheduleStore();

  return {
    chooseMedia,
    disableAlertBeforeUnload,
    enableAlertBeforeUnload,
    loadVisitDetailPage,
    navigateBack,
    navigateTo,
    openLocation,
    previewImage,
    reLaunch,
    setClipboardData,
    setStackLength: (len: number) => {
      stackLen = len;
    },
    store,
    vibrateShort,
    wxRequest,
    wxUpload,
  };
};

describe("pages/v2/visit-detail Skyline Cupertino modal page", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "Page");
    Reflect.deleteProperty(globalThis, "getApp");
    Reflect.deleteProperty(globalThis, "getCurrentPages");
    Reflect.deleteProperty(globalThis, "wx");
    vi.resetModules();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("loads visit & linked trip summary from snapshot, handles not-found, and hydrates cold-start with retry", async () => {
    let failOnce = true;
    const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
      if (opts.url.endsWith("/v1/sitter/schedule/bootstrap")) {
        if (failOnce) {
          failOnce = false;
          opts.fail?.({ errMsg: "request:fail timeout" });
          return;
        }

        opts.success?.({
          data: {
            data: {
              clients: [],
              services: [],
              sitter: { avatar: "", id: "st1", name: "小橘", verified: true },
              trips: [sampleTrip],
              visits: [sampleVisit],
            },
          },
          statusCode: 200,
        });
      }
    });

    const harness = await installPageHarness({ pageStackLength: 1, wxRequest });
    const page = await harness.loadVisitDetailPage();

    page.onLoad({ id: encodeURIComponent("v1") });
    await flushMicrotasks();
    expect(page.data.loading).toBe(false);
    expect(page.data.loadError).toBeTruthy();
    expect(page.data.visit).toBeNull();

    page.onRetry();
    await flushMicrotasks();
    expect(page.data.loading).toBe(false);
    expect(page.data.loadError).toBe("");
    expect(page.data.visit?.id).toBe("v1");
    expect(page.data.doneChecklistCount).toBe(1);
    expect(page.data.rateLabel).toBe("¥68");
    expect(page.data.tripSummary).toBe("共2次 · 合计¥136");
    expect(page.data.accessHint).toBe("入户密码锁");
    expect(page.data.isDone).toBe(false);

    page.onClose();
    expect(harness.reLaunch).toHaveBeenCalledWith({
      url: "/pages/v2/schedule/index",
    });

    const missingPage = await harness.loadVisitDetailPage();
    missingPage.onLoad({ id: "missing_visit" });
    expect(missingPage.data.loading).toBe(false);
    expect(missingPage.data.loadError).toBe("");
    expect(missingPage.data.visit).toBeNull();

    page.onUnload();
    missingPage.onUnload();
  });

  it("toggles done/reopen status, clears rate editor when done, and updates checklist", async () => {
    let currentVisit: SitterVisit = structuredClone(sampleVisit);
    const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
      if (opts.url.endsWith("/v1/sitter/schedule/visits/v1/update")) {
        const patch = opts.data as Partial<SitterVisit>;
        currentVisit = { ...currentVisit, ...patch };
        opts.success?.({
          data: { data: { trip: sampleTrip, visit: currentVisit } },
          statusCode: 200,
        });
      }
    });

    const harness = await installPageHarness({ wxRequest });
    harness.store.syncScheduleSnapshot({
      loaded: true,
      loadedAt: Date.now(),
      trips: [sampleTrip],
      visits: [sampleVisit],
    });

    const page = await harness.loadVisitDetailPage();
    page.onLoad({ id: "v1" });

    page.onToggleChecklistItem({ currentTarget: { dataset: { index: 0 } } });
    await flushMicrotasks();
    expect(page.data.doneChecklistCount).toBe(2);
    expect(harness.store.getVisitById("v1")?.checklist[0]?.done).toBe(true);
    expect(harness.enableAlertBeforeUnload).not.toHaveBeenCalled();

    page.onToggleRateEditor();
    page.onStepRate({ currentTarget: { dataset: { delta: 10 } } });
    expect(page.data.rateEditorOpen).toBe(true);
    expect(page.data.rateDraftYuanText).toBe("78");
    expect(harness.enableAlertBeforeUnload).toHaveBeenCalledTimes(1);

    await page.onToggleDone();
    expect(page.data.isDone).toBe(true);
    expect(page.data.rateEditorOpen).toBe(false);
    expect(page.data.toast).toEqual({
      message: "年糕 已完成",
      visible: true,
    });
    expect(harness.disableAlertBeforeUnload).toHaveBeenCalledTimes(1);
    expect(harness.store.getVisitById("v1")?.status).toBe("done");

    await page.onToggleDone();
    expect(page.data.isDone).toBe(false);
    expect(page.data.toast).toEqual({
      message: "年糕 已重开",
      visible: true,
    });
    expect(harness.store.getVisitById("v1")?.status).toBe("upcoming");

    page.onToastDismiss();
    expect(page.data.toast.visible).toBe(false);
    page.onUnload();
  });

  it("handles paid toggle, rate validation/save, schedule/note edits, and dirty discard confirmation", async () => {
    let currentVisit: SitterVisit = structuredClone(sampleVisit);
    const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
      if (opts.url.endsWith("/v1/sitter/schedule/visits/v1/update")) {
        const patch = opts.data as Partial<SitterVisit>;
        currentVisit = { ...currentVisit, ...patch };
        opts.success?.({
          data: { data: { trip: sampleTrip, visit: currentVisit } },
          statusCode: 200,
        });
      }
    });

    const harness = await installPageHarness({ wxRequest });
    harness.store.syncScheduleSnapshot({
      loaded: true,
      loadedAt: Date.now(),
      trips: [sampleTrip],
      visits: [sampleVisit],
    });

    const page = await harness.loadVisitDetailPage();
    page.onLoad({ id: "v1" });

    page.onTogglePaid();
    await flushMicrotasks();
    expect(page.data.visit?.paid).toBe(true);
    expect(page.data.toast.message).toBe("已标记为已收款");

    page.onToggleRateEditor();
    page.onRateInput({ detail: { value: "0" } });
    page.onApplyRate();
    expect(page.data.toast.message).toBe("单次价格需不低于 1 元");
    expect(page.data.rateEditorOpen).toBe(true);

    page.onStepRate({ currentTarget: { dataset: { delta: 10 } } });
    page.onRateInput({ detail: { value: "88" } });
    page.onApplyRate();
    await flushMicrotasks();
    expect(page.data.rateEditorOpen).toBe(false);
    expect(page.data.rateLabel).toBe("¥88");
    expect(page.data.toast.message).toBe("已调整 年糕 单价为 ¥88");
    expect(harness.store.getVisitById("v1")?.rateFen).toBe(8800);

    page.onToggleScheduleEditor();
    expect(page.data.scheduleEditorOpen).toBe(true);
    page.onScheduleFieldChange({
      currentTarget: { dataset: { field: "date" } },
      detail: { value: "2030-06-18" },
    });
    page.onScheduleFieldChange({
      currentTarget: { dataset: { field: "startTime" } },
      detail: { value: "10:30" },
    });
    page.onScheduleFieldChange({
      currentTarget: { dataset: { field: "note" } },
      detail: { value: "喂完锁好阳台门" },
    });

    page.onClose();
    expect(page.data.confirmMode).toBe("discard");
    await page.onConfirm({ type: "cancel" });
    expect(page.data.confirmMode).toBe("");
    expect(harness.navigateBack).not.toHaveBeenCalled();

    page.onSaveSchedule();
    await flushMicrotasks();
    expect(page.data.scheduleEditorOpen).toBe(false);
    expect(page.data.visit?.date).toBe("2030-06-18");
    expect(page.data.visit?.start).toBe("10:30");
    expect(page.data.visit?.note).toBe("喂完锁好阳台门");
    expect(page.data.toast.message).toBe("已更新上门时间与备注");

    page.onToggleScheduleEditor();
    page.onScheduleFieldChange({
      currentTarget: { dataset: { field: "note" } },
      detail: { value: "未保存修改" },
    });
    page.onClose();
    expect(page.data.confirmMode).toBe("discard");
    await page.onConfirm({ type: "confirm" });
    expect(harness.disableAlertBeforeUnload).toHaveBeenCalled();
    expect(harness.navigateBack).toHaveBeenLastCalledWith({ delta: 1 });

    page.onUnload();
  });

  it("supports map navigation, clipboard fallback, photo upload/preview/remove, and access code reveal/hide", async () => {
    let currentVisit: SitterVisit = structuredClone(sampleVisit);
    const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
      if (opts.url.endsWith("/v1/sitter/schedule/visits/v1/access")) {
        opts.success?.({
          data: {
            data: { accessCode: "246810#", accessHint: "智能门锁（带#号）" },
          },
          statusCode: 200,
        });
        return;
      }

      if (opts.url.endsWith("/v1/sitter/schedule/visits/v1/update")) {
        const patch = opts.data as Partial<SitterVisit>;
        const nextPaths = patch.photoPaths ?? currentVisit.photoPaths;
        currentVisit = {
          ...currentVisit,
          ...patch,
          photoPaths: nextPaths,
          photoUrls: nextPaths.map(
            (p) => `https://api.homepet.cn/api/storage/${p}`,
          ),
        };
        opts.success?.({
          data: { data: { trip: sampleTrip, visit: currentVisit } },
          statusCode: 200,
        });
      }
    });

    const harness = await installPageHarness({ wxRequest });
    harness.store.syncScheduleSnapshot({
      loaded: true,
      loadedAt: Date.now(),
      trips: [sampleTrip],
      visits: [sampleVisit],
    });

    const page = await harness.loadVisitDetailPage();
    page.onLoad({ id: "v1" });

    page.onNavigateLocation();
    expect(harness.openLocation).toHaveBeenCalledWith(
      expect.objectContaining({
        address: "绿城桂花城 3栋502",
        latitude: 30.28,
        longitude: 120.12,
        name: "绿城桂花城",
      }),
    );

    page.onPreviewPhoto({ currentTarget: { dataset: { index: 0 } } });
    expect(harness.previewImage).toHaveBeenCalledWith({
      current: "https://api.homepet.cn/api/storage/p_1",
      urls: ["https://api.homepet.cn/api/storage/p_1"],
    });

    page.onAddPhotos();
    await flushMicrotasks();
    expect(harness.wxUpload).toHaveBeenCalledTimes(1);
    expect(page.data.visit?.photoPaths).toEqual([
      "storage:p_1",
      "storage:p_new",
    ]);
    expect(page.data.toast.message).toBe("已添加 1 张现场照片");

    page.onRemovePhoto({ currentTarget: { dataset: { index: 0 } } });
    await flushMicrotasks();
    expect(page.data.visit?.photoPaths).toEqual(["storage:p_new"]);
    expect(page.data.toast.message).toBe("已移除照片");

    page.onToggleAccessCode();
    await flushMicrotasks();
    expect(page.data.accessRevealed).toBe(true);
    expect(page.data.accessCode).toBe("246810#");
    expect(page.data.accessHint).toBe("智能门锁（带#号）");

    page.onToggleAccessCode();
    expect(page.data.accessRevealed).toBe(false);
    expect(page.data.accessCode).toBe("");

    page.onUnload();

    const fallbackHarness = await installPageHarness({
      openLocationFail: true,
    });
    fallbackHarness.store.syncScheduleSnapshot({
      loaded: true,
      loadedAt: Date.now(),
      visits: [{ ...sampleVisit, latitude: null, longitude: null }],
    });
    const fallbackPage = await fallbackHarness.loadVisitDetailPage();
    fallbackPage.onLoad({ id: "v1" });
    fallbackPage.onNavigateLocation();
    expect(fallbackHarness.setClipboardData).toHaveBeenCalledWith(
      expect.objectContaining({ data: "绿城桂花城 3栋502" }),
    );
    expect(fallbackPage.data.toast.message).toBe(
      "已复制地址，可粘贴到地图导航",
    );
    fallbackPage.onUnload();
  });

  it("navigates nested to share report, live-syncs reportShareCode while preserving inline edits, and deletes visit cleanly", async () => {
    const remainingTrip: SitterTrip = {
      ...sampleTrip,
      totalFen: 6800,
      visitIds: ["v2"],
    };
    const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
      if (opts.url.endsWith("/v1/sitter/schedule/visits/v1/delete")) {
        opts.success?.({
          data: {
            data: {
              deletedVisitId: "v1",
              trip: remainingTrip,
            },
          },
          statusCode: 200,
        });
      }
    });

    const harness = await installPageHarness({ pageStackLength: 3, wxRequest });
    harness.store.syncScheduleSnapshot({
      loaded: true,
      loadedAt: Date.now(),
      trips: [sampleTrip],
      visits: [sampleVisit],
    });

    const page = await harness.loadVisitDetailPage();
    page.onLoad({ id: "v1", nested: "1" });
    page.onReady();

    page.onToggleScheduleEditor();
    page.onScheduleFieldChange({
      currentTarget: { dataset: { field: "note" } },
      detail: { value: "保留草稿备注" },
    });

    page.onOpenReportShare();
    expect(harness.navigateTo).toHaveBeenCalledWith({
      routeConfig: {
        fullscreenDrag: true,
        popGestureDirection: "vertical",
      },
      routeType: "wx://cupertino-modal-inside",
      url: "/pages/v2/share/index?kind=report&id=v1&nested=1",
    });

    harness.store.applyVisitReportShared("v1", "rep_code_99");
    expect(page.data.visit?.reportShareCode).toBe("rep_code_99");
    expect(page.data.scheduleEditorOpen).toBe(true);
    expect(page.data.editNote).toBe("保留草稿备注");

    page.onRequestDelete();
    expect(page.data.confirmMode).toBe("delete");
    expect(page.data.confirmLabel).toBe("删除此次上门");

    await page.onConfirm({ type: "confirm" });
    expect(harness.disableAlertBeforeUnload).toHaveBeenCalled();
    expect(harness.navigateBack).toHaveBeenLastCalledWith({ delta: 1 });
    expect(harness.store.getVisitById("v1")).toBeNull();
    expect(harness.store.getTripById("t1")?.visitIds).toEqual(["v2"]);
    expect(harness.store.consumePendingModalToast()).toBe(
      "已删除 年糕 的上门安排",
    );
    expect(harness.store.consumeScheduleIntents()).toEqual([]);

    page.onUnload();

    harness.store.syncScheduleSnapshot({
      loaded: true,
      loadedAt: Date.now(),
      trips: [sampleTrip],
      visits: [sampleVisit],
    });
    const directPage = await harness.loadVisitDetailPage();
    directPage.onLoad({ id: "v1" });
    directPage.onRequestDelete();
    await directPage.onConfirm({ type: "confirm" });
    expect(harness.store.consumeScheduleIntents()).toEqual([
      { message: "已删除 年糕 的上门安排", type: "toast" },
    ]);
    directPage.onUnload();
  });

  it("enforces photo max limit, schedule validation, done-visit rate guard, and API error toasts without firing haptics on disabled taps", async () => {
    const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
      if (opts.url.endsWith("/v1/sitter/schedule/visits/v1/access")) {
        opts.fail?.({ errMsg: "request:fail network" });
        return;
      }

      if (opts.url.endsWith("/v1/sitter/schedule/visits/v1/delete")) {
        opts.fail?.({ errMsg: "request:fail delete error" });
        return;
      }

      if (opts.url.endsWith("/v1/sitter/schedule/visits/v1/update")) {
        opts.fail?.({ errMsg: "request:fail update error" });
      }
    });

    const sixPhotos = [
      "storage:1",
      "storage:2",
      "storage:3",
      "storage:4",
      "storage:5",
      "storage:6",
    ];
    const harness = await installPageHarness({ wxRequest });
    harness.store.syncScheduleSnapshot({
      loaded: true,
      loadedAt: Date.now(),
      visits: [
        {
          ...sampleVisit,
          address: "",
          area: "",
          latitude: null,
          longitude: null,
          photoPaths: sixPhotos,
          photoUrls: sixPhotos.map((p) => `https://api.homepet.cn/${p}`),
          status: "done",
        },
      ],
    });

    const page = await harness.loadVisitDetailPage();
    page.onLoad({ id: "v1" });
    page.onShow();

    harness.vibrateShort.mockClear();
    page.onToggleRateEditor();
    expect(page.data.rateEditorOpen).toBe(false);
    expect(harness.vibrateShort).not.toHaveBeenCalled();

    page.onAddPhotos();
    expect(page.data.toast.message).toBe("最多上传 6 张打卡照片");
    expect(harness.vibrateShort).not.toHaveBeenCalled();

    page.onNavigateLocation();
    expect(page.data.toast.message).toBe("该上门记录暂无地址");

    page.onToggleScheduleEditor();
    page.onScheduleFieldChange({
      currentTarget: { dataset: { field: "date" } },
      detail: { value: "   " },
    });
    page.onSaveSchedule();
    expect(page.data.toast.message).toBe("请选择上门日期与时间");

    page.onToggleAccessCode();
    await flushMicrotasks();
    expect(page.data.accessLoading).toBe(false);
    expect(page.data.accessRevealed).toBe(false);
    expect(page.data.toast.visible).toBe(true);

    page.onTogglePaid();
    await flushMicrotasks();
    expect(page.data.saving).toBe(false);
    expect(page.data.toast.visible).toBe(true);

    page.onRequestDelete();
    await page.onConfirm({ type: "confirm" });
    expect(page.data.saving).toBe(false);
    expect(harness.navigateBack).not.toHaveBeenCalled();

    page.onUnload();
  });

  it("preserves nested toast routing and skips navigateBack when unloaded mid-delete", async () => {
    const pendingDelete: { current: null | WxRequestOptions } = {
      current: null,
    };
    const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
      if (opts.url.endsWith("/v1/sitter/schedule/visits/v1/delete")) {
        pendingDelete.current = opts;
      }
    });

    const harness = await installPageHarness({ pageStackLength: 3, wxRequest });
    harness.store.syncScheduleSnapshot({
      loaded: true,
      loadedAt: Date.now(),
      trips: [sampleTrip],
      visits: [sampleVisit],
    });

    const page = await harness.loadVisitDetailPage();
    page.onLoad({ id: "v1", nested: "1" });
    page.onRequestDelete();
    const confirmPromise = page.onConfirm({ type: "confirm" });
    await flushMicrotasks();

    page.onUnload();
    pendingDelete.current?.success?.({
      data: { data: { deletedVisitId: "v1", trip: null } },
      statusCode: 200,
    });
    await confirmPromise;

    expect(harness.store.getVisitById("v1")).toBeNull();
    expect(harness.store.consumePendingModalToast()).toBe(
      "已删除 年糕 的上门安排",
    );
    expect(harness.store.consumeScheduleIntents()).toEqual([]);
    expect(harness.navigateBack).not.toHaveBeenCalled();
  });

  it("scopes savingAction loading state strictly to onToggleDone and schedule save so checklist toggles do not flash the header button", async () => {
    const pendingUpdates: WxRequestOptions[] = [];
    let currentVisit: SitterVisit = structuredClone(sampleVisit);
    const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
      if (opts.url.endsWith("/v1/sitter/schedule/visits/v1/update")) {
        pendingUpdates.push(opts);
      }
    });

    const harness = await installPageHarness({ wxRequest });
    harness.store.syncScheduleSnapshot({
      loaded: true,
      loadedAt: Date.now(),
      trips: [sampleTrip],
      visits: [sampleVisit],
    });

    const page = await harness.loadVisitDetailPage();
    page.onLoad({ id: "v1" });

    page.onToggleChecklistItem({ currentTarget: { dataset: { index: 0 } } });
    await flushMicrotasks();
    expect(page.data.saving).toBe(true);
    expect(page.data.savingAction).toBe("");

    const chkReq = pendingUpdates.shift();
    currentVisit = {
      ...currentVisit,
      ...(chkReq?.data as Partial<SitterVisit>),
    };
    chkReq?.success?.({
      data: { data: { trip: sampleTrip, visit: currentVisit } },
      statusCode: 200,
    });
    await flushMicrotasks();
    expect(page.data.saving).toBe(false);
    expect(page.data.savingAction).toBe("");

    page.onToggleScheduleEditor();
    page.onSaveSchedule();
    await flushMicrotasks();
    expect(page.data.saving).toBe(true);
    expect(page.data.savingAction).toBe("schedule");

    const schedReq = pendingUpdates.shift();
    schedReq?.fail?.({ errMsg: "request:fail timeout" });
    await flushMicrotasks();
    expect(page.data.saving).toBe(false);
    expect(page.data.savingAction).toBe("");

    const donePromise = page.onToggleDone();
    await flushMicrotasks();
    expect(page.data.saving).toBe(true);
    expect(page.data.savingAction).toBe("done");

    const doneReq = pendingUpdates.shift();
    currentVisit = { ...currentVisit, status: "done" };
    doneReq?.success?.({
      data: { data: { trip: sampleTrip, visit: currentVisit } },
      statusCode: 200,
    });
    await donePromise;
    expect(page.data.saving).toBe(false);
    expect(page.data.savingAction).toBe("");

    page.onUnload();
  });
});
