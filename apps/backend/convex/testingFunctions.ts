import type { WithoutSystemFields } from "convex/server";

import {
  customCtx,
  customMutation,
} from "convex-helpers/server/customFunctions";
import { v } from "convex/values";

import type { Doc, Id, TableNames } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";

import { components } from "./_generated/api";
import { env, mutation } from "./_generated/server";
import { clearAllCommunityHugCounters } from "./lib/counter";
import { encodeGeohash } from "./lib/geo";
import { maskIdNumber } from "./lib/pii";
import { clearAllRateLimits } from "./lib/rateLimit";
import { getShanghaiDateString } from "./lib/time";
import { clearAllAggregates, triggers } from "./lib/triggers";
import { clearAllWorkflows } from "./lib/workflow";
import { cancelAllWorkpools } from "./lib/workpool";

type OrderInsert = WithoutSystemFields<Doc<"orders">>;
type SettlementInsert = WithoutSystemFields<Doc<"settlementRecords">>;
type TaskInsert = WithoutSystemFields<Doc<"tasks">>;
type UserInsert = WithoutSystemFields<Doc<"users">>;

const isTestEnvironment = (): boolean => env.IS_TEST === "true";

const testingMutation = customMutation(mutation, {
  args: {},
  input: async () => {
    if (!isTestEnvironment()) {
      throw new Error(
        "Calling a test-only function outside of a test environment",
      );
    }
    return { args: {}, ctx: {} };
  },
});

const testingTriggerMutation = customMutation(
  testingMutation,
  customCtx(triggers.wrapDB),
);

const ALL_TABLES_BY_NAME: { [K in TableNames]: K } = {
  adminAccounts: "adminAccounts",
  adminAuditLogs: "adminAuditLogs",
  agreementAcceptances: "agreementAcceptances",
  bids: "bids",
  communityMediaReviews: "communityMediaReviews",
  communityPostHugs: "communityPostHugs",
  communityPosts: "communityPosts",
  disputes: "disputes",
  feeRules: "feeRules",
  identityVerifications: "identityVerifications",
  leads: "leads",
  legalDocuments: "legalDocuments",
  notificationDeliveries: "notificationDeliveries",
  notificationSubscriptions: "notificationSubscriptions",
  orderAgreementSnapshots: "orderAgreementSnapshots",
  orderMessages: "orderMessages",
  orders: "orders",
  ownerAddresses: "ownerAddresses",
  payments: "payments",
  petDailyTips: "petDailyTips",
  petPlaces: "petPlaces",
  pets: "pets",
  refunds: "refunds",
  reviews: "reviews",
  settlementRecords: "settlementRecords",
  siteSelectionSnapshots: "siteSelectionSnapshots",
  sitterClientIntakeInvites: "sitterClientIntakeInvites",
  sitterClients: "sitterClients",
  sitterOfflineInvoices: "sitterOfflineInvoices",
  sitterServiceRates: "sitterServiceRates",
  sitterTrips: "sitterTrips",
  sitterVisits: "sitterVisits",
  standaloneVisitReports: "standaloneVisitReports",
  studentSlots: "studentSlots",
  studentVerifications: "studentVerifications",
  tasks: "tasks",
  taskVisits: "taskVisits",
  uploads: "uploads",
  users: "users",
  userSessions: "userSessions",
  wechatTokens: "wechatTokens",
  withdrawalRequests: "withdrawalRequests",
};

const ALL_TABLES: readonly TableNames[] = Object.values(ALL_TABLES_BY_NAME);

const geohashPair = (
  lat: number,
  lng: number,
): { geohash4: string; geohash5: string } => ({
  geohash4: encodeGeohash(lat, lng, 4),
  geohash5: encodeGeohash(lat, lng, 5),
});

const seedFeeBreakdown = (baseAmountFen: number) => {
  const ownerFeeFen = Math.round(baseAmountFen * 0.06);
  const sitterFeeFen = Math.round(baseAmountFen * 0.15);

  return {
    ownerFeeFen,
    ownerPayFen: baseAmountFen + ownerFeeFen,
    platformRevenueFen: ownerFeeFen + sitterFeeFen,
    sitterFeeFen,
    sitterPayoutFen: baseAmountFen - sitterFeeFen,
  };
};

const makeUser = (
  now: number,
  overrides: Partial<UserInsert> &
    Pick<UserInsert, "intro" | "name" | "openId" | "phoneMask">,
): UserInsert => ({
  acceptedCategories: [],
  accountStatus: "ACTIVE",
  avatarStorageId: null,
  avatarUrl: "",
  disabledAt: null,
  disabledReason: "",
  doneCount: 0,
  earlyBird: false,
  earlyBirdQuota: 10,
  earlyBirdUsed: 0,
  locationUpdatedAt: now,
  maxDogWeightKg: 15,
  ownerVerified: false,
  rating: 0,
  school: "",
  serviceLatitude: null,
  serviceLongitude: null,
  serviceRadiusKm: 5,
  studentStatus: "UNVERIFIED",
  studentVerified: false,
  updatedAt: now,
  verificationExpiresAt: null,
  ...overrides,
});

const makeTask = (
  ownerId: Id<"users">,
  petId: Id<"pets">,
  lat: number,
  lng: number,
  startAt: number,
  overrides: Partial<TaskInsert> &
    Pick<
      TaskInsert,
      | "addressMasked"
      | "bidDeadlineAt"
      | "budgetFen"
      | "community"
      | "note"
      | "status"
      | "timeWindow"
    >,
): TaskInsert => ({
  ...geohashPair(lat, lng),
  dogWeightKg: null,
  latitude: lat,
  longitude: lng,
  mode: "fixed",
  orderId: null,
  ownerId,
  petId,
  petSnapshot: "糯米（英短蓝猫）",
  priceFen: overrides.budgetFen,
  serviceCategory: "FEEDING",
  serviceDate: getShanghaiDateString(startAt),
  startAt,
  visitDays: 1,
  walkDurationMin: null,
  ...overrides,
});

const makeOrder = (
  taskId: Id<"tasks">,
  ownerId: Id<"users">,
  studentId: Id<"users">,
  petId: Id<"pets">,
  baseAmountFen: number,
  overrides: Partial<OrderInsert> &
    Pick<
      OrderInsert,
      "community" | "paidAt" | "serviceDate" | "status" | "timeWindow"
    >,
): OrderInsert => {
  const fees = seedFeeBreakdown(baseAmountFen);

  return {
    amountFen: fees.ownerPayFen,
    baseAmountFen,
    checkInAt: null,
    completedAt: null,
    confirmedAt: null,
    feeFen: fees.platformRevenueFen,
    ownerFeeFen: fees.ownerFeeFen,
    ownerId,
    petId,
    ratingStars: null,
    serviceCategory: "FEEDING",
    sitterFeeFen: fees.sitterFeeFen,
    studentFen: fees.sitterPayoutFen,
    studentId,
    taskId,
    ...overrides,
  };
};

const makeSettlement = (
  taskId: Id<"tasks">,
  orderId: Id<"orders">,
  sitterId: Id<"users">,
  baseAmountFen: number,
  overrides: Partial<SettlementInsert> &
    Pick<SettlementInsert, "outOrderNo" | "status" | "updatedAt">,
): SettlementInsert => {
  const fees = seedFeeBreakdown(baseAmountFen);

  return {
    baseAmountFen,
    channel: "MANUAL_LEDGER",
    channelOrderId: "",
    earlyBirdApplied: false,
    eligibleAt: null,
    holdReason: "",
    lastError: "",
    orderId,
    ownerFeeFen: fees.ownerFeeFen,
    ownerPayFen: fees.ownerPayFen,
    platformRevenueFen: fees.platformRevenueFen,
    settledAt: null,
    sitterFeeFen: fees.sitterFeeFen,
    sitterId,
    sitterPayoutFen: fees.sitterPayoutFen,
    taskId,
    withdrawalId: null,
    ...overrides,
  };
};

const clearTable = async <TableName extends TableNames>(
  ctx: MutationCtx,
  table: TableName,
): Promise<void> => {
  for await (const doc of ctx.db.query(table)) {
    await ctx.db.delete(table, doc._id);
  }
};

export const clearAll = testingMutation({
  args: {},
  handler: async (ctx) => {
    for await (const adminAccount of ctx.db.query("adminAccounts")) {
      const sessions = await ctx.runQuery(components.auth.public.listSessions, {
        userId: adminAccount._id,
      });

      if (sessions.length > 0) {
        await ctx.runMutation(components.auth.public.revokeSessions, {
          sessionIds: sessions.map((session) => session.sessionId),
        });
      }

      // WHY: @convex-dev/auth/components/password exposes no delete mutation; deleting adminAccounts + authUsername prevents orphaned password rows from colliding with newly created accounts.
      await ctx.runMutation(components.authUsername.public.deleteUsername, {
        userId: adminAccount._id,
      });
    }

    await clearAllWorkflows(ctx);
    await clearAllCommunityHugCounters(ctx);

    for (const table of ALL_TABLES) {
      await clearTable(ctx, table);
    }

    await clearAllAggregates(ctx);
    await clearAllRateLimits(ctx);
    await cancelAllWorkpools(ctx);

    for await (const job of ctx.db.system.query("_scheduled_functions")) {
      if (job.state.kind === "pending" || job.state.kind === "inProgress") {
        await ctx.scheduler.cancel(job._id);
      }
    }

    for await (const file of ctx.db.system.query("_storage")) {
      await ctx.storage.delete(file._id);
    }

    return null;
  },
  returns: v.null(),
});

export const seedAdminScenario = testingTriggerMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const hourMs = 60 * 60 * 1000;
    const dayMs = 24 * hourMs;
    const studentGeo = geohashPair(39.9929, 116.3059);

    const ownerId = await ctx.db.insert(
      "users",
      makeUser(now, {
        intro: "家有两只英短猫",
        name: "林宠主",
        openId: "openid_seed_owner_01",
        phoneMask: "138****8001",
      }),
    );

    const studentId = await ctx.db.insert(
      "users",
      makeUser(now, {
        acceptedCategories: ["FEEDING", "WALKING"],
        doneCount: 12,
        earlyBird: true,
        earlyBirdUsed: 2,
        intro: "三年养宠经验，细致耐心",
        maxDogWeightKg: 20,
        name: "周同学",
        openId: "openid_seed_student_01",
        ownerVerified: true,
        phoneMask: "139****9002",
        rating: 4.9,
        school: "北京大学",
        serviceGeohash4: studentGeo.geohash4,
        serviceGeohash5: studentGeo.geohash5,
        serviceLatitude: 39.9929,
        serviceLongitude: 116.3059,
        sitterLocationActive: true,
        studentStatus: "VERIFIED",
        studentVerified: true,
        verificationExpiresAt: now + 180 * dayMs,
      }),
    );

    await ctx.db.insert("userSessions", {
      expiresAt: now + 7 * dayMs,
      tokenHash: "seed_session_hash_01",
      userId: ownerId,
    });

    const petId = await ctx.db.insert("pets", {
      age: "2岁",
      breed: "英短蓝猫",
      name: "糯米",
      note: "怕生但温顺",
      ownerId,
      species: "猫",
      updatedAt: now,
    });

    const studentVerificationId = await ctx.db.insert("studentVerifications", {
      chsiCode: "AB12CD34EF56",
      enrollmentYear: 2024,
      major: "动物医学",
      realName: "陈小雅",
      reviewedAt: null,
      reviewedBy: "",
      reviewNote: "",
      school: "中国农业大学",
      status: "PENDING",
      studentNo: "2024010899",
      submittedAt: now - 2 * hourMs,
      updatedAt: now - 2 * hourMs,
      userId: ownerId,
      validUntil: null,
    });

    const rawIdNumber = "11010519491231002X";
    const identityVerificationId = await ctx.db.insert(
      "identityVerifications",
      {
        bizToken: "",
        consentVersion: "v1.0",
        faceVerifyUrl: "",
        idNumber: rawIdNumber,
        idNumberMask: maskIdNumber(rawIdNumber),
        provider: "MANUAL_REVIEW",
        realName: "林晓芸",
        reviewedAt: null,
        reviewedBy: "",
        reviewNote: "",
        status: "PENDING",
        submittedAt: now - hourMs,
        updatedAt: now - hourMs,
        userId: ownerId,
        verifiedAt: null,
      },
    );

    const biddingTaskId = await ctx.db.insert(
      "tasks",
      makeTask(ownerId, petId, 39.995, 116.31, now + 2 * dayMs, {
        addressMasked: "海淀区中关村北大街***",
        bidDeadlineAt: now + 6 * hourMs,
        budgetFen: 12000,
        community: "朗润园",
        mode: "bid",
        note: "需要拍照反馈喂食情况",
        status: "BIDDING",
        timeWindow: "10:00-12:00",
        visitDays: 2,
      }),
    );

    const bookedTaskId = await ctx.db.insert(
      "tasks",
      makeTask(ownerId, petId, 39.99, 116.308, now + 3 * dayMs, {
        addressMasked: "海淀区颐和园路***",
        bidDeadlineAt: now - hourMs,
        budgetFen: 10000,
        community: "燕园社区",
        note: "每日换水铲屎",
        status: "BOOKED",
        timeWindow: "14:00-16:00",
      }),
    );

    const refundOrderId = await ctx.db.insert(
      "orders",
      makeOrder(bookedTaskId, ownerId, studentId, petId, 10000, {
        community: "燕园社区",
        paidAt: now - 3 * hourMs,
        serviceDate: getShanghaiDateString(now + 3 * dayMs),
        status: "PAID",
        timeWindow: "14:00-16:00",
      }),
    );

    await ctx.db.patch("tasks", bookedTaskId, { orderId: refundOrderId });
    await ctx.db.insert("studentSlots", {
      orderId: refundOrderId,
      slotAt: now + 3 * dayMs,
      studentId,
    });

    const refundPaymentId = await ctx.db.insert("payments", {
      amountFen: 10600,
      lastError: "",
      orderId: refundOrderId,
      outTradeNo: `zoo_${refundOrderId}`,
      paidAt: now - 3 * hourMs,
      status: "PAID",
      updatedAt: now - 3 * hourMs,
      wechatTransactionId: "wx_tx_seed_01",
    });

    const refundId = await ctx.db.insert("refunds", {
      amountFen: 10600,
      lastError: "",
      orderId: refundOrderId,
      outRefundNo: `zooR_${refundOrderId}`,
      paymentId: refundPaymentId,
      reason: "行程取消需要原路退款",
      requestedBy: ownerId,
      reviewedBy: "",
      status: "REQUESTED",
      succeededAt: null,
      totalFen: 10600,
      updatedAt: now - hourMs,
    });

    const disputedTaskId = await ctx.db.insert(
      "tasks",
      makeTask(ownerId, petId, 40.0, 116.32, now - dayMs, {
        addressMasked: "海淀区成府路***",
        bidDeadlineAt: now - 2 * dayMs,
        budgetFen: 15000,
        community: "清华西门小区",
        note: "周末上门喂猫",
        status: "DISPUTED",
        timeWindow: "09:00-11:00",
      }),
    );

    const disputedOrderId = await ctx.db.insert(
      "orders",
      makeOrder(disputedTaskId, ownerId, studentId, petId, 15000, {
        checkInAt: now - dayMs,
        community: "清华西门小区",
        completedAt: now - 12 * hourMs,
        paidAt: now - 2 * dayMs,
        serviceDate: getShanghaiDateString(now - dayMs),
        status: "DISPUTED",
        timeWindow: "09:00-11:00",
      }),
    );

    await ctx.db.patch("tasks", disputedTaskId, { orderId: disputedOrderId });

    const disputeId = await ctx.db.insert("disputes", {
      category: "服务时长不足",
      description: "打卡记录显示停留时间不足 20 分钟。",
      evidenceStorageIds: [],
      evidenceUrls: [],
      openedBy: ownerId,
      openedRole: "OWNER",
      orderId: disputedOrderId,
      ownerId,
      resolution: "",
      resolvedAt: null,
      resolvedBy: "",
      status: "OPEN",
      studentId,
      taskId: disputedTaskId,
    });

    const heldSettlementId = await ctx.db.insert(
      "settlementRecords",
      makeSettlement(disputedTaskId, disputedOrderId, studentId, 15000, {
        holdReason: "订单存在进行中争议",
        outOrderNo: `zooS_${disputedOrderId}`,
        status: "ON_HOLD",
        updatedAt: now - 6 * hourMs,
      }),
    );

    const completedTaskId = await ctx.db.insert(
      "tasks",
      makeTask(ownerId, petId, 39.96, 116.29, now - 3 * dayMs, {
        addressMasked: "海淀区万柳***",
        bidDeadlineAt: now - 4 * dayMs,
        budgetFen: 20000,
        community: "万柳书院",
        note: "常规喂养",
        status: "COMPLETED",
        timeWindow: "16:00-18:00",
      }),
    );

    const completedOrderId = await ctx.db.insert(
      "orders",
      makeOrder(completedTaskId, ownerId, studentId, petId, 20000, {
        checkInAt: now - 3 * dayMs,
        community: "万柳书院",
        completedAt: now - 2 * dayMs,
        confirmedAt: now - 2 * dayMs,
        paidAt: now - 4 * dayMs,
        ratingStars: 5,
        serviceDate: getShanghaiDateString(now - 3 * dayMs),
        status: "COMPLETED",
        timeWindow: "16:00-18:00",
      }),
    );

    await ctx.db.patch("tasks", completedTaskId, { orderId: completedOrderId });

    const eligibleSettlementId = await ctx.db.insert(
      "settlementRecords",
      makeSettlement(completedTaskId, completedOrderId, studentId, 20000, {
        eligibleAt: now - dayMs,
        outOrderNo: `zooS_${completedOrderId}`,
        status: "ELIGIBLE",
        updatedAt: now - dayMs,
      }),
    );

    const withdrawalSettlementId = await ctx.db.insert(
      "settlementRecords",
      makeSettlement(completedTaskId, completedOrderId, studentId, 10000, {
        channel: "WECHAT_CHANGE",
        eligibleAt: now - 2 * dayMs,
        outOrderNo: `zooS_${completedOrderId}_w`,
        status: "PROCESSING",
        updatedAt: now - hourMs,
      }),
    );

    const withdrawalId = await ctx.db.insert("withdrawalRequests", {
      amountFen: 8500,
      channel: "WECHAT_CHANGE",
      channelOrderId: "",
      feeFen: 0,
      netAmountFen: 8500,
      note: "申请提现至微信零钱",
      processedAt: null,
      settlementIds: [withdrawalSettlementId],
      sitterId: studentId,
      status: "PENDING",
      updatedAt: now - hourMs,
    });

    await ctx.db.patch("settlementRecords", withdrawalSettlementId, {
      withdrawalId,
    });

    const communityPostId = await ctx.db.insert("communityPosts", {
      aiReviewStatus: "PENDING",
      authorId: ownerId,
      content: "糯米今天吃得很开心，感谢上门喂养！",
      hugCount: 3,
      imageStorageIds: [],
      imageUrls: [],
      milestoneText: "首次上门喂猫体验",
      moderationReason: "AI 建议人工复核社区图文内容",
      moderationRisk: "HIGH",
      moderationStatus: "PENDING",
      mood: "开心",
      petBreed: "英短蓝猫",
      petName: "糯米",
      reviewedAt: null,
      reviewedBy: "",
      reviewNote: "",
      riskPriority: 0,
      visibility: "PUBLIC",
    });

    return {
      biddingTaskId,
      communityPostId,
      disputeId,
      eligibleSettlementId,
      heldSettlementId,
      identityVerificationId,
      ownerId,
      refundId,
      refundOrderId,
      studentId,
      studentVerificationId,
      withdrawalId,
    };
  },
  returns: v.object({
    biddingTaskId: v.id("tasks"),
    communityPostId: v.id("communityPosts"),
    disputeId: v.id("disputes"),
    eligibleSettlementId: v.id("settlementRecords"),
    heldSettlementId: v.id("settlementRecords"),
    identityVerificationId: v.id("identityVerifications"),
    ownerId: v.id("users"),
    refundId: v.id("refunds"),
    refundOrderId: v.id("orders"),
    studentId: v.id("users"),
    studentVerificationId: v.id("studentVerifications"),
    withdrawalId: v.id("withdrawalRequests"),
  }),
});
