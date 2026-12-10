import { ConvexError } from "convex/values";
import { describe, expect, test } from "vitest";

import { createTestConvex } from "../test.setup";
import { recordAuditLog } from "./audit";
import { createAppError, getAppErrorHttpStatus, parseAppError } from "./errors";
import {
  isValidChinaIdNumber,
  maskIdNumber,
  maskName,
  maskPhone,
  maskStudentNo,
} from "./pii";
import { charLength, normalizeTrimmed, truncateChars } from "./text";

describe("lib/pii", () => {
  test("masks ID numbers safely across short and full lengths", () => {
    expect(maskIdNumber("")).toBe("");
    expect(maskIdNumber("1234567")).toBe("*******");
    expect(maskIdNumber("  12345678  ")).toBe("123*5678");
    expect(maskIdNumber(" 11010519491231002x ")).toBe("110***********002X");
  });

  test("masks phone numbers after stripping formatting characters", () => {
    expect(maskPhone("")).toBe("");
    expect(maskPhone("123-456")).toBe("******");
    expect(maskPhone("1234567")).toBe("1234567");
    expect(maskPhone(" 138-0013-8000 ")).toBe("138****8000");
  });

  test("masks names across 0, 1, 2, 3, and multi-character Unicode inputs", () => {
    expect(maskName("   ")).toBe("");
    expect(maskName("张")).toBe("*");
    expect(maskName(" 张三 ")).toBe("张*");
    expect(maskName("张无忌")).toBe("张*忌");
    expect(maskName("欧阳修远")).toBe("欧**远");
    expect(maskName("🐶中🐱")).toBe("🐶*🐱");
  });

  test("masks student numbers while preserving only the last 4 chars when longer", () => {
    expect(maskStudentNo("")).toBe("");
    expect(maskStudentNo("2026")).toBe("****");
    expect(maskStudentNo(" 2026001234 ")).toBe("******1234");
  });

  test("validates 18-digit mainland China resident ID checksums", () => {
    expect(isValidChinaIdNumber("11010519491231002X")).toBe(true);
    expect(isValidChinaIdNumber(" 11010519491231002x ")).toBe(true);
    expect(isValidChinaIdNumber("110101199003070011")).toBe(true);

    expect(isValidChinaIdNumber("110105194912310029")).toBe(false);
    expect(isValidChinaIdNumber("11010519491231002")).toBe(false);
    expect(isValidChinaIdNumber("11010519491231002XX")).toBe(false);
    expect(isValidChinaIdNumber("ABCDEFGHIJKLMNOPQR")).toBe(false);
  });
});

describe("lib/text", () => {
  test("counts Unicode code points, truncates cleanly, and trims optional text", () => {
    expect(charLength("")).toBe(0);
    expect(charLength("abc中文🐶🐱")).toBe(7);

    expect(truncateChars("hello", 5)).toBe("hello");
    expect(truncateChars("hello", 10)).toBe("hello");
    expect(truncateChars("🐶🐱🐰🦊", 2)).toBe("🐶🐱");

    expect(normalizeTrimmed(undefined)).toBe("");
    expect(normalizeTrimmed("   ")).toBe("");
    expect(normalizeTrimmed("  hello world  ")).toBe("hello world");
  });
});

describe("lib/errors edge cases", () => {
  test("handles array, numeric message, and all error code roundtrips", () => {
    expect(parseAppError(new ConvexError([]))).toBeNull();
    expect(
      parseAppError(new ConvexError({ code: "CONFLICT", message: 123 })),
    ).toBeNull();

    const conflict = createAppError("CONFLICT", "状态冲突");
    expect(parseAppError(conflict)).toEqual({
      code: "CONFLICT",
      message: "状态冲突",
    });
    expect(getAppErrorHttpStatus("CONFLICT")).toBe(409);
  });
});

describe("lib/audit", () => {
  test("defaults blank actor, handles omitted detail, and truncates long details to 1000 chars", async () => {
    const t = createTestConvex();

    await t.run(async (ctx) => {
      await recordAuditLog(ctx, {
        action: "FEE_RULE_UPDATED",
        actor: "   ",
        resourceId: "  rule_1  ",
        resourceType: "  fee_rule  ",
      });

      await recordAuditLog(ctx, {
        action: "USER_DISABLED",
        actor: "  ops_admin  ",
        detail: `  ${"注".repeat(1200)}  `,
        resourceId: "user_1",
        resourceType: "user",
      });
    });

    const rows = await t.run(async (ctx) => {
      return await ctx.db.query("adminAuditLogs").order("asc").take(10);
    });

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      action: "FEE_RULE_UPDATED",
      actor: "admin",
      detail: "",
      resourceId: "rule_1",
      resourceType: "fee_rule",
    });
    expect(rows[1]).toMatchObject({
      action: "USER_DISABLED",
      actor: "ops_admin",
      resourceId: "user_1",
      resourceType: "user",
    });
    expect(charLength(rows[1]?.detail ?? "")).toBe(1000);
  });
});
