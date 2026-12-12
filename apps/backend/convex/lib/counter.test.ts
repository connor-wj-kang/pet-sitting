import { describe, expect, test } from "vitest";

import { createTestConvex, createTestUserSession } from "../test.setup";
import {
  clearAllCommunityHugCounters,
  communityHugCounterKey,
  resetCommunityHugCounter,
  shardedCounter,
} from "./counter";

describe("lib/counter", () => {
  test("tracks, resets, and clears community post hug counters via shardedCounter", async () => {
    const t = createTestConvex();
    const now = Date.UTC(2026, 11, 10, 12, 0, 0);
    const author = await createTestUserSession(t, { now });

    await t.run(async (ctx) => {
      await clearAllCommunityHugCounters(ctx);

      const postA = await ctx.db.insert("communityPosts", {
        authorId: author.userId,
        content: "猫咪很乖",
        hugCount: 0,
        imageStorageIds: [],
        imageUrls: [],
        milestoneText: "",
        moderationReason: "",
        moderationRisk: "LOW",
        moderationStatus: "APPROVED",
        mood: "开心",
        petBreed: "英短",
        petName: "糯米",
        reviewedAt: now,
        reviewedBy: "system",
        reviewNote: "",
        riskPriority: 2,
        visibility: "PUBLIC",
      });

      const postB = await ctx.db.insert("communityPosts", {
        authorId: author.userId,
        content: "狗狗散步完成",
        hugCount: 0,
        imageStorageIds: [],
        imageUrls: [],
        milestoneText: "",
        moderationReason: "",
        moderationRisk: "LOW",
        moderationStatus: "APPROVED",
        mood: "开心",
        petBreed: "柯基",
        petName: "旺财",
        reviewedAt: now,
        reviewedBy: "system",
        reviewNote: "",
        riskPriority: 2,
        visibility: "PUBLIC",
      });

      await ctx.db.insert("communityPostHugs", {
        postId: postB,
        userId: author.userId,
      });

      const keyA = communityHugCounterKey(postA);
      const keyB = communityHugCounterKey(postB);

      expect(keyA).toBe(`communityPostHug:${postA}`);
      expect(await shardedCounter.count(ctx, keyA)).toBe(0);

      await shardedCounter.inc(ctx, keyA);
      await shardedCounter.add(ctx, keyA, 4);
      await shardedCounter.dec(ctx, keyA);
      expect(await shardedCounter.count(ctx, keyA)).toBe(4);

      await resetCommunityHugCounter(ctx, postA);
      expect(await shardedCounter.count(ctx, keyA)).toBe(0);

      await shardedCounter.add(ctx, keyA, 2);
      await shardedCounter.add(ctx, keyB, 3);
      await ctx.db.delete("communityPosts", postB);

      await clearAllCommunityHugCounters(ctx);

      expect(await shardedCounter.count(ctx, keyA)).toBe(0);
      expect(await shardedCounter.count(ctx, keyB)).toBe(0);
    });
  });
});
