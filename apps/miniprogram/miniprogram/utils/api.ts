import type { AppTheme, ViewportMetrics } from "./wx-compat.js";

export type AppInstance = {
  authPromise?: null | Promise<string>;
  clearSession: () => void;
  ensureAuth: (force?: boolean) => Promise<string>;
  globalData: AppGlobalData;
  login: () => Promise<string>;
  logout: () => Promise<void>;
  setProfile: (profile: AuthProfile) => void;
  setSession: (session: AuthSession) => void;
};

export type AuthProfile = {
  avatar?: string;
  id?: string;
  identityMasked?: string;
  identityStatus?: string;
  isSitter?: boolean;
  name?: string;
  nextRoleSwitchAt?: null | number;
  onboardingCompleted?: boolean;
  onboardingCompletedAt?: null | number;
  primaryRole?: "OWNER" | "SITTER";
  roleSwitchedAt?: null | number;
  userAgreementVersion?: string;
  verified?: boolean;
};

export type AuthSession = {
  profile?: AuthProfile | null;
  token: string;
};

type ApiError = Error & {
  code?: string;
  statusCode?: number;
};

type ApiRequestOptions = {
  auth?: boolean;
  data?: Record<string, unknown> | string;
  header?: Record<string, string>;
  method?: "DELETE" | "GET" | "POST" | "PUT";
  retried?: boolean;
  timeout?: number;
};

type AppGlobalData = {
  apiBase: string;
  authError: string;
  authReady: null | Promise<string>;
  ownerOverride: boolean;
  profile: AuthProfile | null;
  theme: AppTheme;
  token: string;
  viewport: ViewportMetrics;
};

type ErrorPayload = {
  code?: unknown;
  error?: unknown;
  message?: unknown;
};

type ResponseLike = {
  data: unknown;
  statusCode: number;
};

type UploadContentScene = 1 | 2 | 3 | 4;

type UploadResult = {
  filename?: string;
  mimeType?: string;
  path: string;
  size?: number;
  storageId?: string;
  url: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const expectArray = (value: unknown, message = "响应格式不正确"): unknown[] => {
  if (!Array.isArray(value)) {
    throw createApiError(message);
  }

  return value;
};

const isAuthProfile = (value: unknown): value is AuthProfile =>
  isRecord(value) &&
  (value.avatar === undefined ||
    value.avatar === null ||
    typeof value.avatar === "string") &&
  (value.name === undefined ||
    value.name === null ||
    typeof value.name === "string");

const parseAuthProfile = (value: unknown): AuthProfile => {
  if (!isAuthProfile(value)) {
    throw createApiError("用户资料格式不正确");
  }

  return value;
};

const parseUploadResult = (value: unknown): null | UploadResult => {
  if (
    !isRecord(value) ||
    typeof value.path !== "string" ||
    typeof value.url !== "string"
  ) {
    return null;
  }

  return {
    ...(typeof value.filename === "string" ? { filename: value.filename } : {}),
    ...(typeof value.mimeType === "string" ? { mimeType: value.mimeType } : {}),
    path: value.path,
    ...(typeof value.size === "number" ? { size: value.size } : {}),
    ...(typeof value.storageId === "string"
      ? { storageId: value.storageId }
      : {}),
    url: value.url,
  };
};

const createApiError = (
  message: string,
  statusCode?: number,
  code?: string,
): ApiError => {
  const error: ApiError = new Error(message);

  if (code !== undefined) {
    error.code = code;
  }

  if (statusCode !== undefined) {
    error.statusCode = statusCode;
  }

  return error;
};

const getErrorCode = (error: unknown): string | undefined => {
  if (isRecord(error) && typeof error.code === "string") {
    return error.code;
  }

  return undefined;
};

const getErrorMessage = (error: unknown, fallback = "操作失败"): string => {
  if (error instanceof Error && error.message) {
    return error.message;
  }

  if (isRecord(error) && typeof error.message === "string" && error.message) {
    return error.message;
  }

  return fallback;
};

const getErrorStatusCode = (error: unknown): number | undefined => {
  if (isRecord(error) && typeof error.statusCode === "number") {
    return error.statusCode;
  }

  return undefined;
};

const unwrap = (body: unknown): unknown =>
  isRecord(body) && Object.prototype.hasOwnProperty.call(body, "data")
    ? body.data
    : body;

const errorFromResponse = (response: ResponseLike): ApiError => {
  const payload: ErrorPayload = isRecord(response.data) ? response.data : {};
  const nested: ErrorPayload | null = isRecord(payload.error)
    ? payload.error
    : null;
  const rawCode = nested?.code ?? payload.code;
  const code = typeof rawCode === "string" ? rawCode : undefined;
  const nestedMessage =
    typeof nested?.message === "string" ? nested.message : "";
  const payloadMessage =
    typeof payload.message === "string" ? payload.message : "";
  const message =
    nestedMessage || payloadMessage || `请求失败（${response.statusCode}）`;

  return createApiError(message, response.statusCode, code);
};

const send = (
  path: string,
  options: ApiRequestOptions,
  token: string,
): Promise<unknown> =>
  new Promise<unknown>((resolve, reject) => {
    const app = getApp<AppInstance>();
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

const request = async (
  path: string,
  options: ApiRequestOptions = {},
): Promise<unknown> => {
  const app = getApp<AppInstance>();
  let token = options.auth === false ? "" : await app.ensureAuth();

  try {
    return await send(path, options, token);
  } catch (error) {
    if (
      getErrorStatusCode(error) !== 401 ||
      options.auth === false ||
      options.retried
    ) {
      throw error;
    }

    app.clearSession();
    token = await app.ensureAuth(true);

    return send(path, { ...options, retried: true }, token);
  }
};

const requestData = async <T>(
  path: string,
  parse: (value: unknown) => T,
  options: ApiRequestOptions = {},
): Promise<T> => parse(await request(path, options));

const uploadToEndpoint = async (
  filePath: string,
  endpointPath: string,
  fallbackError: string,
  timeout: number,
  formData?: Record<string, string>,
): Promise<UploadResult> => {
  const app = getApp<AppInstance>();
  const baseUrl = app.globalData.apiBase.replace(/\/$/, "");
  const uploadOnce = (token: string): Promise<UploadResult> =>
    new Promise<UploadResult>((resolve, reject) => {
      wx.uploadFile({
        fail: (error) => reject(new Error(error.errMsg || fallbackError)),
        filePath,
        ...(formData ? { formData } : {}),
        header: { Authorization: `Bearer ${token}` },
        name: "file",
        success: (response) => {
          let body: unknown = response.data;

          if (typeof body === "string") {
            try {
              body = JSON.parse(body);
            } catch {
              reject(new Error("上传响应格式不正确"));
              return;
            }
          }

          if (response.statusCode >= 200 && response.statusCode < 300) {
            const uploaded = parseUploadResult(unwrap(body));

            if (!uploaded) {
              reject(new Error("上传响应格式不正确"));
              return;
            }

            resolve(uploaded);
            return;
          }

          reject(
            errorFromResponse({ data: body, statusCode: response.statusCode }),
          );
        },
        timeout,
        url: `${baseUrl}${endpointPath}`,
      });
    });

  let token = await app.ensureAuth();

  try {
    return await uploadOnce(token);
  } catch (error) {
    if (getErrorStatusCode(error) !== 401) {
      throw error;
    }

    app.clearSession();
    token = await app.ensureAuth(true);

    return uploadOnce(token);
  }
};

const upload = (
  filePath: string,
  scene?: UploadContentScene,
): Promise<UploadResult> =>
  uploadToEndpoint(
    filePath,
    "/v1/uploads",
    "图片上传失败",
    30000,
    scene !== undefined ? { scene: String(scene) } : undefined,
  );

const uploadVideo = (filePath: string): Promise<UploadResult> =>
  uploadToEndpoint(filePath, "/v1/uploads/video", "视频上传失败", 60000);

const q = (
  params: Record<string, boolean | null | number | string | undefined>,
): string =>
  Object.keys(params)
    .filter((key) => {
      const value = params[key];

      return value !== undefined && value !== null && value !== "";
    })
    .map((key) => {
      const value = params[key];

      return `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`;
    })
    .join("&");

const mediaUrl = (path?: null | string): string => {
  if (!path) {
    return "";
  }

  if (/^https?:\/\//i.test(path) || path.startsWith("wxfile://")) {
    return path;
  }

  if (path.startsWith("/uploads/")) {
    return `${getApp<AppInstance>().globalData.apiBase.replace(/\/$/, "")}${path}`;
  }

  return path;
};

export {
  createApiError,
  expectArray,
  getErrorCode,
  getErrorMessage,
  getErrorStatusCode,
  isRecord,
  mediaUrl,
  parseAuthProfile,
  q,
  request,
  requestData,
  upload,
  uploadVideo,
};
