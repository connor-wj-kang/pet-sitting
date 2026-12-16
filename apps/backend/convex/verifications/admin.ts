import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";

import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

import { createAppError } from "../lib/errors";
import { adminMutation, adminQuery } from "../lib/functions";
import { rateLimiter } from "../lib/rateLimit";
import { dispatchSubscribeNotification } from "../notifications/dispatch";
import { buildAuditResultPayload } from "../notifications/model";
import {
  approveIdentityVerificationTx,
  approveStudentVerificationTx,
  identityPiiValidator,
  identityVerificationItemValidator,
  listIdentityVerificationsPage,
  listStudentVerificationsPage,
  rejectIdentityVerificationTx,
  rejectStudentVerificationTx,
  revealIdentityVerificationPiiTx,
  revealStudentVerificationPiiTx,
  studentPiiValidator,
  studentVerificationItemValidator,
} from "./model";
import {
  identityVerificationStatusValidator,
  studentVerificationStatusValidator,
} from "./schema";

const enforceAdminPiiRevealRateLimit = async (
  ctx: MutationCtx,
  adminId: Id<"adminAccounts">,
): Promise<void> => {
  const limit = await rateLimiter.limit(ctx, "adminPiiReveal", {
    key: adminId,
  });

  if (!limit.ok) {
    throw createAppError("RATE_LIMITED", "操作过于频繁，请稍后再试");
  }
};

const notifyVerificationAuditResult = async (
  ctx: MutationCtx,
  params: {
    auditItem: string;
    eventType:
      | "IDENTITY_VERIFICATION_APPROVED"
      | "IDENTITY_VERIFICATION_REJECTED"
      | "STUDENT_VERIFICATION_APPROVED"
      | "STUDENT_VERIFICATION_REJECTED";
    note: string;
    now: number;
    page: string;
    result: "审核通过" | "审核驳回";
    userId: Id<"users">;
  },
): Promise<void> => {
  await dispatchSubscribeNotification(ctx, {
    eventType: params.eventType,
    now: params.now,
    page: params.page,
    payload: buildAuditResultPayload({
      auditItem: params.auditItem,
      note: params.note,
      now: params.now,
      result: params.result,
    }),
    templateKey: "AUDIT_RESULT",
    userId: params.userId,
  });
};

export const listStudentVerifications = adminQuery({
  args: {
    paginationOpts: paginationOptsValidator,
    status: v.optional(studentVerificationStatusValidator),
  },
  handler: async (ctx, args) => {
    return await listStudentVerificationsPage(ctx, args);
  },
  returns: paginationResultValidator(studentVerificationItemValidator),
});

export const revealStudentPii = adminMutation({
  args: {
    id: v.id("studentVerifications"),
  },
  handler: async (ctx, args) => {
    await enforceAdminPiiRevealRateLimit(ctx, ctx.admin.userId);

    return await revealStudentVerificationPiiTx(ctx, {
      actor: ctx.admin.actor,
      actorRole: ctx.admin.account.role,
      id: args.id,
    });
  },
  returns: studentPiiValidator,
});

export const approveStudentVerification = adminMutation({
  args: {
    id: v.id("studentVerifications"),
    validUntilDate: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const item = await approveStudentVerificationTx(ctx, {
      actor: ctx.admin.actor,
      id: args.id,
      now,
      validUntilDate: args.validUntilDate,
    });

    await notifyVerificationAuditResult(ctx, {
      auditItem: "大学生身份认证",
      eventType: "STUDENT_VERIFICATION_APPROVED",
      note: "已开通接单权限，快去接单大厅看看",
      now,
      page: "pages/student/verify/index",
      result: "审核通过",
      userId: item.userId,
    });

    return item;
  },
  returns: studentVerificationItemValidator,
});

export const rejectStudentVerification = adminMutation({
  args: {
    id: v.id("studentVerifications"),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const { item, reason } = await rejectStudentVerificationTx(ctx, {
      actor: ctx.admin.actor,
      id: args.id,
      now,
      reason: args.reason,
    });

    await notifyVerificationAuditResult(ctx, {
      auditItem: "大学生身份认证",
      eventType: "STUDENT_VERIFICATION_REJECTED",
      note: reason,
      now,
      page: "pages/student/verify/index",
      result: "审核驳回",
      userId: item.userId,
    });

    return item;
  },
  returns: studentVerificationItemValidator,
});

export const listIdentityVerifications = adminQuery({
  args: {
    paginationOpts: paginationOptsValidator,
    status: v.optional(identityVerificationStatusValidator),
  },
  handler: async (ctx, args) => {
    return await listIdentityVerificationsPage(ctx, args);
  },
  returns: paginationResultValidator(identityVerificationItemValidator),
});

export const revealIdentityPii = adminMutation({
  args: {
    id: v.id("identityVerifications"),
  },
  handler: async (ctx, args) => {
    await enforceAdminPiiRevealRateLimit(ctx, ctx.admin.userId);

    return await revealIdentityVerificationPiiTx(ctx, {
      actor: ctx.admin.actor,
      actorRole: ctx.admin.account.role,
      id: args.id,
    });
  },
  returns: identityPiiValidator,
});

export const approveIdentityVerification = adminMutation({
  args: {
    id: v.id("identityVerifications"),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const item = await approveIdentityVerificationTx(ctx, {
      actor: ctx.admin.actor,
      id: args.id,
      now,
    });

    await notifyVerificationAuditResult(ctx, {
      auditItem: "实名认证",
      eventType: "IDENTITY_VERIFICATION_APPROVED",
      note: "实名核验已通过，可放心发布或接单",
      now,
      page: "pages/identity/index",
      result: "审核通过",
      userId: item.userId,
    });

    return item;
  },
  returns: identityVerificationItemValidator,
});

export const rejectIdentityVerification = adminMutation({
  args: {
    id: v.id("identityVerifications"),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const { item, reason } = await rejectIdentityVerificationTx(ctx, {
      actor: ctx.admin.actor,
      id: args.id,
      now,
      reason: args.reason,
    });

    await notifyVerificationAuditResult(ctx, {
      auditItem: "实名认证",
      eventType: "IDENTITY_VERIFICATION_REJECTED",
      note: reason,
      now,
      page: "pages/identity/index",
      result: "审核驳回",
      userId: item.userId,
    });

    return item;
  },
  returns: identityVerificationItemValidator,
});
