import type { ConvexTestingHelper } from "convex-helpers/testing";

import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { api as externalApi } from "@/api-spec/api";
import { api } from "@/convex/_generated/api";

import { createBackendTestHelper } from "./helpers";

describe("leads (local backend)", () => {
  let t: ConvexTestingHelper;

  beforeEach(() => {
    t = createBackendTestHelper();
  });

  afterEach(async () => {
    try {
      await t.mutation(api.testingFunctions.clearAll, {});
    } finally {
      await t.close();
    }
  });

  test("supports full lead lifecycle through generated and external api specs", async () => {
    const created = await t.mutation(externalApi.leads.public.create, {
      community: "朗润园",
      name: "张女士",
      note: "春节需要喂猫",
      phone: "138-0013-8000",
      role: "owner",
      source: "website",
    });

    expect(created.status).toBe("NEW");
    expect(created.message).toBe("已收到申请，运营将尽快与您联系");

    await expect(
      t.mutation(externalApi.leads.public.create, {
        name: "张女士",
        phone: "13800138000",
        role: "owner",
      }),
    ).rejects.toThrow();

    const listed = await t.query(externalApi.leads.admin.list, {
      paginationOpts: { cursor: null, numItems: 20 },
      role: "owner",
      status: "NEW",
    });

    expect(listed.isDone).toBe(true);
    expect(listed.page).toHaveLength(1);
    expect(listed.page[0]?.phone).toBe("13800138000");

    const byPhone = await t.query(externalApi.leads.admin.list, {
      paginationOpts: { cursor: null, numItems: 20 },
      search: "13800138000",
    });

    expect(byPhone.page).toHaveLength(1);
    expect(byPhone.page[0]?._id).toBe(created.id);

    const updated = await t.mutation(externalApi.leads.admin.update, {
      adminNote: "已联系确认时间",
      id: created.id,
      status: "CONTACTED",
    });

    expect(updated.status).toBe("CONTACTED");
    expect(updated.adminNote).toBe("已联系确认时间");
    expect(updated.contactedAt).not.toBeNull();

    const stats = await t.query(externalApi.leads.admin.stats, {});

    expect(stats).toEqual({
      closed: 0,
      contacted: 1,
      new: 0,
      owner: 1,
      student: 0,
      total: 1,
    });

    const removed = await t.mutation(api.leads.admin.remove, {
      id: created.id,
    });

    expect(removed).toEqual({ deleted: true, id: created.id });

    const afterDelete = await t.query(externalApi.leads.admin.get, {
      id: created.id,
    });

    expect(afterDelete).toBeNull();
  });
});
