import { ConvexError } from "convex/values";
import { describe, expect, test } from "vitest";

import { isSecureCookieEnv } from "@/lib/env";
import {
  formatBps,
  formatDate,
  formatDateTime,
  formatFen,
  getAdminErrorMessage,
  getAuditActionLabel,
  getDefaultValidUntilDate,
  getStatusBadgeVariant,
  getStatusLabel,
  getTodayStartMs,
} from "@/lib/formatters";

describe("formatters", () => {
  test("formatFen converts integer fen amounts to RMB currency strings", () => {
    expect(formatFen(0)).toBe("¥0.00");
    expect(formatFen(990)).toBe("¥9.90");
    expect(formatFen(10600)).toBe("¥106.00");
    expect(formatFen(-525)).toBe("¥-5.25");
  });

  test("formatBps converts basis points to percentage strings", () => {
    expect(formatBps(0)).toBe("0.00%");
    expect(formatBps(25)).toBe("0.25%");
    expect(formatBps(600)).toBe("6.00%");
    expect(formatBps(1550)).toBe("15.50%");
  });

  test("formatDate formats timestamps in Asia/Shanghai and returns em dash for null", () => {
    expect(formatDate(null)).toBe("—");
    expect(formatDate(Date.UTC(2026, 11, 7, 17, 30, 0))).toBe("2026/12/08");
    expect(formatDate(Date.UTC(2026, 0, 5, 2, 0, 0))).toBe("2026/01/05");
  });

  test("formatDateTime formats timestamps in Asia/Shanghai 24-hour clock and handles null", () => {
    expect(formatDateTime(null)).toBe("—");
    expect(formatDateTime(Date.UTC(2026, 11, 7, 13, 45, 0))).toBe(
      "2026/12/07 21:45",
    );
    expect(formatDateTime(Date.UTC(2026, 11, 7, 16, 5, 0))).toBe(
      "2026/12/08 00:05",
    );
  });

  test("getTodayStartMs computes the start of the Asia/Shanghai calendar day", () => {
    const shanghaiDayStart = Date.UTC(2026, 11, 6, 16, 0, 0);

    expect(getTodayStartMs(shanghaiDayStart)).toBe(shanghaiDayStart);
    expect(getTodayStartMs(Date.UTC(2026, 11, 7, 7, 30, 0))).toBe(
      shanghaiDayStart,
    );
    expect(getTodayStartMs(Date.UTC(2026, 11, 7, 15, 59, 59))).toBe(
      shanghaiDayStart,
    );
    expect(getTodayStartMs(Date.UTC(2026, 11, 7, 16, 0, 0))).toBe(
      Date.UTC(2026, 11, 7, 16, 0, 0),
    );

    const now = Date.now();
    const defaultStart = getTodayStartMs();
    expect(defaultStart).toBeLessThanOrEqual(now);
    expect(now - defaultStart).toBeLessThan(24 * 60 * 60 * 1000);
  });

  test("getDefaultValidUntilDate returns a YYYY-MM-DD date 365 days ahead", () => {
    const refMs = Date.UTC(2026, 5, 15, 12, 0, 0);
    expect(getDefaultValidUntilDate(refMs)).toBe("2027-06-15");
    expect(getDefaultValidUntilDate()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  test("getAdminErrorMessage extracts ConvexError strings, object messages, Error messages, or fallback", () => {
    const fallback = "操作失败，请稍后重试";

    expect(
      getAdminErrorMessage(new ConvexError("直出错误提示"), fallback),
    ).toBe("直出错误提示");
    expect(getAdminErrorMessage(new ConvexError("   "), fallback)).toBe(
      fallback,
    );
    expect(
      getAdminErrorMessage(
        new ConvexError({ code: "INVALID_STATE", message: "状态不允许操作" }),
        fallback,
      ),
    ).toBe("状态不允许操作");
    expect(
      getAdminErrorMessage(
        new ConvexError({ code: "INVALID_STATE", message: "   " }),
        fallback,
      ),
    ).toBe('{"code":"INVALID_STATE","message":"   "}');
    expect(
      getAdminErrorMessage(new ConvexError({ code: "NO_MESSAGE" }), fallback),
    ).toBe('{"code":"NO_MESSAGE"}');
    expect(getAdminErrorMessage(new Error("网络请求超时"), fallback)).toBe(
      "网络请求超时",
    );
    expect(getAdminErrorMessage(new Error("   "), fallback)).toBe(fallback);
    expect(getAdminErrorMessage(null, fallback)).toBe(fallback);
    expect(getAdminErrorMessage("raw string", fallback)).toBe(fallback);
  });

  test("getStatusLabel maps known statuses to Chinese labels and falls back to raw status", () => {
    expect(getStatusLabel("ACTIVE")).toBe("正常");
    expect(getStatusLabel("ELIGIBLE")).toBe("可结算");
    expect(getStatusLabel("DISPUTED")).toBe("争议中");
    expect(getStatusLabel("FEEDING")).toBe("上门喂养");
    expect(getStatusLabel("WALKING")).toBe("上门遛狗");
    expect(getStatusLabel("SUPER_ADMIN")).toBe("超级管理员");
    expect(getStatusLabel("UNKNOWN_CUSTOM_STATUS")).toBe(
      "UNKNOWN_CUSTOM_STATUS",
    );
  });

  test("getStatusBadgeVariant returns semantic variants for known statuses and outline by default", () => {
    expect(getStatusBadgeVariant("ACTIVE")).toBe("default");
    expect(getStatusBadgeVariant("VERIFIED")).toBe("default");
    expect(getStatusBadgeVariant("CONTACTED")).toBe("secondary");
    expect(getStatusBadgeVariant("PROCESSING")).toBe("secondary");
    expect(getStatusBadgeVariant("DISABLED")).toBe("destructive");
    expect(getStatusBadgeVariant("ON_HOLD")).toBe("destructive");
    expect(getStatusBadgeVariant("SETTLED")).toBe("outline");
    expect(getStatusBadgeVariant("UNKNOWN_STATUS")).toBe("outline");
  });

  test("getAuditActionLabel maps known audit actions and falls back to raw action", () => {
    expect(getAuditActionLabel("FEE_RULE_UPDATED")).toBe("更新费率配置");
    expect(getAuditActionLabel("LEGAL_DOCUMENT_UPDATED")).toBe("更新用户协议");
    expect(getAuditActionLabel("IDENTITY_PII_VIEWED")).toBe("查看实名证件号");
    expect(getAuditActionLabel("SETTLEMENT_COMPLETED")).toBe("托管结算放款");
    expect(getAuditActionLabel("WITHDRAWAL_APPROVE")).toBe("提现审核打款");
    expect(getAuditActionLabel("USER_DISABLED")).toBe("停用用户账号");
    expect(getAuditActionLabel("CUSTOM_ACTION")).toBe("CUSTOM_ACTION");
  });
});

describe("isSecureCookieEnv", () => {
  test("uses the Convex URL scheme when configured", () => {
    expect(isSecureCookieEnv("https://convex.example.com", "development")).toBe(
      true,
    );
    expect(isSecureCookieEnv("http://127.0.0.1:3210", "production")).toBe(
      false,
    );
  });

  test("falls back to NODE_ENV production check when Convex URL is absent", () => {
    expect(isSecureCookieEnv(undefined, "production")).toBe(true);
    expect(isSecureCookieEnv(undefined, "development")).toBe(false);
    expect(isSecureCookieEnv("", "production")).toBe(true);
    expect(isSecureCookieEnv("", undefined)).toBe(false);
  });
});
