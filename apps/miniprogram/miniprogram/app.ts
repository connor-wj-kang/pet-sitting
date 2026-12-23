import type { AppInstance, AuthProfile, AuthSession } from "./utils/api.js";

import { createApiError, getErrorMessage } from "./utils/api.js";
import { syncSubscribeTemplates } from "./utils/subscribe.js";
import {
  getPlatform,
  getSystemTheme,
  getViewportMetrics,
  subscribeWindowResize,
  syncVerticalBarTheme,
} from "./utils/wx-compat.js";

const DEFAULT_DEV_API_BASE = "http://127.0.0.1:3211";
const DEFAULT_PROD_API_BASE = "https://site.homepet.cn";
const DEVICE_KEY = "zoo.deviceId";
const PROFILE_KEY = "zoo.authProfile";
const TOKEN_KEY = "zoo.authToken";

type LoginPayload = {
  avatar: string;
  code: string;
  deviceId: string;
  nickname: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const readStoredString = (key: string): string => {
  const value: unknown = wx.getStorageSync(key);

  return typeof value === "string" ? value : "";
};

const readStoredProfile = (): AuthProfile | null => {
  const value: unknown = wx.getStorageSync(PROFILE_KEY);

  return isRecord(value) ? value : null;
};

const loginCode = (): Promise<string> =>
  new Promise((resolve) => {
    wx.login({
      fail: () => resolve(""),
      success: (result) => resolve(result.code || ""),
    });
  });

const extractSession = (body: unknown): AuthSession | null => {
  if (!isRecord(body)) {
    return null;
  }

  const candidate = isRecord(body.data) ? body.data : body;

  if (typeof candidate.token === "string" && candidate.token.length > 0) {
    const profile: AuthProfile | null = isRecord(candidate.profile)
      ? candidate.profile
      : null;

    return {
      profile,
      token: candidate.token,
    };
  }

  return null;
};

const extractErrorInfo = (
  body: unknown,
  statusCode: number,
): { code: string | undefined; message: string } => {
  const payload = isRecord(body) ? body : {};
  const nested = isRecord(payload.error) ? payload.error : null;
  const rawCode = nested?.code ?? payload.code;
  const code = typeof rawCode === "string" ? rawCode : undefined;
  const nestedMessage =
    typeof nested?.message === "string" ? nested.message : "";
  const payloadMessage =
    typeof payload.message === "string" ? payload.message : "";
  const message =
    nestedMessage || payloadMessage || `登录失败（${statusCode}）`;

  return { code, message };
};

const requestLogin = (url: string, data: LoginPayload): Promise<AuthSession> =>
  new Promise((resolve, reject) => {
    wx.request({
      data,
      fail: (error) =>
        reject(new Error(error.errMsg || "无法连接后端服务，请稍后重试")),
      header: { "content-type": "application/json" },
      method: "POST",
      success: (response) => {
        const session =
          response.statusCode >= 200 && response.statusCode < 300
            ? extractSession(response.data)
            : null;

        if (session) {
          resolve(session);
          return;
        }

        const { code, message } = extractErrorInfo(
          response.data,
          response.statusCode,
        );
        reject(createApiError(message, response.statusCode, code));
      },
      timeout: 10000,
      url,
    });
  });

const deviceID = (): string => {
  let value = readStoredString(DEVICE_KEY);

  if (!value) {
    value = `wx_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
    wx.setStorageSync(DEVICE_KEY, value);
  }

  return value;
};

const defaultApiBase = (): string => {
  const saved = readStoredString("apiBase");

  if (saved) {
    return saved;
  }

  try {
    const info =
      typeof wx.getAccountInfoSync === "function"
        ? wx.getAccountInfoSync()
        : null;

    if (
      info &&
      info.miniProgram.envVersion === "develop" &&
      getPlatform() === "devtools"
    ) {
      return DEFAULT_DEV_API_BASE;
    }
  } catch {
    return DEFAULT_PROD_API_BASE;
  }

  return DEFAULT_PROD_API_BASE;
};

App<AppInstance>({
  authPromise: null,

  clearSession() {
    this.globalData.token = "";
    this.globalData.profile = null;
    this.globalData.ownerOverride = false;
    wx.removeStorageSync(TOKEN_KEY);
    wx.removeStorageSync(PROFILE_KEY);
  },

  ensureAuth(force = false) {
    if (!force && this.globalData.token) {
      return Promise.resolve(this.globalData.token);
    }

    if (this.authPromise) {
      return this.authPromise;
    }

    this.authPromise = this.login().finally(() => {
      this.authPromise = null;
    });

    return this.authPromise;
  },

  globalData: {
    apiBase: defaultApiBase(),
    authError: "",
    authReady: null,
    ownerOverride: false,
    profile: null,
    theme: getSystemTheme(),
    token: "",
    viewport: getViewportMetrics(),
  },

  async login() {
    const code = await loginCode();
    const baseUrl = this.globalData.apiBase.replace(/\/$/, "");
    const session = await requestLogin(`${baseUrl}/v1/auth/wechat/login`, {
      avatar: "",
      code,
      deviceId: deviceID(),
      nickname: "",
    });
    this.setSession(session);

    return session.token;
  },

  async logout() {
    const token = this.globalData.token;
    this.clearSession();

    if (!token) {
      return;
    }

    const baseUrl = this.globalData.apiBase.replace(/\/$/, "");
    await new Promise<void>((resolve) => {
      wx.request({
        complete: () => resolve(),
        header: {
          Authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        method: "POST",
        url: `${baseUrl}/v1/auth/logout`,
      });
    });
  },

  onLaunch() {
    this.globalData.theme = getSystemTheme();
    this.globalData.viewport = getViewportMetrics();
    syncVerticalBarTheme(this.globalData.theme);
    subscribeWindowResize((metrics) => {
      this.globalData.viewport = metrics;
    });
    this.globalData.token = readStoredString(TOKEN_KEY);
    this.globalData.profile = readStoredProfile();
    this.globalData.authReady = this.ensureAuth()
      .then((token) => {
        if (token) {
          void syncSubscribeTemplates();
        }

        return token;
      })
      .catch((error: unknown) => {
        this.globalData.authError = getErrorMessage(error, "登录失败");

        return "";
      });
  },

  onThemeChange(result) {
    this.globalData.theme = result.theme === "dark" ? "dark" : "light";
    syncVerticalBarTheme(this.globalData.theme);
  },

  setProfile(profile) {
    this.globalData.profile = profile;
    wx.setStorageSync(PROFILE_KEY, profile);
  },

  setSession(session) {
    this.globalData.token = session.token;
    this.globalData.profile = session.profile || null;
    this.globalData.authError = "";
    wx.setStorageSync(TOKEN_KEY, session.token);
    wx.setStorageSync(PROFILE_KEY, session.profile || null);
  },
});
