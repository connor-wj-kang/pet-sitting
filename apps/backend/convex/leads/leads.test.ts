import { ConvexError } from "convex/values";
import { afterEach, describe, expect, test, vi } from "vitest";

import { api, internal } from "../_generated/api";
import { createTestConvex, signUpTestAdmin } from "../test.setup";

const expectConvexErrorData = (
  error: unknown,
  expected: { code: string; message: string },
): void => {
  expect(error).toBeInstanceOf(ConvexError);
  expect((error as ConvexError<typeof expected>).data).toEqual(expected);
};

const expectConvexError = async (
  promise: Promise<unknown>,
  expected: { code: string; message: string },
): Promise<void> => {
  try {
    await promise;
    expect.unreachable("Expected ConvexError to be thrown");
  } catch (error) {
    expectConvexErrorData(error, expected);
  }
};

describe("leads", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("rejects unauthenticated calls to leads.admin.* while allowing public lead creation", async () => {
    const t = createTestConvex();

    const created = await t.mutation(api.leads.public.create, {
      community: "朗润园",
      name: "公开访客",
      phone: "13800138999",
      role: "owner",
    });
    expect(created.status).toBe("NEW");

    const unauthorized = {
      code: "UNAUTHORIZED",
      message: "请先登录管理后台",
    };

    await expectConvexError(
      t.query(api.leads.admin.get, { id: created.id }),
      unauthorized,
    );
    await expectConvexError(
      t.query(api.leads.admin.list, {
        paginationOpts: { cursor: null, numItems: 20 },
      }),
      unauthorized,
    );
    await expectConvexError(t.query(api.leads.admin.stats, {}), unauthorized);
    await expectConvexError(
      t.mutation(api.leads.admin.update, {
        id: created.id,
        status: "CONTACTED",
      }),
      unauthorized,
    );
    await expectConvexError(
      t.mutation(api.leads.admin.remove, { id: created.id }),
      unauthorized,
    );
  });

  test("creates a normalized lead with defaults and updates aggregate stats", async () => {
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);

    const created = await t.mutation(api.leads.public.create, {
      community: "  朗润园  ",
      name: "  张女士  ",
      note: "  周末需要喂猫  ",
      phone: " 138-0013-8000 ",
      role: "owner",
      source: "   ",
    });

    expect(created.id).toBeTruthy();
    expect(created.status).toBe("NEW");
    expect(created.message).toBe("已收到申请，运营将尽快与您联系");

    const doc = await asAdmin.query(api.leads.admin.get, { id: created.id });

    expect(doc).not.toBeNull();
    expect(doc).toMatchObject({
      adminNote: "",
      community: "朗润园",
      contactedAt: null,
      name: "张女士",
      note: "周末需要喂猫",
      phone: "13800138000",
      role: "owner",
      source: "website",
      status: "NEW",
    });

    const stats = await asAdmin.query(api.leads.admin.stats, {});

    expect(stats).toEqual({
      closed: 0,
      contacted: 0,
      new: 1,
      owner: 1,
      student: 0,
      total: 1,
    });
  });

  test("validates required fields and character length limits", async () => {
    const t = createTestConvex();

    await expectConvexError(
      t.mutation(api.leads.public.create, {
        name: "   ",
        phone: "13800138000",
        role: "owner",
      }),
      {
        code: "VALIDATION_ERROR",
        message: "请填写姓名（40字以内）",
      },
    );

    await expectConvexError(
      t.mutation(api.leads.public.create, {
        name: "张".repeat(41),
        phone: "13800138000",
        role: "owner",
      }),
      {
        code: "VALIDATION_ERROR",
        message: "请填写姓名（40字以内）",
      },
    );

    await expectConvexError(
      t.mutation(api.leads.public.create, {
        name: "张女士",
        phone: "+86 13800138000",
        role: "owner",
      }),
      {
        code: "VALIDATION_ERROR",
        message: "请填写有效的中国大陆手机号",
      },
    );

    await expectConvexError(
      t.mutation(api.leads.public.create, {
        community: "园".repeat(81),
        name: "张女士",
        phone: "13800138000",
        role: "owner",
      }),
      {
        code: "VALIDATION_ERROR",
        message: "小区或学校名称过长",
      },
    );

    await expectConvexError(
      t.mutation(api.leads.public.create, {
        name: "张女士",
        note: "猫".repeat(501),
        phone: "13800138000",
        role: "owner",
      }),
      {
        code: "VALIDATION_ERROR",
        message: "备注请控制在 500 字以内",
      },
    );

    await expectConvexError(
      t.mutation(api.leads.public.create, {
        name: "张女士",
        phone: "13800138000",
        role: "owner",
        source: "a".repeat(41),
      }),
      {
        code: "VALIDATION_ERROR",
        message: "来源标识无效",
      },
    );
  });

  test("rate-limits duplicate phone submissions within 24 hours and resets after the window", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T00:00:00.000Z"));

    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);

    await expectConvexError(
      t.mutation(api.leads.public.create, {
        name: "   ",
        phone: "13800138000",
        role: "owner",
      }),
      {
        code: "VALIDATION_ERROR",
        message: "请填写姓名（40字以内）",
      },
    );

    const created = await t.mutation(api.leads.public.create, {
      name: "张女士",
      phone: "13800138000",
      role: "owner",
    });

    await expectConvexError(
      t.mutation(api.leads.public.create, {
        name: "李同学",
        phone: "138-0013-8000",
        role: "student",
      }),
      {
        code: "RATE_LIMITED",
        message: "该手机号近期已提交过申请，请等待运营联系",
      },
    );

    const otherPhone = await t.mutation(api.leads.public.create, {
      name: "王先生",
      phone: "13900139000",
      role: "owner",
    });
    expect(otherPhone.status).toBe("NEW");

    await asAdmin.mutation(api.leads.admin.remove, { id: created.id });

    vi.advanceTimersByTime(24 * 60 * 60 * 1000 - 1);

    await expectConvexError(
      t.mutation(api.leads.public.create, {
        name: "张女士",
        phone: "13800138000",
        role: "student",
      }),
      {
        code: "RATE_LIMITED",
        message: "该手机号近期已提交过申请，请等待运营联系",
      },
    );

    vi.advanceTimersByTime(2);

    const resubmitted = await t.mutation(api.leads.public.create, {
      name: "张女士",
      phone: "13800138000",
      role: "student",
    });

    expect(resubmitted.status).toBe("NEW");

    await expectConvexError(
      t.mutation(api.leads.public.create, {
        name: "张女士",
        phone: "13800138000",
        role: "owner",
      }),
      {
        code: "RATE_LIMITED",
        message: "该手机号近期已提交过申请，请等待运营联系",
      },
    );
  });

  test("allows only one lead when duplicate phone submissions run concurrently", async () => {
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);

    const results = await Promise.allSettled([
      t.mutation(api.leads.public.create, {
        name: "张女士",
        phone: "13800138888",
        role: "owner",
      }),
      t.mutation(api.leads.public.create, {
        name: "李同学",
        phone: "138-0013-8888",
        role: "student",
      }),
    ]);

    const fulfilled = results.filter((result) => result.status === "fulfilled");
    const rejected = results.filter((result) => result.status === "rejected");

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(fulfilled[0]?.value.status).toBe("NEW");
    expectConvexErrorData(rejected[0]?.reason, {
      code: "RATE_LIMITED",
      message: "该手机号近期已提交过申请，请等待运营联系",
    });
    expect((await asAdmin.query(api.leads.admin.stats, {})).total).toBe(1);
  });

  test("paginates leads with status, role, substring, and exact phone search", async () => {
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);

    const first = await t.mutation(api.leads.public.create, {
      community: "朗润园",
      name: "张女士",
      note: "家里有两只布偶猫",
      phone: "13800138001",
      role: "owner",
      source: "website",
    });

    const second = await t.mutation(api.leads.public.create, {
      community: "北京海淀",
      name: "李同学",
      note: "周末可以上门喂养",
      phone: "13911223344",
      role: "student",
      source: "campaign",
    });

    await asAdmin.mutation(api.leads.admin.update, {
      adminNote: "已加微信沟通",
      id: second.id,
      status: "CONTACTED",
    });

    const all = await asAdmin.query(api.leads.admin.list, {
      paginationOpts: { cursor: null, numItems: 20 },
    });
    expect(all.isDone).toBe(true);
    expect(all.page.map((item) => item._id)).toEqual([second.id, first.id]);

    const onlyNew = await asAdmin.query(api.leads.admin.list, {
      paginationOpts: { cursor: null, numItems: 20 },
      status: "NEW",
    });
    expect(onlyNew.page.map((item) => item._id)).toEqual([first.id]);

    const onlyStudent = await asAdmin.query(api.leads.admin.list, {
      paginationOpts: { cursor: null, numItems: 20 },
      role: "student",
    });
    expect(onlyStudent.page.map((item) => item._id)).toEqual([second.id]);

    const combined = await asAdmin.query(api.leads.admin.list, {
      paginationOpts: { cursor: null, numItems: 20 },
      role: "student",
      status: "CONTACTED",
    });
    expect(combined.page.map((item) => item._id)).toEqual([second.id]);

    const searchByPhoneSuffix = await asAdmin.query(api.leads.admin.list, {
      paginationOpts: { cursor: null, numItems: 20 },
      search: "38001",
    });
    expect(searchByPhoneSuffix.page.map((item) => item._id)).toEqual([
      first.id,
    ]);

    const searchByExactPhone = await asAdmin.query(api.leads.admin.list, {
      paginationOpts: { cursor: null, numItems: 20 },
      search: "138-0013-8001",
    });
    expect(searchByExactPhone.page.map((item) => item._id)).toEqual([first.id]);

    const exactPhoneFilteredOut = await asAdmin.query(api.leads.admin.list, {
      paginationOpts: { cursor: null, numItems: 20 },
      role: "student",
      search: "13800138001",
    });
    expect(exactPhoneFilteredOut.page).toEqual([]);

    const searchByAdminNote = await asAdmin.query(api.leads.admin.list, {
      paginationOpts: { cursor: null, numItems: 20 },
      search: "加微信",
    });
    expect(searchByAdminNote.page.map((item) => item._id)).toEqual([second.id]);

    const firstPage = await asAdmin.query(api.leads.admin.list, {
      paginationOpts: { cursor: null, numItems: 1 },
    });
    expect(firstPage.isDone).toBe(false);
    expect(firstPage.page.map((item) => item._id)).toEqual([second.id]);

    const secondPage = await asAdmin.query(api.leads.admin.list, {
      paginationOpts: { cursor: firstPage.continueCursor, numItems: 1 },
    });
    expect(secondPage.page.map((item) => item._id)).toEqual([first.id]);
  });

  test("preserves newest-first ordering and pagination across roles when filtering by status alone", async () => {
    vi.useFakeTimers();
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);

    vi.setSystemTime(new Date("2026-12-01T00:00:01.000Z"));
    const oldestOwner = await t.mutation(api.leads.public.create, {
      community: "朗润园",
      name: "赵女士",
      phone: "13800138101",
      role: "owner",
    });

    vi.setSystemTime(new Date("2026-12-01T00:00:02.000Z"));
    const middleStudent = await t.mutation(api.leads.public.create, {
      community: "朗润园附近",
      name: "钱同学",
      phone: "13800138102",
      role: "student",
    });

    vi.setSystemTime(new Date("2026-12-01T00:00:03.000Z"));
    const newestOwner = await t.mutation(api.leads.public.create, {
      community: "朗润园北门",
      name: "孙先生",
      phone: "13800138103",
      role: "owner",
    });

    const allNew = await asAdmin.query(api.leads.admin.list, {
      paginationOpts: { cursor: null, numItems: 20 },
      status: "NEW",
    });
    expect(allNew.isDone).toBe(true);
    expect(allNew.page.map((item) => item._id)).toEqual([
      newestOwner.id,
      middleStudent.id,
      oldestOwner.id,
    ]);

    const page1 = await asAdmin.query(api.leads.admin.list, {
      paginationOpts: { cursor: null, numItems: 2 },
      status: "NEW",
    });
    expect(page1.isDone).toBe(false);
    expect(page1.page.map((item) => item._id)).toEqual([
      newestOwner.id,
      middleStudent.id,
    ]);

    const page2 = await asAdmin.query(api.leads.admin.list, {
      paginationOpts: { cursor: page1.continueCursor, numItems: 2 },
      status: "NEW",
    });
    expect(page2.isDone).toBe(true);
    expect(page2.page.map((item) => item._id)).toEqual([oldestOwner.id]);

    const searchedPage1 = await asAdmin.query(api.leads.admin.list, {
      paginationOpts: { cursor: null, numItems: 2 },
      search: "朗润园",
      status: "NEW",
    });
    expect(searchedPage1.isDone).toBe(false);
    expect(searchedPage1.page.map((item) => item._id)).toEqual([
      newestOwner.id,
      middleStudent.id,
    ]);

    const searchedPage2 = await asAdmin.query(api.leads.admin.list, {
      paginationOpts: { cursor: searchedPage1.continueCursor, numItems: 2 },
      search: "朗润园",
      status: "NEW",
    });
    expect(searchedPage2.isDone).toBe(true);
    expect(searchedPage2.page.map((item) => item._id)).toEqual([
      oldestOwner.id,
    ]);
  });

  test("updates status, admin notes, contactedAt, short-circuits no-ops, records audits, and removes leads", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T00:00:00.000Z"));

    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);

    const emptyStats = await asAdmin.query(api.leads.admin.stats, {});
    expect(emptyStats).toEqual({
      closed: 0,
      contacted: 0,
      new: 0,
      owner: 0,
      student: 0,
      total: 0,
    });

    const created = await t.mutation(api.leads.public.create, {
      name: "王先生",
      phone: "13900139000",
      role: "owner",
    });

    vi.advanceTimersByTime(60_000);

    const contactedWithoutNote = await asAdmin.mutation(
      api.leads.admin.update,
      {
        id: created.id,
        status: "CONTACTED",
      },
    );

    expect(contactedWithoutNote.status).toBe("CONTACTED");
    expect(contactedWithoutNote.contactedAt).not.toBeNull();

    const firstContactedAt = contactedWithoutNote.contactedAt;

    vi.advanceTimersByTime(60_000);

    const contacted = await asAdmin.mutation(api.leads.admin.update, {
      adminNote: "  首次电话回访完成  ",
      id: created.id,
      status: "CONTACTED",
    });

    expect(contacted.status).toBe("CONTACTED");
    expect(contacted.adminNote).toBe("首次电话回访完成");
    expect(contacted.contactedAt).toBe(firstContactedAt);

    const contactedUpdatedAt = contacted.updatedAt;

    vi.advanceTimersByTime(60_000);

    const noop = await asAdmin.mutation(api.leads.admin.update, {
      adminNote: "  首次电话回访完成  ",
      id: created.id,
      status: "CONTACTED",
    });

    expect(noop.updatedAt).toBe(contactedUpdatedAt);

    vi.advanceTimersByTime(60_000);

    const noteOnly = await asAdmin.mutation(api.leads.admin.update, {
      adminNote: "二次沟通补充",
      id: created.id,
    });
    expect(noteOnly.adminNote).toBe("二次沟通补充");
    expect(noteOnly.status).toBe("CONTACTED");
    expect(noteOnly.updatedAt).toBeGreaterThan(contactedUpdatedAt);
    expect(await asAdmin.query(api.leads.admin.stats, {})).toEqual({
      closed: 0,
      contacted: 1,
      new: 0,
      owner: 1,
      student: 0,
      total: 1,
    });

    const closed = await asAdmin.mutation(api.leads.admin.update, {
      id: created.id,
      status: "CLOSED",
    });

    expect(closed.status).toBe("CLOSED");
    expect(closed.contactedAt).toBe(firstContactedAt);

    expect(await asAdmin.query(api.leads.admin.stats, {})).toEqual({
      closed: 1,
      contacted: 0,
      new: 0,
      owner: 1,
      student: 0,
      total: 1,
    });

    await expectConvexError(
      asAdmin.mutation(api.leads.admin.update, {
        adminNote: "备".repeat(1001),
        id: created.id,
      }),
      {
        code: "VALIDATION_ERROR",
        message: "跟进备注请控制在 1000 字以内",
      },
    );

    const removed = await asAdmin.mutation(api.leads.admin.remove, {
      id: created.id,
    });
    expect(removed).toEqual({ deleted: true, id: created.id });

    const auditLogs = await t.run(async (ctx) => {
      return await ctx.db
        .query("adminAuditLogs")
        .withIndex("by_resource_type", (q) => q.eq("resourceType", "lead"))
        .order("asc")
        .take(20);
    });

    expect(auditLogs.map((entry) => entry.action)).toEqual([
      "LEAD_UPDATED",
      "LEAD_UPDATED",
      "LEAD_UPDATED",
      "LEAD_UPDATED",
      "LEAD_REMOVED",
    ]);
    expect(auditLogs.every((entry) => entry.actor === "admin")).toBe(true);
    expect(auditLogs.every((entry) => entry.resourceId === created.id)).toBe(
      true,
    );

    expect(
      await asAdmin.query(api.leads.admin.get, { id: created.id }),
    ).toBeNull();
    expect(await asAdmin.query(api.leads.admin.stats, {})).toEqual({
      closed: 0,
      contacted: 0,
      new: 0,
      owner: 0,
      student: 0,
      total: 0,
    });

    await expectConvexError(
      asAdmin.mutation(api.leads.admin.remove, { id: created.id }),
      {
        code: "NOT_FOUND",
        message: "线索不存在或已被删除",
      },
    );
  });

  test("backfills aggregate stats idempotently for pre-existing leads", async () => {
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);

    await t.run(async (ctx) => {
      await ctx.db.insert("leads", {
        adminNote: "",
        community: "朗润园",
        contactedAt: null,
        name: "历史主人",
        note: "",
        phone: "13800138901",
        role: "owner",
        source: "website",
        status: "NEW",
        updatedAt: Date.now(),
      });
      await ctx.db.insert("leads", {
        adminNote: "已联系",
        community: "望京",
        contactedAt: Date.now(),
        name: "历史学生",
        note: "",
        phone: "13900139902",
        role: "student",
        source: "website",
        status: "CONTACTED",
        updatedAt: Date.now(),
      });
    });

    expect(await asAdmin.query(api.leads.admin.stats, {})).toEqual({
      closed: 0,
      contacted: 0,
      new: 0,
      owner: 0,
      student: 0,
      total: 0,
    });

    const firstRun = await t.mutation(internal.leads.ops.backfillStats, {});
    expect(firstRun).toEqual({ isDone: true, processed: 2 });

    const secondRun = await t.mutation(internal.leads.ops.backfillStats, {});
    expect(secondRun).toEqual({ isDone: true, processed: 2 });

    expect(await asAdmin.query(api.leads.admin.stats, {})).toEqual({
      closed: 0,
      contacted: 1,
      new: 1,
      owner: 1,
      student: 1,
      total: 2,
    });
  });
});
