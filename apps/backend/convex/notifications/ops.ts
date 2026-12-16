import { vOnCompleteArgs } from "@convex-dev/workpool";
import { v } from "convex/values";

import { internalQuery } from "../_generated/server";
import { internalMutation } from "../lib/functions";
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
    if (args.result.kind !== "failed") {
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
      resetUserQuota: false,
      status: "FAILED",
    });

    return null;
  },
  returns: v.null(),
});
