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
      ["VALIDATION_ERROR", 400],
      ["UNAUTHORIZED", 401],
      ["FORBIDDEN", 403],
      ["NOT_FOUND", 404],
      ["CONFLICT", 409],
      ["RATE_LIMITED", 429],
      ["INTERNAL_ERROR", 500],
    ];

    for (const [code, expectedStatus] of cases) {
      expect(getAppErrorHttpStatus(code)).toBe(expectedStatus);
    }
  });
});
