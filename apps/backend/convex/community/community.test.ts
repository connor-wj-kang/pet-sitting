import { ConvexError } from "convex/values";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { Id } from "../_generated/dataModel";
import type { TestConvexInstance } from "../test.setup";

import { api } from "../_generated/api";
import { createTestConvex, signUpTestAdmin } from "../test.setup";
import { getRiskPriority, RISK_PRIORITY } from "./model";

const expectConvexError = async (
  promise: Promise<unknown>,
  expected: { code: string; message: string },
): Promise<void> => {
  try {
    await promise;
    expect.unreachable("Expected ConvexError to be thrown");
  } catch (error) {
    expect(error).toBeInstanceOf(ConvexError);
    expect((error as ConvexError<typeof expected>).data).toEqual(expected);
  }
};

const insertAuthor = async (
  t: TestConvexInstance,
  options: {
    avatarStorageId?: Id<"_storage"> | null;
    avatarUrl?: string;
    name: string;
    openId: string;
  },
): Promise<Id<"users">> => {
  return await t.run(async (ctx) => {
    return await ctx.db.insert("users", {
      acceptedCategories: ["FEEDING"],
      accountStatus: "ACTIVE",
      avatarStorageId: options.avatarStorageId ?? null,
      avatarUrl: options.avatarUrl ?? "",
      disabledAt: null,
      disabledReason: "",
      doneCount: 0,
      earlyBird: false,
      earlyBirdQuota: 10,
      earlyBirdUsed: 0,
      intro: "",
      locationUpdatedAt: null,
      maxDogWeightKg: 10,
      name: options.name,
      openId: options.openId,
      ownerVerified: true,
      phoneMask: "139****9000",
      rating: 5,
      school: "",
      serviceLatitude: null,
      serviceLongitude: null,
      serviceRadiusKm: 5,
      studentStatus: "UNVERIFIED",
      studentVerified: false,
      updatedAt: Date.now(),
      verificationExpiresAt: null,
    });
  });
};

const insertPost = async (
  t: TestConvexInstance,
  options: {
    authorId: Id<"users">;
    content: string;
    imageStorageIds?: Id<"_storage">[];
    imageUrls?: string[];
    moderationReason?: string;
    moderationRisk?: "HIGH" | "LOW" | "MEDIUM";
    moderationStatus?:
      "APPROVED" | "MACHINE_REVIEWING" | "PENDING" | "REJECTED";
    reviewNote?: string;
  },
): Promise<Id<"communityPosts">> => {
  const risk = options.moderationRisk ?? "LOW";

  return await t.run(async (ctx) => {
    return await ctx.db.insert("communityPosts", {
      authorId: options.authorId,
      content: options.content,
      hugCount: 3,
      imageStorageIds: options.imageStorageIds ?? [],
      imageUrls: options.imageUrls ?? [],
      milestoneText: "一起度过 100 天",
      moderationReason: options.moderationReason ?? "",
      moderationRisk: risk,
      moderationStatus: options.moderationStatus ?? "PENDING",
      mood: "HAPPY",
      petBreed: "布偶猫",
      petName: "年糕",
      reviewedAt: null,
      reviewedBy: "",
      reviewNote: options.reviewNote ?? "",
      riskPriority: getRiskPriority(risk),
      visibility: "PUBLIC",
    });
  });
};

describe("community moderation admin", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("maps risk levels to deterministic priority values", () => {
    expect(RISK_PRIORITY).toEqual({
      HIGH: 0,
      LOW: 2,
      MEDIUM: 1,
    });
    expect(getRiskPriority("HIGH")).toBe(0);
    expect(getRiskPriority("MEDIUM")).toBe(1);
    expect(getRiskPriority("LOW")).toBe(2);
  });

  test("rejects unauthenticated requests across all community admin endpoints", async () => {
    const t = createTestConvex();
    const authorId = await insertAuthor(t, {
      name: "陈女士",
      openId: "comm_unauth_owner",
    });
    const postId = await insertPost(t, {
      authorId,
      content: "晒猫日常",
    });

    await expectConvexError(
      t.query(api.community.admin.listPosts, {
        paginationOpts: { cursor: null, numItems: 10 },
      }),
      { code: "UNAUTHORIZED", message: "请先登录管理后台" },
    );
    await expectConvexError(
      t.mutation(api.community.admin.approvePost, { id: postId }),
      { code: "UNAUTHORIZED", message: "请先登录管理后台" },
    );
    await expectConvexError(
      t.mutation(api.community.admin.rejectPost, {
        id: postId,
        reason: "违规内容",
      }),
      { code: "UNAUTHORIZED", message: "请先登录管理后台" },
    );
  });

  test("orders PENDING queue HIGH -> MEDIUM -> LOW then FIFO, while other views sort newest-first", async () => {
    vi.useFakeTimers();
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);
    const authorId = await insertAuthor(t, {
      name: "林同学",
      openId: "comm_order_owner",
    });

    vi.setSystemTime(new Date("2026-12-01T00:00:01.000Z"));
    const lowOld = await insertPost(t, {
      authorId,
      content: "low-old",
      moderationRisk: "LOW",
      moderationStatus: "PENDING",
    });

    vi.setSystemTime(new Date("2026-12-01T00:00:02.000Z"));
    const medOld = await insertPost(t, {
      authorId,
      content: "med-old",
      moderationRisk: "MEDIUM",
      moderationStatus: "PENDING",
    });

    vi.setSystemTime(new Date("2026-12-01T00:00:03.000Z"));
    const highOld = await insertPost(t, {
      authorId,
      content: "high-old",
      moderationRisk: "HIGH",
      moderationStatus: "PENDING",
    });

    vi.setSystemTime(new Date("2026-12-01T00:00:04.000Z"));
    const highNew = await insertPost(t, {
      authorId,
      content: "high-new",
      moderationRisk: "HIGH",
      moderationStatus: "PENDING",
    });

    vi.setSystemTime(new Date("2026-12-01T00:00:05.000Z"));
    const medNew = await insertPost(t, {
      authorId,
      content: "med-new",
      moderationRisk: "MEDIUM",
      moderationStatus: "PENDING",
    });

    vi.setSystemTime(new Date("2026-12-01T00:00:06.000Z"));
    const lowNew = await insertPost(t, {
      authorId,
      content: "low-new",
      moderationRisk: "LOW",
      moderationStatus: "PENDING",
    });

    vi.setSystemTime(new Date("2026-12-01T00:00:07.000Z"));
    const approvedOld = await insertPost(t, {
      authorId,
      content: "approved-old",
      moderationRisk: "LOW",
      moderationStatus: "APPROVED",
    });

    vi.setSystemTime(new Date("2026-12-01T00:00:08.000Z"));
    const approvedNew = await insertPost(t, {
      authorId,
      content: "approved-new",
      moderationRisk: "LOW",
      moderationStatus: "APPROVED",
    });

    const pendingAll = await asAdmin.query(api.community.admin.listPosts, {
      paginationOpts: { cursor: null, numItems: 20 },
      status: "PENDING",
    });
    expect(pendingAll.page.map((item) => item._id)).toEqual([
      highOld,
      highNew,
      medOld,
      medNew,
      lowOld,
      lowNew,
    ]);

    const page1 = await asAdmin.query(api.community.admin.listPosts, {
      paginationOpts: { cursor: null, numItems: 2 },
      status: "PENDING",
    });
    const page2 = await asAdmin.query(api.community.admin.listPosts, {
      paginationOpts: { cursor: page1.continueCursor, numItems: 2 },
      status: "PENDING",
    });
    const page3 = await asAdmin.query(api.community.admin.listPosts, {
      paginationOpts: { cursor: page2.continueCursor, numItems: 2 },
      status: "PENDING",
    });
    expect(page1.page.map((item) => item._id)).toEqual([highOld, highNew]);
    expect(page2.page.map((item) => item._id)).toEqual([medOld, medNew]);
    expect(page3.page.map((item) => item._id)).toEqual([lowOld, lowNew]);

    const page4 = await asAdmin.query(api.community.admin.listPosts, {
      paginationOpts: { cursor: page3.continueCursor, numItems: 2 },
      status: "PENDING",
    });
    expect(page4.isDone).toBe(true);
    expect(page4.page).toEqual([]);

    const approvedList = await asAdmin.query(api.community.admin.listPosts, {
      paginationOpts: { cursor: null, numItems: 10 },
      status: "APPROVED",
    });
    expect(approvedList.page.map((item) => item._id)).toEqual([
      approvedNew,
      approvedOld,
    ]);

    const allPosts = await asAdmin.query(api.community.admin.listPosts, {
      paginationOpts: { cursor: null, numItems: 20 },
    });
    expect(allPosts.page.map((item) => item._id)).toEqual([
      approvedNew,
      approvedOld,
      lowNew,
      medNew,
      highNew,
      highOld,
      medOld,
      lowOld,
    ]);
  });

  test("resolves storage image URLs, deduplicates external URLs, and handles avatar fallbacks", async () => {
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);

    const { avatarStorageId, deletedStorageId, postImageStorageId } =
      await t.run(async (ctx) => {
        const avatarId = await ctx.storage.store(
          new Blob(["avatar"], { type: "image/png" }),
        );
        const postImageId = await ctx.storage.store(
          new Blob(["photo"], { type: "image/jpeg" }),
        );
        const deletedId = await ctx.storage.store(
          new Blob(["stale"], { type: "image/jpeg" }),
        );
        await ctx.storage.delete(deletedId);

        return {
          avatarStorageId: avatarId,
          deletedStorageId: deletedId,
          postImageStorageId: postImageId,
        };
      });

    const authorWithStorageAvatar = await insertAuthor(t, {
      avatarStorageId,
      avatarUrl: "https://cdn.example.com/fallback.png",
      name: "头像存储作者",
      openId: "comm_storage_avatar",
    });
    const authorWithDeletedStorageAvatar = await insertAuthor(t, {
      avatarStorageId: deletedStorageId,
      avatarUrl: "  https://cdn.example.com/url-avatar.png  ",
      name: "头像URL降级作者",
      openId: "comm_url_avatar",
    });
    const authorNoAvatar = await insertAuthor(t, {
      avatarUrl: "   ",
      name: "无头像作者",
      openId: "comm_no_avatar",
    });
    const authorToDelete = await insertAuthor(t, {
      name: "待删除作者",
      openId: "comm_deleted_author",
    });

    const postWithMedia = await insertPost(t, {
      authorId: authorWithStorageAvatar,
      content: "带图动态",
      imageStorageIds: [postImageStorageId, deletedStorageId],
      imageUrls: [
        "  https://cdn.example.com/1.jpg ",
        "https://cdn.example.com/1.jpg",
        "   ",
        "https://cdn.example.com/2.jpg",
      ],
      moderationStatus: "APPROVED",
    });
    const postFallbackAvatar = await insertPost(t, {
      authorId: authorWithDeletedStorageAvatar,
      content: "降级头像",
      moderationStatus: "APPROVED",
    });
    const postNoAvatar = await insertPost(t, {
      authorId: authorNoAvatar,
      content: "无头像",
      moderationStatus: "APPROVED",
    });
    const postOrphanAuthor = await insertPost(t, {
      authorId: authorToDelete,
      content: "孤儿作者",
      moderationStatus: "APPROVED",
    });

    await t.run(async (ctx) => {
      await ctx.db.delete("users", authorToDelete);
    });

    const listed = await asAdmin.query(api.community.admin.listPosts, {
      paginationOpts: { cursor: null, numItems: 10 },
      status: "APPROVED",
    });

    const byId = new Map(listed.page.map((item) => [item._id, item]));
    const mediaItem = byId.get(postWithMedia);
    expect(mediaItem?.authorName).toBe("头像存储作者");
    expect(mediaItem?.authorAvatarUrl).toBeTruthy();
    expect(mediaItem?.authorAvatarUrl).not.toBe(
      "https://cdn.example.com/fallback.png",
    );
    expect(mediaItem?.resolvedImageUrls).toHaveLength(3);
    expect(mediaItem?.resolvedImageUrls.slice(1)).toEqual([
      "https://cdn.example.com/1.jpg",
      "https://cdn.example.com/2.jpg",
    ]);

    expect(byId.get(postFallbackAvatar)?.authorAvatarUrl).toBe(
      "https://cdn.example.com/url-avatar.png",
    );
    expect(byId.get(postNoAvatar)?.authorAvatarUrl).toBeNull();
    expect(byId.get(postOrphanAuthor)).toMatchObject({
      authorAvatarUrl: null,
      authorName: "",
    });
  });

  test("guards MACHINE_REVIEWING on approve and supports approve, reject, takedown, and audit logs", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T10:00:00.000Z"));
    const t = createTestConvex();
    const { asAdmin, username } = await signUpTestAdmin(t);
    const authorId = await insertAuthor(t, {
      name: "周女士",
      openId: "comm_mod_owner",
    });

    const machinePostId = await insertPost(t, {
      authorId,
      content: "图片机审中",
      moderationRisk: "MEDIUM",
      moderationStatus: "MACHINE_REVIEWING",
    });
    const pendingPostId = await insertPost(t, {
      authorId,
      content: "待人工审核动态",
      moderationRisk: "HIGH",
      moderationStatus: "PENDING",
      reviewNote: "历史备注",
    });

    await expectConvexError(
      asAdmin.mutation(api.community.admin.approvePost, { id: machinePostId }),
      { code: "CONFLICT", message: "动态正在机审中，请等待机审完成" },
    );
    await expectConvexError(
      asAdmin.mutation(api.community.admin.rejectPost, {
        id: machinePostId,
        reason: "机审中尝试驳回",
      }),
      { code: "CONFLICT", message: "动态正在机审中，请等待机审完成" },
    );

    const approved = await asAdmin.mutation(api.community.admin.approvePost, {
      id: pendingPostId,
    });
    expect(approved).toMatchObject({
      _id: pendingPostId,
      moderationStatus: "APPROVED",
      reviewedBy: username,
      reviewNote: "",
    });
    expect(approved.reviewedAt).not.toBeNull();
    const firstReviewedAt = approved.reviewedAt ?? 0;
    expect(firstReviewedAt).toBeGreaterThanOrEqual(Date.now());

    await expectConvexError(
      asAdmin.mutation(api.community.admin.rejectPost, {
        id: pendingPostId,
        reason: "   ",
      }),
      { code: "VALIDATION_ERROR", message: "请填写驳回原因（200字以内）" },
    );
    await expectConvexError(
      asAdmin.mutation(api.community.admin.rejectPost, {
        id: pendingPostId,
        reason: "违".repeat(201),
      }),
      { code: "VALIDATION_ERROR", message: "请填写驳回原因（200字以内）" },
    );

    vi.advanceTimersByTime(60_000);

    const takenDown = await asAdmin.mutation(api.community.admin.rejectPost, {
      id: pendingPostId,
      reason: "  包含违规导流联系方式  ",
    });
    expect(takenDown).toMatchObject({
      _id: pendingPostId,
      moderationStatus: "REJECTED",
      reviewedBy: username,
      reviewNote: "包含违规导流联系方式",
    });
    expect(takenDown.reviewedAt).toBeGreaterThan(firstReviewedAt);

    vi.advanceTimersByTime(60_000);

    const reApproved = await asAdmin.mutation(api.community.admin.approvePost, {
      id: pendingPostId,
    });
    expect(reApproved).toMatchObject({
      moderationStatus: "APPROVED",
      reviewNote: "",
    });

    await t.run(async (ctx) => {
      await ctx.db.delete("communityPosts", machinePostId);
    });

    await expectConvexError(
      asAdmin.mutation(api.community.admin.approvePost, { id: machinePostId }),
      { code: "NOT_FOUND", message: "动态不存在" },
    );
    await expectConvexError(
      asAdmin.mutation(api.community.admin.rejectPost, {
        id: machinePostId,
        reason: "不存在的动态",
      }),
      { code: "NOT_FOUND", message: "动态不存在" },
    );

    const audits = await t.run(async (ctx) => {
      return await ctx.db.query("adminAuditLogs").take(20);
    });
    expect(audits).toHaveLength(3);
    expect(audits[0]).toMatchObject({
      action: "COMMUNITY_POST_APPROVED",
      actor: username,
      detail: "人工审核通过动态",
      resourceId: pendingPostId,
      resourceType: "community_post",
    });
    expect(audits[1]).toMatchObject({
      action: "COMMUNITY_POST_REJECTED",
      actor: username,
      detail: "包含违规导流联系方式",
      resourceId: pendingPostId,
      resourceType: "community_post",
    });
    expect(audits[2]).toMatchObject({
      action: "COMMUNITY_POST_APPROVED",
      actor: username,
      resourceId: pendingPostId,
      resourceType: "community_post",
    });
  });
});
