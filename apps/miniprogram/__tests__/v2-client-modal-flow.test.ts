import type {
  PetSpecies,
  SitterClient,
  SitterVisit,
} from "@miniprogram/utils/v2/types.js";

import { afterEach, describe, expect, it, vi } from "vitest";

type BasePage<TData extends Record<string, unknown>> = {
  data: TData;
  setData: (patch: Partial<TData>) => void;
};

type ClientEditPage = BasePage<{
  accessSectionOpen: boolean;
  avatarLoadFailed: boolean;
  canSave: boolean;
  compound: string;
  confirmLabel: string;
  confirmMessage: string;
  confirmMode: string;
  hasLocation: boolean;
  isDirty: boolean;
  isEditMode: boolean;
  loading: boolean;
  notFound: boolean;
  owner: string;
  petDrafts: Array<{
    breed: string;
    id?: string;
    key: string;
    name: string;
    species: PetSpecies;
  }>;
  photoUrl: string;
  saving: boolean;
  selectAfterCreate: boolean;
  showAccessCode: boolean;
  toast: { message: string; visible: boolean };
}> & {
  onAddPet: () => void;
  onAvatarError: () => void;
  onChooseLocation: () => void;
  onClose: () => void;
  onConfirmAction: (e: { type: string }) => Promise<void>;
  onFieldInput: (e: {
    currentTarget: { dataset: { field?: string } };
    detail: { value: string };
  }) => void;
  onLoad: (options: Record<string, string | undefined>) => void;
  onPetFieldInput: (e: {
    currentTarget: { dataset: { field?: string; index?: number } };
    detail: { value: string };
  }) => void;
  onRemovePet: (e: { currentTarget: { dataset: { index?: number } } }) => void;
  onRemovePhoto: () => void;
  onRequestDelete: () => void;
  onSave: () => Promise<void>;
  onSelectSpecies: (e: {
    currentTarget: { dataset: { index?: number; species?: string } };
  }) => void;
  onShareIntake: () => void;
  onShow: () => void;
  onToggleAccessCodeVisible: () => void;
  onToggleAccessSection: () => void;
  onUnload: () => void;
};

type ClientProfilePage = BasePage<{
  accessCode: string;
  accessLoading: boolean;
  accessRevealed: boolean;
  client: null | SitterClient;
  loadError: string;
  loading: boolean;
  petRows: Array<{
    id: string;
    name: string;
    species: PetSpecies;
    subtitle: string;
  }>;
  toast: { message: string; visible: boolean };
  upcomingTotalCount: number;
  upcomingVisits: Array<{
    dateLabel: string;
    id: string;
    pet: string;
    service: string;
    startTime: string;
  }>;
}> & {
  onClose: () => void;
  onCopyPhone: () => void;
  onEdit: () => void;
  onLoad: (options: Record<string, string | undefined>) => void;
  onNavigateLocation: () => void;
  onOpenVisit: (e: { currentTarget: { dataset: { id?: string } } }) => void;
  onQuickBook: () => void;
  onShow: () => void;
  onToggleAccessCode: () => void;
  onUnload: () => void;
};

type SchedulePage = BasePage<{
  clients: SitterClient[];
  highlightedClientId: string;
  loaded: boolean;
  tab: string;
  toast: { actionText: string; message: string; visible: boolean };
  visits: SitterVisit[];
}> & {
  onDockAdd: () => void;
  onLoad: () => void;
  onOpenClient: (e: { currentTarget: { dataset: { id?: string } } }) => void;
  onShow: () => void;
  onUnload: () => void;
};

type WxChooseLocationOptions = {
  fail?: (err: { errMsg: string }) => void;
  success?: (res: {
    address: string;
    latitude: number;
    longitude: number;
    name: string;
  }) => void;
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

const sampleVisit: SitterVisit = {
  accessHint: "入户密码锁",
  address: "绿城桂花城 3栋502",
  area: "绿城桂花城",
  batchId: null,
  checklist: [{ done: false, text: "喂粮换水" }],
  clientId: "c1",
  date: "2030-06-16",
  durationMinutes: 30,
  hasAccessCode: true,
  id: "v1",
  invoiceShareCode: "inv_1",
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

const installPageHarness = async (options?: {
  chooseLocation?: ReturnType<
    typeof vi.fn<(opts: WxChooseLocationOptions) => void>
  >;
  pageStackLength?: number;
  wxRequest?: ReturnType<typeof vi.fn<(opts: WxRequestOptions) => void>>;
}) => {
  vi.resetModules();
  const navigateTo = vi.fn();
  const navigateBack = vi.fn();
  const openLocation = vi.fn();
  const reLaunch = vi.fn();
  const enableAlertBeforeUnload = vi.fn();
  const disableAlertBeforeUnload = vi.fn();
  const vibrateShort = vi.fn();
  const setClipboardData = vi.fn((opts: { success?: () => void }) => {
    opts.success?.();
  });
  const chooseLocation =
    options?.chooseLocation ?? vi.fn<(opts: WxChooseLocationOptions) => void>();
  const wxRequest =
    options?.wxRequest ?? vi.fn<(opts: WxRequestOptions) => void>();

  let stackLen = options?.pageStackLength ?? 3;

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
      chooseLocation,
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
      reLaunch,
      request: wxRequest,
      setClipboardData,
      setNavigationBarColor: vi.fn(),
      setStorageSync: vi.fn(),
      vibrateShort,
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
      throw new Error("Expected Page() to register a page instance");
    }

    return box.page;
  };

  const store = await import("@miniprogram/utils/v2/modal-route.js");
  store.resetScheduleStore();

  return {
    chooseLocation,
    disableAlertBeforeUnload,
    enableAlertBeforeUnload,
    loadEditPage: () =>
      loadPage<ClientEditPage>(
        () => import("@miniprogram/pages/v2/client-edit/index.js"),
      ),
    loadProfilePage: () =>
      loadPage<ClientProfilePage>(
        () => import("@miniprogram/pages/v2/client-profile/index.js"),
      ),
    loadSchedulePage: () =>
      loadPage<SchedulePage>(
        () => import("@miniprogram/pages/v2/schedule/index.js"),
      ),
    navigateBack,
    navigateTo,
    openLocation,
    reLaunch,
    setClipboardData,
    setStackLength: (len: number) => {
      stackLen = len;
    },
    store,
    vibrateShort,
    wxRequest,
  };
};

describe("v2 schedule -> client-profile -> client-edit Skyline modal route flow", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "Page");
    Reflect.deleteProperty(globalThis, "getApp");
    Reflect.deleteProperty(globalThis, "getCurrentPages");
    Reflect.deleteProperty(globalThis, "wx");
    vi.resetModules();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("opens client-profile via cupertino-modal, nests client-edit via cupertino-modal-inside, and syncs edits back", async () => {
    const updatedClient: SitterClient = {
      ...sampleClient,
      owner: "林薇（更新）",
    };
    const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
      if (opts.url.endsWith("/v1/sitter/schedule/bootstrap")) {
        opts.success?.({
          data: {
            data: {
              clients: [sampleClient],
              services: [
                {
                  durationMinutes: 30,
                  id: "s1",
                  isCustom: false,
                  name: "上门喂猫",
                  rateFen: 6800,
                  sortOrder: 0,
                },
              ],
              sitter: {
                avatar: "",
                id: "st1",
                name: "小橘",
                verified: true,
              },
              trips: [],
              visits: [sampleVisit],
            },
          },
          statusCode: 200,
        });
        return;
      }

      if (opts.url.endsWith("/v1/sitter/schedule/clients/c1/update")) {
        opts.success?.({
          data: {
            data: {
              client: updatedClient,
              updatedVisitIds: [],
            },
          },
          statusCode: 200,
        });
      }
    });

    const harness = await installPageHarness({ wxRequest });
    const schedule = await harness.loadSchedulePage();
    schedule.onLoad();
    await flushMicrotasks();

    expect(schedule.data.loaded).toBe(true);
    expect(schedule.data.clients).toHaveLength(1);

    schedule.onOpenClient({
      currentTarget: { dataset: { id: "c1" } },
    });
    expect(harness.navigateTo).toHaveBeenCalledWith({
      routeConfig: {
        barrierColor: "rgba(20,17,15,0.88)",
        fullscreenDrag: true,
        popGestureDirection: "vertical",
      },
      routeType: "wx://cupertino-modal",
      url: "/pages/v2/client-profile/index?id=c1",
    });

    const profile = await harness.loadProfilePage();
    profile.onLoad({ id: "c1" });
    expect(profile.data.client?.owner).toBe("林薇");
    expect(profile.data.petRows).toEqual([
      { id: "p1", name: "年糕", species: "cat", subtitle: "英短" },
    ]);
    expect(profile.data.upcomingVisits).toHaveLength(1);
    expect(profile.data.upcomingTotalCount).toBe(1);

    profile.onEdit();
    expect(harness.navigateTo).toHaveBeenLastCalledWith({
      routeConfig: {
        fullscreenDrag: true,
        popGestureDirection: "vertical",
      },
      routeType: "wx://cupertino-modal-inside",
      url: "/pages/v2/client-edit/index?id=c1&nested=1",
    });

    const edit = await harness.loadEditPage();
    edit.onLoad({ id: "c1", nested: "1", owner: "忽略", pick: "1" });
    expect(edit.data.isEditMode).toBe(true);
    expect(edit.data.selectAfterCreate).toBe(false);
    expect(edit.data.owner).toBe("林薇");
    expect(edit.data.hasLocation).toBe(true);
    expect(harness.enableAlertBeforeUnload).not.toHaveBeenCalled();

    edit.onFieldInput({
      currentTarget: { dataset: { field: "owner" } },
      detail: { value: "林薇（更新）" },
    });
    expect(edit.data.isDirty).toBe(true);
    expect(harness.enableAlertBeforeUnload).toHaveBeenCalledTimes(1);

    await edit.onSave();
    expect(harness.disableAlertBeforeUnload).toHaveBeenCalledTimes(1);
    expect(harness.navigateBack).toHaveBeenLastCalledWith({ delta: 1 });
    expect(profile.data.client?.owner).toBe("林薇（更新）");

    profile.onShow();
    expect(profile.data.toast).toEqual({
      message: "已保存 林薇（更新）",
      visible: true,
    });

    schedule.onShow();
    expect(schedule.data.clients[0]?.owner).toBe("林薇（更新）");

    edit.onUnload();
    profile.onUnload();
    schedule.onUnload();
  });

  it("pops 2 levels back to schedule on nested delete and shows undo toast", async () => {
    const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
      if (opts.url.endsWith("/v1/sitter/schedule/clients/c1/delete")) {
        opts.success?.({
          data: {
            data: {
              deletedClientId: "c1",
              removedTripIds: [],
              removedVisitIds: ["v1"],
            },
          },
          statusCode: 200,
        });
      }
    });

    const harness = await installPageHarness({ pageStackLength: 3, wxRequest });
    harness.store.syncScheduleSnapshot({
      clients: [sampleClient],
      loaded: true,
      loadedAt: Date.now(),
      visits: [sampleVisit],
    });

    const schedule = await harness.loadSchedulePage();
    schedule.setData({ clients: [sampleClient], loaded: true });

    const edit = await harness.loadEditPage();
    edit.onLoad({ id: "c1", nested: "1" });

    edit.onRequestDelete();
    expect(edit.data.confirmMode).toBe("delete");
    expect(edit.data.confirmMessage).toContain("1 条待上门记录");

    await edit.onConfirmAction({ type: "confirm" });
    expect(harness.navigateBack).toHaveBeenCalledWith({ delta: 2 });
    expect(harness.store.getScheduleSnapshot().clients).toHaveLength(0);

    schedule.onShow();
    expect(schedule.data.clients).toHaveLength(0);
    expect(schedule.data.toast).toEqual({
      actionText: "撤销",
      message: "已删除 林薇",
      visible: true,
    });

    edit.onUnload();
    schedule.onUnload();
  });

  it("supports create-client modal, dirty discard alerts, pet toggles, and nested intake share jump", async () => {
    vi.useFakeTimers();
    const createdClient: SitterClient = {
      ...sampleClient,
      id: "c_new",
      owner: "王女士",
    };
    const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
      if (opts.url.endsWith("/v1/sitter/schedule/clients")) {
        opts.success?.({ data: { data: createdClient }, statusCode: 200 });
      }
    });

    const harness = await installPageHarness({ pageStackLength: 2, wxRequest });
    harness.store.syncScheduleSnapshot({
      clients: [sampleClient],
      loaded: true,
      loadedAt: Date.now(),
      visits: [sampleVisit],
    });

    const schedule = await harness.loadSchedulePage();
    schedule.setData({
      clients: [sampleClient],
      loaded: true,
      tab: "clients",
      visits: [sampleVisit],
    });

    schedule.onDockAdd();
    expect(harness.navigateTo).toHaveBeenCalledWith({
      routeConfig: {
        barrierColor: "rgba(20,17,15,0.88)",
        fullscreenDrag: true,
        popGestureDirection: "vertical",
      },
      routeType: "wx://cupertino-modal",
      url: "/pages/v2/client-edit/index",
    });

    const edit = await harness.loadEditPage();
    edit.onLoad({});
    expect(edit.data.isEditMode).toBe(false);
    expect(edit.data.canSave).toBe(false);
    expect(edit.data.accessSectionOpen).toBe(false);

    harness.vibrateShort.mockClear();
    edit.onRemovePet({ currentTarget: { dataset: { index: 0 } } });
    edit.onRemovePhoto();
    edit.onRequestDelete();
    expect(harness.vibrateShort).not.toHaveBeenCalled();

    edit.onShareIntake();
    expect(harness.navigateTo).toHaveBeenLastCalledWith({
      routeConfig: {
        fullscreenDrag: true,
        popGestureDirection: "vertical",
      },
      routeType: "wx://cupertino-modal-inside",
      url: "/pages/v2/share/index?kind=intake&nested=1",
    });
    expect(harness.navigateBack).not.toHaveBeenCalled();
    expect(harness.store.consumeScheduleIntents()).toEqual([]);

    edit.onFieldInput({
      currentTarget: { dataset: { field: "owner" } },
      detail: { value: "王女士" },
    });
    expect(harness.enableAlertBeforeUnload).toHaveBeenCalledTimes(1);
    edit.onClose();
    expect(edit.data.confirmMode).toBe("discard");
    await edit.onConfirmAction({ type: "cancel" });
    expect(edit.data.confirmMode).toBe("");

    edit.onAddPet();
    expect(edit.data.petDrafts).toHaveLength(2);
    edit.onSelectSpecies({
      currentTarget: { dataset: { index: 1, species: "dog" } },
    });
    expect(edit.data.petDrafts[1]?.species).toBe("dog");
    edit.onRemovePet({ currentTarget: { dataset: { index: 1 } } });
    expect(edit.data.petDrafts).toHaveLength(1);

    edit.onToggleAccessSection();
    expect(edit.data.accessSectionOpen).toBe(true);
    edit.onToggleAccessCodeVisible();
    expect(edit.data.showAccessCode).toBe(true);

    edit.onAvatarError();
    expect(edit.data.avatarLoadFailed).toBe(true);

    edit.onPetFieldInput({
      currentTarget: { dataset: { field: "name", index: 0 } },
      detail: { value: "汤圆" },
    });
    expect(edit.data.canSave).toBe(true);

    await edit.onSave();
    expect(harness.disableAlertBeforeUnload).toHaveBeenCalledTimes(1);
    expect(harness.navigateBack).toHaveBeenCalledWith({ delta: 1 });

    schedule.onShow();
    expect(schedule.data.highlightedClientId).toBe("c_new");
    expect(schedule.data.toast).toEqual({
      actionText: "立即排单",
      message: "已新建客户 王女士",
      visible: true,
    });
    vi.advanceTimersByTime(2000);
    expect(schedule.data.highlightedClientId).toBe("");

    edit.onLoad({});
    edit.onFieldInput({
      currentTarget: { dataset: { field: "owner" } },
      detail: { value: "草稿" },
    });
    edit.onClose();
    await edit.onConfirmAction({ type: "confirm" });
    expect(edit.data.isDirty).toBe(false);
    expect(harness.disableAlertBeforeUnload).toHaveBeenCalledTimes(2);
    expect(harness.navigateBack).toHaveBeenCalledTimes(2);

    edit.onUnload();
    schedule.onUnload();
  });

  it("clears stored coordinates in client-edit when compound is manually edited after map selection", async () => {
    const chooseLocation = vi.fn<(opts: WxChooseLocationOptions) => void>(
      (opts) => {
        opts.success?.({
          address: "西湖区文三路 99 号",
          latitude: 30.275,
          longitude: 120.135,
          name: "西溪花园",
        });
      },
    );
    const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
      if (opts.url.endsWith("/v1/sitter/schedule/clients")) {
        opts.success?.({
          data: { data: { ...sampleClient, id: "c_loc" } },
          statusCode: 200,
        });
      }
    });

    const harness = await installPageHarness({ chooseLocation, wxRequest });
    harness.store.syncScheduleSnapshot({
      clients: [sampleClient],
      loaded: true,
      loadedAt: Date.now(),
      visits: [],
    });

    const edit = await harness.loadEditPage();
    edit.onLoad({});
    edit.onFieldInput({
      currentTarget: { dataset: { field: "owner" } },
      detail: { value: "陈女士" },
    });
    edit.onPetFieldInput({
      currentTarget: { dataset: { field: "name", index: 0 } },
      detail: { value: "橘子" },
    });

    edit.onChooseLocation();
    expect(edit.data.compound).toBe("西溪花园");
    expect(edit.data.hasLocation).toBe(true);

    edit.onFieldInput({
      currentTarget: { dataset: { field: "compound" } },
      detail: { value: "万科草庄" },
    });
    expect(edit.data.compound).toBe("万科草庄");
    expect(edit.data.hasLocation).toBe(false);

    await edit.onSave();
    expect(wxRequest.mock.calls[0]?.[0]?.data).toMatchObject({
      compound: "万科草庄",
      latitude: null,
      longitude: null,
    });

    edit.onUnload();
  });

  it("opens nested booking and visit-detail modals from client-profile and syncs live snapshot updates and modal toasts", async () => {
    const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
      if (opts.url.endsWith("/v1/sitter/schedule/clients/c1/access")) {
        opts.success?.({
          data: {
            data: {
              accessCode: "2580#",
              accessHint: "电子密码锁",
            },
          },
          statusCode: 200,
        });
      }
    });

    const harness = await installPageHarness({ pageStackLength: 2, wxRequest });
    harness.store.syncScheduleSnapshot({
      clients: [sampleClient],
      loaded: true,
      loadedAt: Date.now(),
      visits: [sampleVisit],
    });

    const profile = await harness.loadProfilePage();
    profile.onLoad({ id: "c1" });
    expect(profile.data.upcomingVisits).toHaveLength(1);
    expect(profile.data.upcomingTotalCount).toBe(1);

    profile.onQuickBook();
    expect(harness.navigateTo).toHaveBeenLastCalledWith({
      routeConfig: {
        fullscreenDrag: true,
        popGestureDirection: "vertical",
      },
      routeType: "wx://cupertino-modal-inside",
      url: "/pages/v2/booking/index?clientId=c1&nested=1",
    });

    profile.onOpenVisit({ currentTarget: { dataset: { id: "v1" } } });
    expect(harness.navigateTo).toHaveBeenLastCalledWith({
      routeConfig: {
        fullscreenDrag: true,
        popGestureDirection: "vertical",
      },
      routeType: "wx://cupertino-modal-inside",
      url: "/pages/v2/visit-detail/index?id=v1&nested=1",
    });
    expect(harness.navigateBack).not.toHaveBeenCalled();
    expect(harness.store.consumeScheduleIntents()).toEqual([]);

    const addedVisit: SitterVisit = {
      ...sampleVisit,
      date: "2030-06-18",
      id: "v2",
      start: "14:00",
    };
    harness.store.applyBookingCreated({
      batchId: "b1",
      dates: ["2030-06-18"],
      visits: [addedVisit],
    });
    expect(profile.data.upcomingTotalCount).toBe(2);
    expect(profile.data.upcomingVisits.map((item) => item.id)).toEqual([
      "v1",
      "v2",
    ]);

    harness.store.applyVisitUpdated({
      visit: { ...sampleVisit, status: "done" },
    });
    expect(profile.data.upcomingTotalCount).toBe(1);
    expect(profile.data.upcomingVisits.map((item) => item.id)).toEqual(["v2"]);

    harness.store.applyVisitDeleted({
      deletedVisitId: "v2",
      nested: true,
    });
    expect(profile.data.upcomingTotalCount).toBe(0);
    expect(profile.data.upcomingVisits).toEqual([]);

    profile.onShow();
    expect(profile.data.toast).toEqual({
      message: "已删除此次上门",
      visible: true,
    });

    profile.onToggleAccessCode();
    await flushMicrotasks();
    expect(profile.data.accessRevealed).toBe(true);
    expect(profile.data.accessCode).toBe("2580#");

    profile.onToggleAccessCode();
    expect(profile.data.accessRevealed).toBe(false);
    expect(profile.data.accessCode).toBe("");

    profile.onCopyPhone();
    expect(harness.setClipboardData).toHaveBeenCalledTimes(1);
    expect(profile.data.toast.message).toBe("已复制联系方式");

    profile.onNavigateLocation();
    expect(harness.openLocation).toHaveBeenCalledWith(
      expect.objectContaining({
        latitude: 30.28,
        longitude: 120.12,
        name: "绿城桂花城",
      }),
    );

    profile.onUnload();
  });

  it("ignores in-flight client-profile access code responses after unload", async () => {
    let resolveAccess:
      ((res: { data?: unknown; statusCode: number }) => void) | undefined;
    const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
      if (opts.url.endsWith("/v1/sitter/schedule/clients/c1/access")) {
        resolveAccess = opts.success;
      }
    });

    const harness = await installPageHarness({ wxRequest });
    harness.store.syncScheduleSnapshot({
      clients: [sampleClient],
      loaded: true,
      loadedAt: Date.now(),
      visits: [],
    });

    const profile = await harness.loadProfilePage();
    profile.onLoad({ id: "c1" });
    profile.onToggleAccessCode();
    expect(profile.data.accessLoading).toBe(true);

    profile.onUnload();
    resolveAccess?.({
      data: {
        data: {
          accessCode: "9999#",
          accessHint: "电子密码锁",
        },
      },
      statusCode: 200,
    });
    await flushMicrotasks();

    expect(profile.data.accessRevealed).toBe(false);
    expect(profile.data.accessCode).toBe("");
  });

  it("hydrates cold-opened client-profile and client-edit pages via bootstrap", async () => {
    const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
      if (opts.url.endsWith("/v1/sitter/schedule/bootstrap")) {
        opts.success?.({
          data: {
            data: {
              clients: [sampleClient],
              services: [],
              sitter: { avatar: "", id: "s1", name: "小橘", verified: true },
              trips: [],
              visits: [sampleVisit],
            },
          },
          statusCode: 200,
        });
      }
    });

    const harness = await installPageHarness({ pageStackLength: 1, wxRequest });
    const profile = await harness.loadProfilePage();
    profile.onLoad({ id: "c1" });
    await flushMicrotasks();

    expect(profile.data.loading).toBe(false);
    expect(profile.data.client?.id).toBe("c1");

    profile.onClose();
    expect(harness.reLaunch).toHaveBeenCalledWith({
      url: "/pages/v2/schedule/index",
    });

    harness.store.resetScheduleStore();
    const edit = await harness.loadEditPage();
    edit.onLoad({ id: "missing_id", nested: "0" });
    await flushMicrotasks();
    expect(edit.data.loading).toBe(false);
    expect(edit.data.notFound).toBe(true);

    edit.onUnload();
    profile.onUnload();
  });
});
