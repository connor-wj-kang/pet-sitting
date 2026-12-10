import { describe, expect, test } from "vitest";

import { createTestConvex, createTestUserSession } from "../test.setup";
import {
  computeOrderPricing,
  createFrozenSettlementTx,
  DEFAULT_FEE_RULES,
  markSettlementEligibleTx,
} from "./model";

describe("marketplace shared model helpers", () => {
  test("computes pricing across default rules, configured rules, repeat tiers, and early-bird", async () => {
    const t = createTestConvex();
    const now = Date.UTC(2026, 11, 10, 10, 0, 0);
    const owner = await createTestUserSession(t, {
      now,
      user: { name: "宠主" },
    });
    const sitter = await createTestUserSession(t, {
      now,
      user: {
        earlyBird: true,
        earlyBirdQuota: 2,
        earlyBirdUsed: 0,
        name: "早鸟宠托师",
      },
    });
    const regularSitter = await createTestUserSession(t, {
      now,
      user: {
        earlyBird: false,
        name: "常规宠托师",
      },
    });

    const defaultWalking = await t.run(async (ctx) => {
      return await computeOrderPricing(ctx, {
        baseAmountFen: 5000,
        serviceCategory: "WALKING",
      });
    });
    expect(defaultWalking.ruleId).toBe("fee_walking");
    expect(defaultWalking.ownerFeeFen).toBe(400);
    expect(defaultWalking.sitterFeeFen).toBe(750);

    const earlyBirdPricing = await t.run(async (ctx) => {
      return await computeOrderPricing(ctx, {
        baseAmountFen: 10000,
        ownerId: owner.userId,
        serviceCategory: "FEEDING",
        sitterId: sitter.userId,
      });
    });
    expect(earlyBirdPricing.earlyBirdApplied).toBe(true);
    expect(earlyBirdPricing.sitterFeeFen).toBe(0);
    expect(earlyBirdPricing.sitterPayoutFen).toBe(10000);
    expect(earlyBirdPricing.ownerFeeFen).toBe(600);

    await t.run(async (ctx) => {
      const taskId = await ctx.db.insert("tasks", {
        addressMasked: "海淀区***",
        bidDeadlineAt: now,
        budgetFen: 10000,
        community: "朗润园",
        dogWeightKg: null,
        latitude: 39.99,
        longitude: 116.31,
        mode: "fixed",
        note: "",
        orderId: null,
        ownerId: owner.userId,
        petId: null,
        petSnapshot: "糯米",
        priceFen: 10000,
        serviceCategory: "FEEDING",
        serviceDate: "2026-12-01",
        startAt: now,
        status: "COMPLETED",
        timeWindow: "10:00-12:00",
        visitDays: 1,
        walkDurationMin: null,
      });

      for (const status of ["COMPLETED", "SETTLED", "SETTLED"] as const) {
        await ctx.db.insert("orders", {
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
          serviceDate: "2026-12-01",
          sitterFeeFen: 1500,
          status,
          studentFen: 8500,
          studentId: regularSitter.userId,
          taskId,
          timeWindow: "10:00-12:00",
        });
      }
    });

    const tier3 = await t.run(async (ctx) => {
      return await computeOrderPricing(ctx, {
        baseAmountFen: 10000,
        ownerId: owner.userId,
        serviceCategory: "FEEDING",
        sitterId: regularSitter.userId,
      });
    });
    expect(tier3.repeatOrderCount).toBe(3);
    expect(tier3.ownerFeeBps).toBe(400);
    expect(tier3.sitterFeeBps).toBe(800);

    await t.run(async (ctx) => {
      await ctx.db.insert("feeRules", {
        ...DEFAULT_FEE_RULES.FEEDING,
        active: false,
        updatedAt: now,
      });
    });

    await expect(
      t.run(async (ctx) => {
        return await computeOrderPricing(ctx, {
          baseAmountFen: 10000,
          serviceCategory: "FEEDING",
        });
      }),
    ).rejects.toThrow();
  });

  test("creates frozen settlement idempotently and transitions to ELIGIBLE or ON_HOLD", async () => {
    const t = createTestConvex();
    const now = Date.UTC(2026, 11, 10, 10, 0, 0);
    const owner = await createTestUserSession(t, { now });
    const sitter = await createTestUserSession(t, {
      now,
      user: {
        earlyBird: true,
        earlyBirdQuota: 5,
        earlyBirdUsed: 1,
      },
    });

    const { orderId, taskId } = await t.run(async (ctx) => {
      const tid = await ctx.db.insert("tasks", {
        addressMasked: "海淀区***",
        bidDeadlineAt: now,
        budgetFen: 10000,
        community: "燕园",
        dogWeightKg: null,
        latitude: 39.99,
        longitude: 116.31,
        mode: "fixed",
        note: "",
        orderId: null,
        ownerId: owner.userId,
        petId: null,
        petSnapshot: "糯米",
        priceFen: 10000,
        serviceCategory: "FEEDING",
        serviceDate: "2026-12-10",
        startAt: now,
        status: "BOOKED",
        timeWindow: "10:00-12:00",
        visitDays: 1,
        walkDurationMin: null,
      });
      const pricing = await computeOrderPricing(ctx, {
        baseAmountFen: 10000,
        ownerId: owner.userId,
        serviceCategory: "FEEDING",
        sitterId: sitter.userId,
      });
      const oid = await ctx.db.insert("orders", {
        amountFen: pricing.ownerPayFen,
        baseAmountFen: pricing.baseAmountFen,
        checkInAt: null,
        community: "燕园",
        completedAt: null,
        confirmedAt: null,
        feeFen: pricing.platformRevenueFen,
        ownerFeeFen: pricing.ownerFeeFen,
        ownerId: owner.userId,
        paidAt: now,
        petId: null,
        pricingSnapshot: pricing,
        ratingStars: null,
        serviceCategory: "FEEDING",
        serviceDate: "2026-12-10",
        sitterFeeFen: pricing.sitterFeeFen,
        status: "PAID",
        studentFen: pricing.sitterPayoutFen,
        studentId: sitter.userId,
        taskId: tid,
        timeWindow: "10:00-12:00",
      });

      return { orderId: oid, taskId: tid };
    });

    const first = await t.run(async (ctx) => {
      return await createFrozenSettlementTx(ctx, { now, orderId });
    });
    const second = await t.run(async (ctx) => {
      return await createFrozenSettlementTx(ctx, { now, orderId });
    });
    expect(second._id).toBe(first._id);
    expect(first.status).toBe("NOT_READY");
    expect(first.earlyBirdApplied).toBe(true);

    const eligible = await t.run(async (ctx) => {
      return await markSettlementEligibleTx(ctx, {
        now: now + 1000,
        orderId,
        sitterId: sitter.userId,
      });
    });
    expect(eligible.status).toBe("ELIGIBLE");
    expect(eligible.eligibleAt).toBe(now + 1000);

    const repeatEligible = await t.run(async (ctx) => {
      return await markSettlementEligibleTx(ctx, {
        now: now + 2000,
        orderId,
        sitterId: sitter.userId,
      });
    });
    expect(repeatEligible.status).toBe("ELIGIBLE");

    const updatedSitter = await t.run(async (ctx) => {
      return await ctx.db.get("users", sitter.userId);
    });
    expect(updatedSitter?.earlyBirdUsed).toBe(2);

    await t.run(async (ctx) => {
      await ctx.db.insert("disputes", {
        category: "服务问题",
        description: "未按时打卡",
        evidenceStorageIds: [],
        evidenceUrls: [],
        openedBy: owner.userId,
        openedRole: "OWNER",
        orderId,
        resolution: "",
        resolvedAt: null,
        resolvedBy: "",
        status: "OPEN",
        taskId,
      });
    });

    const held = await t.run(async (ctx) => {
      return await markSettlementEligibleTx(ctx, {
        now: now + 3000,
        orderId,
        sitterId: sitter.userId,
      });
    });
    expect(held.status).toBe("ON_HOLD");

    const heldAgain = await t.run(async (ctx) => {
      return await markSettlementEligibleTx(ctx, {
        now: now + 4000,
        orderId,
        sitterId: sitter.userId,
      });
    });
    expect(heldAgain.status).toBe("ON_HOLD");

    await expect(
      t.run(async (ctx) => {
        await ctx.db.delete("orders", orderId);
        for await (const doc of ctx.db
          .query("settlementRecords")
          .withIndex("by_order_id", (q) => q.eq("orderId", orderId))) {
          await ctx.db.delete("settlementRecords", doc._id);
        }

        return await createFrozenSettlementTx(ctx, { now, orderId });
      }),
    ).rejects.toThrow();
  });
});
