import { vOnCompleteArgs } from "@convex-dev/workpool";
import { v } from "convex/values";

import { internalQuery } from "../_generated/server";
import { createAppError } from "../lib/errors";
import { internalMutation } from "../lib/functions";
import { rateLimiter } from "../lib/rateLimit";
import {
  deliveryForSendValidator,
  getDeliveryForSendQuery,
  getSubscribeConfigForUserQuery,
  markDeliveryResultTx,
  recordSubscriptionsResponseValidator,
  recordUserSubscriptionsTx,
  subscribeConfigResponseValidator,
} from "./model";
import { notificationDeliveryStatusValidator } from "./schema";

const RETRYABLE_ERRCODE_PATTERN = /wechat subscribe retryable error (-?\d+):/;

export const getSubscribeConfig = internalQuery({
  args: {
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await getSubscribeConfigForUserQuery(ctx, args.userId);
  },
  returns: subscribeConfigResponseValidator,
});

export const recordSubscriptions = internalMutation({
  args: {
    now: v.number(),
    results: v.record(v.string(), v.string()),
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const limit = await rateLimiter.limit(ctx, "notificationSubscribe", {
      key: args.userId,
    });

    if (!limit.ok) {
      throw createAppError("RATE_LIMITED", "操作过于频繁，请稍后再试");
    }

    return await recordUserSubscriptionsTx(ctx, args);
  },
  returns: recordSubscriptionsResponseValidator,
});

export const getDeliveryForSend = internalQuery({
  args: {
    deliveryId: v.id("notificationDeliveries"),
  },
  handler: async (ctx, args) => {
    return await getDeliveryForSendQuery(ctx, args.deliveryId);
  },
  returns: v.union(deliveryForSendValidator, v.null()),
});

export const markDeliveryResult = internalMutation({
  args: {
    deliveryId: v.id("notificationDeliveries"),
    errcode: v.number(),
    errmsg: v.string(),
    now: v.number(),
    refundUserQuota: v.optional(v.boolean()),
    resetUserQuota: v.boolean(),
    status: notificationDeliveryStatusValidator,
  },
  handler: async (ctx, args) => {
    return await markDeliveryResultTx(ctx, args);
  },
  returns: v.boolean(),
});

export const onDeliveryComplete = internalMutation({
  args: vOnCompleteArgs(
    v.object({
      deliveryId: v.id("notificationDeliveries"),
    }),
  ),
  handler: async (ctx, args) => {
    if (args.result.kind === "success") {
      return null;
    }

    if (args.result.kind === "canceled") {
      await markDeliveryResultTx(ctx, {
        deliveryId: args.context.deliveryId,
        errcode: -1,
        errmsg: "wechat subscribe delivery canceled",
        now: Date.now(),
        refundUserQuota: true,
        resetUserQuota: false,
        status: "FAILED",
      });

      return null;
    }

    const matched = RETRYABLE_ERRCODE_PATTERN.exec(args.result.error);
    const parsedErrcode =
      matched?.[1] !== undefined ? Number.parseInt(matched[1], 10) : -1;

    await markDeliveryResultTx(ctx, {
      deliveryId: args.context.deliveryId,
      errcode: Number.isFinite(parsedErrcode) ? parsedErrcode : -1,
      errmsg: args.result.error || "wechat subscribe send failed",
      now: Date.now(),
      refundUserQuota: true,
      resetUserQuota: false,
      status: "FAILED",
    });

    return null;
  },
  returns: v.null(),
});
