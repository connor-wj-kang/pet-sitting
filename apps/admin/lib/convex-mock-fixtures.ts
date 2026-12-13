import type { FunctionReturnType } from "convex/server";

import { api } from "@pet-sitting/backend/api-spec";
import { ConvexError } from "convex/values";

import type { LeadDocument, LeadId, LeadStats } from "@/lib/leads";

import { createMockConvexClient } from "@/lib/convex-mock";

type AdminAccountItem = FunctionReturnType<
  typeof api.adminAuth.admin.listAccounts
>[number];
type AuditLogItem = FunctionReturnType<
  typeof api.audits.admin.list
>["page"][number];
type CommunityPostItem = FunctionReturnType<
  typeof api.community.admin.listPosts
>["page"][number];
type DispatchComparison = FunctionReturnType<typeof api.dispatch.admin.compare>;
type DisputeItem = FunctionReturnType<
  typeof api.marketplace.admin.listDisputes
>["page"][number];
type FeeRuleItem = FunctionReturnType<
  typeof api.marketplace.admin.listFeeRules
>[number];
type IdentityVerificationItem = FunctionReturnType<
  typeof api.verifications.admin.listIdentityVerifications
>["page"][number];
type OrderDetail = NonNullable<
  FunctionReturnType<typeof api.orders.admin.getOrder>
>;
type OrderItem = FunctionReturnType<
  typeof api.orders.admin.listOrders
>["page"][number];
type RefundItem = FunctionReturnType<
  typeof api.orders.admin.listRefunds
>["page"][number];
type SettlementItem = FunctionReturnType<
  typeof api.marketplace.admin.listSettlements
>["page"][number];
type StudentVerificationItem = FunctionReturnType<
  typeof api.verifications.admin.listStudentVerifications
>["page"][number];
type UserAgreementItem = FunctionReturnType<
  typeof api.legal.admin.getUserAgreement
>;
type UserItem = FunctionReturnType<typeof api.users.admin.list>["page"][number];
type WithdrawalItem = FunctionReturnType<
  typeof api.marketplace.admin.listWithdrawals
>["page"][number];

const CHINA_MOBILE_REGEX = /^1[3-9]\d{9}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const BASE_TIMESTAMP = Date.UTC(2026, 11, 7, 7, 0, 0);

const createInitialMockLeads = (): LeadDocument[] => [
  {
    _creationTime: BASE_TIMESTAMP - HOUR_MS,
    _id: "lead_mock_001" as LeadId,
    adminNote: "",
    community: "海淀区朗润园",
    contactedAt: null,
    name: "张女士",
    note: "元旦出行三天，家里有两只英短猫需要上门喂粮换水。",
    phone: "13800138001",
    role: "owner",
    source: "website",
    status: "NEW",
    updatedAt: BASE_TIMESTAMP - HOUR_MS,
  },
  {
    _creationTime: BASE_TIMESTAMP - 3 * HOUR_MS,
    _id: "lead_mock_002" as LeadId,
    adminNote: "",
    community: "朝阳区望京",
    contactedAt: null,
    name: "陈同学",
    note: "有三年养猫经验，周末和寒假都可接单。",
    phone: "13900139002",
    role: "student",
    source: "website",
    status: "NEW",
    updatedAt: BASE_TIMESTAMP - 3 * HOUR_MS,
  },
  {
    _creationTime: BASE_TIMESTAMP - DAY_MS,
    _id: "lead_mock_003" as LeadId,
    adminNote: "已添加微信，已发送小程序实名核验指引。",
    community: "西城区金融街",
    contactedAt: BASE_TIMESTAMP - 20 * HOUR_MS,
    name: "王先生",
    note: "希望预约春节期间每日一次上门喂猫。",
    phone: "13700137003",
    role: "owner",
    source: "website",
    status: "CONTACTED",
    updatedAt: BASE_TIMESTAMP - 20 * HOUR_MS,
  },
  {
    _creationTime: BASE_TIMESTAMP - 2 * DAY_MS,
    _id: "lead_mock_004" as LeadId,
    adminNote: "已完成试点开通并加入社区运营群。",
    community: "海淀区中关村",
    contactedAt: BASE_TIMESTAMP - 40 * HOUR_MS,
    name: "林同学",
    note: "熟悉猫狗喂养与清理。",
    phone: "13600136004",
    role: "student",
    source: "referral",
    status: "CLOSED",
    updatedAt: BASE_TIMESTAMP - 36 * HOUR_MS,
  },
];

const createInitialMockUsers = (): UserItem[] => [
  {
    _creationTime: BASE_TIMESTAMP - 10 * DAY_MS,
    _id: "user_mock_owner_01" as UserItem["_id"],
    acceptedCategories: [],
    accountStatus: "ACTIVE",
    activeOrders: 2,
    avatarStorageId: null,
    avatarUrl: "",
    disabledAt: null,
    disabledReason: "",
    doneCount: 0,
    earlyBird: false,
    earlyBirdQuota: 10,
    earlyBirdUsed: 0,
    intro: "家有两只英短猫",
    locationUpdatedAt: BASE_TIMESTAMP - DAY_MS,
    maxDogWeightKg: 15,
    name: "林宠主",
    openId: "openid_mock_01",
    ownerVerified: false,
    phoneMask: "138****8001",
    rating: 0,
    resolvedAvatarUrl: null,
    school: "",
    serviceLatitude: null,
    serviceLongitude: null,
    serviceRadiusKm: 5,
    studentStatus: "PENDING",
    studentVerified: false,
    updatedAt: BASE_TIMESTAMP - HOUR_MS,
    verificationExpiresAt: null,
  },
  {
    _creationTime: BASE_TIMESTAMP - 20 * DAY_MS,
    _id: "user_mock_student_01" as UserItem["_id"],
    acceptedCategories: ["FEEDING", "WALKING"],
    accountStatus: "ACTIVE",
    activeOrders: 1,
    avatarStorageId: null,
    avatarUrl: "",
    disabledAt: null,
    disabledReason: "",
    doneCount: 14,
    earlyBird: true,
    earlyBirdQuota: 10,
    earlyBirdUsed: 3,
    intro: "北京大学在校生，有丰富喂猫和遛狗经验。",
    locationUpdatedAt: BASE_TIMESTAMP - 2 * HOUR_MS,
    maxDogWeightKg: 20,
    name: "周同学",
    openId: "openid_mock_02",
    ownerVerified: true,
    phoneMask: "139****9002",
    rating: 4.9,
    resolvedAvatarUrl: null,
    school: "北京大学",
    serviceLatitude: 39.9929,
    serviceLongitude: 116.3059,
    serviceRadiusKm: 5,
    studentStatus: "VERIFIED",
    studentVerified: true,
    updatedAt: BASE_TIMESTAMP - 2 * HOUR_MS,
    verificationExpiresAt: BASE_TIMESTAMP + 180 * DAY_MS,
  },
];

const createInitialStudentVerifications = (): StudentVerificationItem[] => [
  {
    _creationTime: BASE_TIMESTAMP - 2 * HOUR_MS,
    _id: "sver_mock_01" as StudentVerificationItem["_id"],
    chsiCodeMasked: "AB******EF56",
    enrollmentYear: 2024,
    major: "动物医学",
    realNameMasked: "陈*雅",
    reviewedAt: null,
    reviewedBy: "",
    reviewNote: "",
    school: "中国农业大学",
    status: "PENDING",
    studentNoMasked: "******0899",
    submittedAt: BASE_TIMESTAMP - 2 * HOUR_MS,
    updatedAt: BASE_TIMESTAMP - 2 * HOUR_MS,
    userId: "user_mock_owner_01" as UserItem["_id"],
    userName: "林宠主",
    validUntil: null,
  },
];

const createInitialIdentityVerifications = (): IdentityVerificationItem[] => [
  {
    _creationTime: BASE_TIMESTAMP - HOUR_MS,
    _id: "iver_mock_01" as IdentityVerificationItem["_id"],
    consentVersion: "v1.0",
    idNumberMask: "110***********002X",
    provider: "MANUAL_REVIEW",
    realNameMasked: "林*芸",
    reviewedAt: null,
    reviewedBy: "",
    reviewNote: "",
    status: "PENDING",
    submittedAt: BASE_TIMESTAMP - HOUR_MS,
    updatedAt: BASE_TIMESTAMP - HOUR_MS,
    userId: "user_mock_owner_01" as UserItem["_id"],
    userName: "林宠主",
    verifiedAt: null,
  },
];

const createInitialOrders = (): OrderItem[] => [
  {
    _creationTime: BASE_TIMESTAMP - 3 * HOUR_MS,
    _id: "order_mock_01" as OrderItem["_id"],
    amountFen: 10600,
    baseAmountFen: 10000,
    community: "燕园社区",
    completedAt: null,
    confirmedAt: null,
    feeFen: 2100,
    ownerFeeFen: 600,
    ownerId: "user_mock_owner_01" as UserItem["_id"],
    ownerName: "林宠主",
    paidAt: BASE_TIMESTAMP - 3 * HOUR_MS,
    paymentStatus: "PAID",
    petName: "糯米",
    serviceCategory: "FEEDING",
    serviceDate: "2026-12-15",
    sitterFeeFen: 1500,
    status: "PAID",
    studentFen: 8500,
    studentId: "user_mock_student_01" as UserItem["_id"],
    studentName: "周同学",
    taskId: "task_mock_01" as OrderItem["taskId"],
    taskStatus: "BOOKED",
    timeWindow: "14:00-16:00",
  },
  {
    _creationTime: BASE_TIMESTAMP - 2 * DAY_MS,
    _id: "order_mock_02" as OrderItem["_id"],
    amountFen: 21200,
    baseAmountFen: 20000,
    community: "万柳书院",
    completedAt: BASE_TIMESTAMP - DAY_MS,
    confirmedAt: BASE_TIMESTAMP - DAY_MS,
    feeFen: 4200,
    ownerFeeFen: 1200,
    ownerId: "user_mock_owner_01" as UserItem["_id"],
    ownerName: "林宠主",
    paidAt: BASE_TIMESTAMP - 2 * DAY_MS,
    paymentStatus: "PAID",
    petName: "糯米",
    serviceCategory: "FEEDING",
    serviceDate: "2026-12-06",
    sitterFeeFen: 3000,
    status: "COMPLETED",
    studentFen: 17000,
    studentId: "user_mock_student_01" as UserItem["_id"],
    studentName: "周同学",
    taskId: "task_mock_02" as OrderItem["taskId"],
    taskStatus: "COMPLETED",
    timeWindow: "16:00-18:00",
  },
];

const createInitialRefunds = (): RefundItem[] => [
  {
    _creationTime: BASE_TIMESTAMP - HOUR_MS,
    _id: "refund_mock_01" as RefundItem["_id"],
    amountFen: 10600,
    lastError: "",
    orderId: "order_mock_01" as OrderItem["_id"],
    orderStatus: "PAID",
    outRefundNo: "zooR_order_mock_01",
    paymentId: "payment_mock_01" as RefundItem["paymentId"],
    paymentStatus: "PAID",
    reason: "行程取消需要原路退款",
    requestedBy: "user_mock_owner_01" as UserItem["_id"],
    requesterName: "林宠主",
    reviewedBy: "",
    status: "REQUESTED",
    succeededAt: null,
    totalFen: 10600,
    updatedAt: BASE_TIMESTAMP - HOUR_MS,
  },
];

const createInitialPosts = (): CommunityPostItem[] => [
  {
    _creationTime: BASE_TIMESTAMP - HOUR_MS,
    _id: "post_mock_01" as CommunityPostItem["_id"],
    authorAvatarUrl: null,
    authorId: "user_mock_owner_01" as UserItem["_id"],
    authorName: "林宠主",
    content: "糯米今天吃得很开心，感谢宠托师细致换水和清理猫砂！",
    hugCount: 6,
    milestoneText: "首次上门喂猫体验",
    moderationReason: "AI 建议人工复核社区图文内容",
    moderationRisk: "HIGH",
    moderationStatus: "PENDING",
    mood: "开心",
    petBreed: "英短蓝猫",
    petName: "糯米",
    resolvedImageUrls: [],
    reviewedAt: null,
    reviewedBy: "",
    reviewNote: "",
    riskPriority: 0,
    visibility: "PUBLIC",
  },
  {
    _creationTime: BASE_TIMESTAMP - 2 * HOUR_MS,
    _id: "post_mock_02" as CommunityPostItem["_id"],
    authorAvatarUrl: null,
    authorId: "user_mock_student_01" as UserItem["_id"],
    authorName: "周同学",
    content: "正在等待微信图片安全回调审核中...",
    hugCount: 0,
    milestoneText: "",
    moderationReason: "图片机审处理中",
    moderationRisk: "MEDIUM",
    moderationStatus: "MACHINE_REVIEWING",
    mood: "日常",
    petBreed: "柯基",
    petName: "豆包",
    resolvedImageUrls: [],
    reviewedAt: null,
    reviewedBy: "",
    reviewNote: "",
    riskPriority: 1,
    visibility: "PUBLIC",
  },
];

const createInitialFeeRules = (): FeeRuleItem[] => [
  {
    _creationTime: BASE_TIMESTAMP - 30 * DAY_MS,
    _id: "fee_mock_feeding" as FeeRuleItem["_id"],
    active: true,
    earlyBirdQuota: 10,
    ownerFeeBps: 600,
    ownerFeeCapFen: 2500,
    ownerFeeMinFen: 0,
    repeatTier2MinOrders: 1,
    repeatTier2OwnerFeeBps: 500,
    repeatTier2SitterFeeBps: 1000,
    repeatTier3MinOrders: 3,
    repeatTier3OwnerFeeBps: 400,
    repeatTier3OwnerFeeCapFen: 990,
    repeatTier3SitterFeeBps: 800,
    serviceCategory: "FEEDING",
    sitterFeeBps: 1500,
    updatedAt: BASE_TIMESTAMP - DAY_MS,
  },
  {
    _creationTime: BASE_TIMESTAMP - 30 * DAY_MS,
    _id: "fee_mock_walking" as FeeRuleItem["_id"],
    active: true,
    earlyBirdQuota: 10,
    ownerFeeBps: 800,
    ownerFeeCapFen: 3000,
    ownerFeeMinFen: 400,
    repeatTier2MinOrders: 1,
    repeatTier2OwnerFeeBps: 600,
    repeatTier2SitterFeeBps: 1000,
    repeatTier3MinOrders: 3,
    repeatTier3OwnerFeeBps: 500,
    repeatTier3OwnerFeeCapFen: 990,
    repeatTier3SitterFeeBps: 800,
    serviceCategory: "WALKING",
    sitterFeeBps: 1500,
    updatedAt: BASE_TIMESTAMP - DAY_MS,
  },
];

const createInitialDisputes = (): DisputeItem[] => [
  {
    _creationTime: BASE_TIMESTAMP - 4 * HOUR_MS,
    _id: "dispute_mock_01" as DisputeItem["_id"],
    category: "服务时长不足",
    description: "打卡记录显示停留时间不足 20 分钟。",
    openedBy: "user_mock_owner_01" as UserItem["_id"],
    openedRole: "OWNER",
    openerName: "林宠主",
    orderAmountFen: 15900,
    orderId: "order_mock_01" as OrderItem["_id"],
    orderStatus: "DISPUTED",
    resolution: "",
    resolvedAt: null,
    resolvedBy: "",
    resolvedEvidenceUrls: [],
    status: "OPEN",
    taskId: "task_mock_01" as OrderItem["taskId"],
  },
];

const createInitialSettlements = (): SettlementItem[] => [
  {
    _creationTime: BASE_TIMESTAMP - DAY_MS,
    _id: "settlement_mock_01" as SettlementItem["_id"],
    baseAmountFen: 20000,
    channel: "MANUAL_LEDGER",
    channelOrderId: "",
    earlyBirdApplied: false,
    eligibleAt: BASE_TIMESTAMP - 12 * HOUR_MS,
    hasOpenDispute: false,
    holdReason: "",
    lastError: "",
    orderId: "order_mock_02" as OrderItem["_id"],
    orderStatus: "COMPLETED",
    outOrderNo: "zooS_order_mock_02",
    ownerFeeFen: 1200,
    ownerPayFen: 21200,
    platformRevenueFen: 4200,
    settledAt: null,
    sitterFeeFen: 3000,
    sitterId: "user_mock_student_01" as UserItem["_id"],
    sitterName: "周同学",
    sitterPayoutFen: 17000,
    status: "ELIGIBLE",
    taskId: "task_mock_02" as OrderItem["taskId"],
    updatedAt: BASE_TIMESTAMP - 12 * HOUR_MS,
    withdrawalId: null,
  },
];

const createInitialWithdrawals = (): WithdrawalItem[] => [
  {
    _creationTime: BASE_TIMESTAMP - 2 * HOUR_MS,
    _id: "withdrawal_mock_01" as WithdrawalItem["_id"],
    amountFen: 8500,
    channel: "WECHAT_CHANGE",
    channelOrderId: "",
    feeFen: 0,
    netAmountFen: 8500,
    note: "申请提现至微信零钱",
    processedAt: null,
    settlementCount: 1,
    settlementIds: ["settlement_mock_01" as SettlementItem["_id"]],
    sitterId: "user_mock_student_01" as UserItem["_id"],
    sitterName: "周同学",
    status: "PENDING",
    updatedAt: BASE_TIMESTAMP - 2 * HOUR_MS,
  },
];

const createInitialUserAgreement = (): UserAgreementItem => ({
  content: `欢迎使用「喂宠到家」社区上门宠物照护平台。请您在注册、登录及下单前仔细阅读本协议全部条款。

一、定义与适用范围
1.1 本平台为宠物主人与 18+ 实名宠护师提供社区上门宠物照护信息撮合、履约留痕、资金托管结算与争议协调技术服务。
1.2 本协议及订单《上门宠物照护服务三方确认书》共同构成双方权利义务依据。

二、平台角色与服务边界
2.1 宠护师为独立提供非医疗类上门照护服务的自然人，与平台不存在劳动或雇佣关系。
2.2 本平台非宠物诊疗机构，亦非商业保险人，不包含动物诊疗、处方喂药、寄养与烈性犬牵引服务。

三、费用结算、取消退款与争议解决
3.1 双边平台服务费按页面实时试算及订单快照执行；完工后 24 小时无争议自动确认验收，经 T+1 冷静期解冻提现。
3.2 已付款服务开始前可申请审核原路退回；服务开始后如有异议请发起争议冻结结算，由客服依证据调解处理。`,
  contentHash:
    "a1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef0",
  docKey: "USER_AGREEMENT",
  effectiveDate: "2026-12-12",
  isCustomized: false,
  operatorName: "喂宠到家平台运营团队",
  serviceContact:
    "客服在线时间 09:00–21:00（小程序“我的-联系客服”或订单内一键上报异常）",
  summary:
    "【重要提示】平台为非医疗上门宠护撮合与履约保障技术平台，宠护师为 18+ 实名独立服务者，严禁私下跳单交易，重大修订将提前不少于 7 日公示。",
  title: "喂宠到家用户服务协议",
  updatedAt: null,
  updatedBy: "",
  version: "2026-12-12",
});

const createInitialAudits = (): AuditLogItem[] => [
  {
    _creationTime: BASE_TIMESTAMP - 30 * 60 * 1000,
    _id: "audit_mock_01" as AuditLogItem["_id"],
    action: "FEE_RULE_UPDATED",
    actor: "admin",
    detail: "更新双边服务费率配置",
    resourceId: "FEEDING",
    resourceType: "fee_rule",
  },
  {
    _creationTime: BASE_TIMESTAMP - 90 * 60 * 1000,
    _id: "audit_mock_02" as AuditLogItem["_id"],
    action: "STUDENT_VERIFICATION_APPROVED",
    actor: "admin",
    detail: "默认一年有效期",
    resourceId: "sver_mock_00",
    resourceType: "student_verification",
  },
];

const createMockDispatchComparison = (): DispatchComparison => ({
  candidateEdges: 3,
  greedy: {
    assigned: 1,
    assignments: [
      {
        distanceKm: 0.8,
        score: 91.4,
        studentId: "user_mock_student_01" as UserItem["_id"],
        studentName: "周同学",
        taskCommunity: "朗润园",
        taskId: "task_mock_01" as OrderItem["taskId"],
      },
    ],
    strategy: "GREEDY",
    totalDistanceKm: 0.8,
    totalScore: 91.4,
  },
  km: {
    assigned: 2,
    assignments: [
      {
        distanceKm: 0.8,
        score: 91.4,
        studentId: "user_mock_student_01" as UserItem["_id"],
        studentName: "周同学",
        taskCommunity: "朗润园",
        taskId: "task_mock_01" as OrderItem["taskId"],
      },
      {
        distanceKm: 1.6,
        score: 83.2,
        studentId: "user_mock_student_02" as UserItem["_id"],
        studentName: "李同学",
        taskCommunity: "燕园社区",
        taskId: "task_mock_02" as OrderItem["taskId"],
      },
    ],
    strategy: "KM",
    totalDistanceKm: 2.4,
    totalScore: 174.6,
  },
  radiusKm: 5,
  readOnly: true,
  scoreGap: 83.2,
  studentCount: 2,
  taskCount: 2,
});

const normalizePhone = (raw: string): string => {
  return raw.trim().replaceAll(/\D/g, "");
};

const computeStats = (leads: readonly LeadDocument[]): LeadStats => {
  return leads.reduce<LeadStats>(
    (acc, lead) => {
      acc.total += 1;

      if (lead.role === "owner") {
        acc.owner += 1;
      } else {
        acc.student += 1;
      }

      switch (lead.status) {
        case "CLOSED": {
          acc.closed += 1;
          break;
        }
        case "CONTACTED": {
          acc.contacted += 1;
          break;
        }
        case "NEW": {
          acc.new += 1;
          break;
        }
      }

      return acc;
    },
    {
      closed: 0,
      contacted: 0,
      new: 0,
      owner: 0,
      student: 0,
      total: 0,
    },
  );
};

export const createDefaultMockConvexClient = () => {
  let leads = createInitialMockLeads();
  let users = createInitialMockUsers();
  let studentVerifications = createInitialStudentVerifications();
  let identityVerifications = createInitialIdentityVerifications();
  let orders = createInitialOrders();
  let refunds = createInitialRefunds();
  let posts = createInitialPosts();
  let feeRules = createInitialFeeRules();
  let disputes = createInitialDisputes();
  let settlements = createInitialSettlements();
  let withdrawals = createInitialWithdrawals();
  let userAgreement = createInitialUserAgreement();
  let audits = createInitialAudits();
  let nextSequence = 5;

  const mockAdminProfile: AdminAccountItem = {
    createdAt: BASE_TIMESTAMP - 30 * DAY_MS,
    displayName: "超级管理员",
    id: "admin_mock_01" as AdminAccountItem["id"],
    lastSignInAt: BASE_TIMESTAMP - HOUR_MS,
    role: "SUPER_ADMIN",
    status: "ACTIVE",
    username: "admin",
  };

  const client = createMockConvexClient({
    strict: false,
  });

  const appendAudit = (
    action: AuditLogItem["action"],
    resourceType: string,
    resourceId: string,
    detail: string,
  ) => {
    const entry: AuditLogItem = {
      _creationTime: Date.now(),
      _id: `audit_mock_${String(nextSequence)}` as AuditLogItem["_id"],
      action,
      actor: mockAdminProfile.username,
      detail,
      resourceId,
      resourceType,
    };
    nextSequence += 1;
    audits = [entry, ...audits];
  };

  client.setQuery(api.health.check, { status: "ok" });
  client.setQuery(api.adminAuth.public.bootstrapStatus, { needsSetup: false });
  client.setQuery(api.adminAuth.admin.me, mockAdminProfile);
  client.setQuery(api.adminAuth.admin.listAccounts, [mockAdminProfile]);
  client.setMutation(api.auth.changePassword, () => ({
    success: true as const,
  }));

  client.setQueryResolver(api.overview.admin.get, () => {
    const leadStats = computeStats(leads);
    const frozenStatuses = new Set([
      "ELIGIBLE",
      "NOT_READY",
      "ON_HOLD",
      "PROCESSING",
    ]);
    const activeOrderStatuses = new Set([
      "DISPUTED",
      "IN_SERVICE",
      "PAID",
      "PENDING_CONFIRM",
      "UNPAID",
    ]);
    const grossOrderStatuses = new Set([
      "COMPLETED",
      "DISPUTED",
      "IN_SERVICE",
      "PAID",
      "PENDING_CONFIRM",
      "SETTLED",
    ]);

    return {
      activeOrders: orders.filter((order) =>
        activeOrderStatuses.has(order.status),
      ).length,
      completedOrders: orders.filter(
        (order) => order.status === "COMPLETED" || order.status === "SETTLED",
      ).length,
      disabledUsers: users.filter((user) => user.accountStatus === "DISABLED")
        .length,
      eligibleSettlements: settlements.filter(
        (item) => item.status === "ELIGIBLE",
      ).length,
      frozenSettlementFen: settlements
        .filter((item) => frozenStatuses.has(item.status))
        .reduce((sum, item) => sum + item.ownerPayFen, 0),
      grossPaidFen: orders
        .filter((order) => grossOrderStatuses.has(order.status))
        .reduce((sum, order) => sum + order.amountFen, 0),
      leads: leadStats,
      openDisputes: disputes.filter(
        (item) => item.status === "OPEN" || item.status === "UNDER_REVIEW",
      ).length,
      pendingCommunity: posts.filter(
        (post) => post.moderationStatus === "PENDING",
      ).length,
      pendingIdentities: identityVerifications.filter(
        (item) => item.status === "PENDING",
      ).length,
      pendingRefunds: refunds.filter((item) => item.status === "REQUESTED")
        .length,
      pendingVerifications: studentVerifications.filter(
        (item) => item.status === "PENDING",
      ).length,
      pendingWithdrawalFen: withdrawals
        .filter((item) => item.status === "PENDING")
        .reduce((sum, item) => sum + item.amountFen, 0),
      pendingWithdrawals: withdrawals.filter(
        (item) => item.status === "PENDING",
      ).length,
      platformRevenueFen: orders
        .filter(
          (order) => order.status === "COMPLETED" || order.status === "SETTLED",
        )
        .reduce((sum, order) => sum + order.feeFen, 0),
      todayOrders: 1,
      users: users.length,
      verifiedStudents: users.filter(
        (user) => user.studentVerified && user.studentStatus === "VERIFIED",
      ).length,
    };
  });

  client.setQueryResolver(api.dispatch.admin.compare, () =>
    createMockDispatchComparison(),
  );

  client.setQueryResolver(api.leads.admin.stats, () => computeStats(leads));

  client.setQueryResolver(api.leads.admin.get, ({ id }) => {
    return leads.find((lead) => lead._id === id) ?? null;
  });

  client.setQueryResolver(api.leads.admin.list, (args) => {
    const needle = (args.search ?? "").trim().toLowerCase();

    const page = leads.filter((lead) => {
      if (args.status !== undefined && lead.status !== args.status) {
        return false;
      }

      if (args.role !== undefined && lead.role !== args.role) {
        return false;
      }

      if (needle.length > 0) {
        return [
          lead.name,
          lead.phone,
          lead.community,
          lead.note,
          lead.adminNote,
          lead.source,
        ].some((field) => field.toLowerCase().includes(needle));
      }

      return true;
    });

    return {
      continueCursor: "",
      isDone: true,
      page,
    };
  });

  client.setMutation(api.leads.public.create, (args) => {
    const phone = normalizePhone(args.phone);

    if (!CHINA_MOBILE_REGEX.test(phone)) {
      throw new ConvexError({
        code: "VALIDATION_ERROR",
        message: "请填写有效的中国大陆手机号",
      });
    }

    const now = Date.now();
    const id = `lead_mock_${String(nextSequence).padStart(3, "0")}` as LeadId;
    nextSequence += 1;

    const created: LeadDocument = {
      _creationTime: now,
      _id: id,
      adminNote: "",
      community: (args.community ?? "").trim(),
      contactedAt: null,
      name: args.name.trim(),
      note: (args.note ?? "").trim(),
      phone,
      role: args.role,
      source: (args.source ?? "").trim() || "website",
      status: "NEW",
      updatedAt: now,
    };

    leads = [created, ...leads];
    client.invalidateQueries();

    return {
      id,
      message: "已收到申请，运营将尽快与您联系",
      status: "NEW" as const,
    };
  });

  client.setMutation(api.leads.admin.update, (args) => {
    const existing = leads.find((lead) => lead._id === args.id);

    if (!existing) {
      throw new ConvexError({
        code: "NOT_FOUND",
        message: "线索不存在或已被删除",
      });
    }

    const now = Date.now();
    const nextStatus = args.status ?? existing.status;
    const updated: LeadDocument = {
      ...existing,
      adminNote:
        args.adminNote !== undefined
          ? args.adminNote.trim()
          : existing.adminNote,
      contactedAt:
        nextStatus === "CONTACTED" && existing.contactedAt === null
          ? now
          : existing.contactedAt,
      status: nextStatus,
      updatedAt: now,
    };

    leads = leads.map((lead) => (lead._id === args.id ? updated : lead));
    appendAudit("LEAD_UPDATED", "lead", args.id, `更新状态为 ${nextStatus}`);
    client.invalidateQueries();

    return updated;
  });

  client.setMutation(api.leads.admin.remove, (args) => {
    leads = leads.filter((lead) => lead._id !== args.id);
    appendAudit("LEAD_REMOVED", "lead", args.id, "删除线索");
    client.invalidateQueries();

    return {
      deleted: true as const,
      id: args.id,
    };
  });

  client.setQueryResolver(api.users.admin.list, (args) => {
    const needle = (args.search ?? "").trim().toLowerCase();
    const page = users.filter((user) => {
      if (args.status !== undefined && user.accountStatus !== args.status) {
        return false;
      }

      if (needle.length > 0) {
        return [user.name, user._id, user.phoneMask, user.school].some(
          (field) => field.toLowerCase().includes(needle),
        );
      }

      return true;
    });

    return { continueCursor: "", isDone: true, page };
  });

  client.setQueryResolver(api.users.admin.get, ({ id }) => {
    return users.find((user) => user._id === id) ?? null;
  });

  client.setMutation(api.users.admin.updateStatus, (args) => {
    const existing = users.find((user) => user._id === args.id);

    if (!existing) {
      throw new ConvexError({ code: "NOT_FOUND", message: "用户不存在" });
    }

    const now = Date.now();
    const updated: UserItem = {
      ...existing,
      accountStatus: args.status,
      disabledAt: args.status === "DISABLED" ? now : null,
      disabledReason:
        args.status === "DISABLED" ? (args.reason ?? "").trim() : "",
      updatedAt: now,
    };

    users = users.map((user) => (user._id === args.id ? updated : user));
    appendAudit(
      args.status === "DISABLED" ? "USER_DISABLED" : "USER_ENABLED",
      "user",
      args.id,
      updated.disabledReason,
    );
    client.invalidateQueries();

    return updated;
  });

  client.setMutation(api.users.admin.updateEarlyBird, (args) => {
    const existing = users.find((user) => user._id === args.id);

    if (!existing) {
      throw new ConvexError({ code: "NOT_FOUND", message: "用户不存在" });
    }

    const updated: UserItem = {
      ...existing,
      earlyBird: args.enabled,
      earlyBirdQuota: args.quota && args.quota > 0 ? args.quota : 10,
      updatedAt: Date.now(),
    };

    users = users.map((user) => (user._id === args.id ? updated : user));
    appendAudit(
      "SITTER_EARLY_BIRD_UPDATED",
      "user",
      args.id,
      "调整早鸟 0 佣金资格",
    );
    client.invalidateQueries();

    return updated;
  });

  client.setMutation(api.users.admin.updateRole, (args) => {
    const existing = users.find((user) => user._id === args.id);

    if (!existing) {
      throw new ConvexError({ code: "NOT_FOUND", message: "用户不存在" });
    }

    if (args.primaryRole === "SITTER" && !args.isSitter) {
      throw new ConvexError({
        code: "VALIDATION_ERROR",
        message: "需先开通宠护师身份，才能将默认端设为宠护师端",
      });
    }

    const now = Date.now();
    const updated: UserItem = {
      ...existing,
      isSitter: args.isSitter,
      primaryRole: args.primaryRole,
      ...(args.isSitter
        ? { sitterRegisteredAt: existing.sitterRegisteredAt ?? now }
        : {}),
      updatedAt: now,
    };

    users = users.map((user) => (user._id === args.id ? updated : user));
    appendAudit(
      "USER_ROLE_UPDATED",
      "user",
      args.id,
      `默认端：${args.primaryRole === "SITTER" ? "宠护师端" : "宠主端"}`,
    );
    client.invalidateQueries();

    return updated;
  });

  client.setQueryResolver(
    api.verifications.admin.listStudentVerifications,
    (args) => ({
      continueCursor: "",
      isDone: true,
      page: studentVerifications.filter(
        (item) => args.status === undefined || item.status === args.status,
      ),
    }),
  );

  client.setMutation(api.verifications.admin.revealStudentPii, (args) => {
    appendAudit(
      "STUDENT_PII_VIEWED",
      "student_verification",
      args.id,
      "管理员查看学籍认证敏感信息",
    );
    client.invalidateQueries();

    return {
      chsiCode: "AB12CD34EF56",
      id: args.id,
      realName: "陈小雅",
      studentNo: "2024010899",
    };
  });

  client.setMutation(
    api.verifications.admin.approveStudentVerification,
    (args) => {
      const existing = studentVerifications.find(
        (item) => item._id === args.id,
      );

      if (!existing) {
        throw new ConvexError({ code: "NOT_FOUND", message: "学籍申请不存在" });
      }

      const now = Date.now();
      const updated: StudentVerificationItem = {
        ...existing,
        reviewedAt: now,
        reviewedBy: mockAdminProfile.username,
        reviewNote: "",
        status: "VERIFIED",
        updatedAt: now,
        validUntil: now + 365 * DAY_MS,
      };

      studentVerifications = studentVerifications.map((item) =>
        item._id === args.id ? updated : item,
      );
      appendAudit(
        "STUDENT_VERIFICATION_APPROVED",
        "student_verification",
        args.id,
        args.validUntilDate
          ? `有效期至 ${args.validUntilDate}`
          : "默认一年有效期",
      );
      client.invalidateQueries();

      return updated;
    },
  );

  client.setMutation(
    api.verifications.admin.rejectStudentVerification,
    (args) => {
      const existing = studentVerifications.find(
        (item) => item._id === args.id,
      );

      if (!existing) {
        throw new ConvexError({ code: "NOT_FOUND", message: "学籍申请不存在" });
      }

      const now = Date.now();
      const updated: StudentVerificationItem = {
        ...existing,
        reviewedAt: now,
        reviewedBy: mockAdminProfile.username,
        reviewNote: args.reason.trim(),
        status: "REJECTED",
        updatedAt: now,
      };

      studentVerifications = studentVerifications.map((item) =>
        item._id === args.id ? updated : item,
      );
      appendAudit(
        "STUDENT_VERIFICATION_REJECTED",
        "student_verification",
        args.id,
        args.reason.trim(),
      );
      client.invalidateQueries();

      return updated;
    },
  );

  client.setQueryResolver(
    api.verifications.admin.listIdentityVerifications,
    (args) => ({
      continueCursor: "",
      isDone: true,
      page: identityVerifications.filter(
        (item) => args.status === undefined || item.status === args.status,
      ),
    }),
  );

  client.setMutation(api.verifications.admin.revealIdentityPii, (args) => {
    appendAudit(
      "IDENTITY_PII_VIEWED",
      "identity_verification",
      args.id,
      "管理员查看实名核验敏感证件号",
    );
    client.invalidateQueries();

    return {
      id: args.id,
      idNumber: "11010519491231002X",
      realName: "林晓芸",
    };
  });

  client.setMutation(
    api.verifications.admin.approveIdentityVerification,
    (args) => {
      const existing = identityVerifications.find(
        (item) => item._id === args.id,
      );

      if (!existing) {
        throw new ConvexError({ code: "NOT_FOUND", message: "实名申请不存在" });
      }

      const now = Date.now();
      const updated: IdentityVerificationItem = {
        ...existing,
        reviewedAt: now,
        reviewedBy: mockAdminProfile.username,
        reviewNote: "",
        status: "VERIFIED",
        updatedAt: now,
        verifiedAt: now,
      };

      identityVerifications = identityVerifications.map((item) =>
        item._id === args.id ? updated : item,
      );
      appendAudit(
        "IDENTITY_VERIFICATION_APPROVED",
        "identity_verification",
        args.id,
        "人工核验通过",
      );
      client.invalidateQueries();

      return updated;
    },
  );

  client.setMutation(
    api.verifications.admin.rejectIdentityVerification,
    (args) => {
      const existing = identityVerifications.find(
        (item) => item._id === args.id,
      );

      if (!existing) {
        throw new ConvexError({ code: "NOT_FOUND", message: "实名申请不存在" });
      }

      const now = Date.now();
      const updated: IdentityVerificationItem = {
        ...existing,
        reviewedAt: now,
        reviewedBy: mockAdminProfile.username,
        reviewNote: args.reason.trim(),
        status: "REJECTED",
        updatedAt: now,
      };

      identityVerifications = identityVerifications.map((item) =>
        item._id === args.id ? updated : item,
      );
      appendAudit(
        "IDENTITY_VERIFICATION_REJECTED",
        "identity_verification",
        args.id,
        args.reason.trim(),
      );
      client.invalidateQueries();

      return updated;
    },
  );

  const buildOrderDetail = (order: OrderItem): OrderDetail => {
    const matchedRefund = refunds.find((item) => item.orderId === order._id);
    const matchedDispute = disputes.find((item) => item.orderId === order._id);
    const matchedSettlement = settlements.find(
      (item) => item.orderId === order._id,
    );

    return {
      ...order,
      addressMasked: `${order.community} · 门牌成交后可见`,
      dispute: matchedDispute
        ? {
            category: matchedDispute.category,
            createdAt: new Date(matchedDispute._creationTime).toISOString(),
            description: matchedDispute.description,
            evidencePhotos: matchedDispute.resolvedEvidenceUrls,
            id: matchedDispute._id,
            openedBy: matchedDispute.openedBy,
            openedRole: matchedDispute.openedRole,
            orderId: matchedDispute.orderId,
            status: matchedDispute.status,
            taskId: matchedDispute.taskId,
          }
        : null,
      messages: [
        {
          content: "钥匙已放在门口密码盒，麻烦进门后拍一下猫粮盆。",
          createdAt: BASE_TIMESTAMP - 2 * HOUR_MS,
          id: `msg_${order._id}` as OrderDetail["messages"][number]["id"],
          imageUrl: "",
          senderId: order.ownerId,
          senderName: order.ownerName,
          senderRole: "OWNER",
        },
      ],
      note: "请换干净饮水并清理猫砂盆。",
      refund: matchedRefund
        ? {
            amountFen: matchedRefund.amountFen,
            createdAt: new Date(matchedRefund._creationTime).toISOString(),
            id: matchedRefund._id,
            orderId: matchedRefund.orderId,
            outRefundNo: matchedRefund.outRefundNo,
            paymentId: matchedRefund.paymentId,
            reason: matchedRefund.reason,
            status: matchedRefund.status,
            totalFen: matchedRefund.totalFen,
          }
        : null,
      settlement: matchedSettlement
        ? {
            channel: matchedSettlement.channel,
            channelOrderId: matchedSettlement.channelOrderId,
            holdReason: matchedSettlement.holdReason,
            id: matchedSettlement._id,
            status: matchedSettlement.status,
          }
        : null,
      visitDays: 1,
      visits: [
        {
          arriveDistanceM: 38,
          arrivePhotoUrl: "",
          checkInAt: order.paidAt,
          checklistDone: ["喂食", "换水"],
          completedAt: order.completedAt,
          dayIndex: 1,
          durationSeconds: 1320,
          id: `visit_${order._id}` as OrderDetail["visits"][number]["id"],
          leaveDistanceM: 42,
          leavePhotoUrl: "",
          photoUrls: [],
          status: order.completedAt ? "COMPLETED" : "PENDING",
          timeWindow: order.timeWindow,
          visitDate: order.serviceDate,
        },
      ],
    };
  };

  client.setQueryResolver(api.orders.admin.listOrders, (args) => {
    const needle = (args.search ?? "").trim().toLowerCase();

    return {
      continueCursor: "",
      isDone: true,
      page: orders.filter((order) => {
        if (args.status !== undefined && order.status !== args.status) {
          return false;
        }

        if (needle.length > 0) {
          return [
            order._id,
            order.taskId,
            order.community,
            order.ownerName,
            order.studentName,
            order.petName,
          ].some((field) => field.toLowerCase().includes(needle));
        }

        return true;
      }),
    };
  });

  client.setQueryResolver(api.orders.admin.getOrder, ({ id }) => {
    const order = orders.find((item) => item._id === id);

    return order ? buildOrderDetail(order) : null;
  });

  client.setMutation(api.orders.admin.cancelOrder, (args) => {
    const existing = orders.find((item) => item._id === args.id);

    if (!existing) {
      throw new ConvexError({ code: "NOT_FOUND", message: "订单不存在" });
    }

    const nextStatus = existing.status === "UNPAID" ? "CANCELLED" : "REFUNDING";
    const updated: OrderItem = {
      ...existing,
      status: nextStatus,
      taskStatus: nextStatus,
    };

    orders = orders.map((item) => (item._id === args.id ? updated : item));
    appendAudit(
      "ORDER_CANCELLED_BY_ADMIN",
      "order",
      args.id,
      `运营取消订单：${args.reason.trim()}`,
    );
    client.invalidateQueries();

    return buildOrderDetail(updated);
  });

  client.setQueryResolver(api.orders.admin.listRefunds, (args) => ({
    continueCursor: "",
    isDone: true,
    page: refunds.filter(
      (refund) => args.status === undefined || refund.status === args.status,
    ),
  }));

  client.setAction(api.orders.admin.approveRefund, (args) => {
    const existing = refunds.find((item) => item._id === args.id);

    if (!existing) {
      throw new ConvexError({ code: "NOT_FOUND", message: "退款记录不存在" });
    }

    const now = Date.now();
    const updated: RefundItem = {
      ...existing,
      reviewedBy: mockAdminProfile.username,
      status: args.completeImmediately === false ? "PROCESSING" : "SUCCESS",
      succeededAt: args.completeImmediately === false ? null : now,
      updatedAt: now,
    };

    refunds = refunds.map((item) => (item._id === args.id ? updated : item));
    appendAudit("REFUND_APPROVED", "refund", args.id, "审核通过退款");
    client.invalidateQueries();

    return updated;
  });

  client.setMutation(api.orders.admin.completeRefund, (args) => {
    const existing = refunds.find((item) => item._id === args.id);

    if (!existing) {
      throw new ConvexError({ code: "NOT_FOUND", message: "退款记录不存在" });
    }

    const now = Date.now();
    const updated: RefundItem = {
      ...existing,
      status: "SUCCESS",
      succeededAt: now,
      updatedAt: now,
    };

    refunds = refunds.map((item) => (item._id === args.id ? updated : item));
    appendAudit("REFUND_COMPLETED", "refund", args.id, "人工完成退款");
    client.invalidateQueries();

    return updated;
  });

  client.setMutation(api.orders.admin.failRefund, (args) => {
    const existing = refunds.find((item) => item._id === args.id);

    if (!existing) {
      throw new ConvexError({ code: "NOT_FOUND", message: "退款记录不存在" });
    }

    const updated: RefundItem = {
      ...existing,
      lastError: args.errorMessage.trim(),
      status: "FAILED",
      updatedAt: Date.now(),
    };

    refunds = refunds.map((item) => (item._id === args.id ? updated : item));
    appendAudit("REFUND_FAILED", "refund", args.id, args.errorMessage.trim());
    client.invalidateQueries();

    return updated;
  });

  client.setMutation(api.orders.admin.rejectRefund, (args) => {
    const existing = refunds.find((item) => item._id === args.id);

    if (!existing) {
      throw new ConvexError({ code: "NOT_FOUND", message: "退款记录不存在" });
    }

    const updated: RefundItem = {
      ...existing,
      lastError: (args.reason ?? "").trim(),
      reviewedBy: mockAdminProfile.username,
      status: "REJECTED",
      updatedAt: Date.now(),
    };

    refunds = refunds.map((item) => (item._id === args.id ? updated : item));
    appendAudit("REFUND_REJECTED", "refund", args.id, updated.lastError);
    client.invalidateQueries();

    return updated;
  });

  client.setQueryResolver(api.community.admin.listPosts, (args) => ({
    continueCursor: "",
    isDone: true,
    page: posts.filter(
      (post) =>
        args.status === undefined || post.moderationStatus === args.status,
    ),
  }));

  client.setMutation(api.community.admin.approvePost, (args) => {
    const existing = posts.find((item) => item._id === args.id);

    if (!existing) {
      throw new ConvexError({ code: "NOT_FOUND", message: "动态不存在" });
    }

    const now = Date.now();
    const updated: CommunityPostItem = {
      ...existing,
      moderationStatus: "APPROVED",
      reviewedAt: now,
      reviewedBy: mockAdminProfile.username,
      reviewNote: "",
    };

    posts = posts.map((item) => (item._id === args.id ? updated : item));
    appendAudit("COMMUNITY_POST_APPROVED", "community_post", args.id, "");
    client.invalidateQueries();

    return updated;
  });

  client.setMutation(api.community.admin.rejectPost, (args) => {
    const existing = posts.find((item) => item._id === args.id);

    if (!existing) {
      throw new ConvexError({ code: "NOT_FOUND", message: "动态不存在" });
    }

    const now = Date.now();
    const updated: CommunityPostItem = {
      ...existing,
      moderationStatus: "REJECTED",
      reviewedAt: now,
      reviewedBy: mockAdminProfile.username,
      reviewNote: args.reason.trim(),
    };

    posts = posts.map((item) => (item._id === args.id ? updated : item));
    appendAudit(
      "COMMUNITY_POST_REJECTED",
      "community_post",
      args.id,
      args.reason.trim(),
    );
    client.invalidateQueries();

    return updated;
  });

  client.setQueryResolver(api.marketplace.admin.listFeeRules, () => feeRules);

  client.setMutation(api.marketplace.admin.ensureDefaultFeeRules, () => {
    return feeRules;
  });

  client.setMutation(api.marketplace.admin.upsertFeeRule, (args) => {
    const now = Date.now();
    const existing = feeRules.find(
      (rule) => rule.serviceCategory === args.serviceCategory,
    );
    const updated: FeeRuleItem = {
      _creationTime: existing?._creationTime ?? now,
      _id:
        existing?._id ??
        (`fee_mock_${args.serviceCategory}` as FeeRuleItem["_id"]),
      active: args.active ?? true,
      earlyBirdQuota: args.earlyBirdQuota,
      ownerFeeBps: args.ownerFeeBps,
      ownerFeeCapFen: args.ownerFeeCapFen,
      ownerFeeMinFen: args.ownerFeeMinFen,
      repeatTier2MinOrders: args.repeatTier2MinOrders,
      repeatTier2OwnerFeeBps: args.repeatTier2OwnerFeeBps,
      repeatTier2SitterFeeBps: args.repeatTier2SitterFeeBps,
      repeatTier3MinOrders: args.repeatTier3MinOrders,
      repeatTier3OwnerFeeBps: args.repeatTier3OwnerFeeBps,
      repeatTier3OwnerFeeCapFen: args.repeatTier3OwnerFeeCapFen,
      repeatTier3SitterFeeBps: args.repeatTier3SitterFeeBps,
      serviceCategory: args.serviceCategory,
      sitterFeeBps: args.sitterFeeBps,
      updatedAt: now,
    };

    feeRules = feeRules.map((rule) =>
      rule.serviceCategory === args.serviceCategory ? updated : rule,
    );
    appendAudit(
      "FEE_RULE_UPDATED",
      "fee_rule",
      args.serviceCategory,
      "更新双边服务费率配置",
    );
    client.invalidateQueries();

    return updated;
  });

  client.setQueryResolver(api.marketplace.admin.listDisputes, (args) => ({
    continueCursor: "",
    isDone: true,
    page: disputes.filter(
      (item) => args.status === undefined || item.status === args.status,
    ),
  }));

  client.setMutation(api.marketplace.admin.resolveDispute, (args) => {
    const existing = disputes.find((item) => item._id === args.id);

    if (!existing) {
      throw new ConvexError({ code: "NOT_FOUND", message: "争议记录不存在" });
    }

    const now = Date.now();
    const updated: DisputeItem = {
      ...existing,
      resolution: args.resolution.trim(),
      resolvedAt: now,
      resolvedBy: mockAdminProfile.username,
      status:
        args.action === "RELEASE" ? "RESOLVED_RELEASE" : "RESOLVED_REFUND",
    };

    disputes = disputes.map((item) => (item._id === args.id ? updated : item));
    appendAudit(
      "DISPUTE_RESOLVED",
      "dispute",
      args.id,
      `${args.action}: ${args.resolution.trim()}`,
    );
    client.invalidateQueries();

    return updated;
  });

  client.setQueryResolver(api.marketplace.admin.listSettlements, (args) => ({
    continueCursor: "",
    isDone: true,
    page: settlements.filter(
      (item) => args.status === undefined || item.status === args.status,
    ),
  }));

  client.setMutation(api.marketplace.admin.settleRecord, (args) => {
    const existing = settlements.find((item) => item._id === args.id);

    if (!existing) {
      throw new ConvexError({ code: "NOT_FOUND", message: "结算记录不存在" });
    }

    const now = Date.now();
    const updated: SettlementItem = {
      ...existing,
      channel: "MANUAL_LEDGER",
      channelOrderId: args.channelOrderId?.trim() || `manual_${args.id}`,
      settledAt: now,
      status: "SETTLED",
      updatedAt: now,
    };

    settlements = settlements.map((item) =>
      item._id === args.id ? updated : item,
    );
    appendAudit(
      "SETTLEMENT_COMPLETED",
      "settlement",
      args.id,
      (args.note ?? "").trim(),
    );
    client.invalidateQueries();

    return updated;
  });

  client.setQueryResolver(api.marketplace.admin.listWithdrawals, (args) => ({
    continueCursor: "",
    isDone: true,
    page: withdrawals.filter(
      (item) => args.status === undefined || item.status === args.status,
    ),
  }));

  client.setAction(api.marketplace.admin.approveWithdrawal, (args) => {
    const existing = withdrawals.find((item) => item._id === args.id);

    if (!existing) {
      throw new ConvexError({ code: "NOT_FOUND", message: "提现申请不存在" });
    }

    const now = Date.now();
    const outBillNo = `WD${String(now).slice(-10)}`;
    const billNo = `133000000000${String(now).slice(-6)}`;
    const updated: WithdrawalItem = {
      ...existing,
      channelOrderId: billNo,
      note: args.note?.trim() || existing.note,
      outBillNo,
      packageInfo: "mock_package_info_token",
      processedAt: null,
      reviewedBy: mockAdminProfile.username,
      status: "WAIT_USER_CONFIRM",
      transferFailReason: "",
      transferState: "WAIT_USER_CONFIRM",
      updatedAt: now,
      wechatTransferBillNo: billNo,
    };

    withdrawals = withdrawals.map((item) =>
      item._id === args.id ? updated : item,
    );
    appendAudit("WITHDRAWAL_APPROVE", "withdrawal", args.id, updated.note);
    client.invalidateQueries();

    return updated;
  });

  client.setMutation(api.marketplace.admin.rejectWithdrawal, (args) => {
    const existing = withdrawals.find((item) => item._id === args.id);

    if (!existing) {
      throw new ConvexError({ code: "NOT_FOUND", message: "提现申请不存在" });
    }

    const now = Date.now();
    const updated: WithdrawalItem = {
      ...existing,
      note: args.note?.trim() || "审核未通过，金额已退回可提现余额",
      processedAt: now,
      reviewedBy: mockAdminProfile.username,
      status: "REJECTED",
      updatedAt: now,
    };

    withdrawals = withdrawals.map((item) =>
      item._id === args.id ? updated : item,
    );
    appendAudit("WITHDRAWAL_REJECT", "withdrawal", args.id, updated.note);
    client.invalidateQueries();

    return updated;
  });

  client.setAction(api.marketplace.admin.cancelWithdrawal, (args) => {
    const existing = withdrawals.find((item) => item._id === args.id);

    if (!existing) {
      throw new ConvexError({ code: "NOT_FOUND", message: "提现申请不存在" });
    }

    const now = Date.now();
    const reason = args.reason?.trim() || "运营手动撤销微信商家转账";
    const updated: WithdrawalItem = {
      ...existing,
      note: reason,
      packageInfo: "",
      processedAt: now,
      status: "CANCELLED",
      transferFailReason: reason,
      transferState: "CANCELLED",
      updatedAt: now,
    };

    withdrawals = withdrawals.map((item) =>
      item._id === args.id ? updated : item,
    );
    appendAudit("WITHDRAWAL_CANCEL", "withdrawal", args.id, reason);
    client.invalidateQueries();

    return updated;
  });

  client.setAction(api.marketplace.admin.syncWithdrawal, (args) => {
    const existing = withdrawals.find((item) => item._id === args.id);

    if (!existing) {
      throw new ConvexError({ code: "NOT_FOUND", message: "提现申请不存在" });
    }

    const now = Date.now();
    const updated: WithdrawalItem = {
      ...existing,
      packageInfo: "",
      processedAt: now,
      status: "PAID",
      transferState: "SUCCESS",
      updatedAt: now,
    };

    withdrawals = withdrawals.map((item) =>
      item._id === args.id ? updated : item,
    );
    client.invalidateQueries();

    return updated;
  });

  client.setQueryResolver(
    api.legal.admin.getUserAgreement,
    () => userAgreement,
  );

  client.setMutation(api.legal.admin.saveUserAgreement, (args) => {
    const now = Date.now();
    const updated: UserAgreementItem = {
      content: args.content.trim(),
      contentHash: `custom_${String(now).padStart(16, "0")}_hash_0123456789abcdef`,
      docKey: "USER_AGREEMENT",
      effectiveDate: args.effectiveDate.trim(),
      isCustomized: true,
      operatorName: args.operatorName.trim(),
      serviceContact: args.serviceContact.trim(),
      summary: args.summary.trim(),
      title: args.title.trim(),
      updatedAt: now,
      updatedBy: mockAdminProfile.username,
      version: args.version.trim(),
    };

    userAgreement = updated;
    appendAudit(
      "LEGAL_DOCUMENT_UPDATED",
      "legalDocument",
      "USER_AGREEMENT",
      `更新用户协议（版本 ${updated.version}，生效日期 ${updated.effectiveDate}）`,
    );
    client.invalidateQueries();

    return updated;
  });

  client.setMutation(api.legal.admin.resetUserAgreement, () => {
    userAgreement = createInitialUserAgreement();
    appendAudit(
      "LEGAL_DOCUMENT_UPDATED",
      "legalDocument",
      "USER_AGREEMENT",
      "恢复用户协议为系统默认模板",
    );
    client.invalidateQueries();

    return userAgreement;
  });

  client.setQueryResolver(api.audits.admin.list, (args) => {
    const needle = (args.search ?? "").trim().toLowerCase();
    const page = audits.filter((item) => {
      if (args.action !== undefined && item.action !== args.action) {
        return false;
      }

      if (
        args.resourceType !== undefined &&
        item.resourceType !== args.resourceType
      ) {
        return false;
      }

      if (needle.length > 0) {
        return [
          item.actor,
          item.action,
          item.resourceType,
          item.resourceId,
          item.detail,
        ].some((field) => field.toLowerCase().includes(needle));
      }

      return true;
    });

    return { continueCursor: "", isDone: true, page };
  });

  return client;
};
