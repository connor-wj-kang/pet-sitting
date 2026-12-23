import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

type StandaloneReportItem = {
  checkCount: number;
  communityLabel: string;
  coverUrl: string;
  durationMinutes: number;
  id: string;
  ownerLabel: string;
  petName: string;
  petType: string;
  shareCode: string;
  visitDate: string;
};

type VerifyPageData = {
  availableText: string;
  error: string;
  identityStatusText: string;
  identityVerified: boolean;
  loading: boolean;
  onboardingAgreed: boolean;
  onboardingMode: boolean;
  personaLabel: string;
  refreshing: boolean;
  reports: StandaloneReportItem[];
  student: null | {
    avatar?: string;
    doneCount?: number;
    isSitter?: boolean;
    name?: string;
    verified?: boolean;
  };
};

type VerifyPageInstance = {
  data: VerifyPageData;
  deleteReport: (event: {
    currentTarget: { dataset: { id?: string; name?: string } };
  }) => void;
  executeDeleteReport: (id: string) => Promise<void>;
  goCardEdit: () => void;
  goPublicReport: (event: {
    currentTarget: { dataset: { code?: string } };
  }) => void;
  goReportCreate: () => void;
  loadProfile: () => Promise<void>;
  onLoad: () => void;
  onRefresh: () => Promise<void>;
  onShow: () => void;
  onUnload: () => void;
  registerAsSitter: () => Promise<void>;
  setData: (patch: Partial<VerifyPageData>) => void;
  toggleOnboardingAgreed: () => void;
};

type WxModalOptions = {
  confirmColor?: string;
  confirmText?: string;
  content?: string;
  success?: (result: { confirm: boolean }) => void;
  title?: string;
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

const setupVerifyPage = async (
  options: {
    confirmDeleteModal?: boolean;
    failReportsFetch?: boolean;
    reports?: Array<Record<string, unknown>>;
    student?: Record<string, unknown>;
  } = {},
) => {
  vi.resetModules();

  let currentReports = options.reports ?? [
    {
      checkItems: ["喂食", "换水", "铲屎"],
      communityLabel: "太阳宫花园",
      durationMinutes: 35,
      id: "rep_1",
      ownerLabel: "林女士",
      petName: "年糕",
      petType: "CAT",
      photoUrls: ["/uploads/rep-1.jpg"],
      shareCode: "CODE123",
      visitDate: "2026-12-20",
      visitTimeLabel: "09:30",
    },
    {
      checkItems: ["牵绳遛狗"],
      communityLabel: "万柳书院",
      durationMinutes: 45,
      id: "rep_2",
      ownerLabel: "",
      petName: "豆包",
      petType: "DOG",
      photoUrls: [],
      shareCode: "CODE456",
      visitDate: "2026-12-21",
      visitTimeLabel: "18:00",
    },
  ];
  const deletedReportIds: string[] = [];
  const navigateTo = vi.fn();
  const reLaunch = vi.fn();
  const setProfile = vi.fn();
  const showToast = vi.fn();
  const vibrateShort = vi.fn();
  const showModal = vi.fn<(opts: WxModalOptions) => void>((opts) => {
    opts.success?.({ confirm: options.confirmDeleteModal ?? true });
  });

  const wxRequest = vi.fn<(req: WxRequestOptions) => void>((req) => {
    if (req.url.endsWith("/v1/student/profile")) {
      req.success?.({
        data: {
          data: {
            acceptedCategories: ["FEEDING", "WALKING"],
            avatar: "/uploads/sitter.jpg",
            doneCount: 8,
            intro: "养猫 3 年",
            isSitter: true,
            maxDogWeightKg: 15,
            name: "小林",
            serviceCommunity: "太阳宫",
            serviceRadiusKm: 5,
            sitterPersona: "NEIGHBOR",
            verified: false,
            ...(options.student ?? {}),
          },
        },
        statusCode: 200,
      });
      return;
    }

    if (req.url.endsWith("/v1/student/earnings")) {
      req.success?.({
        data: { data: { availableFen: 12800 } },
        statusCode: 200,
      });
      return;
    }

    if (req.url.endsWith("/v1/identity/verification")) {
      req.success?.({
        data: {
          data: {
            verification: { idNumberMasked: "110***1234", status: "VERIFIED" },
          },
        },
        statusCode: 200,
      });
      return;
    }

    if (req.url.endsWith("/v1/auth/me")) {
      req.success?.({
        data: { data: { id: "user_1", name: "小林", verified: true } },
        statusCode: 200,
      });
      return;
    }

    if (req.url.includes("/v1/sitter/reports?limit=12")) {
      if (options.failReportsFetch) {
        req.fail?.({ errMsg: "request:fail reports error" });
        return;
      }

      req.success?.({
        data: { data: currentReports },
        statusCode: 200,
      });
      return;
    }

    if (
      req.url.includes("/v1/sitter/reports/") &&
      req.url.endsWith("/delete") &&
      req.method === "POST"
    ) {
      const match = /\/v1\/sitter\/reports\/([^/]+)\/delete$/.exec(req.url);
      const id = match?.[1] ? decodeURIComponent(match[1]) : "";
      deletedReportIds.push(id);
      currentReports = currentReports.filter((item) => item.id !== id);
      req.success?.({ data: { data: { deleted: true } }, statusCode: 200 });
      return;
    }

    if (req.url.endsWith("/v1/sitter/register") && req.method === "POST") {
      req.success?.({
        data: {
          data: {
            profile: { id: "user_1", isSitter: true, name: "小林" },
            student: { isSitter: true, name: "小林" },
          },
        },
        statusCode: 200,
      });
      return;
    }

    if (req.url.endsWith("/v1/subscribe/templates")) {
      req.success?.({ data: { data: { templates: {} } }, statusCode: 200 });
      return;
    }

    req.success?.({ data: { data: {} }, statusCode: 200 });
  });

  const registered: { page: null | VerifyPageInstance } = { page: null };

  Object.assign(globalThis, {
    getApp: () => ({
      clearSession: vi.fn(),
      ensureAuth: vi.fn().mockResolvedValue("token-1"),
      globalData: { apiBase: "https://site.homepet.cn", profile: null },
      setProfile,
    }),
    Page: (config: VerifyPageInstance) => {
      const data = structuredClone(config.data);
      registered.page = Object.assign({}, config, {
        data,
        setData(patch: Partial<VerifyPageData>) {
          Object.assign(data, patch);
        },
      });
    },
    wx: {
      getStorageSync: () => "",
      navigateTo,
      reLaunch,
      request: wxRequest,
      requestSubscribeMessage: (opts: {
        complete?: () => void;
        success?: (res: Record<string, string>) => void;
      }) => {
        opts.success?.({});
        opts.complete?.();
      },
      setStorageSync: vi.fn(),
      showModal,
      showToast,
      vibrateShort,
    },
  });

  await import("@miniprogram/pages/student/verify/index.js");

  if (!registered.page) {
    throw new Error("student/verify Page() was not registered");
  }

  return {
    deletedReportIds,
    navigateTo,
    page: registered.page,
    reLaunch,
    setReports(next: Array<Record<string, unknown>>) {
      currentReports = next;
    },
    showModal,
    showToast,
    wxRequest,
  };
};

describe("pages/student/verify migrated standalone reports and onboarding copy", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "Page");
    Reflect.deleteProperty(globalThis, "getApp");
    Reflect.deleteProperty(globalThis, "wx");
    vi.restoreAllMocks();
  });

  it("loads recent standalone reports alongside profile data on onShow and onRefresh", async () => {
    const { navigateTo, page, setReports } = await setupVerifyPage();

    page.onLoad();
    page.onShow();
    await vi.waitFor(() => {
      expect(page.data.loading).toBe(false);
    });

    expect(page.data.onboardingMode).toBe(false);
    expect(page.data.availableText).toBe("128");
    expect(page.data.identityVerified).toBe(true);
    expect(page.data.reports).toHaveLength(2);
    expect(page.data.reports[0]).toMatchObject({
      checkCount: 3,
      communityLabel: "太阳宫花园",
      coverUrl: "https://site.homepet.cn/uploads/rep-1.jpg",
      durationMinutes: 35,
      id: "rep_1",
      ownerLabel: "林女士",
      petName: "年糕",
      petType: "CAT",
      shareCode: "CODE123",
      visitDate: "2026-12-20",
    });
    expect(page.data.reports[1]?.coverUrl).toBe("");

    page.goReportCreate();
    expect(navigateTo).toHaveBeenCalledWith({
      url: "/pages/student/report-create/index",
    });

    page.goPublicReport({ currentTarget: { dataset: { code: "CODE123" } } });
    expect(navigateTo).toHaveBeenCalledWith({
      url: "/pages/report/index?code=CODE123",
    });

    setReports([
      {
        checkItems: ["喂食"],
        durationMinutes: 25,
        id: "rep_3",
        petName: "咪咪",
        petType: "CAT",
        photoUrls: [],
        shareCode: "CODE789",
        visitDate: "2026-12-22",
      },
    ]);
    await page.onRefresh();
    expect(page.data.refreshing).toBe(false);
    expect(page.data.reports.map((r) => r.id)).toEqual(["rep_3"]);

    page.onUnload();
  });

  it("confirms and deletes a standalone report then refreshes the list", async () => {
    const { deletedReportIds, page, showModal, showToast } =
      await setupVerifyPage({ confirmDeleteModal: true });

    await page.loadProfile();
    expect(page.data.reports.map((r) => r.id)).toEqual(["rep_1", "rep_2"]);

    page.deleteReport({
      currentTarget: { dataset: { id: "rep_1", name: "年糕" } },
    });
    await vi.waitFor(() => {
      expect(page.data.reports.map((r) => r.id)).toEqual(["rep_2"]);
    });

    expect(showModal).toHaveBeenCalledWith(
      expect.objectContaining({
        confirmText: "删除",
        title: "删除上门报告卡",
      }),
    );
    expect(deletedReportIds).toEqual(["rep_1"]);
    expect(showToast).toHaveBeenCalledWith({
      icon: "success",
      title: "已删除",
    });
  });

  it("does not delete a report when modal is cancelled and degrades gracefully on report fetch failure", async () => {
    const cancelled = await setupVerifyPage({ confirmDeleteModal: false });
    await cancelled.page.loadProfile();
    cancelled.page.deleteReport({
      currentTarget: { dataset: { id: "rep_1", name: "年糕" } },
    });
    await flushMicrotasks();
    expect(cancelled.deletedReportIds).toEqual([]);
    expect(cancelled.page.data.reports).toHaveLength(2);

    const failed = await setupVerifyPage({ failReportsFetch: true });
    await failed.page.loadProfile();
    expect(failed.page.data.error).toBe("");
    expect(failed.page.data.student?.name).toBe("小林");
    expect(failed.page.data.reports).toEqual([]);
  });

  it("preserves onboarding registration flow and updated 日程 copy", async () => {
    const { page, reLaunch, showToast } = await setupVerifyPage({
      student: { isSitter: false },
    });

    await page.loadProfile();
    expect(page.data.onboardingMode).toBe(true);

    page.toggleOnboardingAgreed();
    await page.registerAsSitter();

    expect(showToast).toHaveBeenCalledWith({
      icon: "success",
      title: "入驻成功，欢迎进入日程",
    });
    expect(reLaunch).toHaveBeenCalledWith({
      url: "/pages/student/workbench/index",
    });

    const wxml = readFileSync(
      path.resolve(
        import.meta.dirname,
        "../miniprogram/pages/student/verify/index.wxml",
      ),
      "utf8",
    );
    expect(wxml).toContain("0 门槛加入，打开宠护师日程");
    expect(wxml).not.toContain("工作台");
    expect(wxml).toContain("上门服务报告卡");
    expect(wxml).toContain("0 抽成 · 私单免费");
    expect(wxml).toContain("最近上门报告");
    expect(wxml).toContain("+ 新建报告");
  });
});
