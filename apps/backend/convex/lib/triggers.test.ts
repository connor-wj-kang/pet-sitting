import { describe, expect, test } from "vitest";

import { createTestConvex, createTestUserSession } from "../test.setup";
import { getShanghaiDateString } from "./time";
import {
  bidsByTaskAggregate,
  clearAllAggregates,
  ordersByOwnerStatusAggregate,
  ordersByShanghaiDateAggregate,
  ordersByStudentStatusAggregate,
  ownerTasksByStatusAggregate,
  publicCommunityPostsAggregate,
  reviewsByRevieweeAggregate,
  settlementsBySitterStatusAggregate,
  triggers,
} from "./triggers";

describe("lib/triggers aggregates", () => {
  test("maintains public community posts, reviews, tasks, and bids aggregates on insert, update, and delete", async () => {
    const t = createTestConvex();
    const now = Date.UTC(2026, 11, 10, 12, 0, 0);
    const owner = await createTestUserSession(t, { now });
    const sitter = await createTestUserSession(t, { now });

    await t.run(async (rawCtx) => {
      const ctx = triggers.wrapDB(rawCtx);

      const postId = await ctx.db.insert("communityPosts", {
        authorId: owner.userId,
        content: "今天很开心",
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

      expect(
        await publicCommunityPostsAggregate.count(ctx, {
          namespace: "PUBLIC:APPROVED",
        }),
      ).toBe(1);

      await ctx.db.patch("communityPosts", postId, { hugCount: 1 });
      await ctx.db.patch("communityPosts", postId, { visibility: "PRIVATE" });

      expect(
        await publicCommunityPostsAggregate.count(ctx, {
          namespace: "PUBLIC:APPROVED",
        }),
      ).toBe(0);
      expect(
        await publicCommunityPostsAggregate.count(ctx, {
          namespace: "PRIVATE:APPROVED",
        }),
      ).toBe(1);

      const taskId = await ctx.db.insert("tasks", {
        addressMasked: "海淀区***",
        bidDeadlineAt: now + 3600_000,
        budgetFen: 10000,
        community: "朗润园",
        dogWeightKg: null,
        latitude: 39.99,
        longitude: 116.31,
        mode: "bid",
        note: "",
        orderId: null,
        ownerId: owner.userId,
        petId: null,
        petSnapshot: "糯米",
        priceFen: 10000,
        serviceCategory: "FEEDING",
        serviceDate: "2026-12-12",
        startAt: now + 86_400_000,
        status: "BIDDING",
        timeWindow: "10:00-12:00",
        visitDays: 1,
        walkDurationMin: null,
      });

      expect(
        await ownerTasksByStatusAggregate.count(ctx, {
          namespace: `${owner.userId}:BIDDING`,
        }),
      ).toBe(1);

      await ctx.db.patch("tasks", taskId, { note: "补充备注" });
      await ctx.db.patch("tasks", taskId, { status: "COMPLETED" });

      expect(
        await ownerTasksByStatusAggregate.count(ctx, {
          namespace: `${owner.userId}:COMPLETED`,
        }),
      ).toBe(1);

      const bidId = await ctx.db.insert("bids", {
        message: "可以接单",
        priceFen: 9500,
        revision: 1,
        status: "ACTIVE",
        studentId: sitter.userId,
        taskId,
        updatedAt: now,
      });

      expect(
        await bidsByTaskAggregate.count(ctx, {
          namespace: `${taskId}:ACTIVE`,
        }),
      ).toBe(1);

      await ctx.db.patch("bids", bidId, { message: "更新说明" });
      await ctx.db.patch("bids", bidId, { status: "WON" });

      expect(
        await bidsByTaskAggregate.count(ctx, {
          namespace: `${taskId}:WON`,
        }),
      ).toBe(1);

      const orderId = await ctx.db.insert("orders", {
        amountFen: 10600,
        baseAmountFen: 10000,
        checkInAt: now,
        community: "朗润园",
        completedAt: now,
        confirmedAt: now,
        feeFen: 2100,
        ownerFeeFen: 600,
        ownerId: owner.userId,
        paidAt: now,
        petId: null,
        ratingStars: 5,
        serviceCategory: "FEEDING",
        serviceDate: "2026-12-12",
        sitterFeeFen: 1500,
        status: "COMPLETED",
        studentFen: 8500,
        studentId: sitter.userId,
        taskId,
        timeWindow: "10:00-12:00",
      });

      const orderDoc = await ctx.db.get("orders", orderId);
      const orderDateKey = getShanghaiDateString(
        orderDoc?._creationTime ?? now,
      );

      expect(
        await ordersByShanghaiDateAggregate.count(ctx, {
          namespace: orderDateKey,
        }),
      ).toBe(1);
      expect(
        await ordersByOwnerStatusAggregate.count(ctx, {
          namespace: `${owner.userId}:COMPLETED`,
        }),
      ).toBe(1);
      expect(
        await ordersByStudentStatusAggregate.sum(ctx, {
          namespace: `${sitter.userId}:COMPLETED`,
        }),
      ).toBe(8500);

      await ctx.db.patch("orders", orderId, { community: "朗润园二期" });
      await ctx.db.patch("orders", orderId, { status: "SETTLED" });
      expect(
        await ordersByOwnerStatusAggregate.count(ctx, {
          namespace: `${owner.userId}:COMPLETED`,
        }),
      ).toBe(0);
      expect(
        await ordersByOwnerStatusAggregate.count(ctx, {
          namespace: `${owner.userId}:SETTLED`,
        }),
      ).toBe(1);
      expect(
        await ordersByStudentStatusAggregate.sum(ctx, {
          namespace: `${sitter.userId}:COMPLETED`,
        }),
      ).toBe(0);
      expect(
        await ordersByStudentStatusAggregate.sum(ctx, {
          namespace: `${sitter.userId}:SETTLED`,
        }),
      ).toBe(8500);

      const settlementId = await ctx.db.insert("settlementRecords", {
        baseAmountFen: 10000,
        channel: "MANUAL_LEDGER",
        channelOrderId: "",
        earlyBirdApplied: false,
        eligibleAt: now,
        holdReason: "",
        lastError: "",
        orderId,
        outOrderNo: `zooS_${orderId}`,
        ownerFeeFen: 600,
        ownerPayFen: 10600,
        platformRevenueFen: 2100,
        settledAt: null,
        sitterFeeFen: 1500,
        sitterId: sitter.userId,
        sitterPayoutFen: 8500,
        status: "ELIGIBLE",
        taskId,
        updatedAt: now,
        withdrawalId: null,
      });

      expect(
        await settlementsBySitterStatusAggregate.sum(ctx, {
          namespace: `${sitter.userId}:ELIGIBLE`,
        }),
      ).toBe(8500);

      await ctx.db.patch("settlementRecords", settlementId, {
        holdReason: "备注更新",
      });
      await ctx.db.patch("settlementRecords", settlementId, {
        status: "SETTLED",
      });
      expect(
        await settlementsBySitterStatusAggregate.sum(ctx, {
          namespace: `${sitter.userId}:ELIGIBLE`,
        }),
      ).toBe(0);
      expect(
        await settlementsBySitterStatusAggregate.sum(ctx, {
          namespace: `${sitter.userId}:SETTLED`,
        }),
      ).toBe(8500);

      const reviewId = await ctx.db.insert("reviews", {
        comment: "非常细心",
        dimensions: { punctuality: 5 },
        orderId,
        revieweeId: sitter.userId,
        reviewerId: owner.userId,
        role: "OWNER",
        stars: 5,
        taskId,
      });

      expect(
        await reviewsByRevieweeAggregate.count(ctx, {
          namespace: `${sitter.userId}:OWNER`,
        }),
      ).toBe(1);
      expect(
        await reviewsByRevieweeAggregate.sum(ctx, {
          namespace: `${sitter.userId}:OWNER`,
        }),
      ).toBe(5);

      await ctx.db.patch("reviews", reviewId, { comment: "修改评语" });
      await ctx.db.patch("reviews", reviewId, { stars: 4 });

      expect(
        await reviewsByRevieweeAggregate.sum(ctx, {
          namespace: `${sitter.userId}:OWNER`,
        }),
      ).toBe(4);

      await ctx.db.delete("reviews", reviewId);
      await ctx.db.delete("settlementRecords", settlementId);
      await ctx.db.delete("orders", orderId);
      await ctx.db.delete("bids", bidId);
      await ctx.db.delete("tasks", taskId);
      await ctx.db.delete("communityPosts", postId);

      expect(
        await ordersByShanghaiDateAggregate.count(ctx, {
          namespace: orderDateKey,
        }),
      ).toBe(0);
      expect(
        await ordersByOwnerStatusAggregate.count(ctx, {
          namespace: `${owner.userId}:SETTLED`,
        }),
      ).toBe(0);
      expect(
        await ordersByStudentStatusAggregate.sum(ctx, {
          namespace: `${sitter.userId}:SETTLED`,
        }),
      ).toBe(0);
      expect(
        await settlementsBySitterStatusAggregate.sum(ctx, {
          namespace: `${sitter.userId}:SETTLED`,
        }),
      ).toBe(0);

      await clearAllAggregates(ctx);
    });
  });
});
