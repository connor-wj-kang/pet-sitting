import { describe, expect, test, vi } from "vitest";

import { api } from "../_generated/api";
import { recordAuditLog } from "../lib/audit";
import {
  createTestConvex,
  expectConvexError,
  signUpTestAdmin,
} from "../test.setup";

describe("audits", () => {
  test("requires admin authentication for audits.admin.list", async () => {
    const t = createTestConvex();

    await expectConvexError(
      t.query(api.audits.admin.list, {
        paginationOpts: { cursor: null, numItems: 20 },
      }),
      {
        code: "UNAUTHORIZED",
        message: "请先登录管理后台",
      },
    );
  });

  test("filters audit logs by action, resourceType, and search with newest-first pagination", async () => {
    vi.setSystemTime(new Date("2026-12-09T01:00:00.000Z"));
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);
    await t.run(async (ctx) => {
      await recordAuditLog(ctx, {
        action: "USER_DISABLED",
        actor: "ops_alice",
        detail: "违规发布广告",
        resourceId: "user_101",
        resourceType: "user",
      });
    });

    vi.setSystemTime(new Date("2026-12-09T02:00:00.000Z"));
    await t.run(async (ctx) => {
      await recordAuditLog(ctx, {
        action: "LEAD_UPDATED",
        actor: "ops_bob",
        detail: "已加微信跟进朗润园客户",
        resourceId: "lead_202",
        resourceType: "lead",
      });
    });

    vi.setSystemTime(new Date("2026-12-09T03:00:00.000Z"));
    await t.run(async (ctx) => {
      await recordAuditLog(ctx, {
        action: "LEAD_UPDATED",
        actor: "ops_alice",
        detail: "补充联系方式",
        resourceId: "lead_303",
        resourceType: "pilot_lead",
      });
    });

    vi.setSystemTime(new Date("2026-12-09T04:00:00.000Z"));
    await t.run(async (ctx) => {
      await recordAuditLog(ctx, {
        action: "REFUND_APPROVED",
        actor: "superadmin",
        detail: "服务未开始原路退款",
        resourceId: "refund_404",
        resourceType: "refund",
      });
    });

    const page1 = await asAdmin.query(api.audits.admin.list, {
      paginationOpts: { cursor: null, numItems: 2 },
      resourceType: "   ",
      search: "   ",
    });
    expect(page1.isDone).toBe(false);
    expect(page1.page.map((entry) => entry.resourceId)).toEqual([
      "refund_404",
      "lead_303",
    ]);

    const page2 = await asAdmin.query(api.audits.admin.list, {
      paginationOpts: { cursor: page1.continueCursor, numItems: 3 },
    });
    expect(page2.isDone).toBe(true);
    expect(page2.page.map((entry) => entry.resourceId)).toEqual([
      "lead_202",
      "user_101",
    ]);

    const byAction = await asAdmin.query(api.audits.admin.list, {
      action: "LEAD_UPDATED",
      paginationOpts: { cursor: null, numItems: 10 },
    });
    expect(byAction.page.map((entry) => entry.resourceId)).toEqual([
      "lead_303",
      "lead_202",
    ]);

    const byResourceType = await asAdmin.query(api.audits.admin.list, {
      paginationOpts: { cursor: null, numItems: 10 },
      resourceType: "  lead  ",
    });
    expect(byResourceType.page.map((entry) => entry.resourceId)).toEqual([
      "lead_202",
    ]);

    const byActionAndResourceType = await asAdmin.query(api.audits.admin.list, {
      action: "LEAD_UPDATED",
      paginationOpts: { cursor: null, numItems: 10 },
      resourceType: "lead",
    });
    expect(
      byActionAndResourceType.page.map((entry) => entry.resourceId),
    ).toEqual(["lead_202"]);

    const searchByActor = await asAdmin.query(api.audits.admin.list, {
      paginationOpts: { cursor: null, numItems: 10 },
      search: "OPS_ALICE",
    });
    expect(searchByActor.page.map((entry) => entry.resourceId)).toEqual([
      "lead_303",
      "user_101",
    ]);

    const searchByDetail = await asAdmin.query(api.audits.admin.list, {
      paginationOpts: { cursor: null, numItems: 10 },
      search: "朗润园",
    });
    expect(searchByDetail.page.map((entry) => entry.resourceId)).toEqual([
      "lead_202",
    ]);

    const searchByActionAndId = await asAdmin.query(api.audits.admin.list, {
      action: "REFUND_APPROVED",
      paginationOpts: { cursor: null, numItems: 10 },
      search: "404",
    });
    expect(searchByActionAndId.page.map((entry) => entry.resourceId)).toEqual([
      "refund_404",
    ]);

    const searchNoMatch = await asAdmin.query(api.audits.admin.list, {
      paginationOpts: { cursor: null, numItems: 10 },
      resourceType: "refund",
      search: "不存在关键词",
    });
    expect(searchNoMatch.page).toEqual([]);

    const boundedOversized = await asAdmin.query(api.audits.admin.list, {
      action: "LEAD_UPDATED",
      paginationOpts: {
        cursor: null,
        maximumRowsRead: 5000,
        numItems: 500,
      },
      resourceType: "lead",
      search: "朗润园",
    });
    expect(boundedOversized.page.map((entry) => entry.resourceId)).toEqual([
      "lead_202",
    ]);

    const boundedSmallRead = await asAdmin.query(api.audits.admin.list, {
      paginationOpts: {
        cursor: null,
        maximumRowsRead: 1,
        numItems: 10,
      },
      search: "ops_alice",
    });
    expect(boundedSmallRead.isDone).toBe(false);
    expect(boundedSmallRead.page).toEqual([]);
  });
});
