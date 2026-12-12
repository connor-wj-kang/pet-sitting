import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";

import { recordAuditLog } from "../lib/audit";
import { adminMutation, adminQuery } from "../lib/functions";
import { orderStatusValidator } from "../lib/validators";
import { dispatchSubscribeNotification } from "../notifications/dispatch";
import {
  buildOrderStatusPayload,
  formatServiceLabel,
} from "../notifications/model";
import {
  adminRefundItemValidator,
  buildRefundsStream,
  completeRefundTx,
  failRefundTx,
  hydrateAdminRefund,
  rejectRefundTx,
  startRefundTx,
  validateRefundFailError,
} from "../payments/model";
import { refundStatusValidator } from "../payments/schema";
import {
  adminOrderItemValidator,
  buildOrdersStream,
  hydrateAdminOrder,
} from "./model";

export const listOrders = adminQuery({
  args: {
    paginationOpts: paginationOptsValidator,
    status: v.optional(orderStatusValidator),
  },
  handler: async (ctx, args) => {
    const result = await buildOrdersStream(ctx, {
      status: args.status,
    }).paginate(args.paginationOpts);

    const page = await Promise.all(
      result.page.map(async (order) => await hydrateAdminOrder(ctx, order)),
    );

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

    return await hydrateAdminOrder(ctx, order);
  },
  returns: v.union(adminOrderItemValidator, v.null()),
});

export const listRefunds = adminQuery({
  args: {
    paginationOpts: paginationOptsValidator,
    status: v.optional(refundStatusValidator),
  },
  handler: async (ctx, args) => {
    const result = await buildRefundsStream(ctx, {
      status: args.status,
    }).paginate(args.paginationOpts);

    const page = await Promise.all(
      result.page.map(async (refund) => await hydrateAdminRefund(ctx, refund)),
    );

    return {
      ...result,
      page,
    };
  },
  returns: paginationResultValidator(adminRefundItemValidator),
});

export const approveRefund = adminMutation({
  args: {
    completeImmediately: v.optional(v.boolean()),
    id: v.id("refunds"),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const shouldComplete = args.completeImmediately !== false;
    const started = await startRefundTx(ctx, {
      actor: ctx.admin.actor,
      now,
      refundId: args.id,
    });

    const finalResult = shouldComplete
      ? await completeRefundTx(ctx, {
          now,
          refundId: args.id,
        })
      : started;

    await recordAuditLog(ctx, {
      action: "REFUND_APPROVED",
      actor: ctx.admin.actor,
      detail: shouldComplete
        ? "人工台账审核通过并完成退款"
        : "退款已进入处理中",
      resourceId: args.id,
      resourceType: "refund",
    });

    if (shouldComplete) {
      await dispatchSubscribeNotification(ctx, {
        eventType: "REFUND_COMPLETED",
        now,
        page: `pages/owner/order/index?id=${finalResult.order._id}`,
        payload: buildOrderStatusPayload({
          hint: "退款已原路退回，请注意查收",
          now,
          serviceName: formatServiceLabel(
            finalResult.order.serviceCategory,
            finalResult.order.community,
          ),
          status: "退款已完成",
        }),
        templateKey: "ORDER_STATUS",
        userId: finalResult.order.ownerId,
      });
    }

    return await hydrateAdminRefund(ctx, finalResult.refund, {
      order: finalResult.order,
      payment: finalResult.payment,
    });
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
