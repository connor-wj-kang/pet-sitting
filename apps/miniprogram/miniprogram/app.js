const DEFAULT_DEV_API_BASE = "http://127.0.0.1:3211";
const DEFAULT_PROD_API_BASE = "https://site.homepet.cn";
const DEVICE_KEY = "zoo.deviceId";
const PROFILE_KEY = "zoo.authProfile";
const TOKEN_KEY = "zoo.authToken";

const loginCode = () =>
  new Promise((resolve) => {
    wx.login({
      fail: () => resolve(""),
      success: (result) => resolve(result.code || ""),
    });
  });

const extractSession = (body) => {
  if (!body || typeof body !== "object") {
    return null;
  }

  const candidate =
    body.data && typeof body.data === "object" ? body.data : body;

  if (typeof candidate.token === "string" && candidate.token.length > 0) {
    return candidate;
  }

  return null;
};

const extractErrorInfo = (body, statusCode) => {
  const payload = body && typeof body === "object" ? body : {};
  const nested =
    payload.error && typeof payload.error === "object" ? payload.error : null;
  const code = nested?.code ?? payload.code;
  const message =
    nested?.message || payload.message || `登录失败（${statusCode}）`;

  return { code, message };
};

const requestLogin = (url, data) =>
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
        const error = new Error(message);
        error.code = code;
        error.statusCode = response.statusCode;
        reject(error);
      },
      timeout: 10000,
      url,
    });
  });

const deviceID = () => {
  let value = wx.getStorageSync(DEVICE_KEY);

  if (!value) {
    value = `wx_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
    wx.setStorageSync(DEVICE_KEY, value);
  }

  return value;
};

const defaultApiBase = () => {
  const saved = wx.getStorageSync("apiBase");

  if (saved) {
    return saved;
  }

  try {
    const info = wx.getAccountInfoSync && wx.getAccountInfoSync();
    const sys = wx.getSystemInfoSync && wx.getSystemInfoSync();

    if (
      info &&
      info.miniProgram &&
      info.miniProgram.envVersion === "develop" &&
      sys &&
      sys.platform === "devtools"
    ) {
      return DEFAULT_DEV_API_BASE;
    }
  } catch {
    return DEFAULT_PROD_API_BASE;
  }

  return DEFAULT_PROD_API_BASE;
};

App({
  clearSession() {
    this.globalData.token = "";
    this.globalData.profile = null;
    wx.removeStorageSync(TOKEN_KEY);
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
    profile: null,
    token: "",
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
    await new Promise((resolve) => {
      wx.request({
        complete: resolve,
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
    this.globalData.token = wx.getStorageSync(TOKEN_KEY) || "";
    this.globalData.profile = wx.getStorageSync(PROFILE_KEY) || null;
    this.globalData.authReady = this.ensureAuth().catch((error) => {
      this.globalData.authError = error.message;

      return "";
    });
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
