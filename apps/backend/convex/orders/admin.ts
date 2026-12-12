import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";

import { query } from "../_generated/server";
import { recordAuditLog } from "../lib/audit";
import { requireAdmin } from "../lib/auth";
import { mutation } from "../lib/functions";
import { orderStatusValidator, refundStatusValidator } from "../lib/validators";
import { dispatchSubscribeNotification } from "../notifications/dispatch";
import {
  buildOrderStatusPayload,
  formatServiceLabel,
} from "../notifications/model";
import {
  adminOrderItemValidator,
  adminRefundItemValidator,
  buildOrdersStream,
  buildRefundsStream,
  completeRefundTx,
  failRefundTx,
  hydrateAdminOrder,
  hydrateAdminRefund,
  rejectRefundTx,
  startRefundTx,
  validateRefundFailError,
} from "./model";

export const listOrders = query({
  args: {
    paginationOpts: paginationOptsValidator,
    status: v.optional(orderStatusValidator),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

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

export const getOrder = query({
  args: {
    id: v.id("orders"),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    const order = await ctx.db.get("orders", args.id);

    if (!order) {
      return null;
    }

    return await hydrateAdminOrder(ctx, order);
  },
  returns: v.union(adminOrderItemValidator, v.null()),
});

export const listRefunds = query({
  args: {
    paginationOpts: paginationOptsValidator,
    status: v.optional(refundStatusValidator),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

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

export const approveRefund = mutation({
  args: {
    completeImmediately: v.optional(v.boolean()),
    id: v.id("refunds"),
  },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    const now = Date.now();
    const shouldComplete = args.completeImmediately !== false;
    const started = await startRefundTx(ctx, {
      actor: admin.actor,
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
      actor: admin.actor,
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

export const completeRefund = mutation({
  args: {
    id: v.id("refunds"),
  },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    const now = Date.now();
    const result = await completeRefundTx(ctx, {
      now,
      refundId: args.id,
    });

    if (!result.alreadyCompleted) {
      await recordAuditLog(ctx, {
        action: "REFUND_COMPLETED",
        actor: admin.actor,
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

export const failRefund = mutation({
  args: {
    errorMessage: v.string(),
    id: v.id("refunds"),
  },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    const errorMessage = validateRefundFailError(args.errorMessage);
    const result = await failRefundTx(ctx, {
      errorMessage,
      now: Date.now(),
      refundId: args.id,
    });

    if (!result.alreadyFailed) {
      await recordAuditLog(ctx, {
        action: "REFUND_FAILED",
        actor: admin.actor,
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

export const rejectRefund = mutation({
  args: {
    id: v.id("refunds"),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    const now = Date.now();
    const result = await rejectRefundTx(ctx, {
      actor: admin.actor,
      now,
      reason: args.reason,
      refundId: args.id,
    });

    await recordAuditLog(ctx, {
      action: "REFUND_REJECTED",
      actor: admin.actor,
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
