import type {
  SitterClient,
  SitterOfflineInvoice,
  SitterServiceRate,
  SitterTrip,
  SitterVisit,
} from "@miniprogram/utils/v2/types.js";

import {
  applyBookingCreated,
  applyClientCreated,
  applyClientDeleted,
  applyClientSaved,
  applyOfflineInvoiceCreated,
  applyOfflineInvoiceDeleted,
  applyOfflineInvoiceUpdated,
  applyServicesSaved,
  applyVisitDeleted,
  applyVisitReportShared,
  applyVisitUpdated,
  bindModalShell,
  buildModalNavigateOption,
  chooseLocationPoi,
  computeModalHeaderLayout,
  consumePendingBookingClientId,
  consumePendingModalToast,
  consumePendingPickedClientId,
  consumeScheduleIntents,
  createModalPageData,
  createModalPageRuntime,
  ensureScheduleLoaded,
  getBillingItemById,
  getClientById,
  getModalHeaderLayout,
  getOfflineInvoiceById,
  getScheduleSnapshot,
  getTripById,
  getTripForVisit,
  getVisitById,
  navigateBackModal,
  navigateToModalPage,
  openLocationOrCopyAddress,
  queueScheduleIntent,
  resetScheduleStore,
  safeDecodeParam,
  subscribeScheduleStore,
  syncScheduleSnapshot,
  upsertById,
} from "@miniprogram/utils/v2/modal-route.js";
import { afterEach, describe, expect, it, vi } from "vitest";

const mkClient = (id: string, owner: string): SitterClient => ({
  accessHint: "密码锁",
  compound: "桂花城",
  defaultChecklist: ["喂粮换水"],
  defaultRateFen: 6800,
  hasAccessCode: true,
  id,
  lastService: "上门喂猫",
  latitude: 30.28,
  longitude: 120.12,
  owner,
  pets: [{ breed: "英短", id: `p_${id}`, name: "年糕", species: "cat" }],
  phone: "13800001111",
  photoPath: "",
  photoUrl: "",
  unit: "3栋502",
  vet: "瑞鹏宠物医院",
});

const mkVisit = (
  id: string,
  clientId: string,
  overrides: Partial<SitterVisit> = {},
): SitterVisit => ({
  accessHint: "密码锁",
  address: "桂花城 3栋502",
  area: "桂花城",
  batchId: null,
  checklist: [{ done: false, text: "喂粮换水" }],
  clientId,
  date: "2030-06-16",
  durationMinutes: 30,
  hasAccessCode: true,
  id,
  invoiceShareCode: "inv_1",
  latitude: 30.28,
  longitude: 120.12,
  note: "",
  owner: "林薇",
  paid: false,
  pet: "年糕",
  petIds: ["p_c1"],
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
  ...overrides,
});

const mkTrip = (
  id: string,
  clientId: string,
  overrides: Partial<SitterTrip> = {},
): SitterTrip => ({
  batchId: null,
  clientId,
  id,
  invoiceShareCode: "trip_1",
  owner: "林薇",
  paid: false,
  pet: "年糕",
  service: "上门喂猫",
  totalFen: 13600,
  visitIds: ["v1", "v2"],
  ...overrides,
});

const mkService = (
  id: string,
  name: string,
  rateFen: number,
  isCustom = false,
): SitterServiceRate => ({
  durationMinutes: 30,
  id,
  isCustom,
  name,
  rateFen,
  sortOrder: 0,
});

describe("miniprogram utils/v2/modal-route", () => {
  afterEach(() => {
    resetScheduleStore();
    Reflect.deleteProperty(globalThis, "wx");
    Reflect.deleteProperty(globalThis, "getCurrentPages");
    Reflect.deleteProperty(globalThis, "getApp");
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("decodes route params safely including malformed URI sequences", () => {
    expect(safeDecodeParam()).toBe("");
    expect(safeDecodeParam("  client%201  ")).toBe("client 1");
    expect(safeDecodeParam("%E0%A4%A")).toBe("%E0%A4%A");
  });

  it("builds cupertino-modal and cupertino-modal-inside navigate options with multi pop gesture, edge-only horizontal drag, and iOS dark top barrier", () => {
    expect(
      buildModalNavigateOption("/pages/v2/client-profile/index?id=c1"),
    ).toEqual({
      routeConfig: {
        fullscreenDrag: false,
        popGestureDirection: "multi",
      },
      routeType: "wx://cupertino-modal",
      url: "/pages/v2/client-profile/index?id=c1",
    });

    Object.assign(globalThis, {
      wx: { getDeviceInfo: () => ({ platform: "ios" }) },
    });
    expect(
      buildModalNavigateOption("/pages/v2/client-profile/index?id=c1"),
    ).toEqual({
      routeConfig: {
        barrierColor: "rgba(20,17,15,0.88)",
        fullscreenDrag: false,
        popGestureDirection: "multi",
      },
      routeType: "wx://cupertino-modal",
      url: "/pages/v2/client-profile/index?id=c1",
    });

    expect(
      buildModalNavigateOption("/pages/v2/client-edit/index?id=c1&nested=1", {
        fullscreenDrag: true,
        nested: true,
        popGestureDirection: "vertical",
      }),
    ).toEqual({
      routeConfig: {
        fullscreenDrag: true,
        popGestureDirection: "vertical",
      },
      routeType: "wx://cupertino-modal-inside",
      url: "/pages/v2/client-edit/index?id=c1&nested=1",
    });

    Object.assign(globalThis, {
      wx: { getDeviceInfo: () => ({ platform: "android" }) },
    });
    expect(
      buildModalNavigateOption("/pages/v2/client-profile/index?id=c1"),
    ).toEqual({
      routeConfig: {
        fullscreenDrag: false,
        popGestureDirection: "multi",
      },
      routeType: "wx://cupertino-modal",
      url: "/pages/v2/client-profile/index?id=c1",
    });
  });

  it("invokes wx.navigateTo with modal route options and pops or relaunches safely on back", () => {
    const navigateTo = vi.fn();
    const navigateBack = vi.fn();
    const reLaunch = vi.fn();

    Object.assign(globalThis, {
      getCurrentPages: () => [
        { route: "pages/v2/schedule/index" },
        { route: "pages/v2/client-profile/index" },
        { route: "pages/v2/client-edit/index" },
      ],
      wx: { navigateBack, navigateTo, reLaunch },
    });

    navigateToModalPage("/pages/v2/client-edit/index?id=c1&nested=1", {
      nested: true,
    });
    expect(navigateTo).toHaveBeenCalledWith({
      routeConfig: {
        fullscreenDrag: false,
        popGestureDirection: "multi",
      },
      routeType: "wx://cupertino-modal-inside",
      url: "/pages/v2/client-edit/index?id=c1&nested=1",
    });

    navigateBackModal(2);
    expect(navigateBack).toHaveBeenCalledWith({ delta: 2 });

    navigateBackModal(5);
    expect(navigateBack).toHaveBeenLastCalledWith({ delta: 2 });

    Object.assign(globalThis, {
      getCurrentPages: () => [{ route: "pages/v2/client-profile/index" }],
    });
    navigateBackModal(1);
    expect(reLaunch).toHaveBeenCalledWith({ url: "/pages/v2/schedule/index" });

    Reflect.deleteProperty(globalThis, "getCurrentPages");
    navigateBackModal(1, "/pages/v2/schedule/index");
    expect(reLaunch).toHaveBeenCalledTimes(2);
  });

  it("computes capsule-safe grabber clearance, scrollBodyStyle, and footerStyle in Skyline and WebView fallback", () => {
    const iosSkyline = computeModalHeaderLayout(
      {
        capsuleHeight: 32,
        capsuleTop: 58,
        statusBarHeight: 59,
        totalHeight: 98,
      },
      {
        safeAreaBottom: 34,
        safeAreaLeft: 0,
        safeAreaRight: 0,
        safeAreaTop: 59,
        windowWidth: 393,
      },
      true,
    );
    expect(iosSkyline).toEqual({
      bodyStyle: "padding-left:16px;padding-right:16px;padding-bottom:58px;",
      footerStyle: "padding-left:16px;padding-right:16px;padding-bottom:50px;",
      grabberHeight: 35,
      grabberStyle: "height:35px;",
      headerRowStyle: "padding-left:16px;padding-right:16px;",
      isWide: false,
      scrollBodyStyle:
        "padding-left:16px;padding-right:16px;padding-bottom:20px;",
      shellTopStyle: "",
      showGrabber: true,
    });

    const androidSkyline = computeModalHeaderLayout(
      {
        capsuleHeight: 32,
        capsuleTop: 38,
        statusBarHeight: 32,
        totalHeight: 78,
      },
      {
        safeAreaBottom: 16,
        safeAreaLeft: 0,
        safeAreaRight: 0,
        safeAreaTop: 32,
        windowWidth: 360,
      },
      true,
    );
    expect(androidSkyline.showGrabber).toBe(true);
    expect(androidSkyline.grabberHeight).toBe(42);
    expect(androidSkyline.shellTopStyle).toBe("");
    expect(androidSkyline.bodyStyle).toBe(
      "padding-left:16px;padding-right:16px;padding-bottom:40px;",
    );
    expect(androidSkyline.scrollBodyStyle).toBe(
      "padding-left:16px;padding-right:16px;padding-bottom:20px;",
    );
    expect(androidSkyline.footerStyle).toBe(
      "padding-left:16px;padding-right:16px;padding-bottom:32px;",
    );

    const tallCapsuleClamped = computeModalHeaderLayout(
      {
        capsuleHeight: 40,
        capsuleTop: 60,
        statusBarHeight: 20,
        totalHeight: 108,
      },
      {
        safeAreaBottom: 0,
        safeAreaLeft: 28,
        safeAreaRight: 28,
        safeAreaTop: 20,
        windowWidth: 768,
      },
      true,
    );
    expect(tallCapsuleClamped.isWide).toBe(true);
    expect(tallCapsuleClamped.grabberHeight).toBe(48);
    expect(tallCapsuleClamped.headerRowStyle).toBe(
      "padding-left:28px;padding-right:28px;",
    );
    expect(tallCapsuleClamped.scrollBodyStyle).toBe(
      "padding-left:28px;padding-right:28px;padding-bottom:20px;",
    );
    expect(tallCapsuleClamped.footerStyle).toBe(
      "padding-left:28px;padding-right:28px;padding-bottom:18px;",
    );

    const webviewFallback = computeModalHeaderLayout(
      {
        capsuleHeight: 32,
        capsuleTop: 38,
        statusBarHeight: 32,
        totalHeight: 78,
      },
      {
        safeAreaBottom: 12,
        safeAreaLeft: 0,
        safeAreaRight: 0,
        safeAreaTop: 32,
        windowWidth: 390,
      },
      false,
    );
    expect(webviewFallback).toEqual({
      bodyStyle: "padding-left:16px;padding-right:16px;padding-bottom:36px;",
      footerStyle: "padding-left:16px;padding-right:16px;padding-bottom:28px;",
      grabberHeight: 0,
      grabberStyle: "",
      headerRowStyle: "padding-left:16px;padding-right:16px;",
      isWide: false,
      scrollBodyStyle:
        "padding-left:16px;padding-right:16px;padding-bottom:20px;",
      shellTopStyle: "padding-top:78px;",
      showGrabber: false,
    });
  });

  it("binds modal shell layout, toast timer, exit alerts, subscriptions, and boot lifecycle", async () => {
    vi.useFakeTimers();
    const enableAlertBeforeUnload = vi.fn();
    const disableAlertBeforeUnload = vi.fn();
    const setNavigationBarColor = vi.fn();
    const resizeListeners: Array<
      (res: { size: { windowHeight: number; windowWidth: number } }) => void
    > = [];
    const themeListeners: Array<(res: { theme: "dark" | "light" }) => void> =
      [];
    const menuListeners: Array<() => void> = [];
    let shouldFailBoot = false;

    const wxMock: Record<string, unknown> = {
      disableAlertBeforeUnload,
      enableAlertBeforeUnload,
      getAppBaseInfo: () => ({ theme: "light" }),
      getMenuButtonBoundingClientRect: () => ({
        bottom: 84,
        height: 32,
        left: 294,
        right: 381,
        top: 52,
        width: 87,
      }),
      getSkylineInfoSync: () => ({
        isSupported: true,
        reason: "",
        version: "1.4.15",
      }),
      getStorageSync: () => "",
      getWindowInfo: () => ({
        safeArea: { bottom: 818, left: 0, right: 393, top: 47 },
        screenHeight: 852,
        screenWidth: 393,
        statusBarHeight: 47,
        windowHeight: 852,
        windowWidth: 393,
      }),
      offMenuButtonBoundingClientRectWeightChange: vi.fn(),
      offThemeChange: vi.fn(),
      offWindowResize: vi.fn(),
      onMenuButtonBoundingClientRectWeightChange: (fn: () => void) => {
        menuListeners.push(fn);
      },
      onThemeChange: (fn: (res: { theme: "dark" | "light" }) => void) => {
        themeListeners.push(fn);
      },
      onWindowResize: (
        fn: (res: {
          size: { windowHeight: number; windowWidth: number };
        }) => void,
      ) => {
        resizeListeners.push(fn);
      },
      request: (opts: {
        fail?: (err: { errMsg: string }) => void;
        success?: (res: { data: unknown; statusCode: number }) => void;
      }) => {
        if (shouldFailBoot) {
          opts.fail?.({ errMsg: "network timeout" });
          return;
        }

        opts.success?.({
          data: {
            data: {
              clients: [mkClient("c1", "林薇")],
              services: [],
              sitter: { avatar: "", id: "s1", name: "小橘", verified: true },
              trips: [],
              visits: [mkVisit("v1", "c1")],
            },
          },
          statusCode: 200,
        });
      },
      setNavigationBarColor,
    };

    Object.assign(globalThis, {
      getApp: () => ({
        clearSession: vi.fn(),
        ensureAuth: vi.fn().mockResolvedValue("token-1"),
        globalData: { apiBase: "https://site.homepet.cn" },
      }),
      wx: wxMock,
    });

    expect(getModalHeaderLayout(true, 700, 900).isWide).toBe(true);

    const data = createModalPageData();
    const target = {
      data,
      renderer: "skyline",
      setData(patch: Partial<typeof data>) {
        Object.assign(data, patch);
      },
    };

    const shell = bindModalShell(target);
    expect(data.skyline.isSkyline).toBe(true);
    expect(data.modalLayout.showGrabber).toBe(true);
    expect("ph" in data).toBe(false);
    expect(data.skyline.placeholderStyle).toBe("color: #786b62;");

    resizeListeners.forEach((fn) =>
      fn({ size: { windowHeight: 900, windowWidth: 720 } }),
    );
    expect(data.modalLayout.isWide).toBe(true);

    menuListeners.forEach((fn) => fn());
    themeListeners.forEach((fn) => fn({ theme: "dark" }));
    expect(data.skyline.placeholderStyle).toBe("color: #a89d93;");
    themeListeners.forEach((fn) => fn({ theme: "light" }));
    expect(data.skyline.placeholderStyle).toBe("color: #786b62;");

    shell.onShow();
    expect(setNavigationBarColor).toHaveBeenCalled();

    wxMock.getDeviceInfo = () => ({ platform: "ios" });
    shell.sync();
    expect(setNavigationBarColor).toHaveBeenLastCalledWith(
      expect.objectContaining({
        backgroundColor: "#14110F",
        frontColor: "#ffffff",
        verticalBarColor: "#FAF6F0",
        verticalBarFrontColor: "#000000",
      }),
    );

    const webviewData = createModalPageData();
    const webviewShell = bindModalShell({
      data: webviewData,
      renderer: "webview",
      setData(patch: Partial<typeof webviewData>) {
        Object.assign(webviewData, patch);
      },
    });
    expect(setNavigationBarColor).toHaveBeenLastCalledWith(
      expect.objectContaining({
        backgroundColor: "#FAF6F0",
        frontColor: "#000000",
        verticalBarColor: "#FAF6F0",
        verticalBarFrontColor: "#000000",
      }),
    );
    webviewShell.unbind();

    shell.showToast("第一条提示");
    expect(data.toast).toEqual({ message: "第一条提示", visible: true });
    shell.showToast("第二条提示");
    expect(data.toast).toEqual({ message: "第二条提示", visible: true });
    vi.advanceTimersByTime(3200);
    expect(data.toast).toEqual({ message: "", visible: false });

    shell.showToast("待关闭提示");
    shell.dismissToast();
    expect(data.toast).toEqual({ message: "", visible: false });

    shell.setExitAlert(true, "确认离开？");
    shell.setExitAlert(true, "确认离开？");
    expect(enableAlertBeforeUnload).toHaveBeenCalledTimes(1);
    shell.setExitAlert(false);
    shell.setExitAlert(false);
    expect(disableAlertBeforeUnload).toHaveBeenCalledTimes(1);

    const onOk = vi.fn();
    await shell.runBoot("加载失败", onOk);
    expect(onOk).toHaveBeenCalledTimes(1);
    expect(data.loading).toBe(false);
    expect(data.loadError).toBe("");

    shouldFailBoot = true;
    await shell.runBoot("加载失败", onOk);
    expect(data.loading).toBe(false);
    expect(data.loadError).toBeTruthy();

    shell.setExitAlert(true, "再次开启");
    shell.showToast("卸载前提示");
    shell.unbind();
    expect(disableAlertBeforeUnload).toHaveBeenCalledTimes(2);
  });

  it("guards bindModalShell.runBoot against post-unbind calls, mid-flight unbind, and concurrent retry superseding", async () => {
    type PendingReq = {
      fail?: (err: { errMsg: string }) => void;
      success?: (res: { data: unknown; statusCode: number }) => void;
    };
    const pending: PendingReq[] = [];
    const ensureAuth = vi.fn().mockResolvedValue("token-boot");

    const okRes = {
      data: {
        data: {
          clients: [mkClient("c1", "林薇")],
          services: [],
          sitter: { avatar: "", id: "s1", name: "小橘", verified: true },
          trips: [],
          visits: [],
        },
      },
      statusCode: 200,
    };

    Object.assign(globalThis, {
      getApp: () => ({
        clearSession: vi.fn(),
        ensureAuth,
        globalData: { apiBase: "https://site.homepet.cn" },
      }),
      wx: {
        disableAlertBeforeUnload: vi.fn(),
        enableAlertBeforeUnload: vi.fn(),
        getAppBaseInfo: () => ({ theme: "light" }),
        getMenuButtonBoundingClientRect: () => ({
          bottom: 84,
          height: 32,
          left: 294,
          right: 381,
          top: 52,
          width: 87,
        }),
        getSkylineInfoSync: () => ({
          isSupported: true,
          reason: "",
          version: "1.4.15",
        }),
        getStorageSync: () => "",
        getWindowInfo: () => ({
          safeArea: { bottom: 818, left: 0, right: 393, top: 47 },
          screenHeight: 852,
          screenWidth: 393,
          statusBarHeight: 47,
          windowHeight: 852,
          windowWidth: 393,
        }),
        offMenuButtonBoundingClientRectWeightChange: vi.fn(),
        offThemeChange: vi.fn(),
        offWindowResize: vi.fn(),
        onMenuButtonBoundingClientRectWeightChange: vi.fn(),
        onThemeChange: vi.fn(),
        onWindowResize: vi.fn(),
        request: (opts: PendingReq) => {
          pending.push(opts);
        },
        setNavigationBarColor: vi.fn(),
      },
    });

    const mkTarget = () => {
      const data = createModalPageData();
      const setData = vi.fn((patch: Partial<typeof data>) => {
        Object.assign(data, patch);
      });

      return { data, renderer: "skyline", setData };
    };

    const flush = async () => {
      for (let i = 0; i < 6; i += 1) {
        await Promise.resolve();
      }
    };

    const t1 = mkTarget();
    const s1 = bindModalShell(t1);
    const onOk1 = vi.fn();
    const onOk2 = vi.fn();
    const p1 = s1.runBoot("失败1", onOk1);
    const p2 = s1.runBoot("失败2", onOk2);
    await flush();
    expect(pending).toHaveLength(2);

    pending[0]?.success?.(okRes);
    await p1;
    expect(onOk1).not.toHaveBeenCalled();
    expect(t1.data.loading).toBe(true);

    pending[1]?.success?.(okRes);
    await p2;
    expect(onOk2).toHaveBeenCalledTimes(1);
    expect(t1.data.loading).toBe(false);

    const onOk3 = vi.fn();
    const onOk4 = vi.fn();
    const p3 = s1.runBoot("失败3", onOk3);
    const p4 = s1.runBoot("失败4", onOk4);
    await flush();
    expect(pending).toHaveLength(4);

    pending[2]?.fail?.({ errMsg: "stale err" });
    await p3;
    expect(t1.data.loadError).toBe("");
    expect(t1.data.loading).toBe(true);

    pending[3]?.success?.(okRes);
    await p4;
    expect(onOk4).toHaveBeenCalledTimes(1);

    const onOk5 = vi.fn();
    const p5 = s1.runBoot("失败5", onOk5);
    await flush();
    expect(pending).toHaveLength(5);
    t1.setData.mockClear();
    s1.unbind();
    pending[4]?.success?.(okRes);
    await p5;
    expect(onOk5).not.toHaveBeenCalled();
    expect(t1.setData).not.toHaveBeenCalled();

    const authCountBefore = ensureAuth.mock.calls.length;
    await s1.runBoot("卸载后调用", onOk5);
    expect(ensureAuth).toHaveBeenCalledTimes(authCountBefore);
    expect(t1.setData).not.toHaveBeenCalled();

    const t2 = mkTarget();
    const s2 = bindModalShell(t2);
    const onOk6 = vi.fn();
    const p6 = s2.runBoot("失败6", onOk6);
    await flush();
    expect(pending).toHaveLength(6);
    t2.setData.mockClear();
    s2.unbind();
    pending[5]?.fail?.({ errMsg: "late error after unbind" });
    await p6;
    expect(t2.setData).not.toHaveBeenCalled();
  });

  it("synchronizes snapshots, notifies subscribers, and tracks client save/delete intents", async () => {
    const c1 = mkClient("c1", "林薇");
    const c2 = mkClient("c2", "陈先生");
    const v1 = mkVisit("v1", "c1");
    const v2 = mkVisit("v2", "c1");
    const t1 = mkTrip("t1", "c1");

    const listener = vi.fn();
    const unsubscribe = subscribeScheduleStore(listener);

    expect(getClientById("")).toBeNull();
    expect(getClientById("c1")).toBeNull();

    const s1 = syncScheduleSnapshot({
      clients: [c1],
      loaded: true,
      loadedAt: 1000,
      trips: [t1],
      visits: [v1, v2],
    });
    expect(s1.version).toBe(1);
    expect(getClientById("c1")?.owner).toBe("林薇");
    expect(listener).toHaveBeenCalledTimes(1);

    applyClientSaved({ client: c2, isEdit: false });
    expect(getScheduleSnapshot().clients.map((c) => c.id)).toEqual([
      "c2",
      "c1",
    ]);
    expect(consumePendingModalToast()).toBe("");
    expect(consumeScheduleIntents()).toEqual([
      { client: c2, isEdit: false, type: "client-saved", updatedVisitIds: [] },
    ]);

    const c1Updated = { ...c1, owner: "林薇（改）" };
    applyClientSaved({
      client: c1Updated,
      isEdit: true,
      showProfileToast: true,
      updatedVisitIds: ["v1"],
    });
    expect(getClientById("c1")?.owner).toBe("林薇（改）");
    expect(consumePendingModalToast()).toBe("已保存 林薇（改）");
    expect(consumePendingModalToast()).toBe("");
    expect(consumeScheduleIntents()).toEqual([
      {
        client: c1Updated,
        isEdit: true,
        type: "client-saved",
        updatedVisitIds: ["v1"],
      },
    ]);

    const c3 = mkClient("c3", "冷启编辑客户");
    applyClientSaved({ client: c3, isEdit: true });
    expect(getScheduleSnapshot().clients.map((c) => c.id)).toEqual([
      "c2",
      "c1",
      "c3",
    ]);
    consumeScheduleIntents();

    applyClientDeleted({
      deletedClientId: "c1",
      owner: "",
      removedTripIds: [],
      removedVisitIds: ["v1"],
    });
    expect(getClientById("c1")).toBeNull();
    expect(getScheduleSnapshot().visits.map((v) => v.id)).toEqual(["v2"]);
    expect(consumeScheduleIntents()).toEqual([
      {
        deletedClientId: "c1",
        hasSurvivingTrip: true,
        owner: "客户",
        type: "client-deleted",
      },
    ]);

    queueScheduleIntent({
      batchId: "b_q",
      count: 2,
      targetDate: "2030-06-22",
      type: "booking-created",
    });
    queueScheduleIntent({ message: "操作成功", type: "toast" });
    expect(consumeScheduleIntents()).toEqual([
      {
        batchId: "b_q",
        count: 2,
        targetDate: "2030-06-22",
        type: "booking-created",
      },
      { message: "操作成功", type: "toast" },
    ]);
    expect(consumeScheduleIntents()).toEqual([]);

    unsubscribe();
    syncScheduleSnapshot({ loaded: false });
    expect(listener).toHaveBeenCalledTimes(5);

    Object.assign(globalThis, {
      getApp: () => ({
        clearSession: vi.fn(),
        ensureAuth: vi.fn().mockResolvedValue("token-2"),
        globalData: { apiBase: "https://site.homepet.cn" },
      }),
      wx: {
        getStorageSync: () => "",
        request: (opts: {
          success?: (res: { data: unknown; statusCode: number }) => void;
        }) => {
          opts.success?.({
            data: {
              data: {
                clients: [c1],
                services: [],
                sitter: { avatar: "", id: "s1", name: "小橘", verified: true },
                trips: [],
                visits: [],
              },
            },
            statusCode: 200,
          });
        },
      },
    });
    const booted = await ensureScheduleLoaded();
    expect(booted.loaded).toBe(true);
    expect(booted.clients).toHaveLength(1);
  });

  it("queries visits, trips, linked trips, and billing items from the store snapshot", () => {
    const vStandalone = mkVisit("v_solo", "c1", {
      date: "2030-06-18",
      invoiceShareCode: "inv_solo",
      rateFen: 8800,
    });
    const vTrip1 = mkVisit("v_t1", "c1", {
      date: "2030-06-20",
      tripId: "t_main",
    });
    const vTrip2 = mkVisit("v_t2", "c1", {
      date: "2030-06-21",
      tripId: "t_main",
    });
    const vOrphanTrip = mkVisit("v_orphan", "c1", {
      date: "2030-06-22",
      tripId: "t_missing",
    });
    const tripMain = mkTrip("t_main", "c1", {
      invoiceShareCode: "inv_trip_main",
      visitIds: ["v_t1", "v_t2"],
    });

    expect(getVisitById("")).toBeNull();
    expect(getVisitById("v_solo")).toBeNull();
    expect(getTripById("")).toBeNull();
    expect(getTripById("t_main")).toBeNull();
    expect(getTripForVisit(null)).toBeNull();
    expect(getBillingItemById("")).toBeNull();
    expect(getBillingItemById("v_solo")).toBeNull();

    syncScheduleSnapshot({
      loaded: true,
      trips: [tripMain],
      visits: [vStandalone, vTrip1, vTrip2, vOrphanTrip],
    });

    expect(getVisitById("v_solo")?.id).toBe("v_solo");
    expect(getVisitById("missing")).toBeNull();

    expect(getTripById("t_main")?.invoiceShareCode).toBe("inv_trip_main");
    expect(getTripById("missing")).toBeNull();

    expect(getTripForVisit(vTrip1)?.id).toBe("t_main");
    expect(getTripForVisit(vStandalone)).toBeNull();
    expect(getTripForVisit(vOrphanTrip)).toBeNull();

    const tripBill = getBillingItemById("t_main");
    expect(tripBill?.kind).toBe("trip");
    expect(tripBill?.invoiceShareCode).toBe("inv_trip_main");
    expect(tripBill?.totalCount).toBe(2);

    expect(getBillingItemById("t_main", "trip")?.id).toBe("t_main");
    expect(getBillingItemById("t_main", "visit")).toBeNull();

    const visitBill = getBillingItemById("v_solo", "visit");
    expect(visitBill?.kind).toBe("visit");
    expect(visitBill?.totalFen).toBe(8800);
    expect(getBillingItemById("v_solo", "trip")).toBeNull();
    expect(getBillingItemById("v_t1")).toBeNull();
  });

  it("applies quick-add client, booking batch, visit updates, report sharing, visit deletion, and service rates", () => {
    const c1 = mkClient("c1", "林薇");
    const c2 = mkClient("c2", "周先生");
    syncScheduleSnapshot({
      clients: [c1],
      loaded: true,
      services: [mkService("s1", "上门喂猫", 6800)],
      trips: [],
      visits: [],
    });

    applyClientCreated(c2);
    expect(getScheduleSnapshot().clients.map((c) => c.id)).toEqual([
      "c2",
      "c1",
    ]);
    expect(consumePendingBookingClientId()).toBe("");
    expect(consumeScheduleIntents()).toEqual([]);

    applyClientCreated(
      { ...c2, owner: "周先生（更新）" },
      { selectForBooking: true },
    );
    expect(getClientById("c2")?.owner).toBe("周先生（更新）");
    expect(getScheduleSnapshot().clients).toHaveLength(2);
    expect(consumePendingBookingClientId()).toBe("c2");
    expect(consumePendingBookingClientId()).toBe("");
    expect(consumeScheduleIntents()).toEqual([]);

    applyClientCreated(c2, { selectForBooking: true });
    resetScheduleStore();
    expect(consumePendingBookingClientId()).toBe("");
    syncScheduleSnapshot({
      clients: [c2, c1],
      loaded: true,
      services: [mkService("s1", "上门喂猫", 6800)],
      trips: [],
      visits: [],
    });

    const v1 = mkVisit("v1", "c1", {
      batchId: "b1",
      date: "2030-06-20",
      service: "深度陪玩",
      tripId: "t1",
    });
    const v2 = mkVisit("v2", "c1", {
      batchId: "b1",
      date: "2030-06-21",
      service: "深度陪玩",
      tripId: "t1",
    });
    const t1 = mkTrip("t1", "c1", {
      batchId: "b1",
      service: "深度陪玩",
      visitIds: ["v1", "v2"],
    });

    applyBookingCreated({
      batchId: "b1",
      dates: ["2030-06-20", "2030-06-21"],
      trip: t1,
      visits: [v1, v2],
    });
    expect(getScheduleSnapshot().visits.map((v) => v.id)).toEqual(["v1", "v2"]);
    expect(getScheduleSnapshot().trips.map((t) => t.id)).toEqual(["t1"]);
    expect(getClientById("c1")?.lastService).toBe("深度陪玩");
    expect(getClientById("c2")?.lastService).toBe("上门喂猫");
    expect(consumeScheduleIntents()).toEqual([
      {
        batchId: "b1",
        count: 2,
        targetDate: "2030-06-20",
        type: "booking-created",
      },
    ]);

    const vSolo = mkVisit("v_solo", "c2", {
      date: "2030-06-25",
      service: "上门遛狗",
    });
    applyBookingCreated({ visits: [vSolo] });
    expect(getClientById("c2")?.lastService).toBe("上门遛狗");
    expect(consumeScheduleIntents()).toEqual([
      {
        batchId: "",
        count: 1,
        targetDate: "2030-06-25",
        type: "booking-created",
      },
    ]);

    applyBookingCreated({ visits: [] });
    expect(consumeScheduleIntents()).toEqual([
      {
        batchId: "",
        count: 0,
        targetDate: "",
        type: "booking-created",
      },
    ]);

    const v1Done: SitterVisit = { ...v1, status: "done" };
    const t1Updated: SitterTrip = { ...t1, paid: true };
    applyVisitUpdated({ trip: t1Updated, visit: v1Done });
    expect(getVisitById("v1")?.status).toBe("done");
    expect(getTripById("t1")?.paid).toBe(true);
    expect(consumeScheduleIntents()).toEqual([]);

    const vNew = mkVisit("v_new", "c2", { date: "2030-06-26" });
    applyVisitUpdated({ visit: vNew });
    expect(getVisitById("v_new")?.id).toBe("v_new");

    const verBefore = getScheduleSnapshot().version;
    expect(applyVisitReportShared("", "rep_x").version).toBe(verBefore);
    expect(applyVisitReportShared("missing_v", "rep_x").version).toBe(
      verBefore,
    );

    const afterShare = applyVisitReportShared("v1", "rep_v1_code");
    expect(afterShare.version).toBe(verBefore + 1);
    expect(getVisitById("v1")?.reportShareCode).toBe("rep_v1_code");
    expect(getVisitById("v2")?.reportShareCode).toBe("");

    const t1AfterPartial: SitterTrip = {
      ...t1Updated,
      totalFen: 6800,
      visitIds: ["v2"],
    };
    applyVisitDeleted({
      deletedVisitId: "v1",
      nested: true,
      toastMessage: "已删除首日上门",
      trip: t1AfterPartial,
    });
    expect(getVisitById("v1")).toBeNull();
    expect(getTripById("t1")?.totalFen).toBe(6800);
    expect(consumePendingModalToast()).toBe("已删除首日上门");
    expect(consumePendingModalToast()).toBe("");
    expect(consumeScheduleIntents()).toEqual([]);

    applyVisitDeleted({ deletedVisitId: "v2" });
    expect(getVisitById("v2")).toBeNull();
    expect(getTripById("t1")).toBeNull();
    expect(consumePendingModalToast()).toBe("");
    expect(consumeScheduleIntents()).toEqual([
      { message: "已删除此次上门", type: "toast" },
    ]);

    const tKeep = mkTrip("t_keep", "c2", { visitIds: ["v_new"] });
    syncScheduleSnapshot({ trips: [tKeep] });
    applyVisitDeleted({
      deletedVisitId: "v_solo",
      toastMessage: "已移除单次安排",
    });
    expect(getVisitById("v_solo")).toBeNull();
    expect(getTripById("t_keep")?.id).toBe("t_keep");
    expect(consumeScheduleIntents()).toEqual([
      { message: "已移除单次安排", type: "toast" },
    ]);

    const nextServices = [
      mkService("s1", "上门喂猫", 7800),
      mkService("s2", "喂药特护", 9800, true),
    ];
    applyServicesSaved(nextServices);
    expect(getScheduleSnapshot().services).toEqual(nextServices);
    expect(consumeScheduleIntents()).toEqual([
      { message: "已更新标准价目表", type: "toast" },
    ]);
  });

  it("supports upsertById, non-re-inserting modal runtimes, openLocationOrCopyAddress, and chooseLocationPoi", () => {
    const initial = [
      { id: "a", value: 1 },
      { id: "b", value: 2 },
    ];
    expect(upsertById(initial, null)).toEqual(initial);
    expect(upsertById(initial, { id: "c", value: 3 })).toEqual([
      { id: "a", value: 1 },
      { id: "b", value: 2 },
      { id: "c", value: 3 },
    ]);
    expect(upsertById(initial, { id: "c", value: 3 }, true)).toEqual([
      { id: "c", value: 3 },
      { id: "a", value: 1 },
      { id: "b", value: 2 },
    ]);
    expect(upsertById(initial, { id: "b", value: 20 })).toEqual([
      { id: "a", value: 1 },
      { id: "b", value: 20 },
    ]);

    const factory = vi.fn(() => ({ requestId: 0 }));
    const runtimeStore = createModalPageRuntime(factory);
    const page = {};

    expect(runtimeStore.has(page)).toBe(false);
    expect(runtimeStore.peek(page)).toBeUndefined();
    expect(factory).not.toHaveBeenCalled();

    const first = runtimeStore.get(page);
    first.requestId = 2;
    expect(runtimeStore.has(page)).toBe(true);
    expect(runtimeStore.get(page)).toBe(first);
    expect(runtimeStore.peek(page)?.requestId).toBe(2);
    expect(factory).toHaveBeenCalledTimes(1);

    runtimeStore.delete(page);
    expect(runtimeStore.has(page)).toBe(false);
    expect(runtimeStore.peek(page)).toBeUndefined();
    expect(runtimeStore.has(page)).toBe(false);
    expect(factory).toHaveBeenCalledTimes(1);

    const openLocation = vi.fn();
    const setClipboardData = vi.fn();
    const chooseLocation = vi.fn();
    Object.assign(globalThis, {
      wx: { chooseLocation, openLocation, setClipboardData },
    });

    const toasts: string[] = [];
    openLocationOrCopyAddress({
      address: " 绿城桂花城 3栋502 ",
      latitude: 30.28,
      longitude: 120.12,
      name: "绿城桂花城",
      onToast: (message) => toasts.push(message),
      scale: 16,
    });
    expect(openLocation).toHaveBeenCalledWith(
      expect.objectContaining({
        address: "绿城桂花城 3栋502",
        latitude: 30.28,
        longitude: 120.12,
        name: "绿城桂花城",
        scale: 16,
      }),
    );

    openLocation.mockImplementationOnce((opts: { fail?: () => void }) =>
      opts.fail?.(),
    );
    setClipboardData.mockImplementationOnce((opts: { success?: () => void }) =>
      opts.success?.(),
    );
    openLocationOrCopyAddress({
      address: "绿城桂花城 3栋502",
      latitude: 30.28,
      longitude: 120.12,
      onToast: (message) => toasts.push(message),
    });
    expect(setClipboardData).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: "绿城桂花城 3栋502" }),
    );
    expect(toasts.at(-1)).toBe("已复制地址，可粘贴到地图导航");

    setClipboardData.mockImplementationOnce((opts: { fail?: () => void }) =>
      opts.fail?.(),
    );
    openLocationOrCopyAddress({
      address: "绿城桂花城",
      latitude: null,
      longitude: null,
      onToast: (message) => toasts.push(message),
    });
    expect(toasts.at(-1)).toBe("复制地址失败");

    openLocationOrCopyAddress({
      address: "   ",
      onToast: (message) => toasts.push(message),
    });
    expect(toasts.at(-1)).toBe("该客户暂未填写小区地址");

    const onSelect = vi.fn();
    const onError = vi.fn();
    chooseLocation.mockImplementationOnce(
      (opts: {
        success?: (res: {
          address: string;
          latitude: number;
          longitude: number;
          name: string;
        }) => void;
      }) =>
        opts.success?.({
          address: "杭州市西湖区文三路",
          latitude: 30.27,
          longitude: 120.13,
          name: "桂花城",
        }),
    );
    chooseLocationPoi({ onError, onSelect });
    expect(onSelect).toHaveBeenCalledWith({
      address: "杭州市西湖区文三路",
      latitude: 30.27,
      longitude: 120.13,
      name: "桂花城",
    });

    chooseLocation.mockImplementationOnce(
      (opts: { fail?: (err: { errMsg: string }) => void }) =>
        opts.fail?.({ errMsg: "chooseLocation:fail cancel" }),
    );
    chooseLocationPoi({ onError, onSelect });
    expect(onError).not.toHaveBeenCalled();

    chooseLocation.mockImplementationOnce(
      (opts: { fail?: (err: { errMsg: string }) => void }) =>
        opts.fail?.({ errMsg: "chooseLocation:fail auth deny" }),
    );
    chooseLocationPoi({ onError, onSelect });
    expect(onError).toHaveBeenCalledWith("选择位置失败，请检查定位权限");
  });

  it("manages offline invoice store mutations, lookups, intents, and picked-client handoff", () => {
    const c1 = mkClient("c1", "林薇");
    applyClientCreated(c1, { selectForBooking: true });
    expect(consumePendingPickedClientId()).toBe("c1");
    expect(consumePendingPickedClientId()).toBe("");

    const invoice: SitterOfflineInvoice = {
      clientId: "c1",
      endDate: null,
      id: "oi1",
      invoiceShareCode: "inv_oi1",
      items: [{ id: "i1", name: "上门喂猫", quantity: 1, unitRateFen: 6800 }],
      note: "",
      owner: "林薇",
      paid: false,
      paidAt: null,
      pet: "年糕",
      petIds: ["p_c1"],
      service: "上门喂猫",
      serviceDate: "2030-06-20",
      totalFen: 6800,
    };

    expect(getOfflineInvoiceById("")).toBeNull();
    applyOfflineInvoiceCreated(invoice);
    expect(getOfflineInvoiceById("oi1")?.id).toBe("oi1");
    expect(getBillingItemById("oi1", "offline")?.kind).toBe("offline");
    expect(consumeScheduleIntents()).toEqual([
      { invoice, type: "offline-invoice-created" },
    ]);

    applyOfflineInvoiceUpdated(
      { ...invoice, paid: true },
      { nested: true, toastMessage: "已保存线下账单" },
    );
    expect(getOfflineInvoiceById("oi1")?.paid).toBe(true);
    expect(consumePendingModalToast()).toBe("已保存线下账单");

    applyOfflineInvoiceUpdated(
      { ...invoice, note: "备注" },
      { toastMessage: "已更新" },
    );
    expect(consumeScheduleIntents()).toEqual([
      { message: "已更新", type: "toast" },
    ]);

    applyOfflineInvoiceDeleted({
      deletedInvoiceId: "oi1",
      nested: true,
      owner: "林薇",
    });
    expect(getOfflineInvoiceById("oi1")).toBeNull();
    expect(consumePendingModalToast()).toBe("已删除 林薇 的线下账单");

    applyOfflineInvoiceCreated(invoice);
    consumeScheduleIntents();
    applyOfflineInvoiceDeleted({
      deletedInvoiceId: "oi1",
      owner: " ",
    });
    expect(consumeScheduleIntents()).toEqual([
      {
        deletedInvoiceId: "oi1",
        owner: "客户",
        type: "offline-invoice-deleted",
      },
    ]);
  });
});
