import { vOnCompleteArgs } from "@convex-dev/workpool";
import { v } from "convex/values";

import { internal } from "../_generated/api";
import { internalMutation } from "../lib/functions";
import { getShanghaiDateString } from "../lib/time";
import { aiWorkpool } from "../lib/workpool";
import { isZhipuAiConfigured } from "../lib/zhipu";
import {
  buildFallbackTipUpsertArgs,
  clampDailyTipsBatchSize,
  dailyPetTipFallbackContextValidator,
  dailyPetTipUpsertArgsValidator,
  prepareDailyPetTipsBatchTx,
  upsertDailyPetTipTx,
} from "./model";

export const upsertDailyPetTip = internalMutation({
  args: dailyPetTipUpsertArgsValidator.fields,
  handler: async (ctx, args) => {
    return await upsertDailyPetTipTx(ctx, args);
  },
  returns: v.object({
    tipId: v.id("petDailyTips"),
  }),
});

export const onDailyPetTipComplete = internalMutation({
  args: vOnCompleteArgs(dailyPetTipFallbackContextValidator),
  handler: async (ctx, args) => {
    if (args.result.kind !== "failed") {
      return null;
    }

    console.warn(
      "ZhipuAI daily pet tip failed after retries, using fallback:",
      args.result.error,
    );

    await upsertDailyPetTipTx(ctx, buildFallbackTipUpsertArgs(args.context));

    return null;
  },
  returns: v.null(),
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

    await Promise.all(
      batch.items.map(
        async (item) =>
          await aiWorkpool.enqueueAction(
            ctx,
            internal.dailyTips.actions.generateDailyPetTipForPet,
            item,
            {
              context: {
                humidityPct: item.humidityPct,
                latitude: item.latitude,
                longitude: item.longitude,
                now: item.now,
                ownerId: item.ownerId,
                petId: item.petId,
                petName: item.petName,
                species: item.species,
                temperatureC: item.temperatureC,
                tipDate: item.tipDate,
                weather: item.weather,
              },
              onComplete: internal.dailyTips.ops.onDailyPetTipComplete,
            },
          ),
      ),
    );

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
