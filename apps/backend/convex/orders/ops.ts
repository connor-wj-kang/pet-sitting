import { v } from "convex/values";

import { internalMutation } from "../lib/functions";
import {
  adminRefundItemValidator,
  completeRefundTx,
  failRefundTx,
  hydrateAdminRefund,
  startRefundTx,
  validateRefundFailError,
} from "./model";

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
