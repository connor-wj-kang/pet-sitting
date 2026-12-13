import { ConvexError } from "convex/values";

export type AppErrorCode =
  | "ADDRESS_REQUIRED"
  | "AMAP_NOT_CONFIGURED"
  | "AMAP_REQUEST_FAILED"
  | "AUTH_NOT_CONFIGURED"
  | "CONFLICT"
  | "DEVICE_ID_REQUIRED"
  | "FACEID_NOT_CONFIGURED"
  | "FACEID_QUERY_FAILED"
  | "FACEID_START_FAILED"
  | "FORBIDDEN"
  | "INTERNAL_ERROR"
  | "INVALID_JSON"
  | "INVALID_NOTIFICATION"
  | "LOCATION_REQUIRED"
  | "NOT_FOUND"
  | "NOTIFICATION_FAILED"
  | "PAYMENT_NOT_CONFIGURED"
  | "RATE_LIMITED"
  | "STATE_CONFLICT"
  | "UNAUTHORIZED"
  | "UPLOAD_ERROR"
  | "VALIDATION_ERROR"
  | "WECHAT_CODE_REQUIRED"
  | "WECHAT_LOGIN_FAILED"
  | "WECHAT_PAY_FAILED";

export type AppErrorData = {
  code: AppErrorCode;
  message: string;
};

export type AppHttpStatus =
  400 | 401 | 403 | 404 | 409 | 422 | 429 | 500 | 502 | 503;

const APP_ERROR_CODES = new Set<string>([
  "ADDRESS_REQUIRED",
  "AMAP_NOT_CONFIGURED",
  "AMAP_REQUEST_FAILED",
  "AUTH_NOT_CONFIGURED",
  "CONFLICT",
  "DEVICE_ID_REQUIRED",
  "FACEID_NOT_CONFIGURED",
  "FACEID_QUERY_FAILED",
  "FACEID_START_FAILED",
  "FORBIDDEN",
  "INTERNAL_ERROR",
  "INVALID_JSON",
  "INVALID_NOTIFICATION",
  "LOCATION_REQUIRED",
  "NOT_FOUND",
  "NOTIFICATION_FAILED",
  "PAYMENT_NOT_CONFIGURED",
  "RATE_LIMITED",
  "STATE_CONFLICT",
  "UNAUTHORIZED",
  "UPLOAD_ERROR",
  "VALIDATION_ERROR",
  "WECHAT_CODE_REQUIRED",
  "WECHAT_LOGIN_FAILED",
  "WECHAT_PAY_FAILED",
]);

const isAppErrorCode = (value: unknown): value is AppErrorCode => {
  return typeof value === "string" && APP_ERROR_CODES.has(value);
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
  switch (code) {
    case "ADDRESS_REQUIRED":
    case "DEVICE_ID_REQUIRED":
    case "INVALID_JSON":
    case "UPLOAD_ERROR":
    case "VALIDATION_ERROR":
    case "WECHAT_CODE_REQUIRED": {
      return 400;
    }
    case "AMAP_NOT_CONFIGURED":
    case "AUTH_NOT_CONFIGURED":
    case "FACEID_NOT_CONFIGURED":
    case "PAYMENT_NOT_CONFIGURED": {
      return 503;
    }
    case "AMAP_REQUEST_FAILED":
    case "FACEID_QUERY_FAILED":
    case "FACEID_START_FAILED":
    case "WECHAT_LOGIN_FAILED":
    case "WECHAT_PAY_FAILED": {
      return 502;
    }
    case "CONFLICT":
    case "STATE_CONFLICT": {
      return 409;
    }
    case "FORBIDDEN": {
      return 403;
    }
    case "INTERNAL_ERROR":
    case "NOTIFICATION_FAILED": {
      return 500;
    }
    case "INVALID_NOTIFICATION":
    case "UNAUTHORIZED": {
      return 401;
    }
    case "LOCATION_REQUIRED": {
      return 422;
    }
    case "NOT_FOUND": {
      return 404;
    }
    case "RATE_LIMITED": {
      return 429;
    }
  }
};
