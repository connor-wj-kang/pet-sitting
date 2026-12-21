import type { AuthProfile } from "@miniprogram/utils/api";

import {
  buildRoleSwitchBlockedContent,
  buildRoleSwitchConfirmContent,
  formatShanghaiDate,
  getRoleSwitchCooldownDate,
  normalizeOnboardingRole,
  OWNER_HOME_URL,
  resolveBoundLandingUrl,
  resolveRoleLandingUrl,
  SITTER_WORKBENCH_URL,
  WELCOME_PAGE_URL,
} from "@miniprogram-legacy/utils/onboarding";
import { afterEach, describe, expect, it, vi } from "vitest";

type WelcomePageData = {
  agreed: boolean;
  checking: boolean;
  error: string;
  existingSitter: boolean;
  pendingRole: "" | "OWNER" | "SITTER";
  selectedRole: "" | "OWNER" | "SITTER";
  skyline: {
    viewportClass: string;
  };
  submitting: boolean;
  submittingRole: "" | "OWNER" | "SITTER";
};

type WelcomePageInstance = {
  bootstrap: () => Promise<void>;
  closeConsentSheet: () => void;
  confirmConsentAndEnter: () => Promise<void>;
  data: WelcomePageData;
  onConfirmEnter: () => void;
  onLoad: () => void;
  onSelectRole: (event: {
    currentTarget: { dataset: { role?: string } };
  }) => void;
  onUnload: () => void;
  openPrivacyGuidelines: () => void;
  openUserAgreement: () => void;
  retry: () => void;
  setData: (patch: Partial<WelcomePageData>) => void;
  toggleAgreed: () => void;
};

type WxRequestOptions = {
  data?: unknown;
  fail?: (error: { errMsg?: string }) => void;
  method?: string;
  success?: (response: { data?: unknown; statusCode: number }) => void;
  url: string;
};

const flushMicrotasks = async (): Promise<void> => {
  for (let index = 0; index < 10; index += 1) {
    await Promise.resolve();
  }
};

const setupWelcomePage = async ({
  authMeProfile = {
    isSitter: false,
    onboardingCompleted: false,
    primaryRole: "OWNER",
  },
  cachedProfile = null,
  completeResponse,
  ensureAuthProfile = null,
}: {
  authMeProfile?: AuthProfile;
  cachedProfile?: AuthProfile | null;
  completeResponse?: (body: unknown) => {
    data: unknown;
    statusCode: number;
  };
  ensureAuthProfile?: AuthProfile | null;
} = {}) => {
  vi.resetModules();

  const navigateTo = vi.fn();
  const openPrivacyContract = vi.fn();
  const reLaunch = vi.fn();
  const showToast = vi.fn();
  const vibrateShort = vi.fn();

  const appGlobalData: {
    apiBase: string;
    ownerOverride: boolean;
    profile: AuthProfile | null;
  } = {
    apiBase: "https://site.homepet.cn",
    ownerOverride: false,
    profile: cachedProfile,
  };

  const setProfile = vi.fn((next: AuthProfile) => {
    appGlobalData.profile = next;
  });

  const ensureAuth = vi.fn(async () => {
    if (ensureAuthProfile !== null) {
      appGlobalData.profile = ensureAuthProfile;
    }

    return "token-welcome-1";
  });

  const wxRequest = vi.fn<(options: WxRequestOptions) => void>((options) => {
    if (options.url.endsWith("/v1/auth/me")) {
      options.success?.({
        data: { data: authMeProfile },
        statusCode: 200,
      });
      return;
    }

    if (options.url.endsWith("/v1/onboarding/complete")) {
      if (completeResponse) {
        options.success?.(completeResponse(options.data));
        return;
      }

      const payload =
        typeof options.data === "object" && options.data !== null
          ? (options.data as { role?: string })
          : {};
      const role = payload.role === "SITTER" ? "SITTER" : "OWNER";
      options.success?.({
        data: {
          data: {
            isSitter: role === "SITTER",
            nextRoleSwitchAt: null,
            onboardingCompleted: true,
            onboardingCompletedAt: 1_900_000_000_000,
            primaryRole: role,
            roleSwitchedAt: null,
            userAgreementVersion: "2026-12-19",
          },
        },
        statusCode: 200,
      });
      return;
    }

    options.success?.({ data: { data: {} }, statusCode: 200 });
  });

  const registered: { page: null | WelcomePageInstance } = { page: null };

  Object.assign(globalThis, {
    getApp: () => ({
      clearSession: vi.fn(),
      ensureAuth,
      globalData: appGlobalData,
      setProfile,
    }),
    Page: (config: WelcomePageInstance) => {
      const data = structuredClone(config.data);
      registered.page = Object.assign({}, config, {
        data,
        setData(patch: Partial<WelcomePageData>) {
          Object.assign(data, patch);
        },
      });
    },
    wx: {
      getAppBaseInfo: () => ({ theme: "light" }),
      getSkylineInfoSync: () => ({ isSupported: true }),
      getWindowInfo: () => ({
        safeArea: { bottom: 810, left: 0, right: 390, top: 47 },
        screenHeight: 844,
        screenWidth: 390,
        statusBarHeight: 47,
        windowHeight: 844,
        windowWidth: 390,
      }),
      navigateTo,
      openPrivacyContract,
      reLaunch,
      request: wxRequest,
      showToast,
      vibrateShort,
    },
  });

  await import("@miniprogram-legacy/pages/welcome/index.js");

  if (!registered.page) {
    throw new Error("Welcome page was not registered");
  }

  return {
    appGlobalData,
    ensureAuth,
    navigateTo,
    openPrivacyContract,
    page: registered.page,
    reLaunch,
    setProfile,
    showToast,
    wxRequest,
  };
};

describe("miniprogram/utils/onboarding", () => {
  it("normalizes onboarding roles, landing urls, and 1-year switch cooldown messaging", () => {
    expect(WELCOME_PAGE_URL).toBe("/pages/welcome/index");
    expect(normalizeOnboardingRole("owner")).toBe("OWNER");
    expect(normalizeOnboardingRole(" SITTER ")).toBe("SITTER");
    expect(normalizeOnboardingRole("admin")).toBeNull();
    expect(normalizeOnboardingRole(123)).toBeNull();

    expect(resolveRoleLandingUrl("OWNER")).toBe(OWNER_HOME_URL);
    expect(resolveRoleLandingUrl("SITTER")).toBe(SITTER_WORKBENCH_URL);

    expect(resolveBoundLandingUrl(null)).toBeNull();
    expect(
      resolveBoundLandingUrl({
        onboardingCompleted: false,
        primaryRole: "OWNER",
      }),
    ).toBeNull();
    expect(
      resolveBoundLandingUrl({
        onboardingCompleted: true,
        primaryRole: "OWNER",
      }),
    ).toBe(OWNER_HOME_URL);
    expect(
      resolveBoundLandingUrl({
        onboardingCompleted: true,
        primaryRole: "SITTER",
      }),
    ).toBe(SITTER_WORKBENCH_URL);

    const switchedMs = Date.UTC(2026, 11, 20, 10, 0, 0);
    const nextMs = Date.UTC(2027, 11, 20, 10, 0, 0);
    expect(formatShanghaiDate(null)).toBe("");
    expect(formatShanghaiDate(Number.NaN)).toBe("");
    expect(formatShanghaiDate(switchedMs)).toBe("2026-12-20");
    expect(
      getRoleSwitchCooldownDate(
        { nextRoleSwitchAt: nextMs, roleSwitchedAt: switchedMs },
        switchedMs + 1000,
      ),
    ).toBe("2027-12-20");
    expect(
      getRoleSwitchCooldownDate(
        { nextRoleSwitchAt: nextMs, roleSwitchedAt: switchedMs },
        nextMs + 1000,
      ),
    ).toBeNull();

    expect(buildRoleSwitchConfirmContent("SITTER")).toContain("1 年");
    expect(buildRoleSwitchConfirmContent("OWNER")).toContain("宠物主端");
    expect(
      buildRoleSwitchBlockedContent(
        { roleSwitchedAt: switchedMs },
        "2027-12-20",
      ),
    ).toContain("2026-12-20");
    expect(buildRoleSwitchBlockedContent(null, "2027-12-20")).toContain(
      "2027-12-20",
    );
  });
});

describe("pages/welcome/index", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "getApp");
    Reflect.deleteProperty(globalThis, "Page");
    Reflect.deleteProperty(globalThis, "wx");
    vi.restoreAllMocks();
  });

  it("redirects cached bound owners directly to owner home on second open without showing picker", async () => {
    const { appGlobalData, ensureAuth, page, reLaunch, wxRequest } =
      await setupWelcomePage({
        cachedProfile: {
          onboardingCompleted: true,
          primaryRole: "OWNER",
        },
      });

    page.onLoad();

    expect(reLaunch).toHaveBeenCalledWith({ url: OWNER_HOME_URL });
    expect(appGlobalData.ownerOverride).toBe(true);
    expect(ensureAuth).not.toHaveBeenCalled();
    expect(wxRequest).not.toHaveBeenCalled();
  });

  it("redirects cached bound sitters directly to sitter workbench on second open", async () => {
    const { appGlobalData, ensureAuth, page, reLaunch } =
      await setupWelcomePage({
        cachedProfile: {
          isSitter: true,
          onboardingCompleted: true,
          primaryRole: "SITTER",
        },
      });

    page.onLoad();

    expect(reLaunch).toHaveBeenCalledWith({ url: SITTER_WORKBENCH_URL });
    expect(appGlobalData.ownerOverride).toBe(false);
    expect(ensureAuth).not.toHaveBeenCalled();
  });

  it("checks /v1/auth/me when cache is empty and redirects bound users directly without revealing picker", async () => {
    const { page, reLaunch, setProfile } = await setupWelcomePage({
      authMeProfile: {
        isSitter: true,
        onboardingCompleted: true,
        primaryRole: "SITTER",
      },
      cachedProfile: null,
    });

    page.onLoad();
    await flushMicrotasks();

    expect(setProfile).toHaveBeenCalledTimes(1);
    expect(reLaunch).toHaveBeenCalledWith({ url: SITTER_WORKBENCH_URL });
    expect(page.data.checking).toBe(true);
  });

  it("allows changing selected role freely before confirming and opens consent sheet if unchecked", async () => {
    const {
      appGlobalData,
      navigateTo,
      openPrivacyContract,
      page,
      reLaunch,
      showToast,
      wxRequest,
    } = await setupWelcomePage({
      authMeProfile: {
        isSitter: false,
        onboardingCompleted: false,
        primaryRole: "OWNER",
      },
    });

    page.onLoad();
    await flushMicrotasks();

    expect(page.data.checking).toBe(false);
    expect(reLaunch).not.toHaveBeenCalled();

    page.onConfirmEnter();
    expect(showToast).toHaveBeenCalledTimes(1);

    page.onSelectRole({ currentTarget: { dataset: { role: "SITTER" } } });
    expect(page.data.selectedRole).toBe("SITTER");
    page.onSelectRole({ currentTarget: { dataset: { role: "OWNER" } } });
    expect(page.data.selectedRole).toBe("OWNER");
    expect(wxRequest).toHaveBeenCalledTimes(1);

    page.onConfirmEnter();
    expect(page.data.pendingRole).toBe("OWNER");
    expect(wxRequest).toHaveBeenCalledTimes(1);

    page.openUserAgreement();
    expect(navigateTo).toHaveBeenCalledWith({
      url: "/pages/user-agreement/index?role=owner",
    });

    page.openPrivacyGuidelines();
    expect(openPrivacyContract).toHaveBeenCalledTimes(1);

    await page.confirmConsentAndEnter();

    expect(page.data.agreed).toBe(true);
    expect(wxRequest).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: { agreed: true, role: "OWNER" },
        method: "POST",
        url: "https://site.homepet.cn/v1/onboarding/complete",
      }),
    );
    expect(appGlobalData.profile?.onboardingCompleted).toBe(true);
    expect(reLaunch).toHaveBeenCalledWith({ url: OWNER_HOME_URL });
  });

  it("binds sitter role when selected and agreement is checked before confirming", async () => {
    const { appGlobalData, page, reLaunch, wxRequest } = await setupWelcomePage(
      {
        authMeProfile: {
          isSitter: false,
          onboardingCompleted: false,
          primaryRole: "OWNER",
        },
      },
    );

    page.onLoad();
    await flushMicrotasks();

    page.toggleAgreed();
    expect(page.data.agreed).toBe(true);

    page.onSelectRole({ currentTarget: { dataset: { role: "SITTER" } } });
    expect(page.data.selectedRole).toBe("SITTER");
    expect(wxRequest).toHaveBeenCalledTimes(1);

    page.onConfirmEnter();
    await flushMicrotasks();

    expect(page.data.pendingRole).toBe("");
    expect(wxRequest).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: { agreed: true, role: "SITTER" },
        method: "POST",
        url: "https://site.homepet.cn/v1/onboarding/complete",
      }),
    );
    expect(appGlobalData.profile?.primaryRole).toBe("SITTER");
    expect(appGlobalData.profile?.isSitter).toBe(true);
    expect(reLaunch).toHaveBeenCalledWith({ url: SITTER_WORKBENCH_URL });
    page.onUnload();
  });
});
