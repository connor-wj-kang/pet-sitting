import { v } from "convex/values";

import { internalQuery } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import { notificationDeliveryStatusValidator } from "../lib/validators";
import {
  deliveryForSendValidator,
  getDeliveryForSendQuery,
  getSubscribeConfigForUserQuery,
  markDeliveryResultTx,
  recordSubscriptionsResponseValidator,
  recordUserSubscriptionsTx,
  subscribeConfigResponseValidator,
} from "./model";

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
