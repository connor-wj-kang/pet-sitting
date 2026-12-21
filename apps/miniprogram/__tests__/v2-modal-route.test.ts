import type {
  SitterClient,
  SitterTrip,
  SitterVisit,
} from "@miniprogram/utils/v2/types.js";

import {
  applyClientDeleted,
  applyClientSaved,
  bindModalShell,
  buildModalNavigateOption,
  computeModalHeaderLayout,
  consumePendingProfileToast,
  consumeScheduleIntents,
  createModalPageData,
  ensureScheduleLoaded,
  getClientById,
  getModalHeaderLayout,
  getScheduleSnapshot,
  navigateBackModal,
  navigateToModalPage,
  queueScheduleIntent,
  resetScheduleStore,
  safeDecodeParam,
  subscribeScheduleStore,
  syncScheduleSnapshot,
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

const mkVisit = (id: string, clientId: string): SitterVisit => ({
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
});

const mkTrip = (id: string, clientId: string): SitterTrip => ({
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

  it("builds cupertino-modal and cupertino-modal-inside navigate options with vertical pop gesture", () => {
    expect(
      buildModalNavigateOption("/pages/v2/client-profile/index?id=c1"),
    ).toEqual({
      routeConfig: {
        fullscreenDrag: true,
        popGestureDirection: "vertical",
      },
      routeType: "wx://cupertino-modal",
      url: "/pages/v2/client-profile/index?id=c1",
    });

    expect(
      buildModalNavigateOption("/pages/v2/client-edit/index?id=c1&nested=1", {
        fullscreenDrag: false,
        nested: true,
        popGestureDirection: "multi",
      }),
    ).toEqual({
      routeConfig: {
        fullscreenDrag: false,
        popGestureDirection: "multi",
      },
      routeType: "wx://cupertino-modal-inside",
      url: "/pages/v2/client-edit/index?id=c1&nested=1",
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
        fullscreenDrag: true,
        popGestureDirection: "vertical",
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

  it("computes capsule-safe grabber clearance in Skyline and top safe inset in WebView fallback", () => {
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
      grabberHeight: 35,
      grabberStyle: "height:35px;",
      headerRowStyle: "padding-left:16px;padding-right:16px;",
      isWide: false,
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
      grabberHeight: 0,
      grabberStyle: "",
      headerRowStyle: "padding-left:16px;padding-right:16px;",
      isWide: false,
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

    Object.assign(globalThis, {
      getApp: () => ({
        clearSession: vi.fn(),
        ensureAuth: vi.fn().mockResolvedValue("token-1"),
        globalData: { apiBase: "https://site.homepet.cn" },
      }),
      wx: {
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
      },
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
    expect(data.ml.showGrabber).toBe(true);
    expect(data.ph).toBe("color: #786b62;");

    resizeListeners.forEach((fn) =>
      fn({ size: { windowHeight: 900, windowWidth: 720 } }),
    );
    expect(data.ml.isWide).toBe(true);

    menuListeners.forEach((fn) => fn());
    themeListeners.forEach((fn) => fn({ theme: "dark" }));
    expect(data.ph).toBe("color: #a89d93;");
    themeListeners.forEach((fn) => fn({ theme: "light" }));
    expect(data.ph).toBe("color: #786b62;");

    shell.onShow();
    expect(setNavigationBarColor).toHaveBeenCalled();

    shell.showToast("第一条提示");
    expect(data.tst).toEqual({ msg: "第一条提示", vis: true });
    shell.showToast("第二条提示");
    expect(data.tst).toEqual({ msg: "第二条提示", vis: true });
    vi.advanceTimersByTime(3200);
    expect(data.tst).toEqual({ msg: "", vis: false });

    shell.showToast("待关闭提示");
    shell.dismissToast();
    expect(data.tst).toEqual({ msg: "", vis: false });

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
    expect(data.err).toBe("");

    shouldFailBoot = true;
    await shell.runBoot("加载失败", onOk);
    expect(data.loading).toBe(false);
    expect(data.err).toBeTruthy();

    shell.setExitAlert(true, "再次开启");
    shell.showToast("卸载前提示");
    shell.unbind();
    expect(disableAlertBeforeUnload).toHaveBeenCalledTimes(2);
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
    expect(consumePendingProfileToast()).toBe("");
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
    expect(consumePendingProfileToast()).toBe("已保存 林薇（改）");
    expect(consumePendingProfileToast()).toBe("");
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

    queueScheduleIntent({ clientId: "c2", type: "book-client" });
    queueScheduleIntent({ type: "open-visit", visitId: "v2" });
    queueScheduleIntent({ type: "share-intake" });
    expect(consumeScheduleIntents()).toHaveLength(3);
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
});
