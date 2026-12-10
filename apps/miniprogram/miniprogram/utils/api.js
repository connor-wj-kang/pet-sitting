const unwrap = (body) =>
  body && Object.prototype.hasOwnProperty.call(body, "data") ? body.data : body;

const errorFromResponse = (response) => {
  const body = response.data || {};
  const payload = typeof body === "string" ? {} : body;
  const nested =
    payload.error && typeof payload.error === "object" ? payload.error : null;
  const message =
    nested?.message || payload.message || `请求失败（${response.statusCode}）`;
  const error = new Error(message);
  error.code = nested?.code ?? payload.code;
  error.statusCode = response.statusCode;

  return error;
};

const send = (path, options, token) =>
  new Promise((resolve, reject) => {
    const app = getApp();
    const baseUrl = app.globalData.apiBase.replace(/\/$/, "");
    wx.request({
      data: options.data,
      fail: (error) =>
        reject(new Error(error.errMsg || "无法连接后端服务，请稍后重试")),
      header: {
        "content-type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(options.header || {}),
      },
      method: options.method || "GET",
      success: (response) => {
        if (response.statusCode >= 200 && response.statusCode < 300) {
          resolve(unwrap(response.data));
          return;
        }

        reject(errorFromResponse(response));
      },
      timeout: options.timeout || 15000,
      url: `${baseUrl}${path}`,
    });
  });

const request = async (path, options = {}) => {
  const app = getApp();
  let token = options.auth === false ? "" : await app.ensureAuth();

  try {
    return await send(path, options, token);
  } catch (error) {
    if (error.statusCode !== 401 || options.auth === false || options.retried) {
      throw error;
    }

    app.clearSession();
    token = await app.ensureAuth(true);

    return send(path, { ...options, retried: true }, token);
  }
};

const upload = async (filePath) => {
  const app = getApp();
  const baseUrl = app.globalData.apiBase.replace(/\/$/, "");
  const uploadOnce = (token) =>
    new Promise((resolve, reject) => {
      wx.uploadFile({
        fail: (error) => reject(new Error(error.errMsg || "图片上传失败")),
        filePath,
        header: { Authorization: `Bearer ${token}` },
        name: "file",
        success: (response) => {
          let body = response.data;

          if (typeof body === "string") {
            try {
              body = JSON.parse(body);
            } catch {
              reject(new Error("上传响应格式不正确"));
              return;
            }
          }

          if (response.statusCode >= 200 && response.statusCode < 300) {
            resolve(unwrap(body));
            return;
          }

          reject(errorFromResponse({ ...response, data: body }));
        },
        timeout: 30000,
        url: `${baseUrl}/v1/uploads`,
      });
    });

  let token = await app.ensureAuth();

  try {
    return await uploadOnce(token);
  } catch (error) {
    if (error.statusCode !== 401) {
      throw error;
    }

    app.clearSession();
    token = await app.ensureAuth(true);

    return uploadOnce(token);
  }
};

const q = (params) =>
  Object.keys(params)
    .filter(
      (key) =>
        params[key] !== undefined && params[key] !== null && params[key] !== "",
    )
    .map(
      (key) => `${encodeURIComponent(key)}=${encodeURIComponent(params[key])}`,
    )
    .join("&");

const mediaUrl = (path) => {
  if (!path) {
    return "";
  }

  if (/^https?:\/\//i.test(path) || path.startsWith("wxfile://")) {
    return path;
  }

  if (path.startsWith("/uploads/")) {
    return `${getApp().globalData.apiBase.replace(/\/$/, "")}${path}`;
  }

  return path;
};

export { mediaUrl, q, request, upload };
