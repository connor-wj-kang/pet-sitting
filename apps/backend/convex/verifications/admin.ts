import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";

import { recordAuditLog } from "../lib/audit";
import { createAppError } from "../lib/errors";
import { adminMutation, adminQuery } from "../lib/functions";
import { normalizeTrimmed } from "../lib/text";
import { dispatchSubscribeNotification } from "../notifications/dispatch";
import { buildAuditResultPayload } from "../notifications/model";
import { computeSitterLocationIndexFields } from "../users/model";
import {
  buildIdentityVerificationsStream,
  buildStudentVerificationsStream,
  getIdentityVerificationOrThrow,
  getStudentVerificationOrThrow,
  getStudentVerificationPiiOrThrow,
  hydrateIdentityVerification,
  hydrateStudentVerification,
  identityPiiValidator,
  identityVerificationItemValidator,
  parseValidUntilMs,
  studentPiiValidator,
  studentVerificationItemValidator,
  validateRejectReason,
} from "./model";
import {
  identityVerificationStatusValidator,
  studentVerificationStatusValidator,
} from "./schema";

export const listStudentVerifications = adminQuery({
  args: {
    paginationOpts: paginationOptsValidator,
    status: v.optional(studentVerificationStatusValidator),
  },
  handler: async (ctx, args) => {
    const result = await buildStudentVerificationsStream(ctx, {
      status: args.status,
    }).paginate(args.paginationOpts);

    const page = await Promise.all(
      result.page.map((doc) => hydrateStudentVerification(ctx, doc)),
    );

    return {
      ...result,
      page,
    };
  },
  returns: paginationResultValidator(studentVerificationItemValidator),
});

export const revealStudentPii = adminMutation({
  args: {
    id: v.id("studentVerifications"),
  },
  handler: async (ctx, args) => {
    const pii = await getStudentVerificationPiiOrThrow(ctx, args.id);

    await recordAuditLog(ctx, {
      action: "STUDENT_PII_VIEWED",
      actor: ctx.admin.actor,
      detail: "管理员查看学籍认证敏感信息",
      resourceId: pii.id,
      resourceType: "student_verification",
    });

    return pii;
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
    const trimmedDate = normalizeTrimmed(args.validUntilDate);
    const validUntil = parseValidUntilMs(
      trimmedDate.length > 0 ? trimmedDate : undefined,
      now,
    );
    const existing = await getStudentVerificationOrThrow(ctx, args.id);

    if (existing.status !== "PENDING") {
      throw createAppError("CONFLICT", "该学籍认证申请已处理");
    }

    const user = await ctx.db.get("users", existing.userId);

    if (!user) {
      throw createAppError("NOT_FOUND", "关联用户不存在");
    }

    const verificationPatch = {
      reviewedAt: now,
      reviewedBy: ctx.admin.actor,
      reviewNote: "",
      status: "VERIFIED" as const,
      updatedAt: now,
      validUntil,
    };

    await ctx.db.patch("studentVerifications", existing._id, verificationPatch);

    await ctx.db.patch("users", user._id, {
      school: existing.school,
      studentStatus: "VERIFIED",
      studentVerified: true,
      updatedAt: now,
      verificationExpiresAt: validUntil,
    });

    await recordAuditLog(ctx, {
      action: "STUDENT_VERIFICATION_APPROVED",
      actor: ctx.admin.actor,
      detail:
        trimmedDate.length > 0 ? `有效期至 ${trimmedDate}` : "默认一年有效期",
      resourceId: existing._id,
      resourceType: "student_verification",
    });

    await dispatchSubscribeNotification(ctx, {
      eventType: "STUDENT_VERIFICATION_APPROVED",
      now,
      page: "pages/student/verify/index",
      payload: buildAuditResultPayload({
        auditItem: "大学生身份认证",
        note: "已开通接单权限，快去接单大厅看看",
        now,
        result: "审核通过",
      }),
      templateKey: "AUDIT_RESULT",
      userId: existing.userId,
    });

    return await hydrateStudentVerification(
      ctx,
      {
        ...existing,
        ...verificationPatch,
      },
      user.name,
    );
  },
  returns: studentVerificationItemValidator,
});

export const rejectStudentVerification = adminMutation({
  args: {
    id: v.id("studentVerifications"),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const reason = validateRejectReason(args.reason);
    const existing = await getStudentVerificationOrThrow(ctx, args.id);

    if (existing.status !== "PENDING") {
      throw createAppError("CONFLICT", "该学籍认证申请已处理");
    }

    const user = await ctx.db.get("users", existing.userId);

    if (!user) {
      throw createAppError("NOT_FOUND", "关联用户不存在");
    }

    const now = Date.now();
    const verificationPatch = {
      reviewedAt: now,
      reviewedBy: ctx.admin.actor,
      reviewNote: reason,
      status: "REJECTED" as const,
      updatedAt: now,
    };

    await ctx.db.patch("studentVerifications", existing._id, verificationPatch);

    await ctx.db.patch("users", user._id, {
      studentStatus: "REJECTED",
      studentVerified: false,
      updatedAt: now,
      verificationExpiresAt: null,
    });

    await recordAuditLog(ctx, {
      action: "STUDENT_VERIFICATION_REJECTED",
      actor: ctx.admin.actor,
      detail: reason,
      resourceId: existing._id,
      resourceType: "student_verification",
    });

    await dispatchSubscribeNotification(ctx, {
      eventType: "STUDENT_VERIFICATION_REJECTED",
      now,
      page: "pages/student/verify/index",
      payload: buildAuditResultPayload({
        auditItem: "大学生身份认证",
        note: reason,
        now,
        result: "审核驳回",
      }),
      templateKey: "AUDIT_RESULT",
      userId: existing.userId,
    });

    return await hydrateStudentVerification(
      ctx,
      {
        ...existing,
        ...verificationPatch,
      },
      user.name,
    );
  },
  returns: studentVerificationItemValidator,
});

export const listIdentityVerifications = adminQuery({
  args: {
    paginationOpts: paginationOptsValidator,
    status: v.optional(identityVerificationStatusValidator),
  },
  handler: async (ctx, args) => {
    const result = await buildIdentityVerificationsStream(ctx, {
      status: args.status,
    }).paginate(args.paginationOpts);

    const page = await Promise.all(
      result.page.map((doc) => hydrateIdentityVerification(ctx, doc)),
    );

    return {
      ...result,
      page,
    };
  },
  returns: paginationResultValidator(identityVerificationItemValidator),
});

export const revealIdentityPii = adminMutation({
  args: {
    id: v.id("identityVerifications"),
  },
  handler: async (ctx, args) => {
    const existing = await getIdentityVerificationOrThrow(ctx, args.id);

    await recordAuditLog(ctx, {
      action: "IDENTITY_PII_VIEWED",
      actor: ctx.admin.actor,
      detail: "管理员查看实名核验敏感证件号",
      resourceId: existing._id,
      resourceType: "identity_verification",
    });

    return {
      id: existing._id,
      idNumber: existing.idNumber,
      realName: existing.realName,
    };
  },
  returns: identityPiiValidator,
});

export const approveIdentityVerification = adminMutation({
  args: {
    id: v.id("identityVerifications"),
  },
  handler: async (ctx, args) => {
    const existing = await getIdentityVerificationOrThrow(ctx, args.id);

    if (existing.status !== "PENDING") {
      throw createAppError("CONFLICT", "该实名认证申请已处理");
    }

    const user = await ctx.db.get("users", existing.userId);

    if (!user) {
      throw createAppError("NOT_FOUND", "关联用户不存在");
    }

    const now = Date.now();
    const verificationPatch = {
      reviewedAt: now,
      reviewedBy: ctx.admin.actor,
      reviewNote: "",
      status: "VERIFIED" as const,
      updatedAt: now,
      verifiedAt: now,
    };

    await ctx.db.patch(
      "identityVerifications",
      existing._id,
      verificationPatch,
    );

    await ctx.db.patch("users", user._id, {
      ...computeSitterLocationIndexFields({
        ...user,
        ownerVerified: true,
      }),
      ownerVerified: true,
      updatedAt: now,
    });

    await recordAuditLog(ctx, {
      action: "IDENTITY_VERIFICATION_APPROVED",
      actor: ctx.admin.actor,
      detail: "人工核验通过",
      resourceId: existing._id,
      resourceType: "identity_verification",
    });

    await dispatchSubscribeNotification(ctx, {
      eventType: "IDENTITY_VERIFICATION_APPROVED",
      now,
      page: "pages/identity/index",
      payload: buildAuditResultPayload({
        auditItem: "实名认证",
        note: "实名核验已通过，可放心发布或接单",
        now,
        result: "审核通过",
      }),
      templateKey: "AUDIT_RESULT",
      userId: existing.userId,
    });

    return await hydrateIdentityVerification(
      ctx,
      {
        ...existing,
        ...verificationPatch,
      },
      user.name,
    );
  },
  returns: identityVerificationItemValidator,
});

export const rejectIdentityVerification = adminMutation({
  args: {
    id: v.id("identityVerifications"),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const reason = validateRejectReason(args.reason);
    const existing = await getIdentityVerificationOrThrow(ctx, args.id);

    if (existing.status !== "PENDING") {
      throw createAppError("CONFLICT", "该实名认证申请已处理");
    }

    const now = Date.now();
    const verificationPatch = {
      reviewedAt: now,
      reviewedBy: ctx.admin.actor,
      reviewNote: reason,
      status: "REJECTED" as const,
      updatedAt: now,
    };

    await ctx.db.patch(
      "identityVerifications",
      existing._id,
      verificationPatch,
    );

    await recordAuditLog(ctx, {
      action: "IDENTITY_VERIFICATION_REJECTED",
      actor: ctx.admin.actor,
      detail: reason,
      resourceId: existing._id,
      resourceType: "identity_verification",
    });

    await dispatchSubscribeNotification(ctx, {
      eventType: "IDENTITY_VERIFICATION_REJECTED",
      now,
      page: "pages/identity/index",
      payload: buildAuditResultPayload({
        auditItem: "实名认证",
        note: reason,
        now,
        result: "审核驳回",
      }),
      templateKey: "AUDIT_RESULT",
      userId: existing.userId,
    });

    return await hydrateIdentityVerification(ctx, {
      ...existing,
      ...verificationPatch,
    });
  },
  returns: identityVerificationItemValidator,
});
