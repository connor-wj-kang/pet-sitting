import type { AuthProfile } from "@miniprogram/utils/api.js";
import type {
  WeekCarouselPane,
  WeekHeaderColumn,
  WeekSlotIndex,
} from "@miniprogram/utils/calendar.js";
import type {
  CalendarVisitItem,
  DayTimelineSummary,
  PendingTasksBanner,
  TimelineItem,
} from "@miniprogram/utils/schedule-helpers.js";

import {
  addDays,
  getTodayIso,
  startOfWeek,
} from "@miniprogram/utils/calendar.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

type SetupWorkbenchOptions = {
  failTasks?: boolean;
  profile?: AuthProfile;
  tasks?: Array<Record<string, unknown>>;
};

type WorkbenchPageData = {
  avatarLoadFailed: boolean;
  header: {
    dayTitle: string;
    monthLabel: string;
    selectedDateLabel: string;
    showBackToToday: boolean;
    sitterMonogram: string;
  };
  loaded: boolean;
  loadError: string;
  loading: boolean;
  monthAnimClass: string;
  pendingBanner: null | PendingTasksBanner;
  profile: AuthProfile | null;
  refreshing: boolean;
  selectedDate: string;
  sitterAvatar: string;
  timeline: DayTimelineSummary;
  timelineAnimClass: string;
  timelineItems: TimelineItem[];
  today: string;
  visits: CalendarVisitItem[];
  weekHeaders: WeekHeaderColumn[];
  weekPanes: WeekCarouselPane[];
  weekSlotIndex: WeekSlotIndex;
  weekStartDate: string;
};

type WorkbenchPageInstance = {
  data: WorkbenchPageData;
  goCardEdit: () => void;
  goHall: () => void;
  goIdentity: () => void;
  goPendingBanner: () => void;
  goPlatformTasks: () => void;
  onJumpToday: () => void;
  onLoad: () => void;
  onNavigateToVisit: (event: {
    currentTarget: { dataset: { id?: string } };
  }) => void;
  onOpenVisit: (event: { currentTarget: { dataset: { id?: string } } }) => void;
  onPullRefresh: () => Promise<void>;
  onReady: () => void;
  onRetryLoad: () => void;
  onSelectDay: (event: {
    currentTarget: { dataset: { date?: string } };
  }) => void;
  onShareAppMessage: () => { path: string; title: string };
  onShiftWeek: (event: {
    currentTarget: { dataset: { delta?: number } };
  }) => void;
  onShow: () => void;
  onSitterAvatarError: () => void;
  onUnload: () => void;
  onWeekSwiperAnimationFinish: (event: {
    detail: { current: number; currentItemId: string; source: "" | "touch" };
  }) => void;
  onWeekSwiperChange: (event: {
    detail: { current: number; currentItemId: string; source: "" | "touch" };
  }) => void;
  setData: (patch: Partial<WorkbenchPageData>, callback?: () => void) => void;
};

type WxRequestOptions = {
  fail?: (error: { errMsg?: string }) => void;
  success?: (response: { data?: unknown; statusCode: number }) => void;
  url: string;
};

const flushMicrotasks = async (): Promise<void> => {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
};

const setupWorkbench = async (options: SetupWorkbenchOptions = {}) => {
  vi.resetModules();

  const navigateTo = vi.fn();
  const reLaunch = vi.fn();
  const openLocation = vi.fn();
  const setClipboardData = vi.fn(
    (opts: { data: string; success?: () => void }) => {
      opts.success?.();
    },
  );
  const showToast = vi.fn();
  const vibrateShort = vi.fn();
  const setProfile = vi.fn();
  let failTasks = Boolean(options.failTasks);

  const wxRequest = vi.fn<(req: WxRequestOptions) => void>((req) => {
    if (req.url.endsWith("/v1/auth/me")) {
      req.success?.({
        data: {
          data: options.profile ?? {
            avatar: "https://cdn.example.com/sitter.jpg",
            id: "sitter-1",
            isSitter: true,
            name: "林小满",
            verified: true,
          },
        },
        statusCode: 200,
      });
      return;
    }

    if (req.url.endsWith("/v1/student/tasks")) {
      if (failTasks) {
        req.success?.({
          data: { error: { message: "服务暂不可用" } },
          statusCode: 500,
        });
        return;
      }

      req.success?.({
        data: { data: options.tasks ?? [] },
        statusCode: 200,
      });
      return;
    }

    req.success?.({ data: { data: {} }, statusCode: 200 });
  });

  const registered: { page: null | WorkbenchPageInstance } = { page: null };

  Object.assign(globalThis, {
    getApp: () => ({
      clearSession: vi.fn(),
      ensureAuth: vi.fn().mockResolvedValue("token-1"),
      globalData: {
        apiBase: "http://127.0.0.1:3211",
        profile: null,
        token: "token-1",
      },
      setProfile,
    }),
    Page: (config: WorkbenchPageInstance) => {
      const data = structuredClone(config.data);
      registered.page = Object.assign({}, config, {
        data,
        setData(patch: Partial<WorkbenchPageData>, callback?: () => void) {
          Object.assign(data, patch);
          callback?.();
        },
      });
    },
    wx: {
      getAppBaseInfo: () => ({ theme: "light" }),
      getDeviceInfo: () => ({ model: "iPhone 15", platform: "ios" }),
      getMenuButtonBoundingClientRect: () => ({
        bottom: 80,
        height: 32,
        left: 278,
        right: 365,
        top: 48,
        width: 87,
      }),
      getWindowInfo: () => ({
        safeArea: { bottom: 812, left: 0, right: 390, top: 47 },
        screenHeight: 844,
        screenWidth: 390,
        statusBarHeight: 47,
        windowHeight: 844,
        windowWidth: 390,
      }),
      navigateTo,
      offThemeChange: vi.fn(),
      offWindowResize: vi.fn(),
      onThemeChange: vi.fn(),
      onWindowResize: vi.fn(),
      openLocation,
      reLaunch,
      request: wxRequest,
      setClipboardData,
      setNavigationBarColor: vi.fn(),
      showToast,
      vibrateShort,
    },
  });

  await import("@miniprogram/pages/student/workbench/index.js");

  if (!registered.page) {
    throw new Error("Workbench page was not registered");
  }

  return {
    navigateTo,
    openLocation,
    page: registered.page,
    reLaunch,
    setClipboardData,
    setFailTasks: (next: boolean) => {
      failTasks = next;
    },
    setProfile,
    showToast,
    wxRequest,
  };
};

describe("student workbench calendar page", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "Page");
    Reflect.deleteProperty(globalThis, "getApp");
    Reflect.deleteProperty(globalThis, "wx");
    vi.restoreAllMocks();
  });

  it("loads /v1/auth/me and /v1/student/tasks in parallel, expands visits, and navigates to fulfill with ?day=", async () => {
    const today = getTodayIso();
    const tomorrow = addDays(today, 1);

    const ctx = await setupWorkbench({
      tasks: [
        {
          addressDetail: "8号楼1202",
          addressMasked: "静安区 桂花城附近",
          community: "桂花城",
          id: "task-1",
          latitude: 31.23,
          locationName: "桂花城南门",
          longitude: 121.47,
          mode: "bid",
          myBid: { id: "bid-1", priceFen: 6800, status: "WON" },
          note: "猫砂盆在阳台",
          order: { id: "order-1", status: "PAID" },
          orderId: "order-1",
          pet: {
            flags: ["需喂药"],
            image: "https://cdn.example.com/cat.jpg",
            name: "咪咪",
            species: "猫",
          },
          serviceCategory: "FEEDING",
          serviceDate: today,
          services: ["添粮换水", "铲屎清理"],
          status: "BOOKED",
          timeWindow: "09:00-10:00",
          visitDays: 2,
          visits: [
            {
              dayIndex: 1,
              id: "visit-day-1",
              orderId: "order-1",
              status: "PENDING",
              taskId: "task-1",
              timeWindow: "09:00-10:00",
              visitDate: today,
            },
            {
              dayIndex: 2,
              id: "visit-day-2",
              orderId: "order-1",
              status: "PENDING",
              taskId: "task-1",
              timeWindow: "09:00-10:00",
              visitDate: tomorrow,
            },
          ],
        },
        {
          addressDetail: "2号楼301",
          community: "静安府",
          id: "task-2",
          latitude: null,
          longitude: null,
          mode: "bid",
          myBid: { id: "bid-2", priceFen: 5900, status: "WON" },
          order: { id: "order-2", status: "PAID" },
          orderId: "order-2",
          pet: { flags: [], name: "豆豆", species: "狗" },
          serviceCategory: "WALKING",
          serviceDate: today,
          services: ["上门遛狗"],
          status: "BOOKED",
          timeWindow: "16:00-17:00",
          visitDays: 1,
          visits: [
            {
              dayIndex: 1,
              id: "visit-dog-1",
              orderId: "order-2",
              status: "PENDING",
              taskId: "task-2",
              timeWindow: "16:00-17:00",
              visitDate: today,
            },
          ],
          walkDurationMinutes: 30,
        },
      ],
    });

    ctx.page.onLoad();
    await flushMicrotasks();

    expect(ctx.page.data.loaded).toBe(true);
    expect(ctx.page.data.loading).toBe(false);
    expect(ctx.page.data.visits).toHaveLength(3);
    expect(ctx.page.data.timeline.totalCount).toBe(2);
    expect(ctx.page.data.timeline.progressText).toBe("待上门 2 趟");
    expect(ctx.page.data.timelineItems[0]?.isFocus).toBe(true);
    expect(ctx.page.data.timelineItems[0]?.focusCtaLabel).toBe("开始上门");
    expect(ctx.page.data.timelineItems[1]?.isFocus).toBe(false);
    expect(ctx.page.data.timelineItems[1]?.statusBadgeLabel).toBe("待上门");

    ctx.page.onOpenVisit({
      currentTarget: { dataset: { id: "visit-day-1" } },
    });
    expect(ctx.navigateTo).toHaveBeenCalledWith({
      url: "/pages/student/fulfill/index?id=order-1&day=1",
    });

    ctx.page.onSelectDay({ currentTarget: { dataset: { date: tomorrow } } });
    expect(ctx.page.data.selectedDate).toBe(tomorrow);
    expect(ctx.page.data.timeline.totalCount).toBe(1);

    ctx.page.onOpenVisit({
      currentTarget: { dataset: { id: "visit-day-2" } },
    });
    expect(ctx.navigateTo).toHaveBeenCalledWith({
      url: "/pages/student/fulfill/index?id=order-1&day=2",
    });

    ctx.page.onNavigateToVisit({
      currentTarget: { dataset: { id: "visit-day-1" } },
    });
    expect(ctx.openLocation).toHaveBeenCalledWith(
      expect.objectContaining({
        address: "8号楼1202",
        latitude: 31.23,
        longitude: 121.47,
        name: "桂花城南门",
      }),
    );

    ctx.page.onNavigateToVisit({
      currentTarget: { dataset: { id: "visit-dog-1" } },
    });
    expect(ctx.setClipboardData).toHaveBeenCalledWith(
      expect.objectContaining({ data: "2号楼301" }),
    );

    ctx.page.onUnload();
  });

  it("supports week arrows, circular touch swipe, and jump back to today", async () => {
    const today = getTodayIso();
    const ctx = await setupWorkbench();

    ctx.page.onLoad();
    await flushMicrotasks();

    const baseWeekStart = startOfWeek(today);
    expect(ctx.page.data.weekStartDate).toBe(baseWeekStart);
    expect(ctx.page.data.header.showBackToToday).toBe(false);

    ctx.page.onShiftWeek({ currentTarget: { dataset: { delta: 7 } } });
    expect(ctx.page.data.selectedDate).toBe(addDays(today, 7));
    expect(ctx.page.data.weekStartDate).toBe(addDays(baseWeekStart, 7));
    expect(ctx.page.data.header.showBackToToday).toBe(true);
    expect(ctx.page.data.weekSlotIndex).toBe(2);

    ctx.page.onWeekSwiperChange({
      detail: { current: 0, currentItemId: "", source: "touch" },
    });
    expect(ctx.page.data.selectedDate).toBe(addDays(today, 14));
    expect(ctx.page.data.weekStartDate).toBe(addDays(baseWeekStart, 14));

    ctx.page.onJumpToday();
    expect(ctx.page.data.selectedDate).toBe(today);
    expect(ctx.page.data.weekStartDate).toBe(baseWeekStart);
    expect(ctx.page.data.header.showBackToToday).toBe(false);

    ctx.page.onWeekSwiperAnimationFinish({
      detail: {
        current: ctx.page.data.weekSlotIndex,
        currentItemId: "",
        source: "",
      },
    });
    ctx.page.onUnload();
  });

  it("routes pending banner to task detail when count === 1 and tasks list when count > 1", async () => {
    const singleCtx = await setupWorkbench({
      tasks: [
        {
          community: "桂花城",
          id: "direct-1",
          mode: "direct",
          myBid: null,
          pet: { name: "咪咪", species: "猫" },
          serviceDate: getTodayIso(),
          status: "BIDDING",
          timeWindow: "10:00-11:00",
        },
      ],
    });

    singleCtx.page.onLoad();
    await flushMicrotasks();

    expect(singleCtx.page.data.pendingBanner?.count).toBe(1);
    expect(singleCtx.page.data.pendingBanner?.headline).toBe("指定直约待确认");
    singleCtx.page.goPendingBanner();
    expect(singleCtx.navigateTo).toHaveBeenCalledWith({
      url: "/pages/student/task/index?id=direct-1",
    });
    singleCtx.page.onUnload();

    const multiCtx = await setupWorkbench({
      tasks: [
        {
          id: "direct-1",
          mode: "direct",
          myBid: null,
          status: "BIDDING",
        },
        {
          id: "pay-1",
          mode: "bid",
          myBid: { priceFen: 5800, status: "WON" },
          status: "PENDING_PAYMENT",
        },
      ],
    });

    multiCtx.page.onLoad();
    await flushMicrotasks();

    expect(multiCtx.page.data.pendingBanner?.count).toBe(2);
    expect(multiCtx.page.data.pendingBanner?.singleTaskId).toBeNull();
    multiCtx.page.goPendingBanner();
    expect(multiCtx.navigateTo).toHaveBeenCalledWith({
      url: "/pages/student/tasks/index",
    });
    multiCtx.page.onUnload();
  });

  it("routes avatar -> card-edit, KYC -> identity, all orders -> tasks, empty CTA -> hall, and share card", async () => {
    const ctx = await setupWorkbench({
      profile: {
        avatar: "",
        id: "sitter-9",
        isSitter: true,
        name: "小陈",
        verified: false,
      },
      tasks: [],
    });

    ctx.page.onLoad();
    await flushMicrotasks();

    expect(ctx.page.data.profile?.verified).toBe(false);
    expect(ctx.page.data.header.sitterMonogram).toBe("小");
    expect(ctx.page.data.timeline.totalCount).toBe(0);

    ctx.page.goCardEdit();
    expect(ctx.navigateTo).toHaveBeenCalledWith({
      url: "/pages/student/card-edit/index",
    });

    ctx.page.goIdentity();
    expect(ctx.navigateTo).toHaveBeenCalledWith({
      url: "/pages/identity/index",
    });

    ctx.page.goPlatformTasks();
    expect(ctx.navigateTo).toHaveBeenCalledWith({
      url: "/pages/student/tasks/index",
    });

    ctx.page.goHall();
    expect(ctx.reLaunch).toHaveBeenCalledWith({
      url: "/pages/student/hall/index",
    });

    expect(ctx.page.onShareAppMessage()).toEqual({
      path: "/pages/sitter-card/index?id=sitter-9",
      title: "小陈的宠护师名片 · 上门喂猫遛狗预约",
    });

    ctx.page.onSitterAvatarError();
    expect(ctx.page.data.avatarLoadFailed).toBe(true);
    ctx.page.onUnload();
  });

  it("handles initial load failure, retry, silent onShow refresh, and pull-to-refresh", async () => {
    const ctx = await setupWorkbench({
      failTasks: true,
      profile: { id: "u-1", isSitter: false, name: "游客", verified: false },
    });

    ctx.page.onLoad();
    await flushMicrotasks();

    expect(ctx.page.data.loaded).toBe(false);
    expect(ctx.page.data.loadError).toBe("服务暂不可用");
    expect(ctx.page.onShareAppMessage().path).toBe(
      "/pages/student/verify/index?entry=recruit",
    );

    ctx.setFailTasks(false);
    ctx.page.onRetryLoad();
    await flushMicrotasks();

    expect(ctx.page.data.loaded).toBe(true);
    expect(ctx.page.data.loadError).toBe("");

    const callsAfterLoad = ctx.wxRequest.mock.calls.length;
    ctx.page.onShow();
    await flushMicrotasks();
    expect(ctx.wxRequest.mock.calls.length).toBeGreaterThan(callsAfterLoad);

    await ctx.page.onPullRefresh();
    expect(ctx.page.data.refreshing).toBe(false);
    ctx.page.onUnload();
  });

  it("enforces pure v1 template structure: 2 focus buttons, no checkbox toggle, v1 tab-bar, no money estimate", () => {
    const currentDir = path.dirname(fileURLToPath(import.meta.url));
    const wxml = fs.readFileSync(
      path.resolve(
        currentDir,
        "../miniprogram/pages/student/workbench/index.wxml",
      ),
      "utf8",
    );

    expect(wxml).toContain('<tab-bar role="student" active="workbench" />');
    expect(wxml).toContain('action-label="去接单大厅"');
    expect(wxml).toContain("全部订单 ›");
    expect(wxml).not.toContain("v2-dock");
    expect(wxml).not.toContain("check-circle");
    expect(wxml).not.toContain("v2-share");
    expect(wxml).not.toContain("totalYuanText");
  });
});
