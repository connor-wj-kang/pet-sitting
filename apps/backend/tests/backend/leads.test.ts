import { ConvexHttpClient } from "convex/browser";
import { describe, expect, test } from "vitest";

import { api as externalApi } from "@/api-spec/api";
import { api } from "@/convex/_generated/api";

import {
  createAuthenticatedAdminClient,
  useBackendTestHelper,
} from "./helpers";
import { getLocalTestBackendUrl } from "./urlGuard";

describe("leads (local backend)", () => {
  useBackendTestHelper();

  test("supports full lead lifecycle with public creation and Convex Auth admin guards", async () => {
    const publicClient = new ConvexHttpClient(getLocalTestBackendUrl(), {
      skipConvexDeploymentUrlCheck: true,
    });

    const created = await publicClient.mutation(
      externalApi.leads.public.create,
      {
        community: "朗润园",
        name: "张女士",
        note: "春节需要喂猫",
        phone: "138-0013-8000",
        role: "owner",
        source: "website",
      },
    );

    expect(created.status).toBe("NEW");
    expect(created.message).toBe("已收到申请，运营将尽快与您联系");

    await expect(
      publicClient.mutation(externalApi.leads.public.create, {
        name: "张女士",
        phone: "13800138000",
        role: "owner",
      }),
    ).rejects.toThrow();

    await expect(
      publicClient.query(externalApi.leads.admin.stats, {}),
    ).rejects.toThrow();

    const adminClient = await createAuthenticatedAdminClient();

    const listed = await adminClient.query(externalApi.leads.admin.list, {
      paginationOpts: { cursor: null, numItems: 20 },
      role: "owner",
      status: "NEW",
    });

    expect(listed.isDone).toBe(true);
    expect(listed.page).toHaveLength(1);
    expect(listed.page[0]?.phone).toBe("13800138000");

    const byPhone = await adminClient.query(externalApi.leads.admin.list, {
      paginationOpts: { cursor: null, numItems: 20 },
      search: "13800138000",
    });

    expect(byPhone.page).toHaveLength(1);
    expect(byPhone.page[0]?._id).toBe(created.id);

    const updated = await adminClient.mutation(externalApi.leads.admin.update, {
      adminNote: "已联系确认时间",
      id: created.id,
      status: "CONTACTED",
    });

    expect(updated.status).toBe("CONTACTED");
    expect(updated.adminNote).toBe("已联系确认时间");
    expect(updated.contactedAt).not.toBeNull();

    const stats = await adminClient.query(externalApi.leads.admin.stats, {});

    expect(stats).toEqual({
      closed: 0,
      contacted: 1,
      new: 0,
      owner: 1,
      student: 0,
      total: 1,
    });

    const adminCreated = await adminClient.mutation(api.leads.admin.create, {
      community: "望京",
      name: "后台录入客户",
      note: "线下电话咨询",
      phone: "138-0013-8000",
      role: "student",
    });

    expect(adminCreated.status).toBe("NEW");

    const adminCreatedDoc = await adminClient.query(
      externalApi.leads.admin.get,
      {
        id: adminCreated.id,
      },
    );
    expect(adminCreatedDoc).toMatchObject({
      name: "后台录入客户",
      phone: "13800138000",
      role: "student",
      source: "admin",
      status: "NEW",
    });

    const removedAdminCreated = await adminClient.mutation(
      api.leads.admin.remove,
      {
        id: adminCreated.id,
      },
    );
    expect(removedAdminCreated).toEqual({
      deleted: true,
      id: adminCreated.id,
    });

    const removed = await adminClient.mutation(api.leads.admin.remove, {
      id: created.id,
    });

    expect(removed).toEqual({ deleted: true, id: created.id });

    const afterDelete = await adminClient.query(externalApi.leads.admin.get, {
      id: created.id,
    });

    expect(afterDelete).toBeNull();
  });
});
