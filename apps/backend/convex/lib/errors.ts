import { ConvexError } from "convex/values";

export type AppHttpStatus =
  400 | 401 | 403 | 404 | 409 | 422 | 429 | 500 | 502 | 503;

const APP_ERROR_STATUS = {
  ADDRESS_REQUIRED: 400,
  AMAP_NOT_CONFIGURED: 503,
  AMAP_REQUEST_FAILED: 502,
  AUTH_NOT_CONFIGURED: 503,
  CONFLICT: 409,
  DEVICE_ID_REQUIRED: 400,
  FACEID_NOT_CONFIGURED: 503,
  FACEID_QUERY_FAILED: 502,
  FACEID_START_FAILED: 502,
  FORBIDDEN: 403,
  INTERNAL_ERROR: 500,
  INVALID_JSON: 400,
  INVALID_NOTIFICATION: 401,
  LOCATION_REQUIRED: 422,
  NOT_FOUND: 404,
  NOTIFICATION_FAILED: 500,
  PAYMENT_NOT_CONFIGURED: 503,
  RATE_LIMITED: 429,
  STATE_CONFLICT: 409,
  UNAUTHORIZED: 401,
  UPLOAD_ERROR: 400,
  VALIDATION_ERROR: 400,
  WECHAT_CODE_REQUIRED: 400,
  WECHAT_LOGIN_FAILED: 502,
  WECHAT_PAY_FAILED: 502,
} as const satisfies Record<string, AppHttpStatus>;

export type AppErrorCode = keyof typeof APP_ERROR_STATUS;

export type AppErrorData = {
  code: AppErrorCode;
  message: string;
};

const isAppErrorCode = (value: unknown): value is AppErrorCode => {
  return typeof value === "string" && Object.hasOwn(APP_ERROR_STATUS, value);
};

export const createAppError = (
  code: AppErrorCode,
  message: string,
): ConvexError<AppErrorData> => {
  return new ConvexError({ code, message });
};

export const parseAppError = (error: unknown): AppErrorData | null => {
  if (!(error instanceof ConvexError)) {
    return null;
  }

  const data: unknown = error.data;

  if (typeof data !== "object" || data === null) {
    return null;
  }

  const code = "code" in data ? data.code : undefined;
  const message = "message" in data ? data.message : undefined;

  if (!isAppErrorCode(code) || typeof message !== "string") {
    return null;
  }

  const trimmedMessage = message.trim();

  if (trimmedMessage.length === 0) {
    return null;
  }

  return {
    code,
    message: trimmedMessage,
  };
};

export const getAppErrorHttpStatus = (code: AppErrorCode): AppHttpStatus => {
  return APP_ERROR_STATUS[code];
};
