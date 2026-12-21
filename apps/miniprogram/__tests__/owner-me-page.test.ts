import { afterEach, describe, expect, it, vi } from "vitest";

type MenuItemView = {
  desc: string;
  icon: string;
  iconTone: string;
  label: string;
  trailText?: string;
  trailTone?: string;
};

type OwnerMePageData = {
  addrCommunity: string;
  addrDetail: string;
  addrError: string;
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
  error: string;
  focusAddrDetail: boolean;
  identityBadgeText: string;
  identityBadgeTone: string;
  legalMenu: MenuItemView[];
  loading: boolean;
  pets: {
    cardFlags: string[];
    flags?: string[];
    id?: string;
    name?: string;
    singleFlags: string[];
  }[];
  profile: null | {
    completedOrders?: number;
    identityMasked?: string;
    identityStatus?: string;
    name?: string;
    phoneMask?: string;
    verified?: boolean;
  };
  profileInitial: string;
  profileSubtitle: string;
  refreshing: boolean;
  safetyMenu: MenuItemView[];
  savingAddress: boolean;
  showAddressSheet: boolean;
  skyline: {
    pagePaddingStyle: string;
    refresherStyle: "black" | "white";
    viewportClass: string;
  };
};

type OwnerMePageInstance = {
  clearAddrFocus: () => void;
  closeAddressSheet: () => void;
  data: OwnerMePageData;
  focusAddrDetail: () => void;
  goGuide: () => void;
  loadProfile: () => Promise<void>;
  onAddrInput: (event: {
    currentTarget: { dataset: { field?: string } };
    detail: { value: string };
  }) => void;
  onLoad: (options: Record<string, string | undefined>) => void;
  onMenu: (event: { currentTarget: { dataset: { label?: string } } }) => void;
  onRefresh: () => Promise<void>;
  onUnload: () => void;
  openAddressSheet: () => void;
  saveAddress: () => Promise<void>;
  setData: (patch: Partial<OwnerMePageData>) => void;
};

type WxRequestOptions = {
  data?: unknown;
  fail?: (error: { errMsg?: string }) => void;
  method?: string;
  success?: (response: { data?: unknown; statusCode: number }) => void;
  url: string;
};

const setupOwnerMe = async (homePayload: Record<string, unknown>) => {
  vi.resetModules();

  const navigateTo = vi.fn();
  const showToast = vi.fn();
  const vibrateShort = vi.fn();
  const wxRequest = vi.fn<(options: WxRequestOptions) => void>((options) => {
    if (options.url.endsWith("/v1/owner/home")) {
      options.success?.({
        data: { data: homePayload },
        statusCode: 200,
      });
      return;
    }

    options.success?.({ data: { data: {} }, statusCode: 200 });
  });

  const registered: { page: null | OwnerMePageInstance } = { page: null };

  Object.assign(globalThis, {
    getApp: () => ({
      clearSession: vi.fn(),
      ensureAuth: vi.fn().mockResolvedValue("token-1"),
      globalData: { apiBase: "https://site.homepet.cn" },
    }),
    Page: (config: OwnerMePageInstance) => {
      const data = structuredClone(config.data);
      registered.page = Object.assign({}, config, {
        data,
        setData(patch: Partial<OwnerMePageData>) {
          Object.assign(data, patch);
        },
      });
    },
    wx: {
      getStorageSync: () => "",
      navigateTo,
      request: wxRequest,
      setStorageSync: vi.fn(),
      showToast,
      vibrateShort,
    },
  });

  await import("@miniprogram-legacy/pages/owner/me/index.js");

  if (!registered.page) {
    throw new Error("owner/me Page() was not registered");
  }

  return { navigateTo, page: registered.page, showToast };
};

describe("owner/me redesigned profile, pets, grouped menus, and address validation", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "Page");
    Reflect.deleteProperty(globalThis, "getApp");
    Reflect.deleteProperty(globalThis, "wx");
    vi.restoreAllMocks();
  });

  it("derives profile subtitle, verified identity badges, and bounded pet tag slices", async () => {
    const { page } = await setupOwnerMe({
      address: {
        community: "万柳书院",
        detail: "3号楼 2单元 401",
        latitude: 39.9742,
        locationName: "万柳书院",
        longitude: 116.3164,
      },
      pets: [
        {
          flags: ["温顺粘人", "爱喝流动水", "怕吸尘器", "爱摸下巴"],
          id: "pet_1",
          name: "年糕",
          species: "猫",
        },
      ],
      profile: {
        completedOrders: 6,
        identityMasked: "林*然",
        identityStatus: "VERIFIED",
        name: "林安然",
        phoneMask: "138****6219",
        verified: true,
      },
    });

    await page.loadProfile();

    expect(page.data.profileInitial).toBe("林");
    expect(page.data.profileSubtitle).toBe("138****6219 · 6 次安心完单");
    expect(page.data.identityBadgeText).toBe("✓ 已实名");
    expect(page.data.identityBadgeTone).toBe("sage");
    expect(page.data.pets[0]?.cardFlags).toEqual(["温顺粘人", "爱喝流动水"]);
    expect(page.data.pets[0]?.singleFlags).toEqual([
      "温顺粘人",
      "爱喝流动水",
      "怕吸尘器",
    ]);
    expect(page.data.safetyMenu[0]).toMatchObject({
      desc: "18+ 核验 · 林*然",
      label: "实名认证",
      trailText: "已通过",
      trailTone: "sage",
    });
  });

  it("surfaces pending, rejected, and unverified identity states clearly", async () => {
    const pending = await setupOwnerMe({
      pets: [],
      profile: {
        identityStatus: "PENDING",
        name: "陈小北",
        verified: false,
      },
    });
    await pending.page.loadProfile();
    expect(pending.page.data.profileSubtitle).toBe("喂宠好友 · 0 次安心完单");
    expect(pending.page.data.identityBadgeText).toBe("实名审核中");
    expect(pending.page.data.identityBadgeTone).toBe("amber");
    expect(pending.page.data.safetyMenu[0]?.trailText).toBe("审核中");

    const rejected = await setupOwnerMe({
      pets: [],
      profile: {
        identityStatus: "REJECTED",
        name: "陈小北",
        verified: false,
      },
    });
    await rejected.page.loadProfile();
    expect(rejected.page.data.identityBadgeText).toBe("实名未通过");
    expect(rejected.page.data.identityBadgeTone).toBe("danger");
    expect(rejected.page.data.safetyMenu[0]?.trailText).toBe("重新提交");

    const unverified = await setupOwnerMe({
      pets: [],
      profile: {
        name: "陈小北",
        verified: false,
      },
    });
    await unverified.page.loadProfile();
    expect(unverified.page.data.identityBadgeText).toBe("未实名");
    expect(unverified.page.data.identityBadgeTone).toBe("warm");
    expect(unverified.page.data.safetyMenu[0]?.trailText).toBe("去认证");
  });

  it("sets and clears inline address validation errors and chains detail input focus", async () => {
    const { page, showToast } = await setupOwnerMe({
      address: null,
      pets: [],
      profile: { name: "林安然", verified: true },
    });

    await page.loadProfile();
    page.openAddressSheet();

    await page.saveAddress();
    expect(page.data.addrError).toBe("请先选一个地图定位点或使用当前定位");
    expect(showToast).toHaveBeenCalledWith({
      icon: "none",
      title: "请先选一个地图定位点或使用当前定位",
    });

    page.focusAddrDetail();
    expect(page.data.focusAddrDetail).toBe(true);
    page.clearAddrFocus();
    expect(page.data.focusAddrDetail).toBe(false);

    page.onAddrInput({
      currentTarget: { dataset: { field: "addrCommunity" } },
      detail: { value: "万柳书院" },
    });
    expect(page.data.addrError).toBe("");
    expect(page.data.addrCommunity).toBe("万柳书院");

    page.setData({ addrLatitude: 39.9742, addrLongitude: 116.3164 });
    await page.saveAddress();
    expect(page.data.addrError).toBe("请填写详细门牌号");

    page.closeAddressSheet();
    expect(page.data.addrError).toBe("");
    expect(page.data.showAddressSheet).toBe(false);
  });

  it("navigates to guide and legal agreements from Help & Support rows", async () => {
    const { navigateTo, page } = await setupOwnerMe({
      pets: [],
      profile: { name: "林安然", verified: true },
    });

    page.goGuide();
    expect(navigateTo).toHaveBeenCalledWith({
      url: "/pages/guide/index?role=owner",
    });

    page.onMenu({ currentTarget: { dataset: { label: "用户协议" } } });
    expect(navigateTo).toHaveBeenCalledWith({
      url: "/pages/user-agreement/index?role=owner",
    });

    page.onMenu({
      currentTarget: { dataset: { label: "服务协议与退款规则" } },
    });
    expect(navigateTo).toHaveBeenCalledWith({
      url: "/pages/agreement/index?role=owner",
    });
  });

  it("binds skyline shell on load, refreshes via scroll-view refresher, and cleans up on unload", async () => {
    const { page } = await setupOwnerMe({
      pets: [],
      profile: { name: "林安然", verified: true },
    });

    page.onLoad({});
    expect(page.data.skyline.pagePaddingStyle).toContain("padding-left:");
    expect(page.data.skyline.refresherStyle).toBe("black");

    expect(page.data.refreshing).toBe(false);
    await page.onRefresh();
    expect(page.data.refreshing).toBe(false);
    expect(page.data.profile?.name).toBe("林安然");

    page.onUnload();
  });
});
