import { sessionIdentity } from "@convex-dev/auth/test";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { Doc, Id } from "../_generated/dataModel";
import type { TestConvexInstance } from "../test.setup";

import { api, internal } from "../_generated/api";
import { createPiiKeySet, encryptPii } from "../lib/piiCrypto";
import {
  createTestConvex,
  expectConvexError,
  seedUser as seedBaseUser,
  signUpTestAdmin,
} from "../test.setup";
import { getVerifiedIdentityRealNameForUser } from "./model";

type SeedIdentityOverrides = Partial<
  Omit<Doc<"identityVerifications">, "_creationTime" | "_id">
>;

type SeedStudentOverrides = Partial<
  Omit<Doc<"studentVerifications">, "_creationTime" | "_id">
>;

type SeedUserOverrides = Parameters<typeof seedBaseUser>[1];

const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;

const seedUser = async (
  t: TestConvexInstance,
  overrides: SeedUserOverrides = {},
): Promise<Id<"users">> => {
  return await seedBaseUser(
    t,
    {
      maxDogWeightKg: 25,
      phoneMask: "138****8000",
      rating: 5,
      school: "原始高校",
      studentStatus: "PENDING",
      ...overrides,
    },
    { useTriggers: false },
  );
};

const seedStudentVerification = async (
  t: TestConvexInstance,
  userId: Id<"users">,
  overrides: SeedStudentOverrides = {},
): Promise<Id<"studentVerifications">> => {
  return await t.run(async (ctx) => {
    const now = Date.now();

    return await ctx.db.insert("studentVerifications", {
      chsiCode: "CHSI2026ABCD",
      enrollmentYear: 2024,
      major: "计算机科学",
      realName: "李同学",
      reviewedAt: null,
      reviewedBy: "",
      reviewNote: "",
      school: "北京大学",
      status: "PENDING",
      studentNo: "2024010099",
      submittedAt: now,
      updatedAt: now,
      userId,
      validUntil: null,
      ...overrides,
    });
  });
};

const seedIdentityVerification = async (
  t: TestConvexInstance,
  userId: Id<"users">,
  overrides: SeedIdentityOverrides = {},
): Promise<Id<"identityVerifications">> => {
  return await t.run(async (ctx) => {
    const now = Date.now();

    return await ctx.db.insert("identityVerifications", {
      bizToken: "secret_biz_token",
      consentVersion: "2026-01",
      faceVerifyUrl: "https://faceid.example.com/secret",
      idNumber: "110101199001011234",
      idNumberMask: "110***********1234",
      provider: "MANUAL_REVIEW",
      realName: "张美丽",
      reviewedAt: null,
      reviewedBy: "",
      reviewNote: "",
      status: "PENDING",
      submittedAt: now,
      updatedAt: now,
      userId,
      verifiedAt: null,
      ...overrides,
    });
  });
};

describe("verifications admin and ops", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  test("rejects unauthenticated requests across all verification admin endpoints", async () => {
    const t = createTestConvex();
    const userId = await seedUser(t);
    const studentVerifId = await seedStudentVerification(t, userId);
    const identityVerifId = await seedIdentityVerification(t, userId);

    const unauthorized = {
      code: "UNAUTHORIZED",
      message: "请先登录管理后台",
    } as const;

    await expectConvexError(
      t.query(api.verifications.admin.listStudentVerifications, {
        paginationOpts: { cursor: null, numItems: 20 },
      }),
      unauthorized,
    );

    await expectConvexError(
      t.mutation(api.verifications.admin.approveStudentVerification, {
        id: studentVerifId,
      }),
      unauthorized,
    );

    await expectConvexError(
      t.mutation(api.verifications.admin.rejectStudentVerification, {
        id: studentVerifId,
        reason: "资料模糊",
      }),
      unauthorized,
    );

    await expectConvexError(
      t.query(api.verifications.admin.listIdentityVerifications, {
        paginationOpts: { cursor: null, numItems: 20 },
      }),
      unauthorized,
    );

    await expectConvexError(
      t.mutation(api.verifications.admin.revealIdentityPii, {
        id: identityVerifId,
      }),
      unauthorized,
    );

    await expectConvexError(
      t.mutation(api.verifications.admin.approveIdentityVerification, {
        id: identityVerifId,
      }),
      unauthorized,
    );

    await expectConvexError(
      t.mutation(api.verifications.admin.rejectIdentityVerification, {
        id: identityVerifId,
        reason: "证件不清晰",
      }),
      unauthorized,
    );
  });

  test("lists student verifications in FIFO submittedAt order with status filter and masking", async () => {
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);

    const userA = await seedUser(t, { name: "学生甲" });
    const userB = await seedUser(t, { name: "学生乙" });
    const userDeleted = await seedUser(t, { name: "已删学生" });

    const newerPending = await seedStudentVerification(t, userB, {
      status: "PENDING",
      studentNo: "2024008899",
      submittedAt: 2000,
    });
    const oldestPending = await seedStudentVerification(t, userA, {
      status: "PENDING",
      studentNo: "2024001234",
      submittedAt: 1000,
    });
    const verifiedOne = await seedStudentVerification(t, userDeleted, {
      status: "VERIFIED",
      studentNo: "9999",
      submittedAt: 1500,
      validUntil: 9_999_999_999_999,
    });

    await t.run(async (ctx) => {
      await ctx.db.delete("users", userDeleted);
    });

    const allFifo = await asAdmin.query(
      api.verifications.admin.listStudentVerifications,
      {
        paginationOpts: { cursor: null, numItems: 20 },
      },
    );
    expect(allFifo.isDone).toBe(true);
    expect(allFifo.page.map((item) => item._id)).toEqual([
      oldestPending,
      verifiedOne,
      newerPending,
    ]);
    expect(allFifo.page[0]).toMatchObject({
      studentNoMasked: "******1234",
      userName: "学生甲",
    });
    expect(allFifo.page[1]).toMatchObject({
      studentNoMasked: "****",
      userName: "",
    });

    const pendingPage1 = await asAdmin.query(
      api.verifications.admin.listStudentVerifications,
      {
        paginationOpts: { cursor: null, numItems: 1 },
        status: "PENDING",
      },
    );
    expect(pendingPage1.isDone).toBe(false);
    expect(pendingPage1.page.map((item) => item._id)).toEqual([oldestPending]);

    const pendingPage2 = await asAdmin.query(
      api.verifications.admin.listStudentVerifications,
      {
        paginationOpts: { cursor: pendingPage1.continueCursor, numItems: 1 },
        status: "PENDING",
      },
    );
    expect(pendingPage2.page.map((item) => item._id)).toEqual([newerPending]);

    const pendingPage3 = await asAdmin.query(
      api.verifications.admin.listStudentVerifications,
      {
        paginationOpts: { cursor: pendingPage2.continueCursor, numItems: 1 },
        status: "PENDING",
      },
    );
    expect(pendingPage3.isDone).toBe(true);
    expect(pendingPage3.page).toEqual([]);
  });

  test("approves student verifications with default and custom Asia/Shanghai validUntil dates and guards validation/CAS", async () => {
    vi.useFakeTimers();
    const fixedNow = Date.UTC(2026, 11, 1, 8, 0, 0, 0);
    vi.setSystemTime(fixedNow);

    const t = createTestConvex();
    const { asAdmin, username } = await signUpTestAdmin(t);

    const user1 = await seedUser(t, { name: "同学一", school: "旧学校" });
    const verif1 = await seedStudentVerification(t, user1, {
      school: "北京大学",
    });

    await expectConvexError(
      asAdmin.mutation(api.verifications.admin.approveStudentVerification, {
        id: verif1,
        validUntilDate: "2027/06/30",
      }),
      {
        code: "VALIDATION_ERROR",
        message: "认证有效期格式应为 YYYY-MM-DD",
      },
    );

    await expectConvexError(
      asAdmin.mutation(api.verifications.admin.approveStudentVerification, {
        id: verif1,
        validUntilDate: "2027-02-29",
      }),
      {
        code: "VALIDATION_ERROR",
        message: "认证有效期日期无效",
      },
    );

    await expectConvexError(
      asAdmin.mutation(api.verifications.admin.approveStudentVerification, {
        id: verif1,
        validUntilDate: "2027-04-31",
      }),
      {
        code: "VALIDATION_ERROR",
        message: "认证有效期日期无效",
      },
    );

    await expectConvexError(
      asAdmin.mutation(api.verifications.admin.approveStudentVerification, {
        id: verif1,
        validUntilDate: "2027-13-01",
      }),
      {
        code: "VALIDATION_ERROR",
        message: "认证有效期日期无效",
      },
    );

    await expectConvexError(
      asAdmin.mutation(api.verifications.admin.approveStudentVerification, {
        id: verif1,
        validUntilDate: "0050-01-01",
      }),
      {
        code: "VALIDATION_ERROR",
        message: "认证有效期日期无效",
      },
    );

    await expectConvexError(
      asAdmin.mutation(api.verifications.admin.approveStudentVerification, {
        id: verif1,
        validUntilDate: "2026-11-30",
      }),
      {
        code: "VALIDATION_ERROR",
        message: "认证有效期必须在未来 5 年内",
      },
    );

    await expectConvexError(
      asAdmin.mutation(api.verifications.admin.approveStudentVerification, {
        id: verif1,
        validUntilDate: "2032-01-01",
      }),
      {
        code: "VALIDATION_ERROR",
        message: "认证有效期必须在未来 5 年内",
      },
    );

    const approvedDefault = await asAdmin.mutation(
      api.verifications.admin.approveStudentVerification,
      {
        id: verif1,
        validUntilDate: "   ",
      },
    );

    expect(approvedDefault.reviewedAt).toBeGreaterThanOrEqual(fixedNow);
    expect(approvedDefault).toMatchObject({
      _id: verif1,
      reviewedAt: approvedDefault.updatedAt,
      reviewedBy: username,
      reviewNote: "",
      status: "VERIFIED",
      userName: "同学一",
      validUntil: approvedDefault.updatedAt + ONE_YEAR_MS,
    });

    const updatedUser1 = await t.run(async (ctx) => {
      return await ctx.db.get("users", user1);
    });
    expect(updatedUser1).toMatchObject({
      school: "北京大学",
      studentStatus: "VERIFIED",
      studentVerified: true,
      updatedAt: approvedDefault.updatedAt,
      verificationExpiresAt: approvedDefault.validUntil,
    });

    await expectConvexError(
      asAdmin.mutation(api.verifications.admin.approveStudentVerification, {
        id: verif1,
      }),
      {
        code: "CONFLICT",
        message: "该学籍认证申请已处理",
      },
    );

    const user2 = await seedUser(t, { name: "同学二" });
    const verif2 = await seedStudentVerification(t, user2, {
      school: "清华大学",
    });

    const approvedLeap = await asAdmin.mutation(
      api.verifications.admin.approveStudentVerification,
      {
        id: verif2,
        validUntilDate: "  2028-02-29  ",
      },
    );

    const expectedLeapEndMs = Date.UTC(2028, 1, 29, 15, 59, 59, 999);
    expect(approvedLeap.validUntil).toBe(expectedLeapEndMs);

    const audits = await t.run(async (ctx) => {
      const rows = [];
      for await (const row of ctx.db
        .query("adminAuditLogs")
        .withIndex("by_action", (q) =>
          q.eq("action", "STUDENT_VERIFICATION_APPROVED"),
        )) {
        rows.push(row);
      }
      return rows;
    });

    expect(audits).toHaveLength(2);
    expect(audits[0]).toMatchObject({
      actor: username,
      detail: "默认一年有效期",
      resourceId: verif1,
      resourceType: "student_verification",
    });
    expect(audits[1]).toMatchObject({
      actor: username,
      detail: "有效期至 2028-02-29",
      resourceId: verif2,
      resourceType: "student_verification",
    });

    const orphanUser = await seedUser(t, { name: "孤儿用户" });
    const orphanVerif = await seedStudentVerification(t, orphanUser);
    await t.run(async (ctx) => {
      await ctx.db.delete("users", orphanUser);
    });

    await expectConvexError(
      asAdmin.mutation(api.verifications.admin.approveStudentVerification, {
        id: orphanVerif,
      }),
      {
        code: "NOT_FOUND",
        message: "关联用户不存在",
      },
    );

    await t.run(async (ctx) => {
      await ctx.db.delete("studentVerifications", orphanVerif);
    });

    await expectConvexError(
      asAdmin.mutation(api.verifications.admin.approveStudentVerification, {
        id: orphanVerif,
      }),
      {
        code: "NOT_FOUND",
        message: "学籍认证申请不存在",
      },
    );
  });

  test("rejects student verifications, clears school, validates reasons, and enforces CAS", async () => {
    vi.useFakeTimers();
    const fixedNow = Date.UTC(2026, 11, 2, 9, 0, 0, 0);
    vi.setSystemTime(fixedNow);

    const t = createTestConvex();
    const { asAdmin, username } = await signUpTestAdmin(t);

    const userId = await seedUser(t, {
      name: "待驳回同学",
      school: "保留原校名",
      studentStatus: "PENDING",
      studentVerified: true,
      verificationExpiresAt: fixedNow + ONE_YEAR_MS,
    });
    const verifId = await seedStudentVerification(t, userId, {
      school: "提交的新校名",
    });

    await expectConvexError(
      asAdmin.mutation(api.verifications.admin.rejectStudentVerification, {
        id: verifId,
        reason: "   ",
      }),
      {
        code: "VALIDATION_ERROR",
        message: "请填写 300 字以内的驳回原因",
      },
    );

    await expectConvexError(
      asAdmin.mutation(api.verifications.admin.rejectStudentVerification, {
        id: verifId,
        reason: "驳".repeat(301),
      }),
      {
        code: "VALIDATION_ERROR",
        message: "请填写 300 字以内的驳回原因",
      },
    );

    const rejected = await asAdmin.mutation(
      api.verifications.admin.rejectStudentVerification,
      {
        id: verifId,
        reason: "  学信网验证码已过期  ",
      },
    );

    expect(rejected.reviewedAt).toBeGreaterThanOrEqual(fixedNow);
    expect(rejected).toMatchObject({
      _id: verifId,
      reviewedAt: rejected.updatedAt,
      reviewedBy: username,
      reviewNote: "学信网验证码已过期",
      status: "REJECTED",
      userName: "待驳回同学",
    });

    const userAfter = await t.run(async (ctx) => {
      return await ctx.db.get("users", userId);
    });
    expect(userAfter).toMatchObject({
      school: "",
      studentStatus: "REJECTED",
      studentVerified: false,
      updatedAt: rejected.updatedAt,
      verificationExpiresAt: null,
    });

    await expectConvexError(
      asAdmin.mutation(api.verifications.admin.rejectStudentVerification, {
        id: verifId,
        reason: "重复驳回",
      }),
      {
        code: "CONFLICT",
        message: "该学籍认证申请已处理",
      },
    );

    const audits = await t.run(async (ctx) => {
      const rows = [];
      for await (const row of ctx.db
        .query("adminAuditLogs")
        .withIndex("by_action", (q) =>
          q.eq("action", "STUDENT_VERIFICATION_REJECTED"),
        )) {
        rows.push(row);
      }
      return rows;
    });
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actor: username,
      detail: "学信网验证码已过期",
      resourceId: verifId,
      resourceType: "student_verification",
    });

    const orphanUser = await seedUser(t);
    const orphanVerif = await seedStudentVerification(t, orphanUser);
    await t.run(async (ctx) => {
      await ctx.db.delete("users", orphanUser);
    });

    await expectConvexError(
      asAdmin.mutation(api.verifications.admin.rejectStudentVerification, {
        id: orphanVerif,
        reason: "用户已删除",
      }),
      {
        code: "NOT_FOUND",
        message: "关联用户不存在",
      },
    );
  });

  test("lists identity verifications masked-only in FIFO order and audits explicit PII reveal", async () => {
    const t = createTestConvex();
    const { asAdmin, username } = await signUpTestAdmin(t);

    const user1 = await seedUser(t, { name: "主人甲" });
    const user2 = await seedUser(t, { name: "主人乙" });

    const laterId = await seedIdentityVerification(t, user2, {
      idNumber: "310101199505056789",
      idNumberMask: "",
      realName: "李四",
      status: "PENDING",
      submittedAt: 2000,
    });
    const earlierId = await seedIdentityVerification(t, user1, {
      idNumber: "110101199001011234",
      idNumberMask: "110***********1234",
      realName: "张美丽",
      status: "PENDING",
      submittedAt: 1000,
    });
    const verifiedId = await seedIdentityVerification(t, user1, {
      status: "VERIFIED",
      submittedAt: 1500,
    });

    const allFifo = await asAdmin.query(
      api.verifications.admin.listIdentityVerifications,
      {
        paginationOpts: { cursor: null, numItems: 20 },
      },
    );
    expect(allFifo.page.map((item) => item._id)).toEqual([
      earlierId,
      verifiedId,
      laterId,
    ]);

    const pendingOnly = await asAdmin.query(
      api.verifications.admin.listIdentityVerifications,
      {
        paginationOpts: { cursor: null, numItems: 20 },
        status: "PENDING",
      },
    );
    expect(pendingOnly.page.map((item) => item._id)).toEqual([
      earlierId,
      laterId,
    ]);

    const firstItem = pendingOnly.page[0];
    expect(firstItem).toMatchObject({
      _id: earlierId,
      idNumberMask: "110***********1234",
      realNameMasked: "张*丽",
      userName: "主人甲",
    });
    expect("idNumber" in (firstItem ?? {})).toBe(false);
    expect("realName" in (firstItem ?? {})).toBe(false);
    expect("bizToken" in (firstItem ?? {})).toBe(false);
    expect("faceVerifyUrl" in (firstItem ?? {})).toBe(false);

    const secondItem = pendingOnly.page[1];
    expect(secondItem).toMatchObject({
      _id: laterId,
      idNumberMask: "310***********6789",
      realNameMasked: "李*",
      userName: "主人乙",
    });

    const revealed = await asAdmin.mutation(
      api.verifications.admin.revealIdentityPii,
      {
        id: earlierId,
      },
    );
    expect(revealed).toEqual({
      id: earlierId,
      idNumber: "110101199001011234",
      realName: "张美丽",
    });

    const piiAudits = await t.run(async (ctx) => {
      const rows = [];
      for await (const row of ctx.db
        .query("adminAuditLogs")
        .withIndex("by_action", (q) => q.eq("action", "IDENTITY_PII_VIEWED"))) {
        rows.push(row);
      }
      return rows;
    });
    expect(piiAudits).toHaveLength(1);
    expect(piiAudits[0]).toMatchObject({
      action: "IDENTITY_PII_VIEWED",
      actor: username,
      detail: "管理员查看实名核验敏感证件号",
      resourceId: earlierId,
      resourceType: "identity_verification",
    });

    await t.run(async (ctx) => {
      await ctx.db.delete("identityVerifications", verifiedId);
    });

    await expectConvexError(
      asAdmin.mutation(api.verifications.admin.revealIdentityPii, {
        id: verifiedId,
      }),
      {
        code: "NOT_FOUND",
        message: "实名认证申请不存在",
      },
    );
  });

  test("approves and rejects identity verifications with atomic user updates, masking, and CAS", async () => {
    vi.useFakeTimers();
    const fixedNow = Date.UTC(2026, 11, 3, 12, 0, 0, 0);
    vi.setSystemTime(fixedNow);

    const t = createTestConvex();
    const { asAdmin, username } = await signUpTestAdmin(t);

    const ownerApprove = await seedUser(t, {
      isSitter: true,
      name: "通过主人",
      ownerVerified: false,
      serviceLatitude: 39.993,
      serviceLongitude: 116.306,
      updatedAt: 100,
    });
    const approveId = await seedIdentityVerification(t, ownerApprove, {
      idNumber: "110101199001011234",
      realName: "王小明",
    });

    const approved = await asAdmin.mutation(
      api.verifications.admin.approveIdentityVerification,
      { id: approveId },
    );

    expect(approved.reviewedAt).toBeGreaterThanOrEqual(fixedNow);
    expect(approved).toMatchObject({
      _id: approveId,
      realNameMasked: "王*明",
      reviewedAt: approved.updatedAt,
      reviewedBy: username,
      reviewNote: "",
      status: "VERIFIED",
      userName: "通过主人",
      verifiedAt: approved.updatedAt,
    });
    expect("idNumber" in approved).toBe(false);
    expect("realName" in approved).toBe(false);

    const userApproved = await t.run(async (ctx) => {
      return await ctx.db.get("users", ownerApprove);
    });
    expect(userApproved).toMatchObject({
      ownerVerified: true,
      sitterLocationActive: true,
      updatedAt: approved.updatedAt,
    });
    expect(userApproved?.serviceGeohash4).toHaveLength(4);
    expect(userApproved?.serviceGeohash5).toHaveLength(5);

    await expectConvexError(
      asAdmin.mutation(api.verifications.admin.approveIdentityVerification, {
        id: approveId,
      }),
      {
        code: "CONFLICT",
        message: "该实名认证申请已处理",
      },
    );

    const ownerReject = await seedUser(t, {
      name: "驳回主人",
      ownerVerified: false,
      updatedAt: 500,
    });
    const rejectId = await seedIdentityVerification(t, ownerReject);

    await expectConvexError(
      asAdmin.mutation(api.verifications.admin.rejectIdentityVerification, {
        id: rejectId,
        reason: "   ",
      }),
      {
        code: "VALIDATION_ERROR",
        message: "请填写 300 字以内的驳回原因",
      },
    );

    const rejected = await asAdmin.mutation(
      api.verifications.admin.rejectIdentityVerification,
      {
        id: rejectId,
        reason: "  姓名与证件不一致  ",
      },
    );

    expect(rejected.reviewedAt).toBeGreaterThanOrEqual(fixedNow);
    expect(rejected).toMatchObject({
      _id: rejectId,
      reviewedAt: rejected.updatedAt,
      reviewedBy: username,
      reviewNote: "姓名与证件不一致",
      status: "REJECTED",
      userName: "驳回主人",
    });
    expect("idNumber" in rejected).toBe(false);
    expect("realName" in rejected).toBe(false);

    const userAfterReject = await t.run(async (ctx) => {
      return await ctx.db.get("users", ownerReject);
    });
    expect(userAfterReject).toMatchObject({
      ownerVerified: false,
      updatedAt: 500,
    });

    await expectConvexError(
      asAdmin.mutation(api.verifications.admin.rejectIdentityVerification, {
        id: rejectId,
        reason: "再次驳回",
      }),
      {
        code: "CONFLICT",
        message: "该实名认证申请已处理",
      },
    );

    const orphanUser = await seedUser(t);
    const orphanIdentity = await seedIdentityVerification(t, orphanUser);
    await t.run(async (ctx) => {
      await ctx.db.delete("users", orphanUser);
    });

    await expectConvexError(
      asAdmin.mutation(api.verifications.admin.approveIdentityVerification, {
        id: orphanIdentity,
      }),
      {
        code: "NOT_FOUND",
        message: "关联用户不存在",
      },
    );

    const audits = await t.run(async (ctx) => {
      const approvedLogs = [];
      for await (const row of ctx.db
        .query("adminAuditLogs")
        .withIndex("by_action", (q) =>
          q.eq("action", "IDENTITY_VERIFICATION_APPROVED"),
        )) {
        approvedLogs.push(row);
      }
      const rejectedLogs = [];
      for await (const row of ctx.db
        .query("adminAuditLogs")
        .withIndex("by_action", (q) =>
          q.eq("action", "IDENTITY_VERIFICATION_REJECTED"),
        )) {
        rejectedLogs.push(row);
      }
      return { approvedLogs, rejectedLogs };
    });

    expect(audits.approvedLogs).toHaveLength(1);
    expect(audits.approvedLogs[0]).toMatchObject({
      actor: username,
      detail: "人工核验通过",
      resourceId: approveId,
      resourceType: "identity_verification",
    });
    expect(audits.rejectedLogs).toHaveLength(1);
    expect(audits.rejectedLogs[0]).toMatchObject({
      actor: username,
      detail: "姓名与证件不一致",
      resourceId: rejectId,
      resourceType: "identity_verification",
    });

    const rejectedOrphan = await asAdmin.mutation(
      api.verifications.admin.rejectIdentityVerification,
      {
        id: orphanIdentity,
        reason: "关联用户已删除",
      },
    );
    expect(rejectedOrphan.userName).toBe("");
  });

  test("expires overdue student verifications and users in batches while skipping null and future expiries", async () => {
    vi.useFakeTimers();
    const fixedNow = Date.UTC(2026, 11, 10, 0, 0, 0, 0);
    vi.setSystemTime(fixedNow);

    const t = createTestConvex();

    const overdueUser1 = await seedUser(t, {
      studentStatus: "VERIFIED",
      studentVerified: true,
      verificationExpiresAt: fixedNow - 1000,
    });
    const overdueUser2 = await seedUser(t, {
      studentStatus: "VERIFIED",
      studentVerified: true,
      verificationExpiresAt: fixedNow,
    });
    const permanentUser = await seedUser(t, {
      studentStatus: "VERIFIED",
      studentVerified: true,
      verificationExpiresAt: null,
    });
    const futureUser = await seedUser(t, {
      studentStatus: "VERIFIED",
      studentVerified: true,
      verificationExpiresAt: fixedNow + 1000,
    });

    const overdueVerif1 = await seedStudentVerification(t, overdueUser1, {
      status: "VERIFIED",
      validUntil: fixedNow - 1000,
    });
    const overdueVerif2 = await seedStudentVerification(t, overdueUser2, {
      status: "VERIFIED",
      validUntil: fixedNow,
    });
    const permanentVerif = await seedStudentVerification(t, permanentUser, {
      status: "VERIFIED",
      validUntil: null,
    });
    const futureVerif = await seedStudentVerification(t, futureUser, {
      status: "VERIFIED",
      validUntil: fixedNow + 1000,
    });
    const pendingPastVerif = await seedStudentVerification(t, futureUser, {
      status: "PENDING",
      validUntil: fixedNow - 5000,
    });

    const firstBatch = await t.mutation(
      internal.verifications.ops.expireOverdue,
      {
        batchSize: 1,
      },
    );
    expect(firstBatch).toEqual({
      expiredUsers: 1,
      expiredVerifications: 1,
      hasMore: true,
    });

    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const afterScheduledDrain = await t.mutation(
      internal.verifications.ops.expireOverdue,
      {},
    );
    expect(afterScheduledDrain).toEqual({
      expiredUsers: 0,
      expiredVerifications: 0,
      hasMore: false,
    });

    const snapshot = await t.run(async (ctx) => {
      return {
        futureUser: await ctx.db.get("users", futureUser),
        futureVerif: await ctx.db.get("studentVerifications", futureVerif),
        overdueUser1: await ctx.db.get("users", overdueUser1),
        overdueUser2: await ctx.db.get("users", overdueUser2),
        overdueVerif1: await ctx.db.get("studentVerifications", overdueVerif1),
        overdueVerif2: await ctx.db.get("studentVerifications", overdueVerif2),
        pendingPastVerif: await ctx.db.get(
          "studentVerifications",
          pendingPastVerif,
        ),
        permanentUser: await ctx.db.get("users", permanentUser),
        permanentVerif: await ctx.db.get(
          "studentVerifications",
          permanentVerif,
        ),
      };
    });

    expect(snapshot.overdueVerif1?.status).toBe("EXPIRED");
    expect(snapshot.overdueVerif2?.status).toBe("EXPIRED");
    expect(snapshot.permanentVerif?.status).toBe("VERIFIED");
    expect(snapshot.futureVerif?.status).toBe("VERIFIED");
    expect(snapshot.pendingPastVerif?.status).toBe("PENDING");

    expect(snapshot.overdueUser1).toMatchObject({
      school: "",
      studentStatus: "EXPIRED",
      studentVerified: false,
    });
    expect(snapshot.overdueUser2).toMatchObject({
      school: "",
      studentStatus: "EXPIRED",
      studentVerified: false,
    });
    expect(snapshot.permanentUser).toMatchObject({
      school: "原始高校",
      studentStatus: "VERIFIED",
      studentVerified: true,
    });
    expect(snapshot.futureUser).toMatchObject({
      school: "原始高校",
      studentStatus: "VERIFIED",
      studentVerified: true,
    });
  });

  test("skips decrypting idNumber during list and review when idNumberMask is already stored", async () => {
    const encryptionKey =
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    vi.stubEnv("PII_ENCRYPTION_KEY", encryptionKey);

    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);
    const keySet = await createPiiKeySet(encryptionKey);
    const encryptedName = await encryptPii(
      "identity_verifications.real_name",
      "林晓芸",
      keySet,
    );

    const userApprove = await seedUser(t, { name: "免解密主人甲" });
    const userReject = await seedUser(t, { name: "免解密主人乙" });

    const approveId = await seedIdentityVerification(t, userApprove, {
      idNumber: "enc:v1:corrupted_ciphertext_must_not_be_decrypted",
      idNumberMask: "110***********002X",
      realName: encryptedName,
    });
    const rejectId = await seedIdentityVerification(t, userReject, {
      idNumber: "enc:v1:corrupted_ciphertext_must_not_be_decrypted",
      idNumberMask: "310***********6789",
      realName: encryptedName,
    });

    const list = await asAdmin.query(
      api.verifications.admin.listIdentityVerifications,
      { paginationOpts: { cursor: null, numItems: 10 }, status: "PENDING" },
    );
    expect(list.page).toHaveLength(2);
    expect(list.page[0]).toMatchObject({
      idNumberMask: "110***********002X",
      realNameMasked: "林*芸",
      userName: "免解密主人甲",
    });

    const approved = await asAdmin.mutation(
      api.verifications.admin.approveIdentityVerification,
      { id: approveId },
    );
    expect(approved).toMatchObject({
      idNumberMask: "110***********002X",
      realNameMasked: "林*芸",
      status: "VERIFIED",
      userName: "免解密主人甲",
    });

    const rejected = await asAdmin.mutation(
      api.verifications.admin.rejectIdentityVerification,
      { id: rejectId, reason: "资料不清" },
    );
    expect(rejected).toMatchObject({
      idNumberMask: "310***********6789",
      realNameMasked: "林*芸",
      status: "REJECTED",
      userName: "免解密主人乙",
    });
  });

  test("redacts raw ID cards, real names, OCR fields, and biometric images before persisting FaceID providerResultJson", async () => {
    const encryptionKey =
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    vi.stubEnv("PII_ENCRYPTION_KEY", encryptionKey);

    const t = createTestConvex();
    const now = Date.now();
    const userPass = await seedUser(t, { name: "核身通过主人" });
    const userFail = await seedUser(t, { name: "核身失败主人" });
    const userRawText = await seedUser(t, { name: "异常回包主人" });

    const passVerifId = await seedIdentityVerification(t, userPass, {
      bizToken: "biz_redact_pass",
      provider: "TENCENT_FACEID",
      status: "PENDING",
    });
    const failVerifId = await seedIdentityVerification(t, userFail, {
      bizToken: "biz_redact_fail",
      provider: "TENCENT_FACEID",
      status: "PENDING",
    });
    const rawTextVerifId = await seedIdentityVerification(t, userRawText, {
      bizToken: "biz_redact_non_json",
      provider: "TENCENT_FACEID",
      status: "PENDING",
    });

    const unredactedPassPayload = JSON.stringify({
      Response: {
        BestFrame: { BestFrame: "BASE64_FACE_IMAGE_PAYLOAD" },
        IdCardData: {
          OcrBack: "BASE64_ID_BACK_PAYLOAD",
          OcrFront: "BASE64_ID_FRONT_PAYLOAD",
        },
        RequestId: "req_faceid_pass_1",
        Text: {
          CompareLibType: "1",
          Comparemsg: "Success",
          Comparestatus: 0,
          ErrCode: 0,
          ErrMsg: "Success",
          IdCard: "11010519900307123X",
          Livemsg: "Success",
          LivenessMode: 2,
          Livestatus: 0,
          Name: "张美丽",
          OcrAddress: "北京市朝阳区幸福路88号",
          OcrIdCard: "11010519900307123X",
          OcrName: "张美丽",
          Sim: "98.2",
        },
      },
    });

    await t.mutation(internal.verifications.ops.completeFaceIdVerification, {
      bizToken: "biz_redact_pass",
      now,
      passed: true,
      rawResult: unredactedPassPayload,
      reason: "",
      userId: userPass,
    });

    const unredactedFailPayload = JSON.stringify({
      Response: {
        RequestId: "req_faceid_fail_1",
        Text: {
          Comparemsg: "证件号11010519900307123X比对未通过",
          Comparestatus: -1,
          ErrCode: 1001,
          ErrMsg: "Failed",
          IdCard: "11010519900307123X",
          LiveMsg: "活体通过",
          LiveStatus: 0,
          Name: "李四",
          OcrIdCard: "11010519900307123X",
          OcrName: "李四",
          Sim: "42.1",
        },
      },
    });

    await t.mutation(internal.verifications.ops.completeFaceIdVerification, {
      bizToken: "biz_redact_fail",
      now,
      passed: false,
      rawResult: unredactedFailPayload,
      reason: "比对未通过",
      userId: userFail,
    });

    await t.mutation(internal.verifications.ops.completeFaceIdVerification, {
      bizToken: "biz_redact_non_json",
      now,
      passed: false,
      rawResult: "plaintext leak 张美丽 11010519900307123X",
      reason: "回包异常",
      userId: userRawText,
    });

    const docs = await t.run(async (ctx) => {
      return {
        failDoc: await ctx.db.get("identityVerifications", failVerifId),
        passDoc: await ctx.db.get("identityVerifications", passVerifId),
        rawTextDoc: await ctx.db.get("identityVerifications", rawTextVerifId),
      };
    });

    const passStoredJson = docs.passDoc?.providerResultJson ?? "";
    expect(passStoredJson).not.toContain("11010519900307123X");
    expect(passStoredJson).not.toContain("张美丽");
    expect(passStoredJson).not.toContain("IdCard");
    expect(passStoredJson).not.toContain("OcrName");
    expect(passStoredJson).not.toContain("OcrAddress");
    expect(passStoredJson).not.toContain("BASE64_");
    expect(JSON.parse(passStoredJson)).toEqual({
      Response: {
        RequestId: "req_faceid_pass_1",
        Text: {
          CompareLibType: "1",
          Comparemsg: "Success",
          Comparestatus: 0,
          ErrCode: 0,
          ErrMsg: "Success",
          LiveMsg: "Success",
          LivenessMode: 2,
          LiveStatus: 0,
          Sim: "98.2",
        },
      },
    });

    const failStoredJson = docs.failDoc?.providerResultJson ?? "";
    expect(failStoredJson).not.toContain("11010519900307123X");
    expect(failStoredJson).not.toContain("李四");
    expect(failStoredJson).not.toContain("IdCard");
    expect(failStoredJson).not.toContain("OcrName");
    expect(JSON.parse(failStoredJson)).toEqual({
      Response: {
        RequestId: "req_faceid_fail_1",
        Text: {
          Comparemsg: "证件号[REDACTED_ID]比对未通过",
          Comparestatus: -1,
          ErrCode: 1001,
          ErrMsg: "Failed",
          LiveMsg: "活体通过",
          LiveStatus: 0,
          Sim: "42.1",
        },
      },
    });

    expect(docs.rawTextDoc?.providerResultJson).toBe("");

    await expectConvexError(
      t.mutation(internal.verifications.ops.completeFaceIdVerification, {
        bizToken: "biz_redact_fail",
        now,
        passed: true,
        rawResult: unredactedPassPayload,
        reason: "",
        userId: userFail,
      }),
      {
        code: "CONFLICT",
        message: "该实名核验会话已结束",
      },
    );

    const verifiedNames = await t.run(async (ctx) => {
      return {
        failName: await getVerifiedIdentityRealNameForUser(ctx, userFail),
        passName: await getVerifiedIdentityRealNameForUser(ctx, userPass),
      };
    });
    expect(verifiedNames).toEqual({
      failName: null,
      passName: "张美丽",
    });
  });

  test("restricts OPERATOR PII reveal to PENDING records and enforces per-admin adminPiiReveal rate limit", async () => {
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t, { username: "pii_super" });

    await asAdmin.mutation(api.adminAuth.admin.createOperator, {
      displayName: "隐私审核运营",
      password: "OperatorPass!2026",
      role: "OPERATOR",
      username: "pii_operator",
    });

    const signInResult = await t.mutation(api.auth.signInWithUsernamePassword, {
      password: "OperatorPass!2026",
      username: "pii_operator",
    });

    if (signInResult.status !== "complete") {
      expect.unreachable("Expected operator sign-in to succeed");
    }

    const asOperator = t.withIdentity(sessionIdentity(signInResult.tokens));

    const userA = await seedUser(t, { name: "用户甲" });
    const userB = await seedUser(t, { name: "用户乙" });

    const pendingIdentityId = await seedIdentityVerification(t, userA, {
      status: "PENDING",
    });
    const archivedIdentityId = await seedIdentityVerification(t, userB, {
      status: "VERIFIED",
    });
    const pendingStudentId = await seedStudentVerification(t, userA, {
      status: "PENDING",
    });
    const archivedStudentId = await seedStudentVerification(t, userB, {
      status: "VERIFIED",
    });

    const opPendingId = await asOperator.mutation(
      api.verifications.admin.revealIdentityPii,
      { id: pendingIdentityId },
    );
    expect(opPendingId.id).toBe(pendingIdentityId);

    const opPendingStudent = await asOperator.mutation(
      api.verifications.admin.revealStudentPii,
      { id: pendingStudentId },
    );
    expect(opPendingStudent.id).toBe(pendingStudentId);

    await expectConvexError(
      asOperator.mutation(api.verifications.admin.revealIdentityPii, {
        id: archivedIdentityId,
      }),
      {
        code: "FORBIDDEN",
        message: "仅超级管理员可查看已归档记录的完整隐私信息",
      },
    );

    await expectConvexError(
      asOperator.mutation(api.verifications.admin.revealStudentPii, {
        id: archivedStudentId,
      }),
      {
        code: "FORBIDDEN",
        message: "仅超级管理员可查看已归档记录的完整隐私信息",
      },
    );

    const superArchivedId = await asAdmin.mutation(
      api.verifications.admin.revealIdentityPii,
      { id: archivedIdentityId },
    );
    expect(superArchivedId.id).toBe(archivedIdentityId);

    const superArchivedStudent = await asAdmin.mutation(
      api.verifications.admin.revealStudentPii,
      { id: archivedStudentId },
    );
    expect(superArchivedStudent.id).toBe(archivedStudentId);

    for (let index = 0; index < 18; index += 1) {
      await asOperator.mutation(api.verifications.admin.revealIdentityPii, {
        id: pendingIdentityId,
      });
    }

    await expectConvexError(
      asOperator.mutation(api.verifications.admin.revealIdentityPii, {
        id: pendingIdentityId,
      }),
      {
        code: "RATE_LIMITED",
      },
    );

    await expectConvexError(
      asOperator.mutation(api.verifications.admin.revealStudentPii, {
        id: pendingStudentId,
      }),
      {
        code: "RATE_LIMITED",
      },
    );
  });

  test("guards MANUAL_REVIEW approval provider, atomic idNumberHash uniqueness, empty/manual bizToken, and DISABLED users", async () => {
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);
    const now = Date.now();

    const userA = await seedUser(t, { name: "用户A" });
    const userB = await seedUser(t, { name: "用户B" });
    const disabledUser = await seedUser(t, {
      accountStatus: "DISABLED",
      name: "停用用户",
    });

    const faceIdPending = await seedIdentityVerification(t, userA, {
      bizToken: "biz_guard_1",
      idNumberHash: "shared_id_hash_1",
      provider: "TENCENT_FACEID",
      status: "PENDING",
    });

    await expectConvexError(
      asAdmin.mutation(api.verifications.admin.approveIdentityVerification, {
        id: faceIdPending,
      }),
      {
        code: "CONFLICT",
        message: "仅人工核验申请支持后台人工通过",
      },
    );

    const manualPendingA = await seedIdentityVerification(t, userA, {
      bizToken: "manual_legacy_tok",
      idNumberHash: "shared_id_hash_1",
      provider: "MANUAL_REVIEW",
      status: "PENDING",
    });
    const manualPendingB = await seedIdentityVerification(t, userB, {
      bizToken: undefined,
      idNumberHash: "shared_id_hash_1",
      provider: "MANUAL_REVIEW",
      status: "PENDING",
    });

    await expectConvexError(
      t.mutation(internal.verifications.ops.completeFaceIdVerification, {
        bizToken: "   ",
        now,
        passed: true,
        rawResult: "",
        reason: "",
        userId: userA,
      }),
      {
        code: "VALIDATION_ERROR",
        message: "缺少人脸核身会话标识",
      },
    );

    await expectConvexError(
      t.mutation(internal.verifications.ops.completeFaceIdVerification, {
        bizToken: "manual_legacy_tok",
        now,
        passed: true,
        rawResult: "",
        reason: "",
        userId: userA,
      }),
      {
        code: "NOT_FOUND",
        message: "人脸核身记录不存在",
      },
    );

    await asAdmin.mutation(
      api.verifications.admin.approveIdentityVerification,
      { id: manualPendingB },
    );

    await expectConvexError(
      asAdmin.mutation(api.verifications.admin.approveIdentityVerification, {
        id: manualPendingA,
      }),
      {
        code: "CONFLICT",
        message: "该身份证件号码已被其他账号实名认证",
      },
    );

    await expectConvexError(
      t.mutation(internal.verifications.ops.completeFaceIdVerification, {
        bizToken: "biz_guard_1",
        now,
        passed: true,
        rawResult: "",
        reason: "",
        userId: userA,
      }),
      {
        code: "CONFLICT",
        message: "该身份证件号码已被其他账号实名认证",
      },
    );

    await expectConvexError(
      t.mutation(internal.verifications.ops.submitStudentVerification, {
        chsiCode: "AB12CD34EF56",
        enrollmentYear: 2024,
        major: "计算机",
        now,
        realName: "停用同学",
        school: "北京大学",
        studentNo: "20240001",
        userId: disabledUser,
      }),
      {
        code: "FORBIDDEN",
        message: "账号已被停用，请联系平台客服",
      },
    );

    await expectConvexError(
      t.mutation(internal.verifications.ops.submitIdentityVerification, {
        clientIp: "127.0.0.1",
        consent: true,
        consentVersion: "2026-11-15",
        idNumber: "11010519491231002X",
        now,
        realName: "停用用户",
        userAgent: "test",
        userId: disabledUser,
      }),
      {
        code: "FORBIDDEN",
        message: "账号已被停用，请联系平台客服",
      },
    );

    await seedIdentityVerification(t, disabledUser, {
      bizToken: "biz_disabled_user",
      provider: "TENCENT_FACEID",
      status: "PENDING",
    });

    await expectConvexError(
      t.mutation(internal.verifications.ops.completeFaceIdVerification, {
        bizToken: "biz_disabled_user",
        now,
        passed: true,
        rawResult: "",
        reason: "",
        userId: disabledUser,
      }),
      {
        code: "FORBIDDEN",
        message: "账号已被停用，请联系平台客服",
      },
    );

    const expiredStudentUser = await seedUser(t, {
      name: "过期复提同学",
      school: "旧认证高校",
      studentStatus: "VERIFIED",
      studentVerified: true,
      verificationExpiresAt: now - 1000,
    });

    const resubmittedView = await t.mutation(
      internal.verifications.ops.submitStudentVerification,
      {
        chsiCode: "RE2026NEWCODE",
        enrollmentYear: 2024,
        major: "动物医学",
        now,
        realName: "陈同学",
        school: "清华大学",
        studentNo: "20249988",
        userId: expiredStudentUser,
      },
    );

    expect(resubmittedView).toMatchObject({
      school: "",
      verificationStatus: "PENDING",
      verified: false,
    });

    const userAfterResubmit = await t.run(async (ctx) => {
      return await ctx.db.get("users", expiredStudentUser);
    });
    expect(userAfterResubmit).toMatchObject({
      school: "",
      studentStatus: "PENDING",
      studentVerified: false,
      verificationExpiresAt: null,
    });

    const pendingRow = await t.run(async (ctx) => {
      return await ctx.db
        .query("studentVerifications")
        .withIndex("by_user_id", (q) => q.eq("userId", expiredStudentUser))
        .first();
    });
    expect(pendingRow?.school).toBe("清华大学");
  });
});
