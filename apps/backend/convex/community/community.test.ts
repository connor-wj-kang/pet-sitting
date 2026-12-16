import type { WorkId } from "@convex-dev/workpool";

import { afterEach, describe, expect, test, vi } from "vitest";

import type { Id } from "../_generated/dataModel";
import type { TestConvexInstance } from "../test.setup";

import { api, internal } from "../_generated/api";
import { clearAllRateLimits } from "../lib/rateLimit";
import { publicCommunityPostsAggregate } from "../lib/triggers";
import { clearAllWorkflows, workflow } from "../lib/workflow";
import { cancelAllWorkpools } from "../lib/workpool";
import {
  createDomainRouterClient,
  createTestConvex,
  createTestUserSession,
  expectConvexError,
  seedUser,
  signUpTestAdmin,
} from "../test.setup";
import { communityHttp } from "./http";
import {
  clampBatchSize,
  clampCommunityPaginationOpts,
  compactModerationText,
  getModerationPolicyFromEnv,
  getRiskPriority,
  higherRisk,
  isWeChatMachineReviewEnabled,
  isZhipuAiConfigured,
  normalizeMood,
  normalizeOptionalMoodFilter,
  normalizeSuggest,
  normalizeVisibility,
  parseBlockedTermsEnv,
  parseEnvBool,
  pickMachineReason,
  reconcileMachinePost,
  reviewContent,
  reviewLocalContent,
  RISK_PRIORITY,
  suggestToMachineVerdict,
  validateStreamCursor,
  widthNormalizeText,
} from "./model";

const MOCK_AI_WORK_ID = "work_ai_mod_1" as WorkId;

const insertAuthor = async (
  t: TestConvexInstance,
  options: {
    avatarStorageId?: Id<"_storage"> | null;
    avatarUrl?: string;
    name: string;
    openId: string;
  },
): Promise<Id<"users">> => {
  return await seedUser(
    t,
    {
      avatarStorageId: options.avatarStorageId ?? null,
      avatarUrl: options.avatarUrl ?? "",
      name: options.name,
      openId: options.openId,
      ownerVerified: true,
    },
    { useTriggers: false },
  );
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

    const noOpApprove = await asAdmin.mutation(
      api.community.admin.approvePost,
      {
        id: pendingPostId,
      },
    );
    expect(noOpApprove.reviewedAt).toBe(reApproved.reviewedAt);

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

const insertOwnedUpload = async (
  t: TestConvexInstance,
  ownerId: Id<"users">,
  filename = "photo.jpg",
): Promise<Id<"_storage">> => {
  return await t.run(async (ctx) => {
    const storageId = await ctx.storage.store(
      new Blob([filename], { type: "image/jpeg" }),
    );

    await ctx.db.insert("uploads", {
      mimeType: "image/jpeg",
      originalName: filename,
      ownerId,
      sizeBytes: filename.length,
      storageId,
    });

    return storageId;
  });
};

describe("community local moderation engine and pure model helpers", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  test("normalizes text, moods, visibility, env flags, risk levels, and cursors", () => {
    expect(compactModerationText("ＡＢＣ\u200b　！加 微\ufeff信 123")).toBe(
      "abc加微信123",
    );
    expect(
      widthNormalizeText("ＨＴＴＰＳ：／／ＥＸＡＭＰＬＥ．ＣＯＭ　test"),
    ).toBe("https://example.com test");

    expect(normalizeMood("birthday")).toBe("BIRTHDAY");
    expect(normalizeMood("ANNIVERSARY")).toBe("ANNIVERSARY");
    expect(normalizeMood("happy")).toBe("HAPPY");
    expect(normalizeMood("SAD")).toBe("SAD");
    expect(normalizeMood("sick")).toBe("SICK");
    expect(normalizeMood("low")).toBe("LOW");
    expect(normalizeMood("unknown")).toBe("DAILY");
    expect(normalizeMood(undefined)).toBe("DAILY");

    expect(normalizeOptionalMoodFilter("")).toBeUndefined();
    expect(normalizeOptionalMoodFilter("all")).toBeUndefined();
    expect(normalizeOptionalMoodFilter("HAPPY")).toBe("HAPPY");

    expect(normalizeVisibility("private")).toBe("PRIVATE");
    expect(normalizeVisibility("PUBLIC")).toBe("PUBLIC");
    expect(normalizeVisibility(undefined)).toBe("PUBLIC");

    expect(normalizeSuggest("PASS")).toBe("pass");
    expect(normalizeSuggest(" review ")).toBe("review");
    expect(normalizeSuggest("Risky")).toBe("risky");
    expect(normalizeSuggest("other")).toBe("unknown");
    expect(normalizeSuggest(undefined)).toBe("unknown");

    expect(suggestToMachineVerdict("pass")).toBe("PASS");
    expect(suggestToMachineVerdict("review")).toBe("REVIEW");
    expect(suggestToMachineVerdict("risky")).toBe("RISKY");
    expect(suggestToMachineVerdict("unknown")).toBe("UNKNOWN");

    expect(parseEnvBool(undefined, true)).toBe(true);
    expect(parseEnvBool("  ", false)).toBe(false);
    expect(parseEnvBool("1", false)).toBe(true);
    expect(parseEnvBool("TRUE", false)).toBe(true);
    expect(parseEnvBool("yes", false)).toBe(true);
    expect(parseEnvBool("false", true)).toBe(false);

    expect(parseBlockedTermsEnv(undefined)).toEqual([]);
    expect(parseBlockedTermsEnv(" 违禁词A , , 违禁词B ")).toEqual([
      "违禁词A",
      "违禁词B",
    ]);

    expect(higherRisk("LOW", "MEDIUM")).toBe("MEDIUM");
    expect(higherRisk("MEDIUM", "HIGH")).toBe("HIGH");
    expect(higherRisk("HIGH", "LOW")).toBe("HIGH");

    expect(pickMachineReason(["  ", "具体原因"], "默认")).toBe("具体原因");
    expect(pickMachineReason(undefined, "默认")).toBe("默认");
    expect(pickMachineReason(["  "], "默认")).toBe("默认");

    expect(() => validateStreamCursor(null)).not.toThrow();
    expect(() => validateStreamCursor("[]")).not.toThrow();
    expect(() => validateStreamCursor('[1700000000000,"id_1"]')).not.toThrow();
    expect(() => validateStreamCursor("{bad")).toThrow();
    expect(() => validateStreamCursor("{}")).toThrow();
    expect(() => validateStreamCursor("[123]")).toThrow();
    expect(() => validateStreamCursor('["not-num","id_1"]')).toThrow();
    expect(() => validateStreamCursor('[123,""]')).toThrow();

    vi.stubEnv("UGC_MACHINE_REVIEW_ENABLED", "true");
    vi.stubEnv("WECHAT_APP_ID", "wx-id");
    vi.stubEnv("WECHAT_APP_SECRET", "wx-sec");
    vi.stubEnv("ZHIPU_API_KEY", "z-key");
    vi.stubEnv("UGC_AUTO_APPROVE_TEXT", "true");
    vi.stubEnv("UGC_REQUIRE_IMAGE_REVIEW", "false");
    vi.stubEnv("UGC_BLOCKED_TERMS", "自定义违禁词");

    expect(isWeChatMachineReviewEnabled()).toBe(true);
    expect(isZhipuAiConfigured()).toBe(true);

    const envPolicy = getModerationPolicyFromEnv();

    expect(envPolicy.autoApproveText).toBe(true);
    expect(envPolicy.requireImageReview).toBe(false);
    expect(envPolicy.blockedTerms).toContain("自定义违禁词");
  });

  test("applies local moderation rules across blocked terms, URLs, phones, IDs, review terms, and image policy", () => {
    vi.stubEnv("UGC_AUTO_APPROVE_TEXT", "");
    vi.stubEnv("UGC_REQUIRE_IMAGE_REVIEW", "");
    vi.stubEnv("UGC_BLOCKED_TERMS", "");
    const defaultPolicy = getModerationPolicyFromEnv();

    const blocked = reviewContent(
      defaultPolicy,
      "加 微 信 赌\u200b博，私聊我",
      0,
    );

    expect(blocked.action).toBe("REJECT");
    expect(blocked.level).toBe("HIGH");
    expect(blocked.matches).toContain("赌博");

    const emptyBlockedFallback = reviewLocalContent(
      { autoApproveText: true, blockedTerms: [], requireImageReview: false },
      "这里有虐猫信息",
      0,
    );

    expect(emptyBlockedFallback.action).toBe("REJECT");

    const urlReview = reviewLocalContent(
      defaultPolicy,
      "详情看 https://example.com/a",
      0,
    );

    expect(urlReview.action).toBe("REVIEW");
    expect(urlReview.level).toBe("MEDIUM");
    expect(urlReview.reasons).toContain("包含外部链接或站外导流信息");

    const phoneReview = reviewLocalContent(
      defaultPolicy,
      "联系我 13800138000",
      0,
    );

    expect(phoneReview.action).toBe("REVIEW");
    expect(phoneReview.level).toBe("MEDIUM");
    expect(phoneReview.reasons).toContain("疑似包含手机号等联系方式");

    const idReview = reviewLocalContent(
      defaultPolicy,
      "身份证 11010519900101123X 请查收",
      0,
    );

    expect(idReview.action).toBe("REVIEW");
    expect(idReview.level).toBe("HIGH");
    expect(idReview.reasons).toContain("疑似包含身份证号等敏感个人信息");

    const contactTerm = reviewLocalContent(defaultPolicy, "加我vx聊", 0);

    expect(contactTerm.action).toBe("REVIEW");
    expect(contactTerm.reasons).toContain("包含站外联系或交易引导");

    const imageHold = reviewLocalContent(defaultPolicy, "今天猫猫很乖", 2);

    expect(imageHold.action).toBe("REVIEW");
    expect(imageHold.level).toBe("MEDIUM");
    expect(imageHold.reasons).toContain("包含图片，需人工复核图片内容");

    const manualClean = reviewContent(defaultPolicy, "今天猫猫很乖", 0);

    expect(manualClean.action).toBe("REVIEW");
    expect(manualClean.reasons).toEqual(["新动态需人工审核"]);

    const autoApproveClean = reviewContent(
      { ...defaultPolicy, autoApproveText: true },
      "今天猫猫很乖",
      0,
    );

    expect(autoApproveClean.action).toBe("APPROVE");
    expect(autoApproveClean.level).toBe("LOW");
  });
});

describe("community moments ops, feed pagination, hugs, rate limits, and summary", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  test("creates moments with pet linking, IDOR checks, moderation stripping, feed dedup, mood filter, and hugs", async () => {
    vi.useFakeTimers();
    const baseMs = Date.UTC(2026, 11, 10, 2, 0, 0);

    vi.setSystemTime(baseMs);
    vi.stubEnv("UGC_AUTO_APPROVE_TEXT", "true");
    vi.stubEnv("UGC_REQUIRE_IMAGE_REVIEW", "true");

    const t = createTestConvex();
    const ownerA = await createTestUserSession(t, {
      now: baseMs,
      user: { name: "年糕麻麻", ownerVerified: true },
    });
    const ownerB = await createTestUserSession(t, {
      now: baseMs,
      user: { name: "可乐麻麻", studentVerified: true },
    });
    const disabledUser = await createTestUserSession(t, {
      now: baseMs,
      user: { accountStatus: "DISABLED", name: "停用用户" },
    });

    const { foreignPetId, ownPetId, ownPetNoBreedId } = await t.run(
      async (ctx) => {
        const p1 = await ctx.db.insert("pets", {
          age: "2岁",
          breed: "英短",
          name: "年糕",
          note: "",
          ownerId: ownerA.userId,
          species: "猫",
          updatedAt: baseMs,
        });
        const p2 = await ctx.db.insert("pets", {
          age: "1岁",
          breed: "",
          name: "汤圆",
          note: "",
          ownerId: ownerA.userId,
          species: "猫",
          updatedAt: baseMs,
        });
        const p3 = await ctx.db.insert("pets", {
          age: "3岁",
          breed: "柯基",
          name: "可乐",
          note: "",
          ownerId: ownerB.userId,
          species: "狗",
          updatedAt: baseMs,
        });

        return { foreignPetId: p3, ownPetId: p1, ownPetNoBreedId: p2 };
      },
    );

    const ownUploadId = await insertOwnedUpload(t, ownerA.userId, "a.jpg");
    const otherUploadId = await insertOwnedUpload(t, ownerB.userId, "b.jpg");
    const deletedAuthorId = await t.run(async (ctx) => {
      const id = await ctx.db.insert("users", {
        acceptedCategories: ["FEEDING"],
        accountStatus: "ACTIVE",
        avatarStorageId: null,
        avatarUrl: "",
        disabledAt: null,
        disabledReason: "",
        doneCount: 0,
        earlyBird: false,
        earlyBirdQuota: 10,
        earlyBirdUsed: 0,
        intro: "",
        locationUpdatedAt: null,
        maxDogWeightKg: 10,
        name: "已删除用户",
        openId: "deleted_comm_author",
        ownerVerified: false,
        phoneMask: "",
        rating: 0,
        school: "",
        serviceLatitude: null,
        serviceLongitude: null,
        serviceRadiusKm: 5,
        studentStatus: "UNVERIFIED",
        studentVerified: false,
        updatedAt: baseMs,
        verificationExpiresAt: null,
      });

      await ctx.db.delete("users", id);

      return id;
    });

    await expectConvexError(
      t.mutation(internal.community.ops.createPost, {
        authorId: deletedAuthorId,
        content: "不存在用户",
        images: [],
        now: baseMs,
      }),
      { code: "NOT_FOUND", message: "用户不存在" },
    );

    await expectConvexError(
      t.mutation(internal.community.ops.createPost, {
        authorId: disabledUser.userId,
        content: "停用测试",
        images: [],
        now: baseMs,
      }),
      { code: "FORBIDDEN", message: "账号已被停用，无法发布动态" },
    );

    await expectConvexError(
      t.mutation(internal.community.ops.createPost, {
        authorId: ownerA.userId,
        content: "   ",
        images: [],
        now: baseMs,
      }),
      { code: "VALIDATION_ERROR", message: "动态内容和图片至少填写一项" },
    );

    await expectConvexError(
      t.mutation(internal.community.ops.createPost, {
        authorId: ownerA.userId,
        content: "猫".repeat(501),
        images: [],
        now: baseMs,
      }),
      { code: "VALIDATION_ERROR", message: "动态内容不能超过 500 字" },
    );

    await expectConvexError(
      t.mutation(internal.community.ops.createPost, {
        authorId: ownerA.userId,
        content: "十张图",
        images: Array.from({ length: 10 }, () => `storage:${ownUploadId}`),
        now: baseMs,
      }),
      { code: "VALIDATION_ERROR", message: "每条动态最多 9 张图片" },
    );

    await expectConvexError(
      t.mutation(internal.community.ops.createPost, {
        authorId: ownerA.userId,
        content: "偷用别人图",
        images: [`storage:${otherUploadId}`],
        now: baseMs,
      }),
      { code: "FORBIDDEN", message: "无权使用该图片资源" },
    );

    await expectConvexError(
      t.mutation(internal.community.ops.createPost, {
        authorId: ownerA.userId,
        content: "外链绕过",
        images: ["https://evil.example.com/x.jpg"],
        now: baseMs,
      }),
      { code: "VALIDATION_ERROR", message: "图片必须先上传到平台" },
    );

    await expectConvexError(
      t.mutation(internal.community.ops.createPost, {
        authorId: ownerA.userId,
        content: "不要发赌博内容",
        images: [],
        now: baseMs,
      }),
      {
        code: "VALIDATION_ERROR",
        message: "内容包含平台禁止的信息，请修改后重试",
      },
    );

    await expectConvexError(
      t.mutation(internal.community.ops.createPost, {
        authorId: ownerA.userId,
        content: "正常文字",
        images: [],
        now: baseMs,
        petName: "赌博绕过词",
      }),
      {
        code: "VALIDATION_ERROR",
        message: "内容包含平台禁止的信息，请修改后重试",
      },
    );

    expect(clampBatchSize(undefined, 50, 100)).toBe(50);
    expect(clampBatchSize(Number.NaN, 50, 100)).toBe(50);
    expect(clampBatchSize(0, 50, 100)).toBe(1);
    expect(clampBatchSize(-5, 50, 100)).toBe(1);
    expect(clampBatchSize(12.9, 50, 100)).toBe(12);
    expect(clampBatchSize(999, 50, 100)).toBe(100);

    expect(
      clampCommunityPaginationOpts({
        cursor: null,
        maximumRowsRead: 5000,
        numItems: 500,
      }),
    ).toEqual({
      cursor: null,
      maximumRowsRead: 1000,
      numItems: 100,
    });
    expect(
      clampCommunityPaginationOpts({
        cursor: null,
        maximumRowsRead: 250,
        numItems: 0,
      }),
    ).toEqual({
      cursor: null,
      maximumRowsRead: 250,
      numItems: 1,
    });
    expect(
      clampCommunityPaginationOpts({
        cursor: null,
        maximumRowsRead: 0,
        numItems: Number.NaN,
      }),
    ).toEqual({
      cursor: null,
      maximumRowsRead: 1000,
      numItems: 20,
    });

    vi.setSystemTime(baseMs + 1000);
    const publicPost = await t.mutation(internal.community.ops.createPost, {
      authorId: ownerA.userId,
      content: "年糕两岁啦，愿你岁岁平安！",
      images: [],
      milestoneText: "一二三四五六七八九十一二三四五六七八九十一二三四五六",
      mood: "BIRTHDAY",
      now: baseMs + 1000,
      petId: ownPetId,
      visibility: "PUBLIC",
    });

    expect(publicPost.needsMachineReview).toBe(false);
    expect(publicPost.post.moderationStatus).toBe("APPROVED");
    expect(publicPost.post.petName).toBe("年糕");
    expect(publicPost.post.petBreed).toBe("英短");
    expect(publicPost.post.milestoneText).toHaveLength(24);
    expect(publicPost.post.moderationReason).toBeUndefined();
    expect(publicPost.post.riskLevel).toBeUndefined();

    vi.setSystemTime(baseMs + 2000);
    const privatePost = await t.mutation(internal.community.ops.createPost, {
      authorId: ownerA.userId,
      content: "私密日记，今天加班有点累。",
      images: [],
      mood: "LOW",
      now: baseMs + 2000,
      petId: ownPetNoBreedId,
      visibility: "PRIVATE",
    });

    expect(privatePost.post.visibility).toBe("PRIVATE");
    expect(privatePost.post.petName).toBe("汤圆");
    expect(privatePost.post.petBreed).toBe("猫");

    vi.setSystemTime(baseMs + 3000);
    const pendingImgPost = await t.mutation(internal.community.ops.createPost, {
      authorId: ownerA.userId,
      content: "带图待审核动态",
      images: [`storage:${ownUploadId}`, `storage:${ownUploadId}`],
      mood: "HAPPY",
      now: baseMs + 3000,
      petId: foreignPetId,
      visibility: "PUBLIC",
    });

    expect(pendingImgPost.post.moderationStatus).toBe("PENDING");
    expect(pendingImgPost.post.petId).toBeUndefined();
    expect(pendingImgPost.post.images).toHaveLength(1);
    expect(pendingImgPost.post.riskLevel).toBe("MEDIUM");
    expect(pendingImgPost.post.moderationReason).toContain("图片");

    const feedForA = await t.query(internal.community.ops.listPosts, {
      paginationOpts: { cursor: null, numItems: 10 },
      viewerId: ownerA.userId,
    });

    expect(feedForA.page.map((item) => item.id)).toEqual([
      pendingImgPost.post.id,
      privatePost.post.id,
      publicPost.post.id,
    ]);

    const feedForAPage1 = await t.query(internal.community.ops.listPosts, {
      paginationOpts: { cursor: null, numItems: 2 },
      viewerId: ownerA.userId,
    });
    const feedForAPage2 = await t.query(internal.community.ops.listPosts, {
      paginationOpts: { cursor: feedForAPage1.continueCursor, numItems: 2 },
      viewerId: ownerA.userId,
    });

    expect(feedForAPage1.page.map((item) => item.id)).toEqual([
      pendingImgPost.post.id,
      privatePost.post.id,
    ]);
    expect(feedForAPage2.page.map((item) => item.id)).toEqual([
      publicPost.post.id,
    ]);
    expect(feedForAPage2.isDone).toBe(true);

    const feedForB = await t.query(internal.community.ops.listPosts, {
      paginationOpts: { cursor: null, numItems: 10 },
      viewerId: ownerB.userId,
    });

    expect(feedForB.page.map((item) => item.id)).toEqual([publicPost.post.id]);
    expect(feedForB.page[0]?.mine).toBe(false);

    const mineOnlyForB = await t.query(internal.community.ops.listPosts, {
      mineOnly: true,
      paginationOpts: { cursor: null, numItems: 10 },
      viewerId: ownerB.userId,
    });

    expect(mineOnlyForB.page).toEqual([]);
    expect(mineOnlyForB.isDone).toBe(true);

    const mineOnlyForAPage1 = await t.query(internal.community.ops.listPosts, {
      mineOnly: true,
      paginationOpts: { cursor: null, numItems: 2 },
      viewerId: ownerA.userId,
    });
    const mineOnlyForAPage2 = await t.query(internal.community.ops.listPosts, {
      mineOnly: true,
      paginationOpts: { cursor: mineOnlyForAPage1.continueCursor, numItems: 2 },
      viewerId: ownerA.userId,
    });

    expect(mineOnlyForAPage1.page.map((item) => item.id)).toEqual([
      pendingImgPost.post.id,
      privatePost.post.id,
    ]);
    expect(mineOnlyForAPage2.page.map((item) => item.id)).toEqual([
      publicPost.post.id,
    ]);
    expect(mineOnlyForAPage2.isDone).toBe(true);

    const mineOnlyMoodFeed = await t.query(internal.community.ops.listPosts, {
      mineOnly: true,
      mood: "BIRTHDAY",
      paginationOpts: { cursor: null, numItems: 10 },
      viewerId: ownerA.userId,
    });

    expect(mineOnlyMoodFeed.page.map((item) => item.id)).toEqual([
      publicPost.post.id,
    ]);

    const moodFeed = await t.query(internal.community.ops.listPosts, {
      mood: "BIRTHDAY",
      paginationOpts: { cursor: null, numItems: 10 },
      viewerId: ownerA.userId,
    });

    expect(moodFeed.page.map((item) => item.id)).toEqual([publicPost.post.id]);

    await expectConvexError(
      t.query(internal.community.ops.listPosts, {
        paginationOpts: { cursor: "bad-cursor", numItems: 10 },
        viewerId: ownerA.userId,
      }),
      { code: "VALIDATION_ERROR", message: "分页游标无效" },
    );

    const summary = await t.query(internal.community.ops.getCommunitySummary, {
      limit: 5,
      viewerId: ownerB.userId,
    });

    expect(summary.total).toBe(1);
    expect(summary.latest.map((item) => item.id)).toEqual([publicPost.post.id]);

    const aggCount = await t.run(async (ctx) => {
      return await publicCommunityPostsAggregate.count(ctx, {
        namespace: "PUBLIC:APPROVED",
      });
    });

    expect(aggCount).toBe(1);

    await expectConvexError(
      t.query(internal.community.ops.getPostDetail, {
        id: "   ",
        viewerId: ownerB.userId,
      }),
      { code: "VALIDATION_ERROR", message: "时光卡 ID 无效" },
    );
    await expectConvexError(
      t.query(internal.community.ops.getPostDetail, {
        id: "not-a-valid-id",
        viewerId: ownerB.userId,
      }),
      { code: "NOT_FOUND", message: "这张时光卡不存在" },
    );
    await expectConvexError(
      t.query(internal.community.ops.getPostDetail, {
        id: privatePost.post.id,
        viewerId: ownerB.userId,
      }),
      { code: "NOT_FOUND", message: "这张时光卡未公开" },
    );
    await expectConvexError(
      t.query(internal.community.ops.getPostDetail, {
        id: pendingImgPost.post.id,
        viewerId: ownerB.userId,
      }),
      { code: "NOT_FOUND", message: "这张时光卡未公开" },
    );

    const ownerPrivateDetail = await t.query(
      internal.community.ops.getPostDetail,
      {
        id: privatePost.post.id,
        viewerId: ownerA.userId,
      },
    );

    expect(ownerPrivateDetail.mine).toBe(true);

    const hugOn = await t.mutation(internal.community.ops.toggleHug, {
      id: publicPost.post.id,
      userId: ownerB.userId,
    });

    expect(hugOn).toEqual({ huggedByMe: true, postId: publicPost.post.id });
    expect(
      await t.query(internal.community.ops.getPostHugCount, {
        postId: publicPost.post.id,
      }),
    ).toBe(1);

    const rawPostAfterHug = await t.run(async (ctx) => {
      return await ctx.db.get("communityPosts", publicPost.post.id);
    });

    expect(rawPostAfterHug?.hugCount).toBe(0);

    const detailAfterHug = await t.query(internal.community.ops.getPostDetail, {
      id: publicPost.post.id,
      viewerId: ownerB.userId,
    });

    expect(detailAfterHug.hugCount).toBe(1);
    expect(detailAfterHug.huggedByMe).toBe(true);

    const { asAdmin } = await signUpTestAdmin(t);
    const adminPostsAfterHug = await asAdmin.query(
      api.community.admin.listPosts,
      {
        paginationOpts: { cursor: null, numItems: 20 },
      },
    );
    const adminPublicPost = adminPostsAfterHug.page.find(
      (item) => item._id === publicPost.post.id,
    );

    expect(adminPublicPost?.hugCount).toBe(1);
    expect(
      adminPostsAfterHug.page.some((item) => item._id === privatePost.post.id),
    ).toBe(false);

    const hugOff = await t.mutation(internal.community.ops.toggleHug, {
      id: publicPost.post.id,
      userId: ownerB.userId,
    });

    expect(hugOff).toEqual({ huggedByMe: false, postId: publicPost.post.id });
    expect(
      await t.query(internal.community.ops.getPostHugCount, {
        postId: publicPost.post.id,
      }),
    ).toBe(0);

    const seededOffsetPostId = await insertPost(t, {
      authorId: ownerA.userId,
      content: "历史预置拥抱基数",
      moderationStatus: "APPROVED",
    });

    const offsetHugOn = await t.mutation(internal.community.ops.toggleHug, {
      id: seededOffsetPostId,
      userId: ownerB.userId,
    });

    expect(offsetHugOn).toEqual({
      huggedByMe: true,
      postId: seededOffsetPostId,
    });
    expect(
      await t.query(internal.community.ops.getPostHugCount, {
        postId: seededOffsetPostId,
      }),
    ).toBe(4);

    const offsetHugOff = await t.mutation(internal.community.ops.toggleHug, {
      id: seededOffsetPostId,
      userId: ownerB.userId,
    });

    expect(offsetHugOff).toEqual({
      huggedByMe: false,
      postId: seededOffsetPostId,
    });
    expect(
      await t.query(internal.community.ops.getPostHugCount, {
        postId: seededOffsetPostId,
      }),
    ).toBe(3);

    const rawOffsetPost = await t.run(async (ctx) => {
      return await ctx.db.get("communityPosts", seededOffsetPostId);
    });

    expect(rawOffsetPost?.hugCount).toBe(3);

    await t.run(async (ctx) => {
      await ctx.db.delete("communityPosts", seededOffsetPostId);
    });
    expect(
      await t.query(internal.community.ops.getPostHugCount, {
        postId: seededOffsetPostId,
      }),
    ).toBe(0);
  });

  test("enforces new-user (3/day) and regular-user (10/day) 24h fixed-window rate limits", async () => {
    vi.useFakeTimers();
    const day1Start = Date.UTC(2026, 11, 10, 1, 0, 0);

    vi.setSystemTime(day1Start);
    const t = createTestConvex();
    const newUser = await createTestUserSession(t, { now: day1Start });

    for (let index = 0; index < 3; index += 1) {
      await t.mutation(internal.community.ops.createPost, {
        authorId: newUser.userId,
        content: `新用户第 ${String(index + 1)} 条`,
        images: [],
        now: day1Start + index * 1000,
      });
    }

    await expectConvexError(
      t.mutation(internal.community.ops.createPost, {
        authorId: newUser.userId,
        content: "新用户第 4 条被限流",
        images: [],
        now: day1Start + 5000,
      }),
      {
        code: "RATE_LIMITED",
        message: "新用户每天最多发布 3 条动态，请明天再试",
      },
    );

    const nextWindow = day1Start + 24 * 60 * 60 * 1000 + 1000;

    vi.setSystemTime(nextWindow);
    const nextDayCreated = await t.mutation(internal.community.ops.createPost, {
      authorId: newUser.userId,
      content: "次日可继续发帖",
      images: [],
      now: nextWindow,
    });

    expect(nextDayCreated.post.content).toBe("次日可继续发帖");

    const tenDaysLater = day1Start + 10 * 24 * 60 * 60 * 1000;

    vi.setSystemTime(tenDaysLater);

    for (let index = 0; index < 10; index += 1) {
      await t.mutation(internal.community.ops.createPost, {
        authorId: newUser.userId,
        content: `老用户第 ${String(index + 1)} 条`,
        images: [],
        now: tenDaysLater + index * 1000,
      });
    }

    await expectConvexError(
      t.mutation(internal.community.ops.createPost, {
        authorId: newUser.userId,
        content: "老用户第 11 条被限流",
        images: [],
        now: tenDaysLater + 20_000,
      }),
      { code: "RATE_LIMITED", message: "每天最多发布 10 条动态，请明天再试" },
    );
  });

  test("handles machine-review workflow launch, pet label cap, and ZhipuAI workpool QUEUED enqueue on createPost", async () => {
    vi.useFakeTimers();
    const t = createTestConvex();
    const now = Date.UTC(2030, 5, 15, 4, 0, 0);

    vi.setSystemTime(now);
    const user = await createTestUserSession(t, { now });

    vi.stubEnv("UGC_MACHINE_REVIEW_ENABLED", "true");
    vi.stubEnv("WECHAT_APP_ID", "wx-id");
    vi.stubEnv("WECHAT_APP_SECRET", "wx-sec");

    const machineCreated = await t.mutation(internal.community.ops.createPost, {
      authorId: user.userId,
      content: "等待机审动态",
      images: [],
      now,
      petBreed: "品".repeat(45),
      petName: "名".repeat(45),
    });

    expect(machineCreated.needsMachineReview).toBe(true);
    expect(machineCreated.post.moderationStatus).toBe("PENDING");
    expect(machineCreated.post.moderationReason).toBe("等待机器审核");
    expect(machineCreated.post.riskLevel).toBe("MEDIUM");
    expect(machineCreated.post.petName).toHaveLength(32);
    expect(machineCreated.post.petBreed).toHaveLength(32);

    const startedWorkflows = await t.run(async (ctx) => {
      return await workflow.list(ctx);
    });

    expect(startedWorkflows.page).toHaveLength(1);

    const privateCreated = await t.mutation(internal.community.ops.createPost, {
      authorId: user.userId,
      content: "私密珍藏带电话13800138000仅自己可见",
      images: [],
      now: now + 500,
      visibility: "PRIVATE",
    });

    expect(privateCreated.needsMachineReview).toBe(false);
    expect(privateCreated.post.moderationStatus).toBe("APPROVED");
    expect(
      await t.query(internal.community.ops.getPostForMachineReview, {
        postId: privateCreated.post.id,
      }),
    ).toBeNull();

    await expectConvexError(
      t.mutation(internal.community.ops.createPost, {
        authorId: user.userId,
        content: "私密日记也不能发赌博内容",
        images: [],
        now: now + 600,
        visibility: "PRIVATE",
      }),
      {
        code: "VALIDATION_ERROR",
        message: "内容包含平台禁止的信息，请修改后重试",
      },
    );

    vi.stubEnv("UGC_MACHINE_REVIEW_ENABLED", "false");
    vi.stubEnv("ZHIPU_API_KEY", "z-key");

    const aiQueued = await t.mutation(internal.community.ops.createPost, {
      authorId: user.userId,
      content: "进入AI审核池",
      images: [],
      now: now + 1000,
    });

    expect(aiQueued.needsMachineReview).toBe(false);
    expect(aiQueued.post.moderationStatus).toBe("PENDING");

    const aiQueuedDoc = await t.run(async (ctx) => {
      return await ctx.db.get("communityPosts", aiQueued.post.id);
    });

    expect(aiQueuedDoc?.aiReviewStatus).toBe("QUEUED");

    await t.run(async (ctx) => {
      await clearAllWorkflows(ctx);
      await cancelAllWorkpools(ctx);
    });
    vi.clearAllTimers();
  });
});

describe("community machine review lifecycle, wechatTokens, and cron ops", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  test("handles applyMachineTextReview, markMachineReviewing, handleMachineMediaResult, and expireMachineReviews", async () => {
    vi.useFakeTimers();
    const now = Date.UTC(2026, 11, 10, 5, 0, 0);

    vi.setSystemTime(now - 10 * 24 * 60 * 60 * 1000);
    const t = createTestConvex();
    const owner = await createTestUserSession(t, {
      now: now - 10 * 24 * 60 * 60 * 1000,
    });

    vi.setSystemTime(now);
    const img1 = await insertOwnedUpload(t, owner.userId, "m1.jpg");
    const img2 = await insertOwnedUpload(t, owner.userId, "m2.jpg");

    const createdMulti = await t.mutation(internal.community.ops.createPost, {
      authorId: owner.userId,
      content: "两张萌猫照",
      images: [`storage:${img1}`, `storage:${img2}`],
      now,
    });

    const textPassed = await t.mutation(
      internal.community.ops.applyMachineTextReview,
      {
        now,
        postId: createdMulti.post.id,
        verdict: "PASS",
      },
    );

    expect(textPassed.needsImages).toBe(true);
    expect(textPassed.submissionImages).toHaveLength(2);

    await expectConvexError(
      t.mutation(internal.community.ops.markMachineReviewing, {
        expiresAt: now + 60_000,
        now,
        postId: createdMulti.post.id,
        submissions: [
          { imagePath: "storage:invalid", storageId: null, traceId: "t-bad" },
        ],
      }),
      { code: "VALIDATION_ERROR", message: "图片机器审核记录无效" },
    );

    await expectConvexError(
      t.mutation(internal.community.ops.markMachineReviewing, {
        expiresAt: now + 60_000,
        now,
        postId: createdMulti.post.id,
        submissions: [
          { imagePath: `storage:${img1}`, storageId: img1, traceId: "tr-dup" },
          { imagePath: `storage:${img2}`, storageId: img2, traceId: "tr-dup" },
        ],
      }),
      { code: "CONFLICT", message: "图片机器审核记录已存在" },
    );

    const marked = await t.mutation(
      internal.community.ops.markMachineReviewing,
      {
        expiresAt: now + 30 * 60 * 1000,
        now,
        postId: createdMulti.post.id,
        submissions: [
          { imagePath: `storage:${img1}`, storageId: img1, traceId: "tr-1" },
          { imagePath: `storage:${img2}`, storageId: img2, traceId: "tr-2" },
        ],
      },
    );

    expect(marked.moderationStatus).toBe("MACHINE_REVIEWING");

    await expectConvexError(
      t.mutation(internal.community.ops.markMachineReviewing, {
        expiresAt: now + 30 * 60 * 1000,
        now,
        postId: createdMulti.post.id,
        submissions: [
          { imagePath: `storage:${img1}`, storageId: img1, traceId: "tr-1" },
        ],
      }),
      { code: "CONFLICT", message: "图片机器审核记录已存在" },
    );

    const idempotentText = await t.mutation(
      internal.community.ops.applyMachineTextReview,
      {
        now,
        postId: createdMulti.post.id,
        verdict: "RISKY",
      },
    );

    expect(idempotentText.needsImages).toBe(false);
    expect(idempotentText.post.moderationStatus).toBe("MACHINE_REVIEWING");

    const firstPass = await t.mutation(
      internal.community.ops.handleMachineMediaResult,
      {
        errcode: 0,
        errmsg: "ok",
        label: 100,
        now,
        traceId: "tr-1",
        verdict: "PASS",
      },
    );

    expect(firstPass).toEqual({
      postStatus: "MACHINE_REVIEWING",
      reviewStatus: "PASS",
    });

    const secondPass = await t.mutation(
      internal.community.ops.handleMachineMediaResult,
      {
        errcode: 0,
        errmsg: "ok",
        label: 100,
        now: now + 1000,
        traceId: "tr-2",
        verdict: "PASS",
      },
    );

    expect(secondPass).toEqual({
      postStatus: "PENDING",
      reviewStatus: "PASS",
    });

    const postAfterMediaPass = await t.run(async (ctx) => {
      return await ctx.db.get("communityPosts", createdMulti.post.id);
    });

    expect(postAfterMediaPass?.moderationReason).toBe(
      "图片机审通过，等待人工复核",
    );
    expect(postAfterMediaPass?.moderationRisk).toBe("LOW");

    const duplicateRisky = await t.mutation(
      internal.community.ops.handleMachineMediaResult,
      {
        errcode: 0,
        errmsg: "dup",
        label: 20002,
        now: now + 2000,
        traceId: "tr-2",
        verdict: "RISKY",
      },
    );

    expect(duplicateRisky).toEqual({
      postStatus: "PENDING",
      reviewStatus: "PASS",
    });

    vi.stubEnv("UGC_REQUIRE_IMAGE_REVIEW", "false");
    const prevDay = now - 24 * 60 * 60 * 1000;
    const autoApproveImgPost = await t.mutation(
      internal.community.ops.createPost,
      {
        authorId: owner.userId,
        content: "关闭图审后自动通过",
        images: [`storage:${img1}`],
        now: prevDay,
      },
    );

    await t.mutation(internal.community.ops.markMachineReviewing, {
      expiresAt: now + 60_000,
      now: now + 2100,
      postId: autoApproveImgPost.post.id,
      submissions: [
        {
          imagePath: `storage:${img1}`,
          storageId: img1,
          traceId: "tr-auto-pass",
        },
      ],
    });
    expect(
      await t.mutation(internal.community.ops.handleMachineMediaResult, {
        errcode: 0,
        errmsg: "ok",
        label: 100,
        now: now + 2200,
        traceId: "tr-auto-pass",
        verdict: "PASS",
      }),
    ).toEqual({ postStatus: "APPROVED", reviewStatus: "PASS" });
    vi.stubEnv("UGC_REQUIRE_IMAGE_REVIEW", "true");

    const contactWithImgPost = await t.mutation(
      internal.community.ops.createPost,
      {
        authorId: owner.userId,
        content: "联系 13800138000 看猫猫",
        images: [`storage:${img1}`],
        now: prevDay + 1000,
      },
    );
    const contactImgTextApplied = await t.mutation(
      internal.community.ops.applyMachineTextReview,
      {
        now: now + 2300,
        postId: contactWithImgPost.post.id,
        verdict: "PASS",
      },
    );

    expect(contactImgTextApplied.needsImages).toBe(true);
    expect(contactImgTextApplied.post.moderationReason).toContain("联系方式");

    await t.mutation(internal.community.ops.markMachineReviewing, {
      expiresAt: now + 60_000,
      now: now + 2350,
      postId: contactWithImgPost.post.id,
      submissions: [
        {
          imagePath: `storage:${img1}`,
          storageId: img1,
          traceId: "tr-contact-img",
        },
      ],
    });
    expect(
      await t.mutation(internal.community.ops.handleMachineMediaResult, {
        errcode: 0,
        errmsg: "ok",
        label: 100,
        now: now + 2400,
        traceId: "tr-contact-img",
        verdict: "PASS",
      }),
    ).toEqual({ postStatus: "PENDING", reviewStatus: "PASS" });
    const contactImgStored = await t.run(async (ctx) => {
      return await ctx.db.get("communityPosts", contactWithImgPost.post.id);
    });

    expect(contactImgStored?.moderationReason).toContain("联系方式");
    expect(contactImgStored?.moderationReason).toContain(
      "图片机审通过，等待人工复核",
    );

    const blockedTextMediaPostId = await t.run(async (ctx) => {
      const id = await ctx.db.insert("communityPosts", {
        authorId: owner.userId,
        content: "隐藏违禁词色情",
        hugCount: 0,
        imageStorageIds: [img1],
        imageUrls: [],
        milestoneText: "",
        moderationReason: "图片机器审核中",
        moderationRisk: "MEDIUM",
        moderationStatus: "MACHINE_REVIEWING",
        mood: "DAILY",
        petBreed: "",
        petName: "",
        reviewedAt: null,
        reviewedBy: "",
        reviewNote: "",
        riskPriority: 1,
        visibility: "PUBLIC",
      });

      await ctx.db.insert("communityMediaReviews", {
        errcode: 0,
        errmsg: "",
        expiresAt: now + 60_000,
        imagePath: `storage:${img1}`,
        label: 100,
        postId: id,
        status: "PENDING",
        storageId: img1,
        suggest: "",
        traceId: "tr-local-blocked-img",
        updatedAt: now + 2450,
      });

      return id;
    });

    expect(
      await t.mutation(internal.community.ops.handleMachineMediaResult, {
        errcode: 0,
        errmsg: "ok",
        label: 100,
        now: now + 2500,
        traceId: "tr-local-blocked-img",
        verdict: "PASS",
      }),
    ).toEqual({ postStatus: "REJECTED", reviewStatus: "PASS" });
    expect(blockedTextMediaPostId).toBeTruthy();

    await expectConvexError(
      t.mutation(internal.community.ops.handleMachineMediaResult, {
        errcode: 0,
        errmsg: "",
        label: 0,
        now,
        traceId: "unknown-trace",
        verdict: "PASS",
      }),
      { code: "NOT_FOUND", message: "图片审核记录不存在" },
    );

    const riskyPost = await t.mutation(internal.community.ops.createPost, {
      authorId: owner.userId,
      content: "风险图",
      images: [`storage:${img1}`],
      now,
    });

    await t.mutation(internal.community.ops.markMachineReviewing, {
      expiresAt: now + 60_000,
      now,
      postId: riskyPost.post.id,
      submissions: [
        { imagePath: `storage:${img1}`, storageId: img1, traceId: "tr-risky" },
      ],
    });

    expect(
      await t.mutation(internal.community.ops.handleMachineMediaResult, {
        errcode: 0,
        errmsg: "risky",
        label: 20002,
        now,
        traceId: "tr-risky",
        verdict: "RISKY",
      }),
    ).toEqual({ postStatus: "REJECTED", reviewStatus: "RISKY" });

    const reviewPost = await t.mutation(internal.community.ops.createPost, {
      authorId: owner.userId,
      content: "不确定图",
      images: [`storage:${img1}`],
      now,
    });

    await t.mutation(internal.community.ops.markMachineReviewing, {
      expiresAt: now + 60_000,
      now,
      postId: reviewPost.post.id,
      submissions: [
        { imagePath: `storage:${img1}`, storageId: img1, traceId: "tr-rev" },
      ],
    });
    expect(
      await t.mutation(internal.community.ops.handleMachineMediaResult, {
        errcode: 0,
        errmsg: "review",
        label: 20001,
        now,
        traceId: "tr-rev",
        verdict: "REVIEW",
      }),
    ).toEqual({ postStatus: "PENDING", reviewStatus: "REVIEW" });

    const latePost = await t.mutation(internal.community.ops.createPost, {
      authorId: owner.userId,
      content: "迟到回调",
      images: [`storage:${img1}`],
      now,
    });

    await t.mutation(internal.community.ops.markMachineReviewing, {
      expiresAt: now + 1000,
      now,
      postId: latePost.post.id,
      submissions: [
        { imagePath: `storage:${img1}`, storageId: img1, traceId: "tr-late" },
      ],
    });
    expect(
      await t.mutation(internal.community.ops.handleMachineMediaResult, {
        errcode: 0,
        errmsg: "ok",
        label: 100,
        now: now + 5000,
        traceId: "tr-late",
        verdict: "PASS",
      }),
    ).toEqual({ postStatus: "PENDING", reviewStatus: "EXPIRED" });

    const errPost = await t.mutation(internal.community.ops.createPost, {
      authorId: owner.userId,
      content: "回调错误",
      images: [`storage:${img1}`],
      now,
    });

    await t.mutation(internal.community.ops.markMachineReviewing, {
      expiresAt: now + 60_000,
      now,
      postId: errPost.post.id,
      submissions: [
        { imagePath: `storage:${img1}`, storageId: img1, traceId: "tr-err" },
      ],
    });
    expect(
      await t.mutation(internal.community.ops.handleMachineMediaResult, {
        errcode: 500,
        errmsg: "internal",
        label: 0,
        now,
        traceId: "tr-err",
        verdict: "UNKNOWN",
      }),
    ).toEqual({ postStatus: "PENDING", reviewStatus: "ERROR" });

    const expPost1 = await t.mutation(internal.community.ops.createPost, {
      authorId: owner.userId,
      content: "超时1",
      images: [`storage:${img1}`],
      now,
    });
    const expPost2 = await t.mutation(internal.community.ops.createPost, {
      authorId: owner.userId,
      content: "超时2",
      images: [`storage:${img2}`],
      now,
    });

    await t.mutation(internal.community.ops.markMachineReviewing, {
      expiresAt: now + 1000,
      now,
      postId: expPost1.post.id,
      submissions: [
        { imagePath: `storage:${img1}`, storageId: img1, traceId: "tr-exp-1" },
      ],
    });
    await t.mutation(internal.community.ops.markMachineReviewing, {
      expiresAt: now + 1000,
      now,
      postId: expPost2.post.id,
      submissions: [
        { imagePath: `storage:${img2}`, storageId: img2, traceId: "tr-exp-2" },
      ],
    });

    vi.setSystemTime(now + 2000);
    const expiredBatch = await t.mutation(
      internal.community.ops.expireMachineReviews,
      { batchSize: 1 },
    );

    expect(expiredBatch).toEqual({ expiredCount: 1, hasMore: true });

    const expiredSecond = await t.mutation(
      internal.community.ops.expireMachineReviews,
      { batchSize: 50 },
    );

    expect(expiredSecond).toEqual({ expiredCount: 1, hasMore: false });

    const contactPost = await t.mutation(internal.community.ops.createPost, {
      authorId: owner.userId,
      content: "加微信聊 13800138000",
      images: [],
      now,
    });
    const contactApplied = await t.mutation(
      internal.community.ops.applyMachineTextReview,
      {
        now,
        postId: contactPost.post.id,
        verdict: "PASS",
      },
    );

    expect(contactApplied.needsImages).toBe(false);
    expect(contactApplied.post.moderationStatus).toBe("PENDING");
    expect(contactApplied.post.moderationReason).toContain("联系方式");

    await t.run(async (ctx) => {
      await clearAllRateLimits(ctx);
    });

    const manualTextPost = await t.mutation(internal.community.ops.createPost, {
      authorId: owner.userId,
      content: "干净文字人工复核",
      images: [],
      now,
    });

    vi.stubEnv("UGC_AUTO_APPROVE_TEXT", "false");
    const manualApplied = await t.mutation(
      internal.community.ops.applyMachineTextReview,
      {
        now,
        postId: manualTextPost.post.id,
        verdict: "PASS",
      },
    );

    expect(manualApplied.post.moderationStatus).toBe("PENDING");
    expect(manualApplied.post.moderationReason).toBe(
      "文字机审通过，等待人工复核",
    );

    const riskyTextPost = await t.run(async (ctx) => {
      return await ctx.db.insert("communityPosts", {
        authorId: owner.userId,
        content: "文本风险",
        hugCount: 0,
        imageStorageIds: [],
        imageUrls: [],
        milestoneText: "",
        moderationReason: "",
        moderationRisk: "LOW",
        moderationStatus: "PENDING",
        mood: "DAILY",
        petBreed: "",
        petName: "",
        reviewedAt: null,
        reviewedBy: "",
        reviewNote: "",
        riskPriority: 2,
        visibility: "PUBLIC",
      });
    });

    expect(
      (
        await t.mutation(internal.community.ops.applyMachineTextReview, {
          now,
          postId: riskyTextPost,
          verdict: "RISKY",
        })
      ).post.moderationStatus,
    ).toBe("REJECTED");

    const localBlockedPost = await t.run(async (ctx) => {
      return await ctx.db.insert("communityPosts", {
        authorId: owner.userId,
        content: "色情违禁词",
        hugCount: 0,
        imageStorageIds: [],
        imageUrls: [],
        milestoneText: "",
        moderationReason: "",
        moderationRisk: "LOW",
        moderationStatus: "PENDING",
        mood: "DAILY",
        petBreed: "",
        petName: "",
        reviewedAt: null,
        reviewedBy: "",
        reviewNote: "",
        riskPriority: 2,
        visibility: "PUBLIC",
      });
    });

    expect(
      (
        await t.mutation(internal.community.ops.applyMachineTextReview, {
          now,
          postId: localBlockedPost,
          verdict: "PASS",
        })
      ).post.moderationStatus,
    ).toBe("REJECTED");

    const deletedPostId = await t.run(async (ctx) => {
      const id = await ctx.db.insert("communityPosts", {
        authorId: owner.userId,
        content: "gone",
        hugCount: 0,
        imageStorageIds: [],
        imageUrls: [],
        milestoneText: "",
        moderationReason: "",
        moderationRisk: "LOW",
        moderationStatus: "MACHINE_REVIEWING",
        mood: "DAILY",
        petBreed: "",
        petName: "",
        reviewedAt: null,
        reviewedBy: "",
        reviewNote: "",
        riskPriority: 2,
        visibility: "PUBLIC",
      });

      await ctx.db.delete("communityPosts", id);

      return id;
    });

    await t.run(async (ctx) => {
      expect(await reconcileMachinePost(ctx, deletedPostId, now)).toBeNull();
    });

    const emptyMarkRes = await t.mutation(
      internal.community.ops.markMachineReviewing,
      {
        expiresAt: now + 60_000,
        now,
        postId: createdMulti.post.id,
        submissions: [],
      },
    );

    expect(emptyMarkRes.id).toBe(createdMulti.post.id);

    const legacyUrlPostId = await t.run(async (ctx) => {
      return await ctx.db.insert("communityPosts", {
        authorId: owner.userId,
        content: "外链图机审",
        hugCount: 0,
        imageStorageIds: [],
        imageUrls: ["https://cdn.example.com/legacy.jpg"],
        milestoneText: "",
        moderationReason: "",
        moderationRisk: "LOW",
        moderationStatus: "PENDING",
        mood: "DAILY",
        petBreed: "",
        petName: "",
        reviewedAt: null,
        reviewedBy: "",
        reviewNote: "",
        riskPriority: 2,
        visibility: "PUBLIC",
      });
    });

    const legacyMarked = await t.mutation(
      internal.community.ops.markMachineReviewing,
      {
        expiresAt: now + 60_000,
        now,
        postId: legacyUrlPostId,
        submissions: [
          {
            imagePath: "https://cdn.example.com/legacy.jpg",
            storageId: null,
            traceId: "tr-legacy-1",
          },
        ],
      },
    );

    expect(legacyMarked.moderationStatus).toBe("MACHINE_REVIEWING");
  });

  test("manages AI moderation verdicts and indexed pending sweep without unbounded scans", async () => {
    const now = Date.UTC(2026, 11, 10, 6, 0, 0);

    vi.setSystemTime(now);
    const t = createTestConvex();
    const activeOwner = await createTestUserSession(t, { now });

    const {
      legacyAiReviewedId,
      legacyPendingId,
      legacyPrivatePendingId,
      machineReviewingId,
      postApproveEmptyReasonId,
      postApproveId,
      postManualId,
      postRejectId,
    } = await t.run(async (ctx) => {
      const basePost = {
        authorId: activeOwner.userId,
        hugCount: 0,
        imageStorageIds: [] as Id<"_storage">[],
        imageUrls: [] as string[],
        milestoneText: "",
        moderationReason: "待审核",
        moderationRisk: "MEDIUM" as const,
        moderationStatus: "PENDING" as const,
        mood: "DAILY",
        petBreed: "英短",
        petName: "年糕",
        reviewedAt: null,
        reviewedBy: "",
        reviewNote: "",
        riskPriority: 1,
        visibility: "PUBLIC" as const,
      };
      const id1 = await ctx.db.insert("communityPosts", {
        ...basePost,
        aiReviewStatus: "PENDING",
        content: "正常动态1",
      });
      const id2 = await ctx.db.insert("communityPosts", {
        ...basePost,
        aiReviewStatus: "PENDING",
        content: "模糊动态2",
      });
      const id3 = await ctx.db.insert("communityPosts", {
        ...basePost,
        aiReviewStatus: "PENDING",
        content: "违规动态3",
      });
      const id4 = await ctx.db.insert("communityPosts", {
        ...basePost,
        aiReviewStatus: "PENDING",
        content: "无理由AI通过动态4",
      });
      const reviewingId = await ctx.db.insert("communityPosts", {
        ...basePost,
        aiReviewStatus: "PENDING",
        content: "微信图审进行中动态",
        moderationStatus: "MACHINE_REVIEWING",
      });
      const privateLegacyId = await ctx.db.insert("communityPosts", {
        ...basePost,
        aiReviewStatus: "PENDING",
        content: "历史私密待审动态",
        visibility: "PRIVATE",
      });
      const legacyAlreadyAi = await ctx.db.insert("communityPosts", {
        ...basePost,
        content: "历史AI已复核动态",
        reviewedBy: "ai:glm-4-flash",
      });
      const legacyUnreviewed = await ctx.db.insert("communityPosts", {
        ...basePost,
        content: "历史未复核动态",
      });

      return {
        legacyAiReviewedId: legacyAlreadyAi,
        legacyPendingId: legacyUnreviewed,
        legacyPrivatePendingId: privateLegacyId,
        machineReviewingId: reviewingId,
        postApproveEmptyReasonId: id4,
        postApproveId: id1,
        postManualId: id2,
        postRejectId: id3,
      };
    });

    expect(
      await t.query(internal.community.ops.getPostForAiModeration, {
        postId: machineReviewingId,
      }),
    ).toBeNull();
    expect(
      await t.query(internal.community.ops.getPostForAiModeration, {
        postId: legacyPrivatePendingId,
      }),
    ).toBeNull();
    expect(
      await t.mutation(internal.community.ops.applyAiModerationResult, {
        decision: "APPROVE",
        model: "glm-4-flash",
        now,
        postId: machineReviewingId,
        reason: "图审中不应抢跑",
        riskLevel: "LOW",
        userFacingNote: "",
      }),
    ).toEqual({ applied: false });
    expect(
      await t.mutation(internal.community.ops.applyAiModerationResult, {
        decision: "APPROVE",
        model: "glm-4-flash",
        now,
        postId: legacyPrivatePendingId,
        reason: "私密帖不进入AI队列",
        riskLevel: "LOW",
        userFacingNote: "",
      }),
    ).toEqual({ applied: false });

    vi.stubEnv("ZHIPU_API_KEY", "");
    expect(
      await t.mutation(internal.community.ops.enqueuePendingMomentsForAi, {}),
    ).toEqual({ enqueuedCount: 0, skippedUnconfigured: true });

    expect(
      await t.mutation(internal.community.ops.applyAiModerationResult, {
        decision: "MANUAL_REVIEW",
        model: "",
        now,
        postId: postManualId,
        reason: "画面模糊",
        riskLevel: "MEDIUM",
        userFacingNote: "",
      }),
    ).toEqual({ applied: true });
    expect(
      await t.mutation(internal.community.ops.applyAiModerationResult, {
        decision: "APPROVE",
        model: "glm-4-flash",
        now: now + 1000,
        postId: postManualId,
        reason: "并发覆盖应跳过",
        riskLevel: "LOW",
        userFacingNote: "",
      }),
    ).toEqual({ applied: false });
    expect(
      (
        await t.query(internal.community.ops.getPostDetail, {
          id: postManualId,
          viewerId: activeOwner.userId,
        })
      ).moderationStatus,
    ).toBe("PENDING");
    expect(
      await t.query(internal.community.ops.getPostForAiModeration, {
        postId: postManualId,
      }),
    ).toBeNull();

    expect(
      await t.mutation(internal.community.ops.applyAiModerationResult, {
        decision: "REJECT",
        model: "glm-4-flash",
        now,
        postId: postRejectId,
        reason: "站外引流",
        riskLevel: "HIGH",
        userFacingNote: "",
      }),
    ).toEqual({ applied: true });
    expect(
      await t.mutation(internal.community.ops.applyAiModerationResult, {
        decision: "APPROVE",
        model: "glm-4-flash",
        now,
        postId: postRejectId,
        reason: "重入应跳过",
        riskLevel: "LOW",
        userFacingNote: "",
      }),
    ).toEqual({ applied: false });

    const rejectedDetail = await t.query(internal.community.ops.getPostDetail, {
      id: postRejectId,
      viewerId: activeOwner.userId,
    });

    expect(rejectedDetail.reviewNote).toBe(
      "内容暂不符合社区规范，请修改后重新发布",
    );
    expect(rejectedDetail.reviewedAt).toBeTruthy();

    vi.stubEnv("ZHIPU_API_KEY", "z-key");
    const sweepLimited = await t.mutation(
      internal.community.ops.enqueuePendingMomentsForAi,
      { limit: 1 },
    );

    expect(sweepLimited).toEqual({
      enqueuedCount: 1,
      skippedUnconfigured: false,
    });

    const sweepRemaining = await t.mutation(
      internal.community.ops.enqueuePendingMomentsForAi,
      { limit: 10 },
    );

    expect(sweepRemaining).toEqual({
      enqueuedCount: 2,
      skippedUnconfigured: false,
    });

    const sweepNoneLeft = await t.mutation(
      internal.community.ops.enqueuePendingMomentsForAi,
      { limit: 10 },
    );

    expect(sweepNoneLeft).toEqual({
      enqueuedCount: 0,
      skippedUnconfigured: false,
    });

    const backfilledLegacy = await t.run(async (ctx) => {
      return {
        alreadyAi: await ctx.db.get("communityPosts", legacyAiReviewedId),
        manual: await ctx.db.get("communityPosts", postManualId),
        privateSkipped: await ctx.db.get(
          "communityPosts",
          legacyPrivatePendingId,
        ),
        unreviewed: await ctx.db.get("communityPosts", legacyPendingId),
      };
    });

    expect(backfilledLegacy.alreadyAi?.aiReviewStatus).toBe("REVIEWED");
    expect(backfilledLegacy.manual?.aiReviewStatus).toBe("REVIEWED");
    expect(backfilledLegacy.privateSkipped?.aiReviewStatus).toBe("SKIPPED");
    expect(backfilledLegacy.unreviewed?.aiReviewStatus).toBe("QUEUED");

    const warnSpy = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);

    await t.mutation(internal.community.ops.onAiModerationComplete, {
      context: { postId: legacyPendingId },
      result: { error: "poison pill 500", kind: "failed" },
      workId: MOCK_AI_WORK_ID,
    });
    expect(warnSpy).toHaveBeenCalledTimes(1);

    const afterPoisonFail = await t.run(async (ctx) => {
      return await ctx.db.get("communityPosts", legacyPendingId);
    });

    expect(afterPoisonFail?.aiReviewStatus).toBe("FAILED");
    expect(afterPoisonFail?.moderationStatus).toBe("PENDING");

    expect(
      await t.mutation(internal.community.ops.enqueuePendingMomentsForAi, {
        limit: 10,
      }),
    ).toEqual({
      enqueuedCount: 0,
      skippedUnconfigured: false,
    });

    await t.mutation(internal.community.ops.onAiModerationComplete, {
      context: { postId: postApproveId },
      result: { kind: "canceled" },
      workId: MOCK_AI_WORK_ID,
    });
    const afterCancel = await t.run(async (ctx) => {
      return await ctx.db.get("communityPosts", postApproveId);
    });

    expect(afterCancel?.aiReviewStatus).toBe("PENDING");

    await t.mutation(internal.community.ops.onAiModerationComplete, {
      context: { postId: postApproveEmptyReasonId },
      result: {
        kind: "success",
        returnValue: { applied: false, decision: null, reason: "unconfigured" },
      },
      workId: MOCK_AI_WORK_ID,
    });
    const afterUnappliedSuccess = await t.run(async (ctx) => {
      return await ctx.db.get("communityPosts", postApproveEmptyReasonId);
    });

    expect(afterUnappliedSuccess?.aiReviewStatus).toBe("PENDING");

    expect(
      await t.mutation(internal.community.ops.applyAiModerationResult, {
        decision: "APPROVE",
        model: "glm-4-flash",
        now,
        postId: postApproveId,
        reason: "合规内容",
        riskLevel: "LOW",
        userFacingNote: "",
      }),
    ).toEqual({ applied: true });

    expect(
      await t.mutation(internal.community.ops.applyAiModerationResult, {
        decision: "APPROVE",
        model: "glm-4-flash",
        now,
        postId: postApproveEmptyReasonId,
        reason: "   ",
        riskLevel: "LOW",
        userFacingNote: "",
      }),
    ).toEqual({ applied: true });

    const aiApprovedPosts = await t.run(async (ctx) => {
      return {
        emptyReason: await ctx.db.get(
          "communityPosts",
          postApproveEmptyReasonId,
        ),
        withReason: await ctx.db.get("communityPosts", postApproveId),
      };
    });

    expect(aiApprovedPosts.withReason?.moderationStatus).toBe("PENDING");
    expect(aiApprovedPosts.withReason?.aiReviewStatus).toBe("REVIEWED");
    expect(aiApprovedPosts.withReason?.moderationReason).toBe(
      "AI初审建议通过（待人工复核）：合规内容",
    );
    expect(aiApprovedPosts.emptyReason?.moderationStatus).toBe("PENDING");
    expect(aiApprovedPosts.emptyReason?.moderationReason).toBe(
      "AI初审建议通过，等待人工复核",
    );

    await t.run(async (ctx) => {
      await cancelAllWorkpools(ctx);
    });
  });
});

describe("community HTTP router (communityHttp)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  test("handles all 4 authenticated MiniProgram routes and 2 public WeChat webhooks", async () => {
    const t = createTestConvex();
    const now = Date.now();
    const { token, userId } = await createTestUserSession(t, { now });

    const runActionSpy = vi.fn(
      async (ref: unknown, args?: Record<string, unknown>) => {
        const argRecord = args ?? {};

        if ("echostr" in argRecord) {
          return {
            body:
              typeof argRecord.echostr === "string" &&
              argRecord.echostr.length > 0
                ? argRecord.echostr
                : "empty",
            status: 200,
          };
        }

        if ("body" in argRecord) {
          return { body: "success", status: 200 };
        }

        if ("postId" in argRecord) {
          return null;
        }

        return ref;
      },
    );
    const client = createDomainRouterClient(t, communityHttp, {
      runAction: runActionSpy,
    });
    const httpUploadId = await insertOwnedUpload(t, userId, "http.jpg");

    const unauthFeed = await client.get("/v1/community/posts");

    expect(unauthFeed.status).toBe(401);

    const strictReject = await client.post("/v1/community/posts", {
      body: { content: "ok", extraField: true },
      token,
    });

    expect(strictReject.status).toBe(400);

    vi.stubEnv("UGC_AUTO_APPROVE_TEXT", "true");
    const createdResp = await client.post("/v1/community/posts", {
      body: {
        content: "HTTP 创建动态",
        images: [],
        mood: "HAPPY",
        visibility: "PUBLIC",
      },
      token,
    });

    expect(createdResp.status).toBe(201);
    const createdBody = createdResp.json as {
      data: { id: string; moderationStatus: string };
    };

    expect(createdBody.data.moderationStatus).toBe("APPROVED");

    const feedResp = await client.get(
      "/v1/community/posts?limit=1&mood=HAPPY",
      { token },
    );

    expect(feedResp.status).toBe(200);
    const feedBody = feedResp.json as {
      data: { hasMore: boolean; items: { id: string }[]; nextCursor?: string };
    };

    expect(feedBody.data.items).toHaveLength(1);
    expect(feedBody.data.hasMore).toBe(true);
    expect(feedBody.data.nextCursor).toBeTruthy();

    const feedPage2 = await client.get(
      `/v1/community/posts?limit=100&cursor=${encodeURIComponent(feedBody.data.nextCursor ?? "")}`,
      { token },
    );

    expect(feedPage2.status).toBe(200);
    const feedPage2Body = feedPage2.json as {
      data: { hasMore: boolean; items: unknown[]; nextCursor?: string };
    };

    expect(feedPage2Body.data.hasMore).toBe(false);
    expect(feedPage2Body.data.nextCursor).toBeUndefined();

    const detailResp = await client.get(
      `/v1/community/posts/${createdBody.data.id}`,
      { token },
    );

    expect(detailResp.status).toBe(200);

    const hugResp = await client.post(
      `/v1/community/posts/${createdBody.data.id}/hug`,
      { token },
    );

    expect(hugResp.status).toBe(200);
    expect(hugResp.json).toEqual({
      data: { hugCount: 1, huggedByMe: true },
    });

    vi.useFakeTimers();
    vi.setSystemTime(now);
    vi.stubEnv("UGC_MACHINE_REVIEW_ENABLED", "true");
    vi.stubEnv("WECHAT_APP_ID", "wx-id");
    vi.stubEnv("WECHAT_APP_SECRET", "wx-sec");
    const defaultFeedResp = await client.get("/v1/community/posts", { token });

    expect(defaultFeedResp.status).toBe(200);

    const machineResp = await client.post("/v1/community/posts", {
      body: { images: [`storage:${httpUploadId}`] },
      token,
    });

    expect(machineResp.status).toBe(201);
    expect(runActionSpy).not.toHaveBeenCalled();

    const startedWorkflows = await t.run(async (ctx) => {
      return await workflow.list(ctx);
    });

    expect(startedWorkflows.page).toHaveLength(1);

    const webhookGet = await client.get(
      "/v1/wechat/content-security/notify?timestamp=1&nonce=2&signature=3&echostr=ok_echo",
    );

    expect(webhookGet.status).toBe(200);
    expect(webhookGet.text).toBe("ok_echo");

    const webhookGetEmpty = await client.get(
      "/v1/wechat/content-security/notify",
    );

    expect(webhookGetEmpty.status).toBe(200);

    const webhookPost = await client.post(
      "/v1/wechat/content-security/notify?timestamp=1&nonce=2&signature=3&encrypt_type=aes&msg_signature=4",
      { rawBody: "<xml><Event>wxa_media_check</Event></xml>" },
    );

    expect(webhookPost.status).toBe(200);
    expect(webhookPost.text).toBe("success");

    const webhookPostEmptyQuery = await client.post(
      "/v1/wechat/content-security/notify",
      { rawBody: "<xml></xml>" },
    );

    expect(webhookPostEmptyQuery.status).toBe(200);

    const oversizedHeaderWebhook = await client.post(
      "/v1/wechat/content-security/notify",
      {
        headers: { "content-length": String(64 * 1024 + 1) },
        rawBody: "<xml></xml>",
      },
    );

    expect(oversizedHeaderWebhook.status).toBe(400);
    expect(oversizedHeaderWebhook.text).toBe("fail");

    const oversizedWebhook = await client.post(
      "/v1/wechat/content-security/notify",
      { rawBody: "a".repeat(64 * 1024 + 1) },
    );

    expect(oversizedWebhook.status).toBe(400);
    expect(oversizedWebhook.text).toBe("fail");

    await t.run(async (ctx) => {
      await clearAllWorkflows(ctx);
      await cancelAllWorkpools(ctx);
    });
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  test("filters GET /v1/community/posts to only the caller's own moments when mine=true", async () => {
    vi.useFakeTimers();

    try {
      const baseMs = Date.now();

      vi.setSystemTime(baseMs);
      vi.stubEnv("UGC_AUTO_APPROVE_TEXT", "true");

      const t = createTestConvex();
      const ownerA = await createTestUserSession(t, {
        now: baseMs,
        user: { name: "主人甲" },
      });
      const ownerB = await createTestUserSession(t, {
        now: baseMs,
        user: { name: "主人乙" },
      });
      const client = createDomainRouterClient(t, communityHttp);

      vi.setSystemTime(baseMs + 1000);
      const ownerAPublic = await t.mutation(internal.community.ops.createPost, {
        authorId: ownerA.userId,
        content: "主人甲的公开时光",
        images: [],
        mood: "HAPPY",
        now: baseMs + 1000,
        visibility: "PUBLIC",
      });

      vi.setSystemTime(baseMs + 2000);
      const ownerAPrivate = await t.mutation(
        internal.community.ops.createPost,
        {
          authorId: ownerA.userId,
          content: "主人甲的私密珍藏",
          images: [],
          mood: "BIRTHDAY",
          now: baseMs + 2000,
          visibility: "PRIVATE",
        },
      );

      vi.setSystemTime(baseMs + 3000);
      const ownerBPublic = await t.mutation(internal.community.ops.createPost, {
        authorId: ownerB.userId,
        content: "主人乙的公开时光",
        images: [],
        mood: "HAPPY",
        now: baseMs + 3000,
        visibility: "PUBLIC",
      });

      const allFeedResp = await client.get("/v1/community/posts?limit=10", {
        token: ownerA.token,
      });

      expect(allFeedResp.status).toBe(200);
      const allFeedBody = allFeedResp.json as {
        data: { items: { id: string; mine: boolean }[] };
      };

      expect(allFeedBody.data.items.map((item) => item.id)).toEqual([
        ownerBPublic.post.id,
        ownerAPrivate.post.id,
        ownerAPublic.post.id,
      ]);

      const minePage1Resp = await client.get(
        "/v1/community/posts?limit=1&mine=true",
        { token: ownerA.token },
      );

      expect(minePage1Resp.status).toBe(200);
      const minePage1Body = minePage1Resp.json as {
        data: {
          hasMore: boolean;
          items: { id: string; mine: boolean }[];
          nextCursor?: string;
        };
      };

      expect(minePage1Body.data.items.map((item) => item.id)).toEqual([
        ownerAPrivate.post.id,
      ]);
      expect(minePage1Body.data.items.every((item) => item.mine)).toBe(true);
      expect(minePage1Body.data.hasMore).toBe(true);
      expect(minePage1Body.data.nextCursor).toBeTruthy();

      const minePage2Resp = await client.get(
        `/v1/community/posts?limit=5&mine=1&cursor=${encodeURIComponent(minePage1Body.data.nextCursor ?? "")}`,
        { token: ownerA.token },
      );

      expect(minePage2Resp.status).toBe(200);
      const minePage2Body = minePage2Resp.json as {
        data: {
          hasMore: boolean;
          items: { id: string; mine: boolean }[];
          nextCursor?: string;
        };
      };

      expect(minePage2Body.data.items.map((item) => item.id)).toEqual([
        ownerAPublic.post.id,
      ]);
      expect(minePage2Body.data.items.every((item) => item.mine)).toBe(true);
      expect(minePage2Body.data.hasMore).toBe(false);

      const mineMoodResp = await client.get(
        "/v1/community/posts?limit=10&mine=true&mood=HAPPY",
        { token: ownerA.token },
      );

      expect(mineMoodResp.status).toBe(200);
      const mineMoodBody = mineMoodResp.json as {
        data: { items: { id: string; mine: boolean }[] };
      };

      expect(mineMoodBody.data.items.map((item) => item.id)).toEqual([
        ownerAPublic.post.id,
      ]);
      expect(mineMoodBody.data.items.every((item) => item.mine)).toBe(true);

      await t.run(async (runCtx) => {
        await cancelAllWorkpools(runCtx);
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
