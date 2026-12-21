import { afterEach, describe, expect, it, vi } from "vitest";

type ChooseLocationOptions = {
  fail?: (error: { errMsg?: string }) => void;
  success?: (result: {
    address: string;
    latitude: number;
    longitude: number;
    name: string;
  }) => void;
};

type OwnerMePageData = {
  addrCommunity: string;
  addrDetail: string;
  address: null | {
    community?: string;
    detail?: string;
    latitude?: number;
    locationName?: string;
    longitude?: number;
  };
  addrLatitude: number;
  addrLocationName: string;
  addrLongitude: number;
  showAddressSheet: boolean;
};

type OwnerMePageInstance = {
  chooseMapLocation: () => void;
  closeAddressSheet: () => void;
  data: OwnerMePageData;
  loadProfile: () => Promise<void>;
  onLoad: (options: Record<string, string | undefined>) => void;
  onShow: () => void;
  openAddressSheet: () => void;
  saveAddress: () => Promise<void>;
  setData: (patch: Partial<OwnerMePageData>) => void;
};

type OwnerPublishPageData = {
  addressDetail: string;
  community: string;
  communityOptions: { selected: boolean; value: string }[];
  latitude: number;
  locationName: string;
  longitude: number;
  showAddressSheet: boolean;
};

type OwnerPublishPageInstance = {
  chooseServiceLocation: () => void;
  data: OwnerPublishPageData;
  onAddressInput: (event: { detail: { value: string } }) => void;
  onLoad: (options: Record<string, string | undefined>) => Promise<void>;
  onShow: () => void;
  openAddressSheet: () => void;
  refreshPets: () => Promise<void>;
  setData: (patch: Partial<OwnerPublishPageData>) => void;
};

type WxRequestOptions = {
  data?: unknown;
  fail?: (error: { errMsg?: string }) => void;
  method?: string;
  success?: (response: { data?: unknown; statusCode: number }) => void;
  url: string;
};

const flushMicrotasks = async () => {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
  }
};

const installPageHarness = <
  TData extends Record<string, unknown>,
  TPage extends {
    data: TData;
    setData: (patch: Partial<TData>) => void;
  },
>({
  chooseLocation = vi.fn<(options: ChooseLocationOptions) => void>(),
  wxRequest = vi.fn<(options: WxRequestOptions) => void>(),
}: {
  chooseLocation?: ReturnType<
    typeof vi.fn<(options: ChooseLocationOptions) => void>
  >;
  wxRequest?: ReturnType<typeof vi.fn<(options: WxRequestOptions) => void>>;
}) => {
  const registered: { page: null | TPage } = { page: null };
  const showToast = vi.fn();

  Object.assign(globalThis, {
    getApp: () => ({
      clearSession: vi.fn(),
      ensureAuth: vi.fn().mockResolvedValue("token-1"),
      globalData: { apiBase: "https://site.homepet.cn" },
    }),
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
      chooseLocation,
      getStorageSync: () => "",
      request: wxRequest,
      setStorageSync: vi.fn(),
      showToast,
      vibrateShort: vi.fn(),
    },
  });

  return { chooseLocation, registered, showToast, wxRequest };
};

const savedHomePayload = {
  address: {
    community: "百度科技园",
    detail: "k2",
    latitude: 39.9742,
    locationName: "中国人民大学附属中学",
    longitude: 116.3164,
  },
  pets: [
    {
      id: "pet-1",
      name: "KATO",
      species: "狗",
    },
  ],
  profile: {
    completedOrders: 0,
    identityStatus: "VERIFIED",
    name: "KATO",
    verified: true,
  },
};

const loadOwnerMePage = async (options?: {
  chooseLocation?: ReturnType<
    typeof vi.fn<(options: ChooseLocationOptions) => void>
  >;
  wxRequest?: ReturnType<typeof vi.fn<(options: WxRequestOptions) => void>>;
}) => {
  vi.resetModules();
  const harness = installPageHarness<OwnerMePageData, OwnerMePageInstance>(
    options ?? {},
  );
  await import("@miniprogram-legacy/pages/owner/me/index.js");

  if (!harness.registered.page) {
    throw new Error("owner/me Page() was not invoked");
  }

  return { ...harness, page: harness.registered.page };
};

const loadOwnerPublishPage = async (options?: {
  chooseLocation?: ReturnType<
    typeof vi.fn<(options: ChooseLocationOptions) => void>
  >;
  wxRequest?: ReturnType<typeof vi.fn<(options: WxRequestOptions) => void>>;
}) => {
  vi.resetModules();
  const harness = installPageHarness<
    OwnerPublishPageData,
    OwnerPublishPageInstance
  >(options ?? {});
  await import("@miniprogram-legacy/pages/owner/publish/index.js");

  if (!harness.registered.page) {
    throw new Error("owner/publish Page() was not invoked");
  }

  return { ...harness, page: harness.registered.page };
};

describe("owner address re-selection", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "Page");
    Reflect.deleteProperty(globalThis, "getApp");
    Reflect.deleteProperty(globalThis, "wx");
    vi.restoreAllMocks();
  });

  it("preserves re-selected map location when onShow triggers loadProfile after wx.chooseLocation", async () => {
    const pendingHomeResolvers: (() => void)[] = [];
    const savedPosts: unknown[] = [];

    const wxRequest = vi.fn<(options: WxRequestOptions) => void>((options) => {
      if (options.url.endsWith("/v1/owner/home")) {
        pendingHomeResolvers.push(() => {
          options.success?.({
            data: { data: savedHomePayload },
            statusCode: 200,
          });
        });
        return;
      }

      if (options.url.endsWith("/v1/owner/address")) {
        savedPosts.push(options.data);
        options.success?.({
          data: { data: options.data },
          statusCode: 200,
        });
        return;
      }

      options.success?.({ data: { data: [] }, statusCode: 200 });
    });

    const chooseLocation = vi.fn<(options: ChooseLocationOptions) => void>(
      (options) => {
        options.success?.({
          address: "北京市海淀区静园一路静园5号楼北侧",
          latitude: 39.9701,
          longitude: 116.3132,
          name: "明德书店(中国人民大学店)",
        });
      },
    );

    const { page } = await loadOwnerMePage({ chooseLocation, wxRequest });

    page.onShow();
    await flushMicrotasks();
    pendingHomeResolvers.shift()?.();
    await flushMicrotasks();

    expect(page.data.addrLocationName).toBe("中国人民大学附属中学");
    expect(page.data.addrCommunity).toBe("百度科技园");
    expect(page.data.addrDetail).toBe("k2");

    page.openAddressSheet();
    expect(page.data.showAddressSheet).toBe(true);

    page.chooseMapLocation();
    page.onShow();
    await flushMicrotasks();
    pendingHomeResolvers.shift()?.();
    await flushMicrotasks();

    expect(page.data.showAddressSheet).toBe(true);
    expect(page.data.addrLocationName).toBe("明德书店(中国人民大学店)");
    expect(page.data.addrCommunity).toBe("明德书店(中国人民大学店)");
    expect(page.data.addrLatitude).toBe(39.9701);
    expect(page.data.addrLongitude).toBe(116.3132);
    expect(page.data.addrDetail).toBe("k2");

    await page.saveAddress();
    expect(savedPosts).toEqual([
      {
        community: "明德书店(中国人民大学店)",
        detail: "k2",
        latitude: 39.9701,
        locationName: "明德书店(中国人民大学店)",
        longitude: 116.3132,
      },
    ]);
    expect(page.data.showAddressSheet).toBe(false);
    expect(page.data.address?.locationName).toBe("明德书店(中国人民大学店)");
  });

  it("resets unsaved draft changes when reopening the address sheet", async () => {
    const wxRequest = vi.fn<(options: WxRequestOptions) => void>((options) => {
      if (options.url.endsWith("/v1/owner/home")) {
        options.success?.({
          data: { data: savedHomePayload },
          statusCode: 200,
        });
        return;
      }

      options.success?.({ data: { data: [] }, statusCode: 200 });
    });
    const chooseLocation = vi.fn<(options: ChooseLocationOptions) => void>(
      (options) => {
        options.success?.({
          address: "北京市海淀区中关村大街19号",
          latitude: 39.9775,
          longitude: 116.3178,
          name: "新中关购物中心",
        });
      },
    );

    const { page } = await loadOwnerMePage({ chooseLocation, wxRequest });
    await page.loadProfile();

    page.openAddressSheet();
    page.chooseMapLocation();
    expect(page.data.addrLocationName).toBe("新中关购物中心");

    page.closeAddressSheet();
    page.openAddressSheet();
    expect(page.data.addrLocationName).toBe("中国人民大学附属中学");
    expect(page.data.addrCommunity).toBe("百度科技园");
    expect(page.data.addrDetail).toBe("k2");
  });

  it("hydrates draft on openAddress=1 deep link and still preserves subsequent map re-selection", async () => {
    const wxRequest = vi.fn<(options: WxRequestOptions) => void>((options) => {
      if (options.url.endsWith("/v1/owner/home")) {
        options.success?.({
          data: { data: savedHomePayload },
          statusCode: 200,
        });
        return;
      }

      options.success?.({ data: { data: [] }, statusCode: 200 });
    });
    const chooseLocation = vi.fn<(options: ChooseLocationOptions) => void>(
      (options) => {
        options.success?.({
          address: "",
          latitude: 39.98,
          longitude: 116.32,
          name: "",
        });
      },
    );

    const { page } = await loadOwnerMePage({ chooseLocation, wxRequest });
    page.onLoad({ openAddress: "1" });
    await page.loadProfile();

    expect(page.data.showAddressSheet).toBe(true);
    expect(page.data.addrLocationName).toBe("中国人民大学附属中学");

    page.chooseMapLocation();
    await page.loadProfile();

    expect(page.data.addrLocationName).toBe("已选位置");
    expect(page.data.addrCommunity).toBe("百度科技园");
    expect(page.data.addrLatitude).toBe(39.98);
    expect(page.data.addrLongitude).toBe(116.32);
  });

  it("updates community and preserves open sheet edits on owner publish page", async () => {
    const wxRequest = vi.fn<(options: WxRequestOptions) => void>((options) => {
      if (options.url.endsWith("/v1/meta")) {
        options.success?.({
          data: {
            data: {
              communities: ["万柳书院", "新中关购物中心"],
              days: [{ label: "明天", value: "2030-06-16" }],
              deadlines: [{ label: "1小时", minutes: 60 }],
              serviceTypes: ["添粮换水", "铲屎清洁", "拍照反馈"],
              timeWindows: ["09:00-11:00"],
            },
          },
          statusCode: 200,
        });
        return;
      }

      if (options.url.endsWith("/v1/owner/home")) {
        options.success?.({
          data: { data: savedHomePayload },
          statusCode: 200,
        });
        return;
      }

      if (options.url.includes("/v1/agreements/current")) {
        options.success?.({
          data: { data: { version: "v1" } },
          statusCode: 200,
        });
        return;
      }

      options.success?.({
        data: {
          data: {
            baseAmountFen: 6000,
            ownerFeeFen: 600,
            ownerPayFen: 6600,
          },
        },
        statusCode: 200,
      });
    });

    const chooseLocation = vi.fn<(options: ChooseLocationOptions) => void>(
      (options) => {
        options.success?.({
          address: "北京市海淀区中关村大街19号",
          latitude: 39.9775,
          longitude: 116.3178,
          name: "新中关购物中心",
        });
      },
    );

    const { page } = await loadOwnerPublishPage({ chooseLocation, wxRequest });
    await page.onLoad({});

    expect(page.data.locationName).toBe("中国人民大学附属中学");
    expect(page.data.community).toBe("百度科技园");

    page.openAddressSheet();
    page.onAddressInput({ detail: { value: "" } });
    page.chooseServiceLocation();
    await page.refreshPets();

    expect(page.data.locationName).toBe("新中关购物中心");
    expect(page.data.community).toBe("新中关购物中心");
    expect(page.data.communityOptions).toEqual([
      { selected: false, value: "万柳书院" },
      { selected: true, value: "新中关购物中心" },
    ]);
    expect(page.data.latitude).toBe(39.9775);
    expect(page.data.longitude).toBe(116.3178);
  });
});
