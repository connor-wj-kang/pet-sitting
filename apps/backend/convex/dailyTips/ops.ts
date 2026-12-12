import { v } from "convex/values";

import { internal } from "../_generated/api";
import { internalMutation } from "../lib/functions";
import { getShanghaiDateString } from "../lib/time";
import { aiWorkpool } from "../lib/workpool";
import { isZhipuAiConfigured } from "../lib/zhipu";
import {
  clampDailyTipsBatchSize,
  prepareDailyPetTipsBatchTx,
  upsertDailyPetTipTx,
} from "./model";

export const upsertDailyPetTip = internalMutation({
  args: {
    humidityPct: v.number(),
    model: v.string(),
    now: v.number(),
    ownerId: v.id("users"),
    petId: v.id("pets"),
    petName: v.string(),
    species: v.string(),
    tags: v.array(v.string()),
    temperatureC: v.number(),
    tip: v.string(),
    tipDate: v.string(),
    title: v.string(),
    weather: v.string(),
  },
  handler: async (ctx, args) => {
    return await upsertDailyPetTipTx(ctx, args);
  },
  returns: v.object({
    tipId: v.id("petDailyTips"),
  }),
});

export const enqueueDailyPetTips = internalMutation({
  args: {
    batchSize: v.optional(v.number()),
    cursor: v.optional(v.union(v.string(), v.null())),
    force: v.optional(v.boolean()),
    tipDate: v.optional(v.string()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    enqueuedCount: number;
    hasMore: boolean;
    skippedUnconfigured: boolean;
  }> => {
    if (!isZhipuAiConfigured()) {
      return {
        enqueuedCount: 0,
        hasMore: false,
        skippedUnconfigured: true,
      };
    }

    const now = Date.now();
    const tipDate =
      args.tipDate !== undefined && args.tipDate.trim().length > 0
        ? args.tipDate.trim()
        : getShanghaiDateString(now);
    const force = args.force ?? false;
    const batchSize = clampDailyTipsBatchSize(args.batchSize);

    const batch = await prepareDailyPetTipsBatchTx(ctx, {
      batchSize,
      cursor: args.cursor ?? null,
      force,
      now,
      tipDate,
    });

    for (const item of batch.items) {
      await aiWorkpool.enqueueAction(
        ctx,
        internal.dailyTips.actions.generateDailyPetTipForPet,
        item,
      );
    }

    if (batch.hasMore) {
      await ctx.scheduler.runAfter(
        0,
        internal.dailyTips.ops.enqueueDailyPetTips,
        {
          batchSize,
          cursor: batch.nextCursor,
          force,
          tipDate,
        },
      );
    }

    return {
      enqueuedCount: batch.items.length,
      hasMore: batch.hasMore,
      skippedUnconfigured: false,
    };
  },
  returns: v.object({
    enqueuedCount: v.number(),
    hasMore: v.boolean(),
    skippedUnconfigured: v.boolean(),
  }),
});
