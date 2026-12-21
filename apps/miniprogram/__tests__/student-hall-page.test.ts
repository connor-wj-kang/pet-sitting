import { afterEach, describe, expect, it, vi } from "vitest";

type HallPageData = {
  allCount: number;
  canTakeOrders: boolean;
  categoryFilter: string;
  error: string;
  feedingCount: number;
  filteredTasks: HallTaskView[];
  loading: boolean;
  locating: boolean;
  locationDenied: boolean;
  profile: null | { verified?: boolean };
  ratingText: string;
  refreshing: boolean;
  skyline: {
    pagePaddingStyle: string;
    refresherStyle: "black" | "white";
    viewportClass: string;
  };
  student: null | {
    doneCount?: number;
    earlyBird?: boolean;
    earlyBirdRemaining?: number;
    rating?: number;
    serviceRadiusKm?: number;
    verified?: boolean;
  };
  tasks: HallTaskView[];
  verifyPillText: string;
  walkingCount: number;
};

type HallPageInstance = {
  data: HallPageData;
  goCardEdit: () => void;
  goReportCreate: () => void;
  goTask: (event: { currentTarget: { dataset: { id?: string } } }) => void;
  goVerify: () => void;
  loadHall: (showLoading?: boolean) => Promise<void>;
  onLoad: () => void;
  onRefresh: () => Promise<void>;
  onUnload: () => void;
  openLocationSetting: () => void;
  retry: () => void;
  selectCategoryFilter: (event: {
    currentTarget: { dataset: { value?: string } };
  }) => void;
  setData: (patch: Partial<HallPageData>) => void;
};

type HallTaskView = {
  budgetText: string;
  id?: string;
  isDirect: boolean;
  isEarlyBird: boolean;
  locationLineText: string;
  modeLabel: string;
  myBidText: string;
  netHint: string;
  payoutQualifier: string;
  serviceCategory?: string;
};

type SetupHallOptions = {
  locationError?: { errMsg: string };
  profile?: Record<string, unknown>;
  settingGranted?: boolean;
  student?: Record<string, unknown>;
  tasks?: Array<Record<string, unknown>>;
};

type WxLocationOptions = {
  fail?: (error: { errMsg: string }) => void;
  success?: (result: { latitude: number; longitude: number }) => void;
};

type WxOpenSettingOptions = {
  success?: (result: { authSetting: Record<string, boolean> }) => void;
};

type WxRequestOptions = {
  data?: unknown;
  fail?: (error: { errMsg?: string }) => void;
  method?: string;
  success?: (response: { data?: unknown; statusCode: number }) => void;
  url: string;
};

const setupStudentHall = async (options: SetupHallOptions = {}) => {
  vi.resetModules();

  const navigateTo = vi.fn();
  const reLaunch = vi.fn();
  const vibrateShort = vi.fn();
  const setProfile = vi.fn();
  let locationError = options.locationError;

  const wxRequest = vi.fn<(req: WxRequestOptions) => void>((req) => {
    if (req.url.endsWith("/v1/auth/me")) {
      req.success?.({
        data: { data: options.profile ?? { verified: true } },
        statusCode: 200,
      });
      return;
    }

    if (req.url.endsWith("/v1/student/profile")) {
      req.success?.({
        data: {
          data: options.student ?? {
            doneCount: 12,
            earlyBird: true,
            earlyBirdRemaining: 3,
            rating: 4.9,
            serviceRadiusKm: 3,
            verified: true,
          },
        },
        statusCode: 200,
      });
      return;
    }

    if (req.url.endsWith("/v1/student/tasks/available")) {
      req.success?.({
        data: { data: options.tasks ?? [] },
        statusCode: 200,
      });
      return;
    }

    req.success?.({ data: { data: { ok: true } }, statusCode: 200 });
  });

  const getLocation = vi.fn<(opts: WxLocationOptions) => void>((opts) => {
    if (locationError) {
      opts.fail?.(locationError);
      return;
    }

    opts.success?.({ latitude: 31.2244, longitude: 121.4547 });
  });

  const openSetting = vi.fn<(opts: WxOpenSettingOptions) => void>((opts) => {
    if (options.settingGranted) {
      locationError = undefined;
    }

    opts.success?.({
      authSetting: { "scope.userLocation": Boolean(options.settingGranted) },
    });
  });

  const registered: { page: HallPageInstance | null } = { page: null };

  Object.assign(globalThis, {
    getApp: () => ({
      clearSession: vi.fn(),
      ensureAuth: vi.fn().mockResolvedValue("token-1"),
      globalData: { apiBase: "https://site.homepet.cn" },
      setProfile,
    }),
    Page: (config: HallPageInstance) => {
      const data = structuredClone(config.data);
      registered.page = Object.assign({}, config, {
        data,
        setData(patch: Partial<HallPageData>) {
          Object.assign(data, patch);
        },
      });
    },
    wx: {
      getLocation,
      getStorageSync: () => "",
      navigateTo,
      openSetting,
      reLaunch,
      request: wxRequest,
      setStorageSync: vi.fn(),
      vibrateShort,
    },
  });

  await import("@miniprogram-legacy/pages/student/hall/index.js");

  if (!registered.page) {
    throw new Error("student/hall Page() was not registered");
  }

  return {
    getLocation,
    navigateTo,
    openSetting,
    page: registered.page,
    reLaunch,
    setProfile,
  };
};

describe("student/hall redesigned Scheme C page logic", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "Page");
    Reflect.deleteProperty(globalThis, "getApp");
    Reflect.deleteProperty(globalThis, "wx");
    vi.restoreAllMocks();
  });

  it("derives category counts, editorial payout qualifiers, verify badge, and category filtering", async () => {
    const { page, setProfile } = await setupStudentHall({
      profile: { verified: true },
      student: {
        doneCount: 12,
        earlyBird: true,
        earlyBirdRemaining: 3,
        rating: 4.9,
        serviceRadiusKm: 3,
        verified: true,
      },
      tasks: [
        {
          budgetFen: 6800,
          community: "静安嘉里苑",
          distanceKm: 0.4,
          id: "task-1",
          mode: "direct",
          pet: { name: "橘宝" },
          pricing: {
            baseAmountFen: 6800,
            earlyBirdApplied: true,
            ownerFeeFen: 0,
            ownerPayFen: 6800,
            sitterFeeBps: 0,
            sitterPayoutFen: 6800,
          },
          remainingSec: 872,
          serviceCategory: "FEEDING",
          serviceDateText: "明天",
          services: ["喂粮换水", "铲屎添砂"],
          status: "BIDDING",
          timeWindow: "09:00-11:00",
          visitDays: 1,
        },
        {
          budgetFen: 19800,
          community: "仁恒河滨花园",
          distanceKm: 0.9,
          id: "task-2",
          mode: "fixed",
          pet: { name: "年糕" },
          remainingSec: 1545,
          serviceCategory: "FEEDING",
          serviceDateText: "周五至周日",
          services: ["早晚喂粮", "拍照汇报"],
          status: "BIDDING",
          timeWindow: "18:00-20:00",
          visitDays: 3,
        },
        {
          budgetFen: 7500,
          community: "静安府东区",
          distanceKm: 1.2,
          id: "task-3",
          mode: "bid",
          myBid: { priceFen: 6500, status: "PENDING" },
          pet: { name: "豆包" },
          pricing: {
            baseAmountFen: 7500,
            earlyBirdApplied: false,
            ownerFeeFen: 0,
            ownerPayFen: 7500,
            sitterFeeBps: 1000,
            sitterPayoutFen: 6750,
            tierLabel: "平台 10%",
          },
          remainingSec: 558,
          serviceCategory: "WALKING",
          serviceDateText: "今天",
          services: ["牵绳遛弯 45 分钟"],
          status: "BIDDING",
          timeWindow: "17:30-18:30",
          visitDays: 1,
        },
      ],
    });

    await page.loadHall();

    expect(setProfile).toHaveBeenCalledWith({ verified: true });
    expect(page.data.canTakeOrders).toBe(true);
    expect(page.data.verifyPillText).toBe("实名 · 高校徽章 ›");
    expect(page.data.ratingText).toBe("4.9");
    expect(page.data.allCount).toBe(3);
    expect(page.data.feedingCount).toBe(2);
    expect(page.data.walkingCount).toBe(1);
    expect(page.data.filteredTasks).toHaveLength(3);

    expect(page.data.tasks[0]).toMatchObject({
      isDirect: true,
      isEarlyBird: true,
      locationLineText: "静安嘉里苑 · 约 0.4km",
      modeLabel: "熟人直约",
      netHint: "早鸟 0 佣金 · 预计全额 ¥68",
      payoutQualifier: "单日服务",
    });
    expect(page.data.tasks[1]).toMatchObject({
      isEarlyBird: true,
      locationLineText: "仁恒河滨花园 · 约 0.9km",
      modeLabel: "一口价",
      payoutQualifier: "一口价",
    });
    expect(page.data.tasks[2]).toMatchObject({
      isEarlyBird: false,
      locationLineText: "静安府东区 · 约 1.2km",
      modeLabel: "预算上限",
      myBidText: "65",
      netHint: "预计到手约 ¥67.50（平台 10%）",
      payoutQualifier: "预算上限",
    });

    page.selectCategoryFilter({
      currentTarget: { dataset: { value: "WALKING" } },
    });
    expect(page.data.categoryFilter).toBe("WALKING");
    expect(page.data.filteredTasks.map((item) => item.id)).toEqual(["task-3"]);

    page.selectCategoryFilter({
      currentTarget: { dataset: { value: "ALL" } },
    });
    expect(page.data.filteredTasks).toHaveLength(3);
  });

  it("handles unverified and non-college verified states and preserves navigation routes", async () => {
    const unverified = await setupStudentHall({
      profile: { verified: false },
      student: { doneCount: 0, rating: 0, serviceRadiusKm: 3, verified: false },
      tasks: [],
    });

    await unverified.page.loadHall();
    expect(unverified.page.data.canTakeOrders).toBe(false);
    expect(unverified.page.data.verifyPillText).toBe("未实名 · 仅浏览");
    expect(unverified.page.data.ratingText).toBe("新入驻");

    unverified.page.goVerify();
    expect(unverified.navigateTo).toHaveBeenCalledWith({
      url: "/pages/identity/index",
    });

    unverified.page.goReportCreate();
    expect(unverified.navigateTo).toHaveBeenCalledWith({
      url: "/pages/student/report-create/index",
    });

    unverified.page.goCardEdit();
    expect(unverified.navigateTo).toHaveBeenCalledWith({
      url: "/pages/student/card-edit/index",
    });

    unverified.page.goTask({ currentTarget: { dataset: { id: "task-1" } } });
    expect(unverified.navigateTo).toHaveBeenCalledWith({
      url: "/pages/student/task/index?id=task-1",
    });

    const verifiedNeighbor = await setupStudentHall({
      profile: { verified: true },
      student: {
        doneCount: 4,
        rating: 5,
        serviceRadiusKm: 5,
        verified: false,
      },
      tasks: [],
    });

    await verifiedNeighbor.page.loadHall();
    expect(verifiedNeighbor.page.data.verifyPillText).toBe("18+ 已实名 ›");

    verifiedNeighbor.page.goVerify();
    expect(verifiedNeighbor.reLaunch).toHaveBeenCalledWith({
      url: "/pages/student/verify/index",
    });
  });

  it("recovers cleanly from location denial and binds Skyline shell lifecycle", async () => {
    const { openSetting, page } = await setupStudentHall({
      locationError: { errMsg: "getLocation:fail auth deny" },
      settingGranted: true,
      tasks: [],
    });

    page.onLoad();
    await vi.waitFor(() => {
      expect(page.data.loading).toBe(false);
    });

    expect(page.data.locationDenied).toBe(true);
    expect(page.data.error).toBe(
      "需要获取你的当前位置，才能匹配服务范围内的照护任务。",
    );
    expect(page.data.skyline.pagePaddingStyle).toContain("padding-left:");

    page.openLocationSetting();
    expect(openSetting).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => {
      expect(page.data.locationDenied).toBe(false);
    });
    expect(page.data.error).toBe("");

    await page.onRefresh();
    expect(page.data.refreshing).toBe(false);

    page.onUnload();
  });
});
