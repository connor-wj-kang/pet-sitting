import { v } from "convex/values";

import { internal } from "../_generated/api";
import { internalQuery } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import {
  adminRefundItemValidator,
  autoConfirmOrdersBatchTx,
  awardTaskTx,
  buildMeta,
  cancelTaskTx,
  checkInOrderTx,
  completeOrderTx,
  completeRefundTx,
  confirmOrderTx,
  expireBiddingTasksBatchTx,
  expiredPendingPaymentItemValidator,
  expireOverduePendingPaymentsBatchTx,
  expirePendingPaymentTx,
  failRefundTx,
  getOrderAgreementData,
  getOrderData,
  getOwnerHomeData,
  getTaskData,
  hydrateAdminRefund,
  listAvailableTasksData,
  listExpiredPendingPaymentsData,
  listOrderMessagesData,
  listOwnerTasksData,
  listStudentTasksData,
  metaValidator,
  orderAgreementSnapshotViewValidator,
  orderMessageViewValidator,
  ownerHomeValidator,
  publishTaskTx,
  rateOrderTx,
  reopenTaskTx,
  sendOrderMessageTx,
  startRefundTx,
  submitBidTx,
  taskViewValidator,
  updateVisitChecklistTx,
  validateRefundFailError,
} from "./model";

export const getMeta = internalQuery({
  args: {
    now: v.number(),
  },
  handler: async (_ctx, args) => {
    return buildMeta(args.now);
  },
  returns: metaValidator,
});

export const getOwnerHome = internalQuery({
  args: {
    now: v.number(),
    ownerId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await getOwnerHomeData(ctx, args.ownerId, args.now);
  },
  returns: ownerHomeValidator,
});

export const listOwnerTasks = internalQuery({
  args: {
    filter: v.string(),
    now: v.number(),
    ownerId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await listOwnerTasksData(ctx, args.ownerId, args.filter, args.now);
  },
  returns: v.array(taskViewValidator),
});

export const getTask = internalQuery({
  args: {
    now: v.number(),
    role: v.union(v.literal("owner"), v.literal("student")),
    taskId: v.string(),
    viewerId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await getTaskData(
      ctx,
      args.taskId,
      args.viewerId,
      args.role,
      args.now,
    );
  },
  returns: taskViewValidator,
});

export const getOrder = internalQuery({
  args: {
    now: v.number(),
    orderId: v.string(),
    role: v.union(v.literal("owner"), v.literal("student")),
    viewerId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await getOrderData(
      ctx,
      args.orderId,
      args.viewerId,
      args.role,
      args.now,
    );
  },
  returns: taskViewValidator,
});

export const listAvailableTasks = internalQuery({
  args: {
    now: v.number(),
    studentId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await listAvailableTasksData(ctx, args.studentId, args.now);
  },
  returns: v.array(taskViewValidator),
});

export const listStudentTasks = internalQuery({
  args: {
    now: v.number(),
    studentId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await listStudentTasksData(ctx, args.studentId, args.now);
  },
  returns: v.array(taskViewValidator),
});

export const listOrderMessages = internalQuery({
  args: {
    limit: v.number(),
    orderId: v.string(),
    viewerId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await listOrderMessagesData(
      ctx,
      args.orderId,
      args.viewerId,
      args.limit,
    );
  },
  returns: v.array(orderMessageViewValidator),
});

export const getOrderAgreement = internalQuery({
  args: {
    orderId: v.string(),
    viewerId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await getOrderAgreementData(ctx, args.orderId, args.viewerId);
  },
  returns: orderAgreementSnapshotViewValidator,
});

export const listExpiredPendingPayments = internalQuery({
  args: {
    limit: v.optional(v.number()),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    return await listExpiredPendingPaymentsData(ctx, args.now, args.limit);
  },
  returns: v.array(expiredPendingPaymentItemValidator),
});

export const publishTask = internalMutation({
  args: {
    addressDetail: v.optional(v.string()),
    agreementAccepted: v.boolean(),
    agreementItems: v.array(v.string()),
    agreementVersion: v.string(),
    bidDurationMinutes: v.optional(v.number()),
    budgetFen: v.number(),
    clientIp: v.string(),
    community: v.optional(v.string()),
    dogWeightKg: v.optional(v.number()),
    latitude: v.number(),
    locationName: v.optional(v.string()),
    longitude: v.number(),
    mode: v.string(),
    note: v.optional(v.string()),
    now: v.optional(v.number()),
    ownerId: v.id("users"),
    petId: v.optional(v.string()),
    petIds: v.optional(v.array(v.string())),
    safetyConfirmed: v.boolean(),
    serviceCategory: v.optional(v.string()),
    serviceDate: v.string(),
    serviceDateText: v.optional(v.string()),
    services: v.array(v.string()),
    targetSitterId: v.optional(v.string()),
    timeWindow: v.string(),
    userAgent: v.string(),
    visitDays: v.optional(v.number()),
    walkDurationMinutes: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    return await publishTaskTx(ctx, {
      ...args,
      now: args.now ?? Date.now(),
    });
  },
  returns: taskViewValidator,
});

export const submitBid = internalMutation({
  args: {
    agreementAccepted: v.boolean(),
    agreementItems: v.array(v.string()),
    agreementVersion: v.string(),
    clientIp: v.string(),
    message: v.optional(v.string()),
    now: v.optional(v.number()),
    priceFen: v.optional(v.number()),
    studentId: v.id("users"),
    taskId: v.string(),
    userAgent: v.string(),
  },
  handler: async (ctx, args) => {
    return await submitBidTx(ctx, {
      ...args,
      now: args.now ?? Date.now(),
    });
  },
  returns: taskViewValidator,
});

export const awardTask = internalMutation({
  args: {
    bidId: v.string(),
    now: v.optional(v.number()),
    ownerId: v.id("users"),
    taskId: v.string(),
  },
  handler: async (ctx, args) => {
    return await awardTaskTx(ctx, {
      bidId: args.bidId,
      now: args.now ?? Date.now(),
      ownerId: args.ownerId,
      taskId: args.taskId,
    });
  },
  returns: taskViewValidator,
});

export const reopenTask = internalMutation({
  args: {
    now: v.optional(v.number()),
    ownerId: v.id("users"),
    taskId: v.string(),
  },
  handler: async (ctx, args) => {
    return await reopenTaskTx(ctx, {
      now: args.now ?? Date.now(),
      ownerId: args.ownerId,
      taskId: args.taskId,
    });
  },
  returns: v.object({
    closedOrderId: v.union(v.id("orders"), v.null()),
    closedOutTradeNo: v.union(v.string(), v.null()),
    task: taskViewValidator,
  }),
});

export const cancelTask = internalMutation({
  args: {
    now: v.optional(v.number()),
    ownerId: v.id("users"),
    taskId: v.string(),
  },
  handler: async (ctx, args) => {
    return await cancelTaskTx(ctx, {
      now: args.now ?? Date.now(),
      ownerId: args.ownerId,
      taskId: args.taskId,
    });
  },
  returns: v.object({
    closedOrderId: v.union(v.id("orders"), v.null()),
    closedOutTradeNo: v.union(v.string(), v.null()),
    task: taskViewValidator,
  }),
});

export const checkIn = internalMutation({
  args: {
    arrivePhoto: v.optional(v.string()),
    dayIndex: v.optional(v.number()),
    latitude: v.optional(v.number()),
    longitude: v.optional(v.number()),
    now: v.optional(v.number()),
    orderId: v.string(),
    studentId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await checkInOrderTx(ctx, {
      ...args,
      now: args.now ?? Date.now(),
    });
  },
  returns: taskViewValidator,
});

export const updateVisitChecklist = internalMutation({
  args: {
    checklistDone: v.array(v.string()),
    dayIndex: v.optional(v.number()),
    now: v.optional(v.number()),
    orderId: v.string(),
    studentId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await updateVisitChecklistTx(ctx, {
      ...args,
      now: args.now ?? Date.now(),
    });
  },
  returns: taskViewValidator,
});

export const completeOrder = internalMutation({
  args: {
    checklistDone: v.optional(v.array(v.string())),
    leaveLatitude: v.optional(v.number()),
    leaveLongitude: v.optional(v.number()),
    leavePhoto: v.optional(v.string()),
    now: v.optional(v.number()),
    orderId: v.string(),
    photos: v.array(v.string()),
    studentId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await completeOrderTx(ctx, {
      ...args,
      now: args.now ?? Date.now(),
    });
  },
  returns: taskViewValidator,
});

export const confirmOrder = internalMutation({
  args: {
    now: v.optional(v.number()),
    orderId: v.string(),
    ownerId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await confirmOrderTx(ctx, {
      now: args.now ?? Date.now(),
      orderId: args.orderId,
      ownerId: args.ownerId,
    });
  },
  returns: taskViewValidator,
});

export const rateOrder = internalMutation({
  args: {
    comment: v.optional(v.string()),
    dimensions: v.optional(v.record(v.string(), v.number())),
    now: v.optional(v.number()),
    orderId: v.string(),
    reviewerId: v.id("users"),
    role: v.optional(v.string()),
    stars: v.number(),
  },
  handler: async (ctx, args) => {
    return await rateOrderTx(ctx, {
      ...args,
      now: args.now ?? Date.now(),
    });
  },
  returns: taskViewValidator,
});

export const sendOrderMessage = internalMutation({
  args: {
    content: v.optional(v.string()),
    image: v.optional(v.string()),
    orderId: v.string(),
    senderId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await sendOrderMessageTx(ctx, args);
  },
  returns: orderMessageViewValidator,
});

export const expireBiddingTasks = internalMutation({
  args: {
    batchSize: v.optional(v.number()),
    now: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const now = args.now ?? Date.now();
    const result = await expireBiddingTasksBatchTx(ctx, now, args.batchSize);

    if (result.hasMore) {
      await ctx.scheduler.runAfter(0, internal.orders.ops.expireBiddingTasks, {
        batchSize: args.batchSize,
        now: args.now,
      });
    }

    return result;
  },
  returns: v.object({
    expired: v.number(),
    hasMore: v.boolean(),
  }),
});

export const autoConfirmOrders = internalMutation({
  args: {
    batchSize: v.optional(v.number()),
    now: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const now = args.now ?? Date.now();
    const result = await autoConfirmOrdersBatchTx(ctx, now, args.batchSize);

    if (result.hasMore) {
      await ctx.scheduler.runAfter(0, internal.orders.ops.autoConfirmOrders, {
        batchSize: args.batchSize,
        now: args.now,
      });
    }

    return result;
  },
  returns: v.object({
    confirmed: v.number(),
    hasMore: v.boolean(),
    skipped: v.number(),
  }),
});

export const expirePendingPayment = internalMutation({
  args: {
    now: v.optional(v.number()),
    orderId: v.id("orders"),
  },
  handler: async (ctx, args) => {
    return await expirePendingPaymentTx(
      ctx,
      args.orderId,
      args.now ?? Date.now(),
    );
  },
  returns: v.object({
    expired: v.boolean(),
    outTradeNo: v.union(v.string(), v.null()),
    reopened: v.boolean(),
  }),
});

export const expireOverduePendingPayments = internalMutation({
  args: {
    batchSize: v.optional(v.number()),
    now: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const now = args.now ?? Date.now();
    const result = await expireOverduePendingPaymentsBatchTx(
      ctx,
      now,
      args.batchSize,
    );

    if (result.hasMore) {
      await ctx.scheduler.runAfter(
        0,
        internal.orders.ops.expireOverduePendingPayments,
        {
          batchSize: args.batchSize,
          now: args.now,
        },
      );
    }

    return result;
  },
  returns: v.object({
    expired: v.number(),
    hasMore: v.boolean(),
    outTradeNos: v.array(v.string()),
  }),
});

export const startRefund = internalMutation({
  args: {
    actor: v.string(),
    id: v.id("refunds"),
  },
  handler: async (ctx, args) => {
    const actor = args.actor.trim() || "system";
    const result = await startRefundTx(ctx, {
      actor,
      now: Date.now(),
      refundId: args.id,
    });

    return {
      outTradeNo: result.payment.outTradeNo,
      refund: await hydrateAdminRefund(ctx, result.refund, {
        order: result.order,
        payment: result.payment,
      }),
    };
  },
  returns: v.object({
    outTradeNo: v.string(),
    refund: adminRefundItemValidator,
  }),
});

export const completeRefund = internalMutation({
  args: {
    id: v.id("refunds"),
  },
  handler: async (ctx, args) => {
    const result = await completeRefundTx(ctx, {
      now: Date.now(),
      refundId: args.id,
    });

    return await hydrateAdminRefund(ctx, result.refund, {
      order: result.order,
      payment: result.payment,
    });
  },
  returns: adminRefundItemValidator,
});

export const failRefund = internalMutation({
  args: {
    errorMessage: v.string(),
    id: v.id("refunds"),
  },
  handler: async (ctx, args) => {
    const errorMessage = validateRefundFailError(args.errorMessage);
    const result = await failRefundTx(ctx, {
      errorMessage,
      now: Date.now(),
      refundId: args.id,
    });

    return await hydrateAdminRefund(ctx, result.refund, {
      order: result.order,
      payment: result.payment,
    });
  },
  returns: adminRefundItemValidator,
});
