import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";

import type { AdminRefundItem } from "../payments/model";

import { internal } from "../_generated/api";
import { env } from "../_generated/server";
import { recordAuditLog } from "../lib/audit";
import { createAppError } from "../lib/errors";
import { adminAction, adminMutation, adminQuery } from "../lib/functions";
import { orderStatusValidator } from "../lib/validators";
import { paymentWorkpool } from "../lib/workpool";
import { dispatchSubscribeNotification } from "../notifications/dispatch";
import {
  buildOrderStatusPayload,
  formatServiceLabel,
} from "../notifications/model";
import {
  adminRefundItemValidator,
  buildRefundCompletedNotificationArgs,
  completeRefundTx,
  failRefundTx,
  hydrateAdminRefund,
  isWeChatPayEnvConfigured,
  rejectRefundTx,
  validateRefundFailError,
} from "../payments/model";
import { refundStatusValidator } from "../payments/schema";
import {
  adminOrderDetailValidator,
  adminOrderItemValidator,
  buildOrdersStream,
  cancelOrderByAdminTx,
  clampAdminPaginationOpts,
  hydrateAdminOrderDetail,
  hydrateAdminOrders,
  hydrateAdminRefunds,
} from "./model";

export const listOrders = adminQuery({
  args: {
    paginationOpts: paginationOptsValidator,
    search: v.optional(v.string()),
    status: v.optional(orderStatusValidator),
  },
  handler: async (ctx, args) => {
    const paginationOpts = clampAdminPaginationOpts(args.paginationOpts);
    const result = await buildOrdersStream(ctx, {
      search: args.search,
      status: args.status,
    }).paginate(paginationOpts);

    const page = await hydrateAdminOrders(ctx, result.page);

    return {
      ...result,
      page,
    };
  },
  returns: paginationResultValidator(adminOrderItemValidator),
});

export const getOrder = adminQuery({
  args: {
    id: v.id("orders"),
  },
  handler: async (ctx, args) => {
    const order = await ctx.db.get("orders", args.id);

    if (!order) {
      return null;
    }

    return await hydrateAdminOrderDetail(ctx, order);
  },
  returns: v.nullable(adminOrderDetailValidator),
});

export const cancelOrder = adminMutation({
  args: {
    id: v.id("orders"),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const result = await cancelOrderByAdminTx(ctx, {
      actor: ctx.admin.actor,
      now,
      orderId: args.id,
      reason: args.reason,
    });

    if (result.closedOrderId !== null) {
      await paymentWorkpool.enqueueAction(
        ctx,
        internal.payments.node.closeOrderPayment,
        {
          orderId: result.closedOrderId,
          ...(result.closedOutTradeNo !== null
            ? { outTradeNo: result.closedOutTradeNo }
            : {}),
        },
      );
    }

    await recordAuditLog(ctx, {
      action: "ORDER_CANCELLED_BY_ADMIN",
      actor: ctx.admin.actor,
      detail: result.createdRefund
        ? `运营取消订单并生成退款单：${result.reason}`
        : `运营取消订单：${result.reason}`,
      resourceId: result.order._id,
      resourceType: "order",
    });

    const serviceName = formatServiceLabel(
      result.order.serviceCategory,
      result.order.community,
    );
    const statusLabel =
      result.order.status === "REFUNDING" ? "订单已取消并转退款" : "订单已取消";

    await Promise.all([
      dispatchSubscribeNotification(ctx, {
        eventType: "ORDER_CANCELLED",
        now,
        page: `pages/owner/order/index?id=${result.order._id}`,
        payload: buildOrderStatusPayload({
          hint:
            result.order.status === "REFUNDING"
              ? "平台已取消订单并为您发起退款审核"
              : "平台已协助取消该订单，点击查看详情",
          now,
          serviceName,
          status: statusLabel,
        }),
        templateKey: "ORDER_STATUS",
        userId: result.order.ownerId,
      }),
      dispatchSubscribeNotification(ctx, {
        eventType: "ORDER_CANCELLED",
        now,
        page: `pages/student/task/index?id=${result.order.taskId}`,
        payload: buildOrderStatusPayload({
          hint: "该订单已被平台取消，接单时段已释放",
          now,
          serviceName,
          status: statusLabel,
        }),
        templateKey: "ORDER_STATUS",
        userId: result.order.studentId,
      }),
    ]);

    return await hydrateAdminOrderDetail(ctx, result.order);
  },
  returns: adminOrderDetailValidator,
});

export const listRefunds = adminQuery({
  args: {
    paginationOpts: paginationOptsValidator,
    status: v.optional(refundStatusValidator),
  },
  handler: async (ctx, args) => {
    const { status } = args;
    const paginationOpts = clampAdminPaginationOpts(args.paginationOpts);
    const result = await (
      status !== undefined
        ? ctx.db
            .query("refunds")
            .withIndex("by_status", (q) => q.eq("status", status))
            .order("asc")
        : ctx.db.query("refunds").order("asc")
    ).paginate(paginationOpts);

    const page = await hydrateAdminRefunds(ctx, result.page);

    return {
      ...result,
      page,
    };
  },
  returns: paginationResultValidator(adminRefundItemValidator),
});

export const approveRefund = adminAction({
  args: {
    completeImmediately: v.optional(v.boolean()),
    id: v.id("refunds"),
  },
  handler: async (ctx, args): Promise<AdminRefundItem> => {
    if (isWeChatPayEnvConfigured()) {
      await ctx.runAction(internal.payments.node.approveRefund, {
        refundId: args.id,
        reviewer: ctx.admin.actor,
      });

      return await ctx.runQuery(internal.payments.ops.getAdminRefund, {
        id: args.id,
      });
    }

    if (env.IS_TEST === "true") {
      return await ctx.runMutation(
        internal.payments.ops.approveRefundInTestMode,
        {
          actor: ctx.admin.actor,
          completeImmediately: args.completeImmediately,
          id: args.id,
        },
      );
    }

    throw createAppError(
      "PAYMENT_NOT_CONFIGURED",
      "微信支付尚未配置，无法发起原路退款",
    );
  },
  returns: adminRefundItemValidator,
});

export const completeRefund = adminMutation({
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
      await recordAuditLog(ctx, {
        action: "REFUND_COMPLETED",
        actor: ctx.admin.actor,
        detail: "人工确认退款完成",
        resourceId: args.id,
        resourceType: "refund",
      });

      await dispatchSubscribeNotification(
        ctx,
        buildRefundCompletedNotificationArgs(result.order, now),
      );
    }

    return await hydrateAdminRefund(ctx, result.refund, {
      order: result.order,
      payment: result.payment,
    });
  },
  returns: adminRefundItemValidator,
});

export const failRefund = adminMutation({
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

    if (!result.alreadyFailed) {
      await recordAuditLog(ctx, {
        action: "REFUND_FAILED",
        actor: ctx.admin.actor,
        detail: errorMessage,
        resourceId: args.id,
        resourceType: "refund",
      });
    }

    return await hydrateAdminRefund(ctx, result.refund, {
      order: result.order,
      payment: result.payment,
    });
  },
  returns: adminRefundItemValidator,
});

export const rejectRefund = adminMutation({
  args: {
    id: v.id("refunds"),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const result = await rejectRefundTx(ctx, {
      actor: ctx.admin.actor,
      now,
      reason: args.reason,
      refundId: args.id,
    });

    await recordAuditLog(ctx, {
      action: "REFUND_REJECTED",
      actor: ctx.admin.actor,
      detail: result.refund.lastError || "驳回退款申请",
      resourceId: args.id,
      resourceType: "refund",
    });

    await dispatchSubscribeNotification(ctx, {
      eventType: "REFUND_REJECTED",
      now,
      page: `pages/owner/order/index?id=${result.order._id}`,
      payload: buildOrderStatusPayload({
        hint: result.refund.lastError || "退款申请未通过，点击查看原因",
        now,
        serviceName: formatServiceLabel(
          result.order.serviceCategory,
          result.order.community,
        ),
        status: "退款申请未通过",
      }),
      templateKey: "ORDER_STATUS",
      userId: result.order.ownerId,
    });

    return await hydrateAdminRefund(ctx, result.refund, {
      order: result.order,
      payment: result.payment,
    });
  },
  returns: adminRefundItemValidator,
});
