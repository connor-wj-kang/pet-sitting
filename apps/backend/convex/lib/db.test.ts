import { describe, expect, test } from "vitest";

import { createTestConvex } from "../test.setup";
import { batchGetById, clampInt, getDocByRawIdOrThrow } from "./db";
import { parseAppError } from "./errors";

describe("lib/db", () => {
  test("batchGetById deduplicates IDs, skips missing records, and handles empty input", async () => {
    const t = createTestConvex();

    await t.run(async (ctx) => {
      expect(await batchGetById(ctx.db, "leads", [])).toEqual(new Map());

      const now = Date.now();
      const leadA = await ctx.db.insert("leads", {
        adminNote: "",
        community: "朗润园",
        contactedAt: null,
        name: "林同学",
        note: "",
        phone: "13800138001",
        role: "owner",
        source: "test",
        status: "NEW",
        updatedAt: now,
      });
      const leadB = await ctx.db.insert("leads", {
        adminNote: "",
        community: "燕园社区",
        contactedAt: null,
        name: "周同学",
        note: "",
        phone: "13800138002",
        role: "student",
        source: "test",
        status: "NEW",
        updatedAt: now,
      });
      const deletedLead = await ctx.db.insert("leads", {
        adminNote: "",
        community: "万柳书院",
        contactedAt: null,
        name: "已删除",
        note: "",
        phone: "13800138003",
        role: "owner",
        source: "test",
        status: "NEW",
        updatedAt: now,
      });

      await ctx.db.delete("leads", deletedLead);

      const map = await batchGetById(ctx.db, "leads", [
        leadA,
        leadA,
        deletedLead,
        leadB,
      ]);

      expect(map.size).toBe(2);
      expect(map.get(leadA)?.name).toBe("林同学");
      expect(map.get(leadB)?.name).toBe("周同学");
      expect(map.has(deletedLead)).toBe(false);
    });
  });

  test("getDocByRawIdOrThrow normalizes IDs and throws NOT_FOUND for invalid or deleted records", async () => {
    const t = createTestConvex();

    await t.run(async (ctx) => {
      const leadId = await ctx.db.insert("leads", {
        adminNote: "",
        community: "燕园社区",
        contactedAt: null,
        name: "陈宠主",
        note: "",
        phone: "13800138009",
        role: "owner",
        source: "test",
        status: "NEW",
        updatedAt: Date.now(),
      });

      const found = await getDocByRawIdOrThrow(
        ctx,
        "leads",
        `  ${leadId}  `,
        "线索不存在",
      );

      expect(found._id).toBe(leadId);
      expect(found.name).toBe("陈宠主");

      await expect(
        getDocByRawIdOrThrow(ctx, "leads", "not-a-valid-id", "线索不存在"),
      ).rejects.toSatisfy(
        (error: unknown) =>
          parseAppError(error)?.code === "NOT_FOUND" &&
          parseAppError(error)?.message === "线索不存在",
      );

      await ctx.db.delete("leads", leadId);

      await expect(
        getDocByRawIdOrThrow(ctx, "leads", leadId as string),
      ).rejects.toSatisfy(
        (error: unknown) =>
          parseAppError(error)?.code === "NOT_FOUND" &&
          parseAppError(error)?.message === "记录不存在",
      );

      const auditId = await ctx.db.insert("adminAuditLogs", {
        action: "LEAD_UPDATED",
        actor: "admin",
        detail: "",
        resourceId: "res_1",
        resourceType: "lead",
      });

      await expect(
        getDocByRawIdOrThrow(ctx, "leads", auditId, "非线索ID"),
      ).rejects.toSatisfy(
        (error: unknown) =>
          parseAppError(error)?.code === "NOT_FOUND" &&
          parseAppError(error)?.message === "非线索ID",
      );
    });
  });

  test("clampInt clamps finite values, truncates floats, and falls back to defaultValue", () => {
    const bounds = { defaultValue: 20, max: 100, min: 1 };

    expect(clampInt(undefined, bounds)).toBe(20);
    expect(clampInt(Number.NaN, bounds)).toBe(20);
    expect(clampInt(Number.POSITIVE_INFINITY, bounds)).toBe(20);
    expect(clampInt(Number.NEGATIVE_INFINITY, bounds)).toBe(20);
    expect(clampInt(0, bounds)).toBe(1);
    expect(clampInt(-50, bounds)).toBe(1);
    expect(clampInt(150, bounds)).toBe(100);
    expect(clampInt(42.9, bounds)).toBe(42);
    expect(clampInt(1, bounds)).toBe(1);
    expect(clampInt(100, bounds)).toBe(100);
    expect(
      Object.is(clampInt(-0, { defaultValue: 5, max: 10, min: 0 }), 0),
    ).toBe(true);
  });
});
