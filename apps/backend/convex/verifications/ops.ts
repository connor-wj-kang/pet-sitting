import { v } from "convex/values";

import { internal } from "../_generated/api";
import { internalQuery } from "../_generated/server";
import {
  getIdentityConsentHash,
  IDENTITY_CONSENT_CONTENT,
  IDENTITY_CONSENT_VERSION,
} from "../legal/model";
import { createAppError } from "../lib/errors";
import { internalMutation } from "../lib/functions";
import { rateLimiter } from "../lib/rateLimit";
import { studentViewValidator } from "../users/model";
import {
  completeFaceIdVerificationTx,
  expireOverdueResultValidator,
  expireOverdueStudentVerifications,
  getLatestIdentityVerificationForUser,
  identityVerificationViewValidator,
  ownedFaceIdSessionValidator,
  resolveOwnedFaceIdSessionForUser,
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
    const limit = await rateLimiter.limit(ctx, "studentVerificationSubmit", {
      key: args.userId,
    });

    if (!limit.ok) {
      throw createAppError("RATE_LIMITED", "操作过于频繁，请稍后再试");
    }

    return await submitStudentVerificationTx(ctx, args);
  },
  returns: studentViewValidator,
});

export const getIdentityVerification = internalQuery({
  args: {
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const [verification, consentContentHash] = await Promise.all([
      getLatestIdentityVerificationForUser(ctx, args.userId),
      getIdentityConsentHash(),
    ]);

    return {
      consentContent: IDENTITY_CONSENT_CONTENT,
      consentContentHash,
      consentVersion: IDENTITY_CONSENT_VERSION,
      verification,
    };
  },
  returns: v.object({
    consentContent: v.string(),
    consentContentHash: v.string(),
    consentVersion: v.string(),
    verification: identityVerificationViewValidator,
  }),
});

export const validateIdentityRequest = internalMutation({
  args: {
    consent: v.boolean(),
    consentVersion: v.string(),
    idNumber: v.string(),
    now: v.number(),
    realName: v.string(),
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const limit = await rateLimiter.limit(ctx, "faceIdStart", {
      key: args.userId,
    });

    if (!limit.ok) {
      throw createAppError("RATE_LIMITED", "操作过于频繁，请稍后再试");
    }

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

export const resolveOwnedFaceIdSession = internalQuery({
  args: {
    bizToken: v.string(),
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await resolveOwnedFaceIdSessionForUser(ctx, args);
  },
  returns: ownedFaceIdSessionValidator,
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
