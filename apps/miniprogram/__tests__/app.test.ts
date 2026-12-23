import { afterEach, describe, expect, it, vi } from "vitest";

type AppInstance = {
  authPromise?: null | Promise<string>;
  clearSession: () => void;
  ensureAuth: (force?: boolean) => Promise<string>;
  globalData: {
    apiBase: string;
    authError: string;
    authReady: null | Promise<string>;
    profile: null | Record<string, unknown>;
    theme: "dark" | "light";
    token: string;
    viewport: {
      sizeClass: "compact" | "expanded" | "medium";
      windowHeight: number;
      windowWidth: number;
    };
  };
  login: () => Promise<string>;
  logout: () => Promise<void>;
  onLaunch: () => void;
  onThemeChange: (result: { theme: "dark" | "light" }) => void;
  setProfile: (profile: Record<string, unknown>) => void;
  setSession: (session: {
    profile?: null | Record<string, unknown>;
    token: string;
  }) => void;
};

type WxLoginOptions = {
  fail?: () => void;
  success?: (res: { code?: string }) => void;
};

type WxRequestOptions = {
  complete?: () => void;
  data?: unknown;
  fail?: (err: { errMsg?: string }) => void;
  header?: Record<string, string>;
  method?: string;
  success?: (res: { data?: unknown; statusCode: number }) => void;
  url: string;
};

const loadAppModule = async ({
  envVersion = "release",
  getAccountInfoSync,
  loginFail = false,
  onWindowResize,
  platform = "ios",
  setNavigationBarColor,
  storage = {},
  theme = "light",
  wxRequest = vi.fn<(options: WxRequestOptions) => void>(),
}: {
  envVersion?: string;
  getAccountInfoSync?: () => unknown;
  loginFail?: boolean;
  onWindowResize?: (
    cb: (res: { size: { windowHeight: number; windowWidth: number } }) => void,
  ) => void;
  platform?: string;
  setNavigationBarColor?: (options: Record<string, unknown>) => void;
  storage?: Record<string, unknown>;
  theme?: "dark" | "light";
  wxRequest?: ReturnType<typeof vi.fn<(options: WxRequestOptions) => void>>;
} = {}) => {
  vi.resetModules();
  const store = new Map<string, unknown>(Object.entries(storage));
  const registered: { app: AppInstance | null } = { app: null };

  Object.assign(globalThis, {
    App: (config: AppInstance) => {
      registered.app = config;
    },
    getApp: () => registered.app,
    wx: {
      getAccountInfoSync:
        getAccountInfoSync ?? (() => ({ miniProgram: { envVersion } })),
      getAppBaseInfo: () => ({ theme }),
      getDeviceInfo: () => ({ platform }),
      getStorageSync: (key: string) => store.get(key) ?? "",
      login: (options: WxLoginOptions) => {
        if (loginFail) {
          options.fail?.();
          return;
        }

        options.success?.({ code: "wx-code-123" });
      },
      onWindowResize,
      removeStorageSync: (key: string) => {
        store.delete(key);
      },
      request: wxRequest,
      setNavigationBarColor,
      setStorageSync: (key: string, value: unknown) => {
        store.set(key, value);
      },
    },
  });

  await import("@miniprogram/app.js");

  if (!registered.app) {
    throw new Error("App() was not invoked");
  }

  return { app: registered.app, store, wxRequest };
};

describe("miniprogram app.ts", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "App");
    Reflect.deleteProperty(globalThis, "getApp");
    Reflect.deleteProperty(globalThis, "wx");
    vi.restoreAllMocks();
  });

  it("selects Convex HTTP site URLs for devtools, production, and apiBase override", async () => {
    const dev = await loadAppModule({
      envVersion: "develop",
      platform: "devtools",
    });
    expect(dev.app.globalData.apiBase).toBe("http://127.0.0.1:3211");

    const prod = await loadAppModule({
      envVersion: "release",
      platform: "ios",
    });
    expect(prod.app.globalData.apiBase).toBe("https://site.homepet.cn");

    const custom = await loadAppModule({
      storage: { apiBase: "https://staging.homepet.cn" },
    });
    expect(custom.app.globalData.apiBase).toBe("https://staging.homepet.cn");
  });

  it("logs in with nested or flat session payloads, deduplicates auth, and logs out", async () => {
    const wxRequest = vi.fn<(options: WxRequestOptions) => void>((options) => {
      if (options.url.endsWith("/v1/auth/wechat/login")) {
        options.success?.({
          data: {
            data: {
              profile: { id: "u1", name: "小橘" },
              token: "tok-1",
            },
          },
          statusCode: 200,
        });
        return;
      }

      if (options.url.endsWith("/v1/notifications/subscribe/templates")) {
        options.success?.({
          data: { data: { templates: {} } },
          statusCode: 200,
        });
        return;
      }

      options.complete?.();
    });

    const { app, store } = await loadAppModule({ wxRequest });
    app.onLaunch();
    const token = await app.globalData.authReady;

    expect(token).toBe("tok-1");
    expect(store.get("zoo.authToken")).toBe("tok-1");
    expect(store.get("zoo.authProfile")).toEqual({ id: "u1", name: "小橘" });
    expect(wxRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "POST",
        url: "https://site.homepet.cn/v1/auth/wechat/login",
      }),
    );

    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(wxRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "GET",
        url: "https://site.homepet.cn/v1/notifications/subscribe/templates",
      }),
    );

    await app.logout();
    expect(app.globalData.token).toBe("");
    expect(store.has("zoo.authToken")).toBe(false);
    expect(store.has("zoo.authProfile")).toBe(false);
    expect(wxRequest).toHaveBeenLastCalledWith(
      expect.objectContaining({
        header: {
          Authorization: "Bearer tok-1",
          "content-type": "application/json",
        },
        method: "POST",
        url: "https://site.homepet.cn/v1/auth/logout",
      }),
    );
  });

  it("handles flat login error payloads cleanly", async () => {
    const wxRequest = vi.fn<(options: WxRequestOptions) => void>((options) => {
      options.success?.({
        data: { code: "WECHAT_LOGIN_FAILED", message: "微信登录失败" },
        statusCode: 401,
      });
    });

    const { app } = await loadAppModule({ wxRequest });

    await expect(app.login()).rejects.toMatchObject({
      code: "WECHAT_LOGIN_FAILED",
      message: "微信登录失败",
      statusCode: 401,
    });
  });

  it("handles cached tokens, concurrent ensureAuth deduplication, setProfile, and empty logout", async () => {
    let resolveLogin: (() => void) | undefined;
    const wxRequest = vi.fn<(options: WxRequestOptions) => void>((options) => {
      resolveLogin = () => {
        options.success?.({
          data: { token: "flat-tok" },
          statusCode: 200,
        });
      };
    });

    const { app, store } = await loadAppModule({ wxRequest });
    await app.logout();
    expect(wxRequest).not.toHaveBeenCalled();

    const first = app.ensureAuth();
    const second = app.ensureAuth();
    expect(first).toBe(second);

    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
    resolveLogin?.();
    await expect(first).resolves.toBe("flat-tok");
    expect(wxRequest).toHaveBeenCalledTimes(1);

    await expect(app.ensureAuth()).resolves.toBe("flat-tok");
    expect(wxRequest).toHaveBeenCalledTimes(1);

    app.setProfile({ id: "u2", name: "团子" });
    expect(app.globalData.profile).toEqual({ id: "u2", name: "团子" });
    expect(store.get("zoo.authProfile")).toEqual({ id: "u2", name: "团子" });
  });

  it("recovers from wx.getAccountInfoSync throws, wx.login failures, malformed responses, and network errors", async () => {
    const throwingInfo = await loadAppModule({
      getAccountInfoSync: () => {
        throw new Error("unavailable");
      },
    });
    expect(throwingInfo.app.globalData.apiBase).toBe("https://site.homepet.cn");

    const networkFailRequest = vi.fn<(options: WxRequestOptions) => void>(
      (options) => {
        options.fail?.({ errMsg: "request:fail timeout" });
      },
    );
    const failedLaunch = await loadAppModule({
      loginFail: true,
      wxRequest: networkFailRequest,
    });
    failedLaunch.app.onLaunch();
    await expect(failedLaunch.app.globalData.authReady).resolves.toBe("");
    expect(failedLaunch.app.globalData.authError).toBe("request:fail timeout");

    const nonObjectRequest = vi.fn<(options: WxRequestOptions) => void>(
      (options) => {
        options.success?.({ data: "not-json", statusCode: 200 });
      },
    );
    const nonObjectApp = await loadAppModule({ wxRequest: nonObjectRequest });
    await expect(nonObjectApp.app.login()).rejects.toMatchObject({
      message: "登录失败（200）",
      statusCode: 200,
    });

    const missingTokenRequest = vi.fn<(options: WxRequestOptions) => void>(
      (options) => {
        options.success?.({
          data: { error: { code: "NO_TOKEN", message: "缺少令牌" } },
          statusCode: 200,
        });
      },
    );
    const missingTokenApp = await loadAppModule({
      wxRequest: missingTokenRequest,
    });
    await expect(missingTokenApp.app.login()).rejects.toMatchObject({
      code: "NO_TOKEN",
      message: "缺少令牌",
      statusCode: 200,
    });
  });

  it("tracks initial system theme and updates globalData.theme on onThemeChange", async () => {
    const setNavigationBarColor = vi.fn();
    const darkApp = await loadAppModule({
      setNavigationBarColor,
      theme: "dark",
    });
    expect(darkApp.app.globalData.theme).toBe("dark");

    darkApp.app.onLaunch();
    expect(setNavigationBarColor).toHaveBeenLastCalledWith(
      expect.objectContaining({
        backgroundColor: "#14110F",
        frontColor: "#ffffff",
      }),
    );

    darkApp.app.onThemeChange({ theme: "light" });
    expect(darkApp.app.globalData.theme).toBe("light");
    expect(setNavigationBarColor).toHaveBeenLastCalledWith(
      expect.objectContaining({
        backgroundColor: "#FAF6F0",
        frontColor: "#000000",
      }),
    );

    darkApp.app.onThemeChange({ theme: "dark" });
    expect(darkApp.app.globalData.theme).toBe("dark");
    expect(setNavigationBarColor).toHaveBeenLastCalledWith(
      expect.objectContaining({
        backgroundColor: "#14110F",
        frontColor: "#ffffff",
      }),
    );
  });

  it("tracks viewport metrics and updates globalData.viewport on window resize", async () => {
    let resizeHandler:
      | ((res: { size: { windowHeight: number; windowWidth: number } }) => void)
      | undefined;

    const { app } = await loadAppModule({
      onWindowResize: (cb) => {
        resizeHandler = cb;
      },
    });

    app.onLaunch();
    expect(app.globalData.viewport.sizeClass).toBe("compact");

    resizeHandler?.({ size: { windowHeight: 890, windowWidth: 626 } });
    expect(app.globalData.viewport).toMatchObject({
      sizeClass: "medium",
      windowHeight: 890,
      windowWidth: 626,
    });

    resizeHandler?.({ size: { windowHeight: 820, windowWidth: 1180 } });
    expect(app.globalData.viewport).toMatchObject({
      sizeClass: "expanded",
      windowHeight: 820,
      windowWidth: 1180,
    });
  });
});
