import { v } from "convex/values";

import { adminQuery, superAdminMutation } from "../lib/functions";
import {
  getUserAgreementData,
  resetUserAgreementTx,
  saveUserAgreementTx,
  userAgreementViewValidator,
} from "./model";

export const getUserAgreement = adminQuery({
  args: {},
  handler: async (ctx) => {
    return await getUserAgreementData(ctx);
  },
  returns: userAgreementViewValidator,
});

export const saveUserAgreement = superAdminMutation({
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
    return await saveUserAgreementTx(ctx, {
      actor: ctx.admin.actor,
      input: args,
      now: Date.now(),
    });
  },
  returns: userAgreementViewValidator,
});

export const resetUserAgreement = superAdminMutation({
  args: {},
  handler: async (ctx) => {
    return await resetUserAgreementTx(ctx, {
      actor: ctx.admin.actor,
    });
  },
  returns: userAgreementViewValidator,
});
