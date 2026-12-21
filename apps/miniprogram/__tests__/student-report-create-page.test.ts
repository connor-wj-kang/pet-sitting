import { afterEach, describe, expect, it, vi } from "vitest";

type CheckOption = {
  label: string;
  selected: boolean;
};

type ReportCreatePageData = {
  checkError: boolean;
  checkOptions: CheckOption[];
  communityLabel: string;
  createdReport: null | {
    checkItems: string[];
    id: string;
    petName: string;
    photoUrls: string[];
    shareCode: string;
  };
  durationMinutes: number;
  focusedField: string;
  locationLabel: string;
  note: string;
  noteError: string;
  ownerLabel: string;
  ownerLabelError: string;
  petName: string;
  petNameError: string;
  petType: "CAT" | "DOG" | "OTHER";
  photos: Array<{ path: string; url: string }>;
  posterLoading: boolean;
  posterTempPath: string;
  readiness: {
    barStatus: "error" | "muted" | "ready";
    barStatusText: string;
    barSummary: string;
    checkedCount: number;
    noteCount: number;
    petSectionMeta: string;
    photoRemaining: number;
    submitButtonText: string;
  };
  scrollIntoViewId: string;
  showPosterSheet: boolean;
  sitterName: string;
  skyline: {
    bottomBarPaddingStyle: string;
    pagePaddingStyle: string;
  };
  submitting: boolean;
  uploading: boolean;
  visitTimeLabel: string;
};

type ReportCreatePageInstance = {
  chooseLocationTag: () => void;
  choosePhotos: () => void;
  clearLocationTag: () => void;
  closePosterSheet: () => void;
  createSelectorQuery: () => {
    select: () => {
      fields: () => {
        exec: (cb: (res: unknown) => void) => void;
      };
    };
  };
  data: ReportCreatePageData;
  goPublicReport: () => void;
  loadDefaults: () => Promise<void>;
  onCommunityInput: (event: { detail: { value: string } }) => void;
  onFieldBlur: () => void;
  onFieldFocus: (event: {
    currentTarget: { dataset: { field?: string } };
  }) => void;
  onLoad: () => void;
  onNoteInput: (event: { detail: { value: string } }) => void;
  onOwnerLabelInput: (event: { detail: { value: string } }) => void;
  onPetNameInput: (event: { detail: { value: string } }) => void;
  onShareAppMessage: () => { imageUrl?: string; path: string; title: string };
  onTimeLabelInput: (event: { detail: { value: string } }) => void;
  onUnload: () => void;
  previewPhoto: (event: {
    currentTarget: { dataset: { index?: number | string } };
  }) => void;
  removePhoto: (event: {
    currentTarget: { dataset: { index?: number | string } };
  }) => void;
  selectDuration: (event: {
    currentTarget: { dataset: { value?: number | string } };
  }) => void;
  selectPetType: (event: {
    currentTarget: { dataset: { value?: string } };
  }) => void;
  setData: (patch: Partial<ReportCreatePageData>) => void;
  submitReport: () => Promise<void>;
  toggleCheckItem: (event: {
    currentTarget: { dataset: { label?: string } };
  }) => void;
};

type WxRequestOptions = {
  data?: unknown;
  method?: string;
  success?: (response: { data?: unknown; statusCode: number }) => void;
  url: string;
};

const setupReportCreatePage = async () => {
  vi.resetModules();

  const navigateTo = vi.fn();
  const previewImage = vi.fn();
  const showToast = vi.fn();
  const vibrateShort = vi.fn();
  const chooseLocation = vi.fn<
    (opts: {
      fail?: (err: { errMsg: string }) => void;
      success?: (res: { address?: string; name?: string }) => void;
    }) => void
  >((opts) => {
    opts.success?.({ address: "北京市海淀区", name: "韦伯豪家园东门" });
  });

  const chooseMedia = vi.fn<
    (opts: {
      count: number;
      success?: (res: { tempFiles: Array<{ tempFilePath: string }> }) => void;
    }) => void
  >((opts) => {
    opts.success?.({
      tempFiles: [
        { tempFilePath: "/tmp/cat-1.jpg" },
        { tempFilePath: "/tmp/cat-2.jpg" },
      ].slice(0, opts.count),
    });
  });

  const uploadFile = vi.fn<
    (opts: {
      filePath: string;
      success?: (res: { data: string; statusCode: number }) => void;
    }) => void
  >((opts) => {
    const id = opts.filePath.includes("cat-2") ? "photo-2" : "photo-1";
    opts.success?.({
      data: JSON.stringify({
        data: {
          path: `storage:${id}`,
          url: `https://api.homepet.cn/api/storage/${id}`,
        },
      }),
      statusCode: 200,
    });
  });

  const submittedPayloads: unknown[] = [];
  const wxRequest = vi.fn<(req: WxRequestOptions) => void>((req) => {
    if (req.url.endsWith("/v1/sitter/card")) {
      req.success?.({
        data: {
          data: {
            name: "小周同学",
            personaLabel: "高校宠护师",
            serviceCommunity: "魏公村·韦伯豪家园",
            verified: true,
          },
        },
        statusCode: 200,
      });
      return;
    }

    if (req.url.endsWith("/v1/sitter/reports") && req.method === "POST") {
      submittedPayloads.push(req.data);
      req.success?.({
        data: {
          data: {
            checkItems: [
              "已添粮喂食",
              "已换鲜水",
              "已清理猫砂",
              "关门反锁确认",
            ],
            communityLabel: "魏公村·韦伯豪家园",
            durationMinutes: 45,
            id: "rep-1",
            locationLabel: "韦伯豪家园东门",
            note: "糯米胃口很好，门窗已确认反锁。",
            ownerLabel: "林女士",
            petName: "糯米",
            petType: "DOG",
            photoUrls: ["https://api.homepet.cn/api/storage/photo-1"],
            shareCode: "share123456",
            visitDate: "2030-06-15",
            visitTimeLabel: "19:10-19:40",
          },
        },
        statusCode: 201,
      });
      return;
    }

    req.success?.({ data: { data: {} }, statusCode: 200 });
  });

  const registered: { page: null | ReportCreatePageInstance } = { page: null };

  Object.assign(globalThis, {
    getApp: () => ({
      clearSession: vi.fn(),
      ensureAuth: vi.fn().mockResolvedValue("token-1"),
      globalData: { apiBase: "https://site.homepet.cn" },
    }),
    Page: (config: ReportCreatePageInstance) => {
      const data = structuredClone(config.data);
      registered.page = Object.assign({}, config, {
        createSelectorQuery: () => ({
          select: () => ({
            fields: () => ({
              exec: (cb: (res: unknown) => void) => {
                cb([{ node: null }]);
              },
            }),
          }),
        }),
        data,
        setData(patch: Partial<ReportCreatePageData>) {
          Object.assign(data, patch);
        },
      });
    },
    wx: {
      chooseLocation,
      chooseMedia,
      getStorageSync: () => "",
      navigateTo,
      previewImage,
      request: wxRequest,
      setStorageSync: vi.fn(),
      showToast,
      uploadFile,
      vibrateShort,
    },
  });

  await import("@miniprogram-legacy/pages/student/report-create/index.js");

  if (!registered.page) {
    throw new Error("student/report-create Page() was not registered");
  }

  return {
    chooseLocation,
    navigateTo,
    page: registered.page,
    previewImage,
    showToast,
    submittedPayloads,
  };
};

describe("student/report-create v2 page logic", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "Page");
    Reflect.deleteProperty(globalThis, "getApp");
    Reflect.deleteProperty(globalThis, "wx");
    vi.restoreAllMocks();
  });

  it("prefills sitter card defaults, manages location pick/clear independently, and tracks focus states", async () => {
    const { page } = await setupReportCreatePage();

    page.onLoad();
    await vi.waitFor(() => {
      expect(page.data.communityLabel).toBe("魏公村·韦伯豪家园");
    });

    expect(page.data.sitterName).toBe("小周同学");
    expect(page.data.readiness.barStatus).toBe("muted");
    expect(page.data.readiness.barStatusText).toBe("待完善");
    expect(page.data.skyline.bottomBarPaddingStyle).toContain(
      "padding-bottom:",
    );

    page.chooseLocationTag();
    expect(page.data.locationLabel).toBe("韦伯豪家园东门");
    expect(page.data.communityLabel).toBe("魏公村·韦伯豪家园");

    page.clearLocationTag();
    expect(page.data.locationLabel).toBe("");
    expect(page.data.communityLabel).toBe("魏公村·韦伯豪家园");

    page.onFieldFocus({ currentTarget: { dataset: { field: "note" } } });
    expect(page.data.focusedField).toBe("note");
    page.onFieldBlur();
    expect(page.data.focusedField).toBe("");

    page.onUnload();
  });

  it("shows inline validation errors, enforces door-password guards, and clears errors interactively", async () => {
    const { page, showToast, submittedPayloads } =
      await setupReportCreatePage();

    page.onOwnerLabelInput({ detail: { value: "大门密码 123456" } });
    expect(page.data.ownerLabelError).toContain("门锁密码");
    expect(page.data.readiness.barStatus).toBe("error");

    page.onNoteInput({ detail: { value: "门锁: 889900" } });
    expect(page.data.noteError).toContain("门锁密码");
    expect(page.data.readiness.noteCount).toBe(10);

    await page.submitReport();
    expect(submittedPayloads).toHaveLength(0);
    expect(page.data.petNameError).toBe("请填写 1–24 字的毛孩子名字");
    expect(page.data.scrollIntoViewId).toBe("rc-sec-pet");
    expect(showToast).toHaveBeenCalledWith({
      icon: "none",
      title: "请填写 1–24 字的毛孩子名字",
    });

    page.onPetNameInput({ detail: { value: "糯米" } });
    page.onOwnerLabelInput({ detail: { value: "林女士" } });
    page.onNoteInput({ detail: { value: "糯米胃口很好，门窗已确认反锁。" } });

    expect(page.data.petNameError).toBe("");
    expect(page.data.ownerLabelError).toBe("");
    expect(page.data.noteError).toBe("");
    expect(page.data.readiness.barStatus).toBe("ready");
    expect(page.data.readiness.barStatusText).toBe("已就绪");
  });

  it("uploads, previews, and removes photos and submits the complete report payload", async () => {
    const { navigateTo, page, previewImage, submittedPayloads } =
      await setupReportCreatePage();

    expect(page.onShareAppMessage().path).toBe(
      "/pages/student/workbench/index",
    );

    page.onPetNameInput({ detail: { value: "糯米" } });
    page.selectPetType({ currentTarget: { dataset: { value: "DOG" } } });
    page.onOwnerLabelInput({ detail: { value: "林女士" } });
    page.chooseLocationTag();
    page.onCommunityInput({ detail: { value: "魏公村·韦伯豪家园" } });
    page.onTimeLabelInput({ detail: { value: "19:10-19:40" } });
    page.selectDuration({ currentTarget: { dataset: { value: 45 } } });
    page.onNoteInput({ detail: { value: "糯米胃口很好，门窗已确认反锁。" } });

    page.choosePhotos();
    await vi.waitFor(() => {
      expect(page.data.photos).toHaveLength(2);
      expect(page.data.uploading).toBe(false);
    });

    expect(page.data.readiness.photoRemaining).toBe(2);
    expect(page.data.readiness.barSummary).toBe("糯米 · 4 项打卡 · 2 张实拍");

    page.previewPhoto({ currentTarget: { dataset: { index: 0 } } });
    expect(previewImage).toHaveBeenCalledWith({
      current: "https://api.homepet.cn/api/storage/photo-1",
      urls: [
        "https://api.homepet.cn/api/storage/photo-1",
        "https://api.homepet.cn/api/storage/photo-2",
      ],
    });

    page.removePhoto({ currentTarget: { dataset: { index: 1 } } });
    expect(page.data.photos).toHaveLength(1);
    expect(page.data.readiness.photoRemaining).toBe(3);

    await page.submitReport();
    expect(submittedPayloads).toEqual([
      {
        checkItems: ["已添粮喂食", "已换鲜水", "已清理猫砂", "关门反锁确认"],
        communityLabel: "魏公村·韦伯豪家园",
        durationMinutes: 45,
        locationLabel: "韦伯豪家园东门",
        note: "糯米胃口很好，门窗已确认反锁。",
        ownerLabel: "林女士",
        petName: "糯米",
        petType: "DOG",
        photos: ["storage:photo-1"],
        publicVisible: true,
        visitTimeLabel: "19:10-19:40",
      },
    ]);
    expect(page.data.showPosterSheet).toBe(true);
    expect(page.onShareAppMessage()).toEqual({
      imageUrl: "https://api.homepet.cn/api/storage/photo-1",
      path: "/pages/report/index?code=share123456",
      title: "糯米 的上门照护报告已送达（已完成 4 项打卡）",
    });

    page.goPublicReport();
    expect(navigateTo).toHaveBeenCalledWith({
      url: "/pages/report/index?code=share123456",
    });

    page.closePosterSheet();
    expect(page.data.showPosterSheet).toBe(false);
  });
});
