import { v } from "convex/values";

import { internal } from "../_generated/api";
import { internalQuery } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import { studentViewValidator } from "../users/model";
import {
  assertOwnedFaceIdSession,
  completeFaceIdVerificationTx,
  expireOverdueResultValidator,
  expireOverdueStudentVerifications,
  getLatestIdentityVerificationForUser,
  identityVerificationViewValidator,
  startFaceIdVerificationTx,
  submitIdentityVerificationTx,
  submitStudentVerificationTx,
  validateIdentityRequestTx,
} from "./model";

export const expireOverdue = internalMutation({
  args: {
    batchSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const result = await expireOverdueStudentVerifications(
      ctx,
      Date.now(),
      args.batchSize,
    );

    if (result.hasMore) {
      await ctx.scheduler.runAfter(
        0,
        internal.verifications.ops.expireOverdue,
        {
          batchSize: args.batchSize,
        },
      );
    }

    return result;
  },
  returns: expireOverdueResultValidator,
});

export const submitStudentVerification = internalMutation({
  args: {
    chsiCode: v.string(),
    enrollmentYear: v.number(),
    major: v.string(),
    now: v.number(),
    realName: v.string(),
    school: v.string(),
    studentNo: v.string(),
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await submitStudentVerificationTx(ctx, args);
  },
  returns: studentViewValidator,
});

export const getIdentityVerification = internalQuery({
  args: {
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await getLatestIdentityVerificationForUser(ctx, args.userId);
  },
  returns: identityVerificationViewValidator,
});

export const validateIdentityRequest = internalQuery({
  args: {
    consent: v.boolean(),
    consentVersion: v.string(),
    idNumber: v.string(),
    now: v.number(),
    realName: v.string(),
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const validated = await validateIdentityRequestTx(ctx, {
      ...args,
      allowReplacePendingFaceId: true,
    });

    return {
      idNumber: validated.idNumber,
      realName: validated.realName,
    };
  },
  returns: v.object({
    idNumber: v.string(),
    realName: v.string(),
  }),
});

export const submitIdentityVerification = internalMutation({
  args: {
    clientIp: v.string(),
    consent: v.boolean(),
    consentVersion: v.string(),
    idNumber: v.string(),
    now: v.number(),
    realName: v.string(),
    userAgent: v.string(),
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await submitIdentityVerificationTx(ctx, args);
  },
  returns: identityVerificationViewValidator,
});

export const startFaceIdVerification = internalMutation({
  args: {
    bizToken: v.string(),
    clientIp: v.string(),
    consent: v.boolean(),
    consentVersion: v.string(),
    idNumber: v.string(),
    now: v.number(),
    realName: v.string(),
    userAgent: v.string(),
    userId: v.id("users"),
    verifyUrl: v.string(),
  },
  handler: async (ctx, args) => {
    return await startFaceIdVerificationTx(ctx, args);
  },
  returns: identityVerificationViewValidator,
});

export const verifyOwnedFaceIdSession = internalQuery({
  args: {
    bizToken: v.string(),
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const doc = await assertOwnedFaceIdSession(ctx, args);

    return {
      status: doc.status,
    };
  },
  returns: v.object({
    status: v.string(),
  }),
});

export const completeFaceIdVerification = internalMutation({
  args: {
    bizToken: v.string(),
    now: v.number(),
    passed: v.boolean(),
    rawResult: v.string(),
    reason: v.string(),
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await completeFaceIdVerificationTx(ctx, args);
  },
  returns: identityVerificationViewValidator,
});
