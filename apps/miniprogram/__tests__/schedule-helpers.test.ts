import type { DecoratedTask, TaskInput } from "@miniprogram/utils/format.js";

import { decorateTask } from "@miniprogram/utils/format.js";
import {
  buildDayTimeline,
  buildFulfillUrl,
  buildPendingBanner,
  computeScheduleNavLayout,
  expandTasksToCalendarVisits,
  extractStartTime,
  getSitterMonogram,
  openVisitNavigation,
  sortCalendarVisits,
} from "@miniprogram/utils/schedule-helpers.js";
import { afterEach, describe, expect, it, vi } from "vitest";

const makeTask = (overrides: Partial<TaskInput> = {}): DecoratedTask =>
  decorateTask({
    addressDetail: "3栋2单元501",
    addressMasked: "静安区 桂花城附近",
    community: "桂花城",
    id: "task-1",
    latitude: 31.23,
    locationName: "桂花城南门",
    longitude: 121.47,
    mode: "bid",
    myBid: { id: "bid-1", priceFen: 6800, status: "WON" },
    note: "猫粮在厨房柜子",
    order: { amountFen: 6800, id: "order-1", status: "PAID", studentFen: 6800 },
    orderId: "order-1",
    ownerName: "林女士",
    pet: {
      flags: [],
      image: "https://cdn.example.com/mimi.jpg",
      name: "咪咪",
      note: "",
      species: "猫",
    },
    serviceCategory: "FEEDING",
    serviceDate: "2030-06-15",
    serviceDateText: "6月15日",
    services: ["添粮换水", "铲屎清理"],
    status: "BOOKED",
    timeWindow: "09:00-10:00",
    visitDays: 1,
    visits: [
      {
        dayIndex: 1,
        id: "visit-1",
        orderId: "order-1",
        status: "PENDING",
        taskId: "task-1",
        timeWindow: "09:00-10:00",
        visitDate: "2030-06-15",
      },
    ],
    ...overrides,
  });

describe("schedule-helpers", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "wx");
    vi.restoreAllMocks();
  });

  it("extracts HH:mm start times from timeWindow strings with safe fallback", () => {
    expect(extractStartTime("09:00-10:00")).toBe("09:00");
    expect(extractStartTime("9:30–11:00")).toBe("09:30");
    expect(extractStartTime("18:45")).toBe("18:45");
    expect(extractStartTime("25:00-26:00")).toBe("09:00");
    expect(extractStartTime("")).toBe("09:00");
    expect(extractStartTime(undefined)).toBe("09:00");
  });

  it("expands multi-day won orders, synthesizes fallback visits, and filters non-calendar tasks", () => {
    const multiDayTask = makeTask({
      id: "task-multi",
      orderId: "order-multi",
      pet: {
        flags: ["需喂药", "怕生"],
        image: "",
        name: "旺财",
        note: "出门记得牵绳",
        species: "狗",
      },
      serviceCategory: "WALKING",
      serviceDate: "2030-06-15",
      status: "IN_SERVICE",
      timeWindow: "15:00-16:00",
      visitDays: 3,
      visits: [
        {
          dayIndex: 1,
          id: "v-m-1",
          status: "COMPLETED",
          timeWindow: "15:00-16:00",
          visitDate: "2030-06-15",
        },
        {
          dayIndex: 2,
          id: "v-m-2",
          status: "IN_SERVICE",
          timeWindow: "15:00-16:00",
          visitDate: "2030-06-16",
        },
        {
          dayIndex: 3,
          id: "v-m-3",
          status: "PENDING",
          timeWindow: "15:00-16:00",
          visitDate: "",
        },
      ],
      walkDurationMinutes: 30,
    });

    const fallbackVisitTask = makeTask({
      id: "task-fallback",
      order: { status: "PAID" },
      orderId: "order-fallback",
      serviceDate: "2030-06-15",
      status: "COMPLETED",
      timeWindow: "08:00-09:00",
      visitDays: 1,
      visits: [],
    });

    const disputedTask = makeTask({
      id: "task-disputed",
      orderId: "order-disputed",
      status: "DISPUTED",
      visits: [
        {
          dayIndex: 1,
          id: "v-disp",
          status: "COMPLETED",
          timeWindow: "11:00-12:00",
          visitDate: "2030-06-15",
        },
      ],
    });

    const refundingTask = makeTask({
      id: "task-refunding",
      orderId: "order-refunding",
      status: "REFUNDING",
      visits: [
        {
          dayIndex: 1,
          id: "v-ref",
          status: "PENDING",
          timeWindow: "19:00-20:00",
          visitDate: "2030-06-15",
        },
      ],
    });

    const excludedTasks = [
      makeTask({ id: "t-cancel", orderId: "o-c", status: "CANCELLED" }),
      makeTask({ id: "t-exp", orderId: "o-e", status: "EXPIRED" }),
      makeTask({ id: "t-ref", orderId: "o-r", status: "REFUNDED" }),
      makeTask({
        id: "t-bidding",
        myBid: { priceFen: 5000, status: "ACTIVE" },
        order: null,
        orderId: "",
        status: "BIDDING",
      }),
      makeTask({
        id: "t-lost",
        myBid: { priceFen: 5000, status: "INVALIDATED" },
        order: null,
        orderId: "",
        status: "BOOKED",
      }),
      makeTask({
        id: "t-lost-with-order",
        myBid: { priceFen: 5000, status: "INVALIDATED" },
        orderId: "o-other",
        status: "BOOKED",
      }),
    ];

    const expanded = expandTasksToCalendarVisits([
      multiDayTask,
      fallbackVisitTask,
      disputedTask,
      refundingTask,
      ...excludedTasks,
    ]);

    expect(expanded).toHaveLength(6);
    expect(expanded.map((v) => v.id)).toEqual([
      "order-fallback:day-1",
      "v-disp",
      "v-m-1",
      "v-ref",
      "v-m-2",
      "v-m-3",
    ]);

    const fallback = expanded[0];
    expect(fallback?.visitStatus).toBe("COMPLETED");
    expect(fallback?.dotTone).toBe("done");

    const disputed = expanded[1];
    expect(disputed?.isAbnormal).toBe(true);
    expect(disputed?.abnormalLabel).toBe("申诉中");
    expect(disputed?.dotTone).toBe("alert");

    const multiDay1 = expanded[2];
    expect(multiDay1?.petSpecies).toBe("dog");
    expect(multiDay1?.hasSpecialFlags).toBe(true);
    expect(multiDay1?.dotTone).toBe("done");
    expect(multiDay1?.note).toBe(
      "需喂药 · 怕生 · 猫粮在厨房柜子 · 出门记得牵绳",
    );

    const multiDay2 = expanded[4];
    expect(multiDay2?.visitStatus).toBe("IN_SERVICE");
    expect(multiDay2?.dotTone).toBe("alert");
    expect(multiDay2?.visitTotal).toBe(3);

    const multiDay3 = expanded[5];
    expect(multiDay3?.date).toBe("2030-06-17");
    expect(multiDay3?.dayIndex).toBe(3);

    const refunding = expanded[3];
    expect(refunding?.abnormalLabel).toBe("退款中");
    expect(refunding?.dotTone).toBe("alert");
  });

  it("sorts calendar visits chronologically by date, startTime, dayIndex, and id", () => {
    const visits = expandTasksToCalendarVisits([
      makeTask({
        id: "t-b",
        orderId: "o-b",
        visits: [
          {
            dayIndex: 2,
            id: "v-b",
            status: "PENDING",
            timeWindow: "09:00-10:00",
            visitDate: "2030-06-15",
          },
        ],
      }),
      makeTask({
        id: "t-a",
        orderId: "o-a",
        visits: [
          {
            dayIndex: 1,
            id: "v-a",
            status: "PENDING",
            timeWindow: "09:00-10:00",
            visitDate: "2030-06-15",
          },
        ],
      }),
    ]);

    expect(sortCalendarVisits(visits).map((v) => v.id)).toEqual(["v-a", "v-b"]);
  });

  it("builds day timeline with focus priority, live now line, and money-free progress text", () => {
    const visits = expandTasksToCalendarVisits([
      makeTask({
        id: "t-done",
        orderId: "o-done",
        visits: [
          {
            dayIndex: 1,
            id: "v-done",
            status: "COMPLETED",
            timeWindow: "08:00-09:00",
            visitDate: "2030-06-15",
          },
        ],
      }),
      makeTask({
        id: "t-live",
        orderId: "o-live",
        pet: { flags: ["需喂药"], name: "橘座", species: "猫" },
        status: "IN_SERVICE",
        visitDays: 2,
        visits: [
          {
            dayIndex: 1,
            id: "v-live",
            status: "IN_SERVICE",
            timeWindow: "10:00-11:00",
            visitDate: "2030-06-15",
          },
          {
            dayIndex: 2,
            id: "v-live-2",
            status: "PENDING",
            timeWindow: "10:00-11:00",
            visitDate: "2030-06-16",
          },
        ],
      }),
      makeTask({
        id: "t-next",
        orderId: "o-next",
        pet: { flags: ["怕生"], name: "雪球", species: "猫" },
        visits: [
          {
            dayIndex: 1,
            id: "v-next",
            status: "PENDING",
            timeWindow: "11:00-12:00",
            visitDate: "2030-06-15",
          },
        ],
      }),
    ]);

    const timeline = buildDayTimeline(
      visits,
      "2030-06-15",
      "2030-06-15",
      9 * 60 + 30,
    );

    expect(timeline.isToday).toBe(true);
    expect(timeline.doneCount).toBe(1);
    expect(timeline.totalCount).toBe(3);
    expect(timeline.progressText).toBe("已完成 1/3 趟");
    expect(timeline.progressText).not.toContain("¥");
    expect(timeline.nowLabel).toBe("09:30");
    expect(timeline.showNowLineAtEnd).toBe(false);

    expect(timeline.items[0]?.showNowLineBefore).toBe(false);
    expect(timeline.items[0]?.statusBadgeLabel).toBe("已完成");
    expect(timeline.items[1]?.showNowLineBefore).toBe(true);
    expect(timeline.items[1]?.isFocus).toBe(true);
    expect(timeline.items[1]?.countdownLabel).toBe("服务中");
    expect(timeline.items[1]?.focusCtaLabel).toBe("继续履约");
    expect(timeline.items[1]?.focusSubtitle).toBe(
      "桂花城 · 第 1/2 天 · 添粮换水等2项",
    );
    expect(timeline.items[2]?.isFocus).toBe(false);
    expect(timeline.items[2]?.countdownLabel).toBe("90分钟后");
    expect(timeline.items[2]?.cueLabel).toBe("特殊照护");
    expect(timeline.items[2]?.statusBadgeLabel).toBe("待上门");
  });

  it("handles pending-only, abnormal-focus, all-completed, and empty timelines", () => {
    const empty = buildDayTimeline([], "2030-06-15", "2030-06-15", 600);
    expect(empty.progressText).toBe("暂无排单");
    expect(empty.showNowLineAtEnd).toBe(false);

    const pendingOnly = expandTasksToCalendarVisits([
      makeTask({
        id: "t-p",
        orderId: "o-p",
        visits: [
          {
            dayIndex: 1,
            id: "v-p",
            status: "PENDING",
            timeWindow: "09:00-10:00",
            visitDate: "2030-06-15",
          },
        ],
      }),
    ]);
    const lateToday = buildDayTimeline(
      pendingOnly,
      "2030-06-15",
      "2030-06-15",
      22 * 60,
    );
    expect(lateToday.progressText).toBe("待上门 1 趟");
    expect(lateToday.showNowLineAtEnd).toBe(true);
    expect(lateToday.items[0]?.isFocus).toBe(true);
    expect(lateToday.items[0]?.focusCtaLabel).toBe("开始上门");

    const abnormalCompleted = expandTasksToCalendarVisits([
      makeTask({
        id: "t-ab",
        orderId: "o-ab",
        status: "DISPUTED",
        visits: [
          {
            dayIndex: 1,
            id: "v-ab",
            status: "COMPLETED",
            timeWindow: "09:00-10:00",
            visitDate: "2030-06-15",
          },
        ],
      }),
    ]);
    const abnormalTimeline = buildDayTimeline(
      abnormalCompleted,
      "2030-06-15",
      "2030-06-16",
      600,
    );
    expect(abnormalTimeline.items[0]?.isFocus).toBe(true);
    expect(abnormalTimeline.items[0]?.focusCtaLabel).toBe("查看申诉");
    expect(abnormalTimeline.items[0]?.countdownLabel).toBe("申诉中");

    const allCompleted = expandTasksToCalendarVisits([
      makeTask({
        id: "t-done",
        orderId: "o-done",
        status: "SETTLED",
        visits: [
          {
            dayIndex: 1,
            id: "v-d",
            status: "COMPLETED",
            timeWindow: "09:00-10:00",
            visitDate: "2030-06-15",
          },
        ],
      }),
    ]);
    const doneTimeline = buildDayTimeline(
      allCompleted,
      "2030-06-15",
      "2030-06-15",
      12 * 60,
    );
    expect(doneTimeline.items[0]?.isFocus).toBe(false);
    expect(doneTimeline.items[0]?.focusCtaLabel).toBe("查看凭证");
  });

  it("aggregates pending unbooked tasks banner in strict priority order", () => {
    expect(buildPendingBanner([makeTask()])).toBeNull();

    const activeBid = makeTask({
      id: "task-bid",
      mode: "bid",
      myBid: { priceFen: 6000, status: "ACTIVE" },
      order: null,
      orderId: "",
      status: "BIDDING",
    });
    const pendingPay = makeTask({
      id: "task-pay",
      mode: "bid",
      myBid: { priceFen: 6800, status: "WON" },
      order: null,
      orderId: "",
      status: "PENDING_PAYMENT",
    });
    const directInvite = makeTask({
      id: "task-direct",
      mode: "direct",
      myBid: null,
      order: null,
      orderId: "",
      status: "BIDDING",
    });

    const onlyBid = buildPendingBanner([activeBid]);
    expect(onlyBid).toEqual({
      count: 1,
      headline: "报价中 · 等待宠主选择",
      singleTaskId: "task-bid",
      subline: "咪咪 · 桂花城 · 6月15日 09:00-10:00",
      tone: "sage",
    });

    const onlyPay = buildPendingBanner([pendingPay]);
    expect(onlyPay?.headline).toBe("已中选 · 待宠主付款");
    expect(onlyPay?.singleTaskId).toBe("task-pay");
    expect(onlyPay?.tone).toBe("amber");

    const combined = buildPendingBanner([activeBid, pendingPay, directInvite]);
    expect(combined).toEqual({
      count: 3,
      headline: "指定直约待确认",
      singleTaskId: null,
      subline: "直约 1 · 待付款 1 · 报价中 1 · 点击查看全部",
      tone: "amber",
    });
  });

  it("computes capsule-aware schedule nav layout, fulfill URLs, and sitter monograms", () => {
    const layout = computeScheduleNavLayout(
      {
        capsuleHeight: 32,
        capsuleRightInset: 104,
        capsuleTop: 48,
        navBottomPadding: 8,
      },
      { safeAreaBottom: 34, safeAreaLeft: 0, safeAreaRight: 0 },
    );

    expect(layout.barHeight).toBe(44);
    expect(layout.topPadding).toBe(42);
    expect(layout.bottomPadding).toBe(2);
    expect(layout.barStyle).toContain("height:44px;");
    expect(layout.barStyle).toContain("padding-right:104px;");
    expect(layout.weekStripStyle).toBe("padding-left:10px;padding-right:10px;");

    expect(buildFulfillUrl("ord/1", 2)).toBe(
      "/pages/student/fulfill/index?id=ord%2F1&day=2",
    );
    expect(buildFulfillUrl("ord-1", 0)).toBe(
      "/pages/student/fulfill/index?id=ord-1&day=1",
    );

    expect(getSitterMonogram("alice")).toBe("A");
    expect(getSitterMonogram("  林小满 ")).toBe("林");
    expect(getSitterMonogram("")).toBe("宠");
    expect(getSitterMonogram(null)).toBe("宠");
  });

  it("opens WeChat map location when coordinates are finite, otherwise copies address with toast", () => {
    const openLocation = vi.fn();
    const setClipboardData = vi.fn(
      (opts: { data: string; success?: () => void }) => {
        opts.success?.();
      },
    );
    const showToast = vi.fn();

    Object.assign(globalThis, {
      wx: {
        openLocation,
        setClipboardData,
        showToast,
      },
    });

    openVisitNavigation({
      addressDetail: "3栋2单元501",
      addressMasked: "静安区 桂花城附近",
      community: "桂花城",
      latitude: 31.23,
      locationName: "桂花城南门",
      longitude: 121.47,
    });

    expect(openLocation).toHaveBeenCalledWith(
      expect.objectContaining({
        address: "3栋2单元501",
        latitude: 31.23,
        longitude: 121.47,
        name: "桂花城南门",
        scale: 16,
      }),
    );

    openVisitNavigation({
      addressDetail: "",
      addressMasked: "静安区 桂花城附近",
      community: "桂花城",
      latitude: null,
      locationName: "",
      longitude: null,
    });

    expect(setClipboardData).toHaveBeenCalledWith(
      expect.objectContaining({ data: "桂花城" }),
    );
    expect(showToast).toHaveBeenCalledWith({
      icon: "none",
      title: "已复制地址，可粘贴至地图导航",
    });

    const onToast = vi.fn();
    openVisitNavigation(
      {
        addressDetail: "",
        addressMasked: "",
        community: "",
        latitude: null,
        locationName: "",
        longitude: null,
      },
      onToast,
    );
    expect(onToast).toHaveBeenCalledWith("暂未获取上门地址");
  });
});
