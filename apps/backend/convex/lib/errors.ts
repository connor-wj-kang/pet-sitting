import { ConvexError } from "convex/values";

export type AppErrorCode =
  | "CONFLICT"
  | "FORBIDDEN"
  | "INTERNAL_ERROR"
  | "NOT_FOUND"
  | "RATE_LIMITED"
  | "UNAUTHORIZED"
  | "VALIDATION_ERROR";

export type AppErrorData = {
  code: AppErrorCode;
  message: string;
};

export type AppHttpStatus = 400 | 401 | 403 | 404 | 409 | 429 | 500;

const APP_ERROR_CODES = new Set<string>([
  "CONFLICT",
  "FORBIDDEN",
  "INTERNAL_ERROR",
  "NOT_FOUND",
  "RATE_LIMITED",
  "UNAUTHORIZED",
  "VALIDATION_ERROR",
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
    case "CONFLICT": {
      return 409;
    }
    case "FORBIDDEN": {
      return 403;
    }
    case "INTERNAL_ERROR": {
      return 500;
    }
    case "NOT_FOUND": {
      return 404;
    }
    case "RATE_LIMITED": {
      return 429;
    }
    case "UNAUTHORIZED": {
      return 401;
    }
    case "VALIDATION_ERROR": {
      return 400;
    }
  }
};
