import { afterEach, describe, expect, it, vi } from "vitest";

type FulfillPageData = {
  actionLoading: boolean;
  activeDayIndex: number;
  activeProof: null | {
    allProofPhotos: string[];
    arrivedTimeText: string;
    durationText: string;
    leftTimeText: string;
  };
  activeVisit: null | {
    dayIndex: number;
    isCompleted: boolean;
    isInService: boolean;
    isPending: boolean;
    status: string;
  };
  blockedByDayIndex: number;
  canCheckInActiveDay: boolean;
  error: string;
  id: string;
  isActiveDayBlockedByPrev: boolean;
  isActiveDayCompleted: boolean;
  isActiveDayInService: boolean;
  isFinalDay: boolean;
  loading: boolean;
  nextActionDayIndex: number;
  remainingDaysAfterActive: number;
  task: null | {
    id?: string;
    status: string;
    visits: Array<{ dayIndex: number; status: string }>;
  };
};

type FulfillPageInstance = {
  data: FulfillPageData;
  jumpToActionDay: (event: {
    currentTarget: { dataset: { day?: number | string } };
  }) => void;
  loadOrder: (
    showLoading?: boolean,
    preserveDaySelection?: boolean,
  ) => Promise<void>;
  onLoad: (options: Record<string, string | undefined>) => void;
  onShow: () => void;
  onUnload: () => void;
  retry: () => void;
  selectVisitDay: (event: {
    currentTarget: { dataset: { day?: number | string } };
  }) => void;
  setData: (patch: Partial<FulfillPageData>) => void;
};

type WxRequestOptions = {
  data?: unknown;
  fail?: (error: { errMsg?: string }) => void;
  method?: string;
  success?: (response: { data?: unknown; statusCode: number }) => void;
  url: string;
};

const flushMicrotasks = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

const buildMultiDayTaskPayload = (
  overrides: Record<string, unknown> = {},
): Record<string, unknown> => ({
  checklist: ["喂食", "换水"],
  community: "太阳宫花园",
  fulfillment: {
    arriveDistanceM: 40,
    checklistDone: [],
    durationSeconds: 0,
    leaveDistanceM: 0,
    minDurationSeconds: 1200,
    processPhotos: [],
    strictVerified: true,
  },
  id: "task_multi_1",
  order: {
    amountFen: 15000,
    baseAmountFen: 15000,
    feeFen: 0,
    id: "ord_multi_1",
    ownerFeeFen: 0,
    paymentStatus: "PAID",
    sitterFeeFen: 0,
    status: "PAID",
    studentFen: 15000,
  },
  orderId: "ord_multi_1",
  pet: { name: "橘子", species: "猫" },
  photos: [],
  priceFen: 15000,
  serviceCategory: "FEEDING",
  serviceDate: "2026-12-20",
  services: ["喂食", "换水"],
  status: "BOOKED",
  timeWindow: "09:00-10:00",
  visitDays: 3,
  visits: [
    {
      arriveDistanceM: 35,
      arrivePhoto: "/uploads/d1-arrive.jpg",
      checkInAt: "2026-12-20T09:05:00.000Z",
      checklistDone: ["喂食", "换水"],
      completedAt: "2026-12-20T09:30:00.000Z",
      dayIndex: 1,
      durationSeconds: 1500,
      id: "visit_1",
      leavePhoto: "/uploads/d1-leave.jpg",
      orderId: "ord_multi_1",
      photos: ["/uploads/d1-p1.jpg"],
      status: "COMPLETED",
      taskId: "task_multi_1",
      timeWindow: "09:00-10:00",
      visitDate: "2026-12-20",
    },
    {
      dayIndex: 2,
      id: "visit_2",
      orderId: "ord_multi_1",
      status: "PENDING",
      taskId: "task_multi_1",
      timeWindow: "09:00-10:00",
      visitDate: "2026-12-21",
    },
    {
      dayIndex: 3,
      id: "visit_3",
      orderId: "ord_multi_1",
      status: "PENDING",
      taskId: "task_multi_1",
      timeWindow: "09:00-10:00",
      visitDate: "2026-12-22",
    },
  ],
  ...overrides,
});

const setupFulfillPage = async (
  options: {
    failFirstOrderLoad?: boolean;
    taskPayload?: Record<string, unknown>;
  } = {},
) => {
  vi.resetModules();

  let failRemaining = options.failFirstOrderLoad ? 1 : 0;
  let currentPayload = options.taskPayload ?? buildMultiDayTaskPayload();
  const showToast = vi.fn();
  const vibrateShort = vi.fn();
  const wxRequest = vi.fn<(req: WxRequestOptions) => void>((req) => {
    if (req.url.includes("/v1/orders/")) {
      if (failRemaining > 0) {
        failRemaining -= 1;
        req.fail?.({ errMsg: "request:fail timeout" });
        return;
      }

      req.success?.({
        data: { data: currentPayload },
        statusCode: 200,
      });
      return;
    }

    req.success?.({ data: { data: {} }, statusCode: 200 });
  });

  const registered: { page: FulfillPageInstance | null } = { page: null };

  Object.assign(globalThis, {
    getApp: () => ({
      clearSession: vi.fn(),
      ensureAuth: vi.fn().mockResolvedValue("token-1"),
      globalData: { apiBase: "https://site.homepet.cn" },
    }),
    Page: (config: FulfillPageInstance) => {
      const data = structuredClone(config.data);
      registered.page = Object.assign({}, config, {
        data,
        setData(patch: Partial<FulfillPageData>) {
          Object.assign(data, patch);
        },
      });
    },
    wx: {
      getStorageSync: () => "",
      request: wxRequest,
      setStorageSync: vi.fn(),
      showToast,
      vibrateShort,
    },
  });

  await import("@miniprogram/pages/student/fulfill/index.js");

  if (!registered.page) {
    throw new Error("student/fulfill Page() was not registered");
  }

  return {
    page: registered.page,
    setPayload(next: Record<string, unknown>) {
      currentPayload = next;
    },
    showToast,
    wxRequest,
  };
};

describe("pages/student/fulfill ?day= query support and sequential guard", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "Page");
    Reflect.deleteProperty(globalThis, "getApp");
    Reflect.deleteProperty(globalThis, "wx");
    vi.restoreAllMocks();
  });

  it("focuses requested ?day=3 on initial load while preserving sequential guard and jump-to-action-day", async () => {
    const { page } = await setupFulfillPage();

    page.onLoad({ day: "3", id: "ord_multi_1" });
    await flushMicrotasks();

    expect(page.data.activeDayIndex).toBe(3);
    expect(page.data.activeVisit?.dayIndex).toBe(3);
    expect(page.data.isActiveDayBlockedByPrev).toBe(true);
    expect(page.data.blockedByDayIndex).toBe(2);
    expect(page.data.canCheckInActiveDay).toBe(false);
    expect(page.data.nextActionDayIndex).toBe(2);

    page.onShow();
    await flushMicrotasks();
    expect(page.data.activeDayIndex).toBe(3);
    expect(page.data.isActiveDayBlockedByPrev).toBe(true);

    page.jumpToActionDay({ currentTarget: { dataset: { day: 2 } } });
    expect(page.data.activeDayIndex).toBe(2);
    expect(page.data.isActiveDayBlockedByPrev).toBe(false);
    expect(page.data.canCheckInActiveDay).toBe(true);

    page.onShow();
    await flushMicrotasks();
    expect(page.data.activeDayIndex).toBe(2);

    page.onUnload();
  });

  it("opens completed day when requested via ?day=1 and resets to default day on non-preserving refresh", async () => {
    const { page } = await setupFulfillPage();

    page.onLoad({ day: "1", id: "ord_multi_1" });
    await flushMicrotasks();

    expect(page.data.activeDayIndex).toBe(1);
    expect(page.data.isActiveDayCompleted).toBe(true);
    expect(page.data.activeProof?.allProofPhotos).toHaveLength(3);

    await page.loadOrder(false, false);
    expect(page.data.activeDayIndex).toBe(2);
    expect(page.data.canCheckInActiveDay).toBe(true);

    page.onUnload();
  });

  it("preserves requested ?day= across retry after initial network error", async () => {
    const { page } = await setupFulfillPage({ failFirstOrderLoad: true });

    page.onLoad({ day: "3", id: "ord_multi_1" });
    await flushMicrotasks();

    expect(page.data.error).not.toBe("");
    expect(page.data.task).toBeNull();

    page.retry();
    await flushMicrotasks();

    expect(page.data.error).toBe("");
    expect(page.data.activeDayIndex).toBe(3);
    expect(page.data.blockedByDayIndex).toBe(2);

    page.onUnload();
  });

  it("ignores invalid, zero, negative, non-integer, or out-of-range ?day= values", async () => {
    for (const invalidDay of [undefined, "", "0", "-1", "2.5", "abc", "99"]) {
      const { page } = await setupFulfillPage();

      page.onLoad({ day: invalidDay, id: "ord_multi_1" });
      await flushMicrotasks();

      expect(page.data.activeDayIndex).toBe(2);
      expect(page.data.canCheckInActiveDay).toBe(true);
      page.onUnload();
    }
  });
});
