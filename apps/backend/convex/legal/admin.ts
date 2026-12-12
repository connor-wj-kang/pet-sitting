import { v } from "convex/values";

import { query } from "../_generated/server";
import { requireAdmin } from "../lib/auth";
import { mutation } from "../lib/functions";
import {
  getUserAgreementData,
  resetUserAgreementTx,
  saveUserAgreementTx,
  userAgreementViewValidator,
} from "./model";

export const getUserAgreement = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);

    return await getUserAgreementData(ctx);
  },
  returns: userAgreementViewValidator,
});

export const saveUserAgreement = mutation({
  args: {
    content: v.string(),
    effectiveDate: v.string(),
    operatorName: v.string(),
    serviceContact: v.string(),
    summary: v.string(),
    title: v.string(),
    version: v.string(),
  },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);

    return await saveUserAgreementTx(ctx, {
      actor: admin.actor,
      input: args,
      now: Date.now(),
    });
  },
  returns: userAgreementViewValidator,
});

export const resetUserAgreement = mutation({
  args: {},
  handler: async (ctx) => {
    const admin = await requireAdmin(ctx);

    return await resetUserAgreementTx(ctx, {
      actor: admin.actor,
    });
  },
  returns: userAgreementViewValidator,
});
