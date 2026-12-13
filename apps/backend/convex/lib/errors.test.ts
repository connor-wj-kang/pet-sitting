import { ConvexError } from "convex/values";
import { describe, expect, test } from "vitest";

import type { AppErrorCode, AppHttpStatus } from "./errors";

import { createAppError, getAppErrorHttpStatus, parseAppError } from "./errors";

describe("lib/errors", () => {
  test("creates and parses structured ConvexError instances", () => {
    const error = createAppError("VALIDATION_ERROR", "  姓名不能为空  ");

    expect(error).toBeInstanceOf(ConvexError);
    expect(parseAppError(error)).toEqual({
      code: "VALIDATION_ERROR",
      message: "姓名不能为空",
    });
  });

  test("returns null for non-AppError values and malformed ConvexError payloads", () => {
    expect(parseAppError(new Error("plain error"))).toBeNull();
    expect(parseAppError("string error")).toBeNull();
    expect(parseAppError(new ConvexError("raw string"))).toBeNull();
    expect(parseAppError(new ConvexError(null))).toBeNull();
    expect(
      parseAppError(new ConvexError({ code: "UNKNOWN", message: "bad" })),
    ).toBeNull();
    expect(
      parseAppError(new ConvexError({ code: "NOT_FOUND", message: "   " })),
    ).toBeNull();
    expect(parseAppError(new ConvexError({ code: "NOT_FOUND" }))).toBeNull();
    expect(
      parseAppError(new ConvexError({ message: "missing code" })),
    ).toBeNull();
  });

  test("maps every AppErrorCode to its expected HTTP status", () => {
    const cases: readonly [AppErrorCode, AppHttpStatus][] = [
      ["ADDRESS_REQUIRED", 400],
      ["AMAP_NOT_CONFIGURED", 503],
      ["AMAP_REQUEST_FAILED", 502],
      ["AUTH_NOT_CONFIGURED", 503],
      ["CONFLICT", 409],
      ["DEVICE_ID_REQUIRED", 400],
      ["FACEID_NOT_CONFIGURED", 503],
      ["FACEID_QUERY_FAILED", 502],
      ["FACEID_START_FAILED", 502],
      ["FORBIDDEN", 403],
      ["INTERNAL_ERROR", 500],
      ["INVALID_JSON", 400],
      ["INVALID_NOTIFICATION", 401],
      ["LOCATION_REQUIRED", 422],
      ["NOT_FOUND", 404],
      ["NOTIFICATION_FAILED", 500],
      ["PAYMENT_NOT_CONFIGURED", 503],
      ["RATE_LIMITED", 429],
      ["STATE_CONFLICT", 409],
      ["UNAUTHORIZED", 401],
      ["UPLOAD_ERROR", 400],
      ["VALIDATION_ERROR", 400],
      ["WECHAT_CODE_REQUIRED", 400],
      ["WECHAT_LOGIN_FAILED", 502],
      ["WECHAT_PAY_FAILED", 502],
    ];

    for (const [code, expectedStatus] of cases) {
      expect(getAppErrorHttpStatus(code)).toBe(expectedStatus);
    }
  });
});
