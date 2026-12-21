import { afterEach, describe, expect, it, vi } from "vitest";

type ChooseMediaOptions = {
  success?: (result: { tempFiles: Array<{ tempFilePath: string }> }) => void;
};

type OwnerMePageData = {
  pets: Array<{ id?: string; name?: string }>;
};

type OwnerMePageInstance = {
  data: OwnerMePageData;
  goEditPet: (event: { currentTarget: { dataset: { id?: string } } }) => void;
  setData: (patch: Partial<OwnerMePageData>) => void;
};

type OwnerPublishPageData = {
  editablePet: null | { id: string; name: string; summary: string };
  petIds: string[];
  pets: Array<{
    flags?: string[];
    id: string;
    name?: string;
    note?: string;
    selected: boolean;
  }>;
};

type OwnerPublishPageInstance = {
  data: OwnerPublishPageData;
  goEditPet: (event: { currentTarget: { dataset: { id?: string } } }) => void;
  onLoad: (options: Record<string, string | undefined>) => Promise<void>;
  refreshPets: () => Promise<void>;
  setData: (patch: Partial<OwnerPublishPageData>) => void;
  togglePet: (event: {
    currentTarget: { dataset: { value?: string } };
  }) => void;
};

type PetEditPageData = {
  age: string;
  breed: string;
  breedPresets: string[];
  canRetryLoad: boolean;
  error: string;
  flagOptions: Array<{ selected: boolean; value: string }>;
  focusField: string;
  hasCustomImage: boolean;
  imageChanged: boolean;
  imagePath: string;
  imagePreview: string;
  isDirty: boolean;
  isEditMode: boolean;
  loading: boolean;
  name: string;
  nameError: string;
  note: string;
  pageTitle: string;
  petId: string;
  selectedFlags: string[];
  species: "狗" | "猫";
  submitError: string;
  submitting: boolean;
};

type PetEditPageInstance = {
  choosePhoto: () => void;
  clearFocus: () => void;
  data: PetEditPageData;
  focusAge: () => void;
  focusBreed: () => void;
  loadPet: (petId: string) => Promise<void>;
  navigateBackOrHome: () => void;
  onAgeInput: (event: { detail: { value: string } }) => void;
  onBreedInput: (event: { detail: { value: string } }) => void;
  onLoad: (options: Record<string, string | undefined>) => void;
  onNameBlur: () => void;
  onNameInput: (event: { detail: { value: string } }) => void;
  onNavBack: () => void;
  onNoteInput: (event: { detail: { value: string } }) => void;
  onUnload: () => void;
  pickAge: (event: { currentTarget: { dataset: { value?: string } } }) => void;
  pickBreed: (event: {
    currentTarget: { dataset: { value?: string } };
  }) => void;
  retryLoad: () => void;
  selectSpecies: (event: {
    currentTarget: { dataset: { value?: string } };
  }) => void;
  setData: (patch: Partial<PetEditPageData>) => void;
  submit: () => Promise<void>;
  toggleFlag: (event: {
    currentTarget: { dataset: { value?: string } };
  }) => void;
};

type ShowModalOptions = {
  success?: (result: { confirm: boolean }) => void;
};

type WxRequestOptions = {
  data?: unknown;
  fail?: (error: { errMsg?: string }) => void;
  method?: string;
  success?: (response: { data?: unknown; statusCode: number }) => void;
  url: string;
};

type WxUploadOptions = {
  fail?: (error: { errMsg?: string }) => void;
  filePath: string;
  success?: (response: { data: string; statusCode: number }) => void;
  url: string;
};

const flushMicrotasks = async () => {
  for (let i = 0; i < 8; i += 1) {
    await Promise.resolve();
  }
};

const installHarness = <
  TData extends Record<string, unknown>,
  TPage extends {
    data: TData;
    setData: (patch: Partial<TData>) => void;
  },
>(options?: {
  chooseMedia?: ReturnType<typeof vi.fn<(opts: ChooseMediaOptions) => void>>;
  pageStackLength?: number;
  showModal?: ReturnType<typeof vi.fn<(opts: ShowModalOptions) => void>>;
  wxRequest?: ReturnType<typeof vi.fn<(opts: WxRequestOptions) => void>>;
  wxUploadFile?: ReturnType<typeof vi.fn<(opts: WxUploadOptions) => void>>;
}) => {
  const registered: { page: null | TPage } = { page: null };
  const disableAlertBeforeUnload = vi.fn();
  const enableAlertBeforeUnload = vi.fn();
  const navigateBack = vi.fn();
  const navigateTo = vi.fn();
  const reLaunch = vi.fn();
  const showToast = vi.fn();
  const showModal =
    options?.showModal ??
    vi.fn<(opts: ShowModalOptions) => void>((opts) => {
      opts.success?.({ confirm: true });
    });
  const chooseMedia =
    options?.chooseMedia ??
    vi.fn<(opts: ChooseMediaOptions) => void>((opts) => {
      opts.success?.({
        tempFiles: [{ tempFilePath: "wxfile://pet-new.jpg" }],
      });
    });
  const wxRequest =
    options?.wxRequest ?? vi.fn<(opts: WxRequestOptions) => void>();
  const wxUploadFile =
    options?.wxUploadFile ??
    vi.fn<(opts: WxUploadOptions) => void>((opts) => {
      opts.success?.({
        data: JSON.stringify({
          data: {
            path: "storage:uploaded_pet_1",
            url: "https://api.homepet.cn/api/storage/uploaded_pet_1",
          },
        }),
        statusCode: 200,
      });
    });

  const pageStack = Array.from(
    { length: options?.pageStackLength ?? 2 },
    () => ({
      route: "pages/owner/me/index",
    }),
  );

  Object.assign(globalThis, {
    getApp: () => ({
      clearSession: vi.fn(),
      ensureAuth: vi.fn().mockResolvedValue("token-1"),
      globalData: { apiBase: "https://site.homepet.cn" },
    }),
    getCurrentPages: () => pageStack,
    Page: (config: TPage) => {
      const data = structuredClone(config.data);
      const instance: TPage = Object.assign({}, config, {
        data,
        setData(patch: Partial<TData>) {
          Object.assign(data, patch);
        },
      });
      registered.page = instance;
    },
    wx: {
      chooseMedia,
      disableAlertBeforeUnload,
      enableAlertBeforeUnload,
      getStorageSync: () => "",
      navigateBack,
      navigateTo,
      reLaunch,
      request: wxRequest,
      setStorageSync: vi.fn(),
      showModal,
      showToast,
      uploadFile: wxUploadFile,
      vibrateShort: vi.fn(),
    },
  });

  return {
    chooseMedia,
    disableAlertBeforeUnload,
    enableAlertBeforeUnload,
    navigateBack,
    navigateTo,
    registered,
    reLaunch,
    showModal,
    showToast,
    wxRequest,
    wxUploadFile,
  };
};

const loadPetEditPage = async (
  options?: Parameters<
    typeof installHarness<PetEditPageData, PetEditPageInstance>
  >[0],
) => {
  vi.resetModules();
  const harness = installHarness<PetEditPageData, PetEditPageInstance>(options);
  await import("@miniprogram-legacy/pages/owner/pet-edit/index.js");

  if (!harness.registered.page) {
    throw new Error("owner/pet-edit Page() was not invoked");
  }

  return { ...harness, page: harness.registered.page };
};

describe("pet editing flow across owner/me, owner/publish, and owner/pet-edit", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "Page");
    Reflect.deleteProperty(globalThis, "getApp");
    Reflect.deleteProperty(globalThis, "getCurrentPages");
    Reflect.deleteProperty(globalThis, "wx");
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("navigates to pet-edit with encoded id from owner/me and owner/publish", async () => {
    vi.resetModules();
    const meHarness = installHarness<OwnerMePageData, OwnerMePageInstance>();
    await import("@miniprogram-legacy/pages/owner/me/index.js");
    const mePage = meHarness.registered.page;
    expect(mePage).not.toBeNull();

    mePage?.goEditPet({ currentTarget: { dataset: {} } });
    expect(meHarness.navigateTo).not.toHaveBeenCalled();

    mePage?.goEditPet({ currentTarget: { dataset: { id: "pet_abc" } } });
    expect(meHarness.navigateTo).toHaveBeenCalledWith({
      url: "/pages/owner/pet-edit/index?id=pet_abc",
    });

    vi.resetModules();
    const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
      if (opts.url.endsWith("/v1/meta")) {
        opts.success?.({
          data: {
            data: {
              communities: ["万柳书院"],
              days: [{ label: "明天", value: "2030-06-16" }],
              deadlines: [{ label: "1小时", minutes: 60 }],
              serviceTypes: ["喂食", "换水"],
              timeWindows: ["09:00-11:00"],
            },
          },
          statusCode: 200,
        });
        return;
      }

      if (opts.url.endsWith("/v1/owner/home")) {
        opts.success?.({
          data: {
            data: {
              address: null,
              pets: [
                {
                  flags: ["温顺粘人"],
                  id: "pet_1",
                  image: "/assets/pets/cat.jpg",
                  name: "糯米",
                  note: "爱喝流动水",
                  species: "猫",
                },
                {
                  flags: ["爱玩互动"],
                  id: "pet_2",
                  image: "/assets/pets/dog.jpg",
                  name: "豆豆",
                  note: "",
                  species: "狗",
                },
              ],
              profile: { verified: true },
            },
          },
          statusCode: 200,
        });
        return;
      }

      if (opts.url.includes("/v1/agreements/current")) {
        opts.success?.({ data: { data: { version: "v1" } }, statusCode: 200 });
        return;
      }

      opts.success?.({
        data: {
          data: { baseAmountFen: 6000, ownerFeeFen: 600, ownerPayFen: 6600 },
        },
        statusCode: 200,
      });
    });

    const publishHarness = installHarness<
      OwnerPublishPageData,
      OwnerPublishPageInstance
    >({ wxRequest });
    await import("@miniprogram-legacy/pages/owner/publish/index.js");
    const publishPage = publishHarness.registered.page;
    expect(publishPage).not.toBeNull();

    await publishPage?.onLoad({});
    expect(publishPage?.data.editablePet).toEqual({
      id: "pet_1",
      name: "糯米",
      summary: "糯米：爱喝流动水",
    });

    publishPage?.goEditPet({ currentTarget: { dataset: { id: "pet_1" } } });
    expect(publishHarness.navigateTo).toHaveBeenCalledWith({
      url: "/pages/owner/pet-edit/index?id=pet_1",
    });

    publishPage?.togglePet({ currentTarget: { dataset: { value: "pet_2" } } });
    expect(publishPage?.data.editablePet).toBeNull();
  });

  it("loads existing pet in edit mode, preserves custom flags & existing photo, and updates via POST /v1/pets/:id", async () => {
    vi.useFakeTimers();
    const submittedRequests: Array<{
      data: unknown;
      method?: string;
      url: string;
    }> = [];

    const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
      if (opts.url.endsWith("/v1/pets/pet_42") && opts.method !== "POST") {
        opts.success?.({
          data: {
            data: {
              age: "1–3 岁",
              breed: "英短",
              flags: ["温顺粘人", "怕吸尘器"],
              id: "pet_42",
              image: "https://api.homepet.cn/api/storage/existing_photo",
              name: "糯米",
              note: "每天早晚各一勺",
              species: "猫",
            },
          },
          statusCode: 200,
        });
        return;
      }

      if (opts.url.endsWith("/v1/pets/pet_42") && opts.method === "POST") {
        submittedRequests.push({
          data: opts.data,
          method: opts.method,
          url: opts.url,
        });
        opts.success?.({
          data: {
            data: {
              ...(opts.data as Record<string, unknown>),
              id: "pet_42",
              image: "https://api.homepet.cn/api/storage/existing_photo",
            },
          },
          statusCode: 200,
        });
      }
    });

    const {
      disableAlertBeforeUnload,
      enableAlertBeforeUnload,
      navigateBack,
      page,
      wxUploadFile,
    } = await loadPetEditPage({ wxRequest });

    page.onLoad({ id: "pet_42" });
    await flushMicrotasks();

    expect(page.data.isEditMode).toBe(true);
    expect(page.data.pageTitle).toBe("编辑毛孩子名片");
    expect(page.data.loading).toBe(false);
    expect(page.data.name).toBe("糯米");
    expect(page.data.imagePreview).toBe(
      "https://api.homepet.cn/api/storage/existing_photo",
    );
    expect(page.data.hasCustomImage).toBe(true);
    expect(page.data.selectedFlags).toEqual(["温顺粘人", "怕吸尘器"]);
    expect(page.data.isDirty).toBe(false);

    page.onNameInput({ detail: { value: "糯米团" } });
    page.onNoteInput({ detail: { value: "每天早晚各一勺，爱喝流动水" } });
    expect(page.data.isDirty).toBe(true);
    expect(enableAlertBeforeUnload).toHaveBeenCalledTimes(1);

    await page.submit();

    expect(wxUploadFile).not.toHaveBeenCalled();
    expect(submittedRequests).toHaveLength(1);
    expect(submittedRequests[0]?.data).toEqual({
      age: "1–3 岁",
      breed: "英短",
      flags: ["温顺粘人", "怕吸尘器"],
      name: "糯米团",
      note: "每天早晚各一勺，爱喝流动水",
      species: "猫",
    });
    expect(disableAlertBeforeUnload).toHaveBeenCalledTimes(1);
    expect(page.data.isDirty).toBe(false);

    vi.advanceTimersByTime(500);
    expect(navigateBack).toHaveBeenCalledTimes(1);
  });

  it("updates default preview image on species switch, caches photo upload across retry, and validates inline errors", async () => {
    let postAttempts = 0;
    const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
      if (opts.url.endsWith("/v1/pets/pet_default") && opts.method !== "POST") {
        opts.success?.({
          data: {
            data: {
              age: "",
              breed: "",
              flags: [],
              id: "pet_default",
              image: "/assets/pets/cat.jpg",
              name: "团子",
              note: "",
              species: "猫",
            },
          },
          statusCode: 200,
        });
        return;
      }

      if (opts.url.endsWith("/v1/pets/pet_default") && opts.method === "POST") {
        postAttempts += 1;

        if (postAttempts === 1) {
          opts.success?.({
            data: { error: { code: "INTERNAL_ERROR", message: "网络繁忙" } },
            statusCode: 500,
          });
          return;
        }

        opts.success?.({
          data: {
            data: {
              ...(opts.data as Record<string, unknown>),
              id: "pet_default",
              image: "https://api.homepet.cn/api/storage/uploaded_pet_1",
            },
          },
          statusCode: 200,
        });
      }
    });

    const { page, wxUploadFile } = await loadPetEditPage({ wxRequest });
    page.onLoad({ id: "pet_default" });
    await flushMicrotasks();

    expect(page.data.hasCustomImage).toBe(false);
    expect(page.data.imagePreview).toBe("/assets/pets/cat.jpg");

    page.selectSpecies({ currentTarget: { dataset: { value: "狗" } } });
    expect(page.data.species).toBe("狗");
    expect(page.data.imagePreview).toBe("/assets/pets/dog.jpg");

    page.onNameInput({ detail: { value: "   " } });
    page.onNameBlur();
    expect(page.data.nameError).toBe("先给毛孩子填个名字吧");

    await page.submit();
    expect(postAttempts).toBe(0);

    page.onNameInput({ detail: { value: "大黄" } });
    expect(page.data.nameError).toBe("");

    page.choosePhoto();
    expect(page.data.imageChanged).toBe(true);
    expect(page.data.imagePreview).toBe("wxfile://pet-new.jpg");

    await page.submit();
    expect(wxUploadFile).toHaveBeenCalledTimes(1);
    expect(page.data.submitError).toBe("网络繁忙");
    expect(page.data.submitting).toBe(false);

    await page.submit();
    expect(wxUploadFile).toHaveBeenCalledTimes(1);
    expect(postAttempts).toBe(2);
    expect(page.data.submitError).toBe("");
    page.onUnload();
  });

  it("handles load errors with retry and prompts confirmation before discarding unsaved edits", async () => {
    let loadAttempts = 0;
    const wxRequest = vi.fn<(opts: WxRequestOptions) => void>((opts) => {
      loadAttempts += 1;

      if (loadAttempts === 1) {
        opts.success?.({
          data: { error: { code: "INTERNAL_ERROR", message: "服务暂不可用" } },
          statusCode: 500,
        });
        return;
      }

      if (loadAttempts === 2) {
        opts.success?.({
          data: { error: { code: "NOT_FOUND", message: "宠物名片不存在" } },
          statusCode: 404,
        });
        return;
      }

      opts.success?.({
        data: {
          data: {
            age: "2岁",
            breed: "布偶",
            flags: [],
            id: "pet_retry",
            image: "/assets/pets/cat.jpg",
            name: "雪球",
            note: "",
            species: "猫",
          },
        },
        statusCode: 200,
      });
    });

    const showModal = vi.fn<(opts: ShowModalOptions) => void>((opts) => {
      opts.success?.({ confirm: false });
    });

    const { navigateBack, page } = await loadPetEditPage({
      showModal,
      wxRequest,
    });

    page.onLoad({ id: "pet_retry" });
    await flushMicrotasks();
    expect(page.data.error).toBe("服务暂不可用");
    expect(page.data.canRetryLoad).toBe(true);

    page.retryLoad();
    await flushMicrotasks();
    expect(page.data.error).toBe("宠物名片不存在");
    expect(page.data.canRetryLoad).toBe(false);

    await page.loadPet("pet_retry");
    expect(page.data.error).toBe("");
    expect(page.data.name).toBe("雪球");

    page.onNavBack();
    expect(showModal).not.toHaveBeenCalled();
    expect(navigateBack).toHaveBeenCalledTimes(1);

    page.onBreedInput({ detail: { value: "布偶猫" } });
    page.onNavBack();
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(navigateBack).toHaveBeenCalledTimes(1);

    showModal.mockImplementationOnce((opts) => {
      opts.success?.({ confirm: true });
    });
    page.onNavBack();
    expect(navigateBack).toHaveBeenCalledTimes(2);
  });
});
