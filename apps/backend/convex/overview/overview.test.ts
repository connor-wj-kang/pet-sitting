import { ConvexError } from "convex/values";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { Doc, Id } from "../_generated/dataModel";

import { api } from "../_generated/api";
import { clearAllAggregates, triggers } from "../lib/triggers";
import { createTestConvex, signUpTestAdmin } from "../test.setup";

const expectConvexError = async (
  promise: Promise<unknown>,
  expected: { code: string; message: string },
): Promise<void> => {
  try {
    await promise;
    expect.unreachable("Expected ConvexError to be thrown");
  } catch (error) {
    expect(error).toBeInstanceOf(ConvexError);
    expect((error as ConvexError<typeof expected>).data).toEqual(expected);
  }
};

describe("overview", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("requires admin authentication for overview.admin.get", async () => {
    const t = createTestConvex();

    await expectConvexError(
      t.query(api.overview.admin.get, { dayStartMs: 0 }),
      {
        code: "UNAUTHORIZED",
        message: "请先登录管理后台",
      },
    );
  });

  test("returns zeroed overview metrics on an empty database", async () => {
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);

    const overview = await asAdmin.query(api.overview.admin.get, {
      dayStartMs: Date.UTC(2026, 11, 9, 0, 0, 0),
    });

    expect(overview).toEqual({
      activeOrders: 0,
      completedOrders: 0,
      disabledUsers: 0,
      eligibleSettlements: 0,
      frozenSettlementFen: 0,
      grossPaidFen: 0,
      leads: {
        closed: 0,
        contacted: 0,
        new: 0,
        owner: 0,
        student: 0,
        total: 0,
      },
      openDisputes: 0,
      pendingCommunity: 0,
      pendingIdentities: 0,
      pendingRefunds: 0,
      pendingVerifications: 0,
      pendingWithdrawalFen: 0,
      pendingWithdrawals: 0,
      platformRevenueFen: 0,
      todayOrders: 0,
      users: 0,
      verifiedStudents: 0,
    });
  });

  test("computes all 18 aggregate KPIs, todayOrders boundary, and trigger updates accurately", async () => {
    vi.useFakeTimers();
    const dayStartMs = Date.UTC(2026, 11, 8, 16, 0, 0);
    vi.setSystemTime(dayStartMs - 3_600_000);

    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);

    const ids = await t.run(async (ctx) => {
      const { db } = triggers.wrapDB(ctx);
      const now = dayStartMs - 3_600_000;

      const insertUser = async (overrides: {
        accountStatus: Doc<"users">["accountStatus"];
        name: string;
        openId: string;
        studentStatus: Doc<"users">["studentStatus"];
        studentVerified: boolean;
      }): Promise<Id<"users">> => {
        return await db.insert("users", {
          acceptedCategories: ["FEEDING"],
          accountStatus: overrides.accountStatus,
          avatarStorageId: null,
          avatarUrl: "",
          disabledAt: overrides.accountStatus === "DISABLED" ? now : null,
          disabledReason: overrides.accountStatus === "DISABLED" ? "违规" : "",
          doneCount: 5,
          earlyBird: false,
          earlyBirdQuota: 10,
          earlyBirdUsed: 0,
          intro: "",
          locationUpdatedAt: now,
          maxDogWeightKg: 20,
          name: overrides.name,
          openId: overrides.openId,
          ownerVerified: true,
          phoneMask: "138****0000",
          rating: 4.9,
          school: "清华大学",
          serviceLatitude: 40,
          serviceLongitude: 116.3,
          serviceRadiusKm: 5,
          studentStatus: overrides.studentStatus,
          studentVerified: overrides.studentVerified,
          updatedAt: now,
          verificationExpiresAt: null,
        });
      };

      const activeVerifiedId = await insertUser({
        accountStatus: "ACTIVE",
        name: "学生甲",
        openId: "u-1",
        studentStatus: "VERIFIED",
        studentVerified: true,
      });
      const activeOwnerId = await insertUser({
        accountStatus: "ACTIVE",
        name: "主人甲",
        openId: "u-2",
        studentStatus: "UNVERIFIED",
        studentVerified: false,
      });
      const disabledVerifiedId = await insertUser({
        accountStatus: "DISABLED",
        name: "停用学生",
        openId: "u-3",
        studentStatus: "VERIFIED",
        studentVerified: true,
      });
      await insertUser({
        accountStatus: "DISABLED",
        name: "停用主人",
        openId: "u-4",
        studentStatus: "UNVERIFIED",
        studentVerified: false,
      });

      await db.patch("users", activeVerifiedId, { intro: "无状态变更更新" });
      await db.patch("users", disabledVerifiedId, { accountStatus: "ACTIVE" });
      await db.patch("users", disabledVerifiedId, {
        accountStatus: "DISABLED",
      });

      const taskId = await db.insert("tasks", {
        addressMasked: "海淀区***",
        bidDeadlineAt: dayStartMs + 86_400_000,
        budgetFen: 8000,
        community: "朗润园",
        dogWeightKg: null,
        latitude: 40,
        longitude: 116.3,
        mode: "bid",
        note: "",
        orderId: null,
        ownerId: activeOwnerId,
        petId: null,
        petSnapshot: "英短",
        priceFen: 8000,
        serviceCategory: "FEEDING",
        serviceDate: "2026-12-09",
        startAt: dayStartMs + 43_200_000,
        status: "BOOKED",
        timeWindow: "10:00-11:00",
        visitDays: 1,
        walkDurationMin: null,
      });

      const insertOrder = async (
        status: Doc<"orders">["status"],
        amountFen: number,
        feeFen: number,
      ): Promise<Id<"orders">> => {
        return await db.insert("orders", {
          amountFen,
          baseAmountFen: amountFen - feeFen,
          checkInAt: null,
          community: "朗润园",
          completedAt: null,
          confirmedAt: null,
          feeFen,
          ownerFeeFen: feeFen,
          ownerId: activeOwnerId,
          paidAt: null,
          petId: null,
          ratingStars: null,
          serviceCategory: "FEEDING",
          serviceDate: "2026-12-09",
          sitterFeeFen: 0,
          status,
          studentFen: amountFen - feeFen,
          studentId: activeVerifiedId,
          taskId,
          timeWindow: "10:00-11:00",
        });
      };

      const cancelledOrderId = await insertOrder("CANCELLED", 5000, 500);
      const completedYesterdayId = await insertOrder("COMPLETED", 10_000, 1200);

      await db.patch("orders", cancelledOrderId, { community: "朗润园二期" });
      await db.patch("orders", completedYesterdayId, { amountFen: 10_000 });

      const svPendingId = await db.insert("studentVerifications", {
        chsiCode: "CHSI-1",
        enrollmentYear: 2024,
        major: "计算机",
        realName: "学生甲",
        reviewedAt: null,
        reviewedBy: "",
        reviewNote: "",
        school: "清华大学",
        status: "PENDING",
        studentNo: "20240001",
        submittedAt: now,
        updatedAt: now,
        userId: activeVerifiedId,
        validUntil: null,
      });
      await db.patch("studentVerifications", svPendingId, {
        reviewNote: "等待复核",
      });
      const svChangingId = await db.insert("studentVerifications", {
        chsiCode: "CHSI-2",
        enrollmentYear: 2024,
        major: "数学",
        realName: "学生乙",
        reviewedAt: null,
        reviewedBy: "",
        reviewNote: "",
        school: "北京大学",
        status: "PENDING",
        studentNo: "20240002",
        submittedAt: now,
        updatedAt: now,
        userId: activeOwnerId,
        validUntil: null,
      });
      await db.patch("studentVerifications", svChangingId, {
        status: "VERIFIED",
      });

      const ivPending1 = await db.insert("identityVerifications", {
        bizToken: "biz-1",
        consentVersion: "v1",
        faceVerifyUrl: "",
        idNumber: "11010519491231002X",
        idNumberMask: "110***********002X",
        provider: "MANUAL_REVIEW",
        realName: "主人甲",
        reviewedAt: null,
        reviewedBy: "",
        reviewNote: "",
        status: "PENDING",
        submittedAt: now,
        updatedAt: now,
        userId: activeOwnerId,
        verifiedAt: null,
      });
      await db.patch("identityVerifications", ivPending1, {
        reviewNote: "待核对",
      });
      await db.insert("identityVerifications", {
        bizToken: "biz-2",
        consentVersion: "v1",
        faceVerifyUrl: "",
        idNumber: "110101199003070011",
        idNumberMask: "110***********0011",
        provider: "MANUAL_REVIEW",
        realName: "学生甲",
        reviewedAt: null,
        reviewedBy: "",
        reviewNote: "",
        status: "PENDING",
        submittedAt: now,
        updatedAt: now,
        userId: activeVerifiedId,
        verifiedAt: null,
      });
      const ivVerified = await db.insert("identityVerifications", {
        bizToken: "biz-3",
        consentVersion: "v1",
        faceVerifyUrl: "",
        idNumber: "110101199003070011",
        idNumberMask: "110***********0011",
        provider: "TENCENT_FACEID",
        realName: "停用学生",
        reviewedAt: now,
        reviewedBy: "admin",
        reviewNote: "",
        status: "PENDING",
        submittedAt: now,
        updatedAt: now,
        userId: disabledVerifiedId,
        verifiedAt: now,
      });
      await db.patch("identityVerifications", ivVerified, {
        status: "VERIFIED",
      });

      const paymentId = await db.insert("payments", {
        amountFen: 10_000,
        lastError: "",
        orderId: completedYesterdayId,
        outTradeNo: "trade-1",
        paidAt: now,
        status: "PAID",
        updatedAt: now,
        wechatTransactionId: "wx-1",
      });

      const refund1 = await db.insert("refunds", {
        amountFen: 5000,
        lastError: "",
        orderId: completedYesterdayId,
        outRefundNo: "ref-1",
        paymentId,
        reason: "行程变更",
        requestedBy: activeOwnerId,
        reviewedBy: "",
        status: "REQUESTED",
        succeededAt: null,
        totalFen: 10_000,
        updatedAt: now,
      });
      await db.patch("refunds", refund1, { reason: "行程取消" });
      await db.insert("refunds", {
        amountFen: 3000,
        lastError: "",
        orderId: completedYesterdayId,
        outRefundNo: "ref-2",
        paymentId,
        reason: "临时变更",
        requestedBy: activeOwnerId,
        reviewedBy: "",
        status: "REQUESTED",
        succeededAt: null,
        totalFen: 10_000,
        updatedAt: now,
      });
      const refundDone = await db.insert("refunds", {
        amountFen: 2000,
        lastError: "",
        orderId: completedYesterdayId,
        outRefundNo: "ref-3",
        paymentId,
        reason: "协商退款",
        requestedBy: activeOwnerId,
        reviewedBy: "admin",
        status: "REQUESTED",
        succeededAt: now,
        totalFen: 10_000,
        updatedAt: now,
      });
      await db.patch("refunds", refundDone, { status: "SUCCESS" });

      const post1 = await db.insert("communityPosts", {
        authorId: activeOwnerId,
        content: "喂猫记录",
        hugCount: 0,
        imageStorageIds: [],
        imageUrls: [],
        milestoneText: "",
        moderationReason: "",
        moderationRisk: "LOW",
        moderationStatus: "PENDING",
        mood: "开心",
        petBreed: "英短",
        petName: "咪咪",
        reviewedAt: null,
        reviewedBy: "",
        reviewNote: "",
        riskPriority: 1,
        visibility: "PUBLIC",
      });
      await db.patch("communityPosts", post1, { hugCount: 1 });
      await db.insert("communityPosts", {
        authorId: activeVerifiedId,
        content: "遛狗记录",
        hugCount: 0,
        imageStorageIds: [],
        imageUrls: [],
        milestoneText: "",
        moderationReason: "",
        moderationRisk: "HIGH",
        moderationStatus: "PENDING",
        mood: "开心",
        petBreed: "柯基",
        petName: "旺财",
        reviewedAt: null,
        reviewedBy: "",
        reviewNote: "",
        riskPriority: 3,
        visibility: "PUBLIC",
      });
      const postApproved = await db.insert("communityPosts", {
        authorId: activeOwnerId,
        content: "已通过动态",
        hugCount: 0,
        imageStorageIds: [],
        imageUrls: [],
        milestoneText: "",
        moderationReason: "",
        moderationRisk: "LOW",
        moderationStatus: "PENDING",
        mood: "开心",
        petBreed: "布偶",
        petName: "雪球",
        reviewedAt: now,
        reviewedBy: "admin",
        reviewNote: "",
        riskPriority: 1,
        visibility: "PUBLIC",
      });
      await db.patch("communityPosts", postApproved, {
        moderationStatus: "APPROVED",
      });

      const disputeOpen = await db.insert("disputes", {
        category: "SERVICE_QUALITY",
        description: "未按时到达",
        evidenceStorageIds: [],
        evidenceUrls: [],
        openedBy: activeOwnerId,
        openedRole: "OWNER",
        orderId: completedYesterdayId,
        resolution: "",
        resolvedAt: null,
        resolvedBy: "",
        status: "OPEN",
        taskId,
      });
      await db.patch("disputes", disputeOpen, { description: "未按时打卡" });
      await db.insert("disputes", {
        category: "DAMAGE",
        description: "猫碗打翻",
        evidenceStorageIds: [],
        evidenceUrls: [],
        openedBy: activeOwnerId,
        openedRole: "OWNER",
        orderId: completedYesterdayId,
        resolution: "",
        resolvedAt: null,
        resolvedBy: "",
        status: "UNDER_REVIEW",
        taskId,
      });
      await db.insert("disputes", {
        category: "OTHER",
        description: "沟通分歧",
        evidenceStorageIds: [],
        evidenceUrls: [],
        openedBy: activeVerifiedId,
        openedRole: "SITTER",
        orderId: completedYesterdayId,
        resolution: "",
        resolvedAt: null,
        resolvedBy: "",
        status: "UNDER_REVIEW",
        taskId,
      });
      const disputeClosed = await db.insert("disputes", {
        category: "OTHER",
        description: "已处理争议",
        evidenceStorageIds: [],
        evidenceUrls: [],
        openedBy: activeOwnerId,
        openedRole: "OWNER",
        orderId: completedYesterdayId,
        resolution: "已解决",
        resolvedAt: now,
        resolvedBy: "admin",
        status: "OPEN",
        taskId,
      });
      await db.patch("disputes", disputeClosed, { status: "CLOSED" });

      const insertSettlement = async (
        status: Doc<"settlementRecords">["status"],
        ownerPayFen: number,
        outOrderNo: string,
      ) => {
        return await db.insert("settlementRecords", {
          baseAmountFen: ownerPayFen,
          channel: "WECHAT_PAY",
          channelOrderId: "",
          earlyBirdApplied: false,
          eligibleAt: now,
          holdReason: "",
          lastError: "",
          orderId: completedYesterdayId,
          outOrderNo,
          ownerFeeFen: 0,
          ownerPayFen,
          platformRevenueFen: 0,
          settledAt: null,
          sitterFeeFen: 0,
          sitterId: activeVerifiedId,
          sitterPayoutFen: ownerPayFen,
          status,
          taskId,
          updatedAt: now,
          withdrawalId: null,
        });
      };

      const settlementNotReady = await insertSettlement(
        "NOT_READY",
        1000,
        "set-1",
      );
      await db.patch("settlementRecords", settlementNotReady, {
        holdReason: "等待验收",
      });
      await insertSettlement("ELIGIBLE", 2000, "set-2");
      await insertSettlement("ELIGIBLE", 3000, "set-3");
      await insertSettlement("ON_HOLD", 4000, "set-4");
      const settlementProcessing = await insertSettlement(
        "NOT_READY",
        5000,
        "set-5",
      );
      await db.patch("settlementRecords", settlementProcessing, {
        status: "PROCESSING",
      });
      await insertSettlement("SETTLED", 9000, "set-6");
      await insertSettlement("CANCELLED", 8000, "set-7");

      const withdrawal1 = await db.insert("withdrawalRequests", {
        amountFen: 2500,
        channel: "WECHAT_CHANGE",
        channelOrderId: "",
        feeFen: 0,
        netAmountFen: 2500,
        note: "",
        processedAt: null,
        settlementIds: [],
        sitterId: activeVerifiedId,
        status: "PENDING",
        updatedAt: now,
      });
      await db.patch("withdrawalRequests", withdrawal1, { note: "首次提现" });
      await db.insert("withdrawalRequests", {
        amountFen: 3500,
        channel: "WECHAT_CHANGE",
        channelOrderId: "",
        feeFen: 0,
        netAmountFen: 3500,
        note: "",
        processedAt: null,
        settlementIds: [],
        sitterId: activeVerifiedId,
        status: "PENDING",
        updatedAt: now,
      });
      const withdrawalPaid = await db.insert("withdrawalRequests", {
        amountFen: 9900,
        channel: "WECHAT_CHANGE",
        channelOrderId: "wx-out-1",
        feeFen: 0,
        netAmountFen: 9900,
        note: "",
        processedAt: now,
        settlementIds: [],
        sitterId: activeVerifiedId,
        status: "PENDING",
        updatedAt: now,
      });
      await db.patch("withdrawalRequests", withdrawalPaid, { status: "PAID" });
      await db.insert("withdrawalRequests", {
        amountFen: 1100,
        channel: "WECHAT_CHANGE",
        channelOrderId: "",
        feeFen: 0,
        netAmountFen: 1100,
        note: "信息有误",
        processedAt: now,
        settlementIds: [],
        sitterId: activeVerifiedId,
        status: "REJECTED",
        updatedAt: now,
      });

      return { activeOwnerId, activeVerifiedId, taskId };
    });

    vi.setSystemTime(dayStartMs);
    await t.run(async (ctx) => {
      const { db } = triggers.wrapDB(ctx);
      await db.insert("orders", {
        amountFen: 4000,
        baseAmountFen: 3600,
        checkInAt: null,
        community: "朗润园",
        completedAt: null,
        confirmedAt: null,
        feeFen: 400,
        ownerFeeFen: 400,
        ownerId: ids.activeOwnerId,
        paidAt: null,
        petId: null,
        ratingStars: null,
        serviceCategory: "FEEDING",
        serviceDate: "2026-12-09",
        sitterFeeFen: 0,
        status: "UNPAID",
        studentFen: 3600,
        studentId: ids.activeVerifiedId,
        taskId: ids.taskId,
        timeWindow: "10:00-11:00",
      });
    });

    vi.setSystemTime(dayStartMs + 60_000);
    await t.run(async (ctx) => {
      const { db } = triggers.wrapDB(ctx);
      const todaySpecs: readonly [Doc<"orders">["status"], number, number][] = [
        ["PAID", 6000, 600],
        ["IN_SERVICE", 7000, 700],
        ["PENDING_CONFIRM", 8000, 800],
        ["DISPUTED", 9000, 900],
        ["SETTLED", 12_000, 1500],
        ["REFUNDED", 3000, 300],
      ];

      for (const [status, amountFen, feeFen] of todaySpecs) {
        await db.insert("orders", {
          amountFen,
          baseAmountFen: amountFen - feeFen,
          checkInAt: null,
          community: "朗润园",
          completedAt: null,
          confirmedAt: null,
          feeFen,
          ownerFeeFen: feeFen,
          ownerId: ids.activeOwnerId,
          paidAt: dayStartMs + 60_000,
          petId: null,
          ratingStars: null,
          serviceCategory: "FEEDING",
          serviceDate: "2026-12-09",
          sitterFeeFen: 0,
          status,
          studentFen: amountFen - feeFen,
          studentId: ids.activeVerifiedId,
          taskId: ids.taskId,
          timeWindow: "10:00-11:00",
        });
      }
    });

    await t.mutation(api.leads.public.create, {
      name: "新线索主人",
      phone: "13800138001",
      role: "owner",
    });
    const leadStudent = await t.mutation(api.leads.public.create, {
      name: "跟进学生",
      phone: "13800138002",
      role: "student",
    });
    const leadClosed = await t.mutation(api.leads.public.create, {
      name: "完结主人",
      phone: "13800138003",
      role: "owner",
    });

    await asAdmin.mutation(api.leads.admin.update, {
      id: leadStudent.id,
      status: "CONTACTED",
    });
    await asAdmin.mutation(api.leads.admin.update, {
      id: leadClosed.id,
      status: "CLOSED",
    });

    const overview = await asAdmin.query(api.overview.admin.get, {
      dayStartMs,
    });

    expect(overview).toEqual({
      activeOrders: 5,
      completedOrders: 2,
      disabledUsers: 2,
      eligibleSettlements: 2,
      frozenSettlementFen: 15_000,
      grossPaidFen: 52_000,
      leads: {
        closed: 1,
        contacted: 1,
        new: 1,
        owner: 2,
        student: 1,
        total: 3,
      },
      openDisputes: 3,
      pendingCommunity: 2,
      pendingIdentities: 2,
      pendingRefunds: 2,
      pendingVerifications: 1,
      pendingWithdrawalFen: 6000,
      pendingWithdrawals: 2,
      platformRevenueFen: 2700,
      todayOrders: 7,
      users: 4,
      verifiedStudents: 2,
    });

    const sameShanghaiDay = await asAdmin.query(api.overview.admin.get, {
      dayStartMs: dayStartMs + 1,
    });
    expect(sameShanghaiDay.todayOrders).toBe(7);

    const previousShanghaiDay = await asAdmin.query(api.overview.admin.get, {
      dayStartMs: dayStartMs - 3_600_000,
    });
    expect(previousShanghaiDay.todayOrders).toBe(2);

    const nextShanghaiDay = await asAdmin.query(api.overview.admin.get, {
      dayStartMs: dayStartMs + 86_400_000,
    });
    expect(nextShanghaiDay.todayOrders).toBe(0);

    await t.run(async (ctx) => {
      await clearAllAggregates(ctx);
    });

    const clearedOverview = await asAdmin.query(api.overview.admin.get, {
      dayStartMs,
    });
    expect(clearedOverview.users).toBe(0);
    expect(clearedOverview.todayOrders).toBe(0);
    expect(clearedOverview.leads.total).toBe(0);
  });
});
