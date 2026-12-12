import { v } from "convex/values";

import { internal } from "../_generated/api";
import { internalQuery } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import { dispatchSubscribeNotification } from "../notifications/dispatch";
import {
  buildOrderStatusPayload,
  buildUnreadMessagePayload,
  formatServiceLabel,
} from "../notifications/model";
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
    now: v.number(),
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
    return await publishTaskTx(ctx, args);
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
    now: v.number(),
    priceFen: v.optional(v.number()),
    studentId: v.id("users"),
    taskId: v.string(),
    userAgent: v.string(),
  },
  handler: async (ctx, args) => {
    const view = await submitBidTx(ctx, args);

    await dispatchSubscribeNotification(ctx, {
      eventType: "BID_SUBMITTED",
      now: args.now,
      page: `pages/owner/task/index?id=${view.id}`,
      payload: buildOrderStatusPayload({
        hint: "附近宠托师已报价，点击查看并选人",
        now: args.now,
        serviceName: formatServiceLabel(
          view.serviceCategory,
          view.pet.name || view.community,
        ),
        status: "收到新报价",
      }),
      templateKey: "ORDER_STATUS",
      userId: view.ownerId,
    });

    return view;
  },
  returns: taskViewValidator,
});

export const awardTask = internalMutation({
  args: {
    bidId: v.string(),
    now: v.number(),
    ownerId: v.id("users"),
    taskId: v.string(),
  },
  handler: async (ctx, args) => {
    return await awardTaskTx(ctx, {
      bidId: args.bidId,
      now: args.now,
      ownerId: args.ownerId,
      taskId: args.taskId,
    });
  },
  returns: taskViewValidator,
});

export const reopenTask = internalMutation({
  args: {
    now: v.number(),
    ownerId: v.id("users"),
    taskId: v.string(),
  },
  handler: async (ctx, args) => {
    return await reopenTaskTx(ctx, {
      now: args.now,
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
    now: v.number(),
    ownerId: v.id("users"),
    taskId: v.string(),
  },
  handler: async (ctx, args) => {
    const result = await cancelTaskTx(ctx, {
      now: args.now,
      ownerId: args.ownerId,
      taskId: args.taskId,
    });

    if (result.task.order !== undefined) {
      await dispatchSubscribeNotification(ctx, {
        eventType: "ORDER_CANCELLED",
        now: args.now,
        page: "pages/student/tasks/index",
        payload: buildOrderStatusPayload({
          hint: "宠主已取消该订单，点击查看详情",
          now: args.now,
          serviceName: formatServiceLabel(
            result.task.serviceCategory,
            result.task.community,
          ),
          status: "订单已取消",
        }),
        templateKey: "ORDER_STATUS",
        userId: result.task.order.studentId,
      });
    }

    return result;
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
    now: v.number(),
    orderId: v.string(),
    studentId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const view = await checkInOrderTx(ctx, args);
    const targetOrderId = view.order?.id ?? args.orderId;

    await dispatchSubscribeNotification(ctx, {
      eventType: "ORDER_CHECKED_IN",
      now: args.now,
      page: `pages/owner/order/index?id=${targetOrderId}`,
      payload: buildOrderStatusPayload({
        hint: "宠托师已到达并拍照签到，点击查看",
        now: args.now,
        serviceName: formatServiceLabel(
          view.serviceCategory,
          view.pet.name || view.community,
        ),
        status: "已上门签到",
      }),
      templateKey: "ORDER_STATUS",
      userId: view.ownerId,
    });

    return view;
  },
  returns: taskViewValidator,
});

export const updateVisitChecklist = internalMutation({
  args: {
    checklistDone: v.array(v.string()),
    dayIndex: v.optional(v.number()),
    now: v.number(),
    orderId: v.string(),
    studentId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await updateVisitChecklistTx(ctx, args);
  },
  returns: taskViewValidator,
});

export const completeOrder = internalMutation({
  args: {
    checklistDone: v.optional(v.array(v.string())),
    leaveLatitude: v.optional(v.number()),
    leaveLongitude: v.optional(v.number()),
    leavePhoto: v.optional(v.string()),
    now: v.number(),
    orderId: v.string(),
    photos: v.array(v.string()),
    studentId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const view = await completeOrderTx(ctx, args);
    const targetOrderId = view.order?.id ?? args.orderId;
    const isAllCompleted = view.status === "PENDING_CONFIRM";

    await dispatchSubscribeNotification(ctx, {
      eventType: isAllCompleted ? "ORDER_COMPLETED" : "VISIT_COMPLETED",
      now: args.now,
      page: `pages/owner/order/index?id=${targetOrderId}`,
      payload: buildOrderStatusPayload({
        hint: isAllCompleted
          ? "请查看照护反馈并在24小时内确认"
          : "今日照护反馈已上传，点击查看",
        now: args.now,
        serviceName: formatServiceLabel(
          view.serviceCategory,
          view.pet.name || view.community,
        ),
        status: isAllCompleted ? "服务已完成待验收" : "今日照护已完成",
      }),
      templateKey: "ORDER_STATUS",
      userId: view.ownerId,
    });

    return view;
  },
  returns: taskViewValidator,
});

export const confirmOrder = internalMutation({
  args: {
    now: v.number(),
    orderId: v.string(),
    ownerId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const view = await confirmOrderTx(ctx, {
      now: args.now,
      orderId: args.orderId,
      ownerId: args.ownerId,
    });

    if (view.order !== undefined) {
      await dispatchSubscribeNotification(ctx, {
        eventType: "ORDER_CONFIRMED",
        now: args.now,
        page: "pages/student/earnings/index",
        payload: buildOrderStatusPayload({
          hint: "宠主已确认验收，酬劳按周期结算",
          now: args.now,
          serviceName: formatServiceLabel(
            view.serviceCategory,
            view.pet.name || view.community,
          ),
          status: "宠主已确认验收",
        }),
        templateKey: "ORDER_STATUS",
        userId: view.order.studentId,
      });
    }

    return view;
  },
  returns: taskViewValidator,
});

export const rateOrder = internalMutation({
  args: {
    comment: v.optional(v.string()),
    dimensions: v.optional(v.record(v.string(), v.number())),
    now: v.number(),
    orderId: v.string(),
    reviewerId: v.id("users"),
    role: v.optional(v.string()),
    stars: v.number(),
  },
  handler: async (ctx, args) => {
    return await rateOrderTx(ctx, args);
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
    const message = await sendOrderMessageTx(ctx, args);
    const order = await ctx.db.get("orders", message.orderId);

    if (order !== null) {
      const now = Date.now();
      const recipientId =
        message.senderId === order.ownerId ? order.studentId : order.ownerId;
      const page =
        recipientId === order.ownerId
          ? `pages/owner/order/index?id=${order._id}`
          : `pages/student/fulfill/index?id=${order._id}`;

      await dispatchSubscribeNotification(ctx, {
        eventType: "ORDER_MESSAGE",
        now,
        page,
        payload: buildUnreadMessagePayload({
          content: message.content || "[图片消息]",
          now,
          senderName:
            message.senderName ||
            (message.senderRole === "OWNER" ? "宠主" : "宠托师"),
          serviceTitle: formatServiceLabel(
            order.serviceCategory,
            order.community,
          ),
        }),
        templateKey: "UNREAD_MESSAGE",
        userId: recipientId,
      });
    }

    return message;
  },
  returns: orderMessageViewValidator,
});

export const expireBiddingTasks = internalMutation({
  args: {
    batchSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const result = await expireBiddingTasksBatchTx(
      ctx,
      Date.now(),
      args.batchSize,
    );

    if (result.hasMore) {
      await ctx.scheduler.runAfter(0, internal.orders.ops.expireBiddingTasks, {
        batchSize: args.batchSize,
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
  },
  handler: async (ctx, args) => {
    const result = await autoConfirmOrdersBatchTx(
      ctx,
      Date.now(),
      args.batchSize,
    );

    if (result.hasMore) {
      await ctx.scheduler.runAfter(0, internal.orders.ops.autoConfirmOrders, {
        batchSize: args.batchSize,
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
    now: v.number(),
    orderId: v.id("orders"),
  },
  handler: async (ctx, args) => {
    return await expirePendingPaymentTx(ctx, args.orderId, args.now);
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
  },
  handler: async (ctx, args) => {
    const result = await expireOverduePendingPaymentsBatchTx(
      ctx,
      Date.now(),
      args.batchSize,
    );

    if (result.hasMore) {
      await ctx.scheduler.runAfter(
        0,
        internal.orders.ops.expireOverduePendingPayments,
        {
          batchSize: args.batchSize,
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
    const now = Date.now();
    const result = await completeRefundTx(ctx, {
      now,
      refundId: args.id,
    });

    if (!result.alreadyCompleted) {
      await dispatchSubscribeNotification(ctx, {
        eventType: "REFUND_COMPLETED",
        now,
        page: `pages/owner/order/index?id=${result.order._id}`,
        payload: buildOrderStatusPayload({
          hint: "退款已原路退回，请注意查收",
          now,
          serviceName: formatServiceLabel(
            result.order.serviceCategory,
            result.order.community,
          ),
          status: "退款已完成",
        }),
        templateKey: "ORDER_STATUS",
        userId: result.order.ownerId,
      });
    }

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
