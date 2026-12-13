import type { Infer } from "convex/values";

import { v } from "convex/values";

import type { Doc } from "../../_generated/dataModel";
import type { pricingBreakdownValidator } from "../../lib/validators";

import { createAppError } from "../../lib/errors";
import { charLength, normalizeTrimmed } from "../../lib/text";
import { orderStatusValidator } from "../../lib/validators";
import schema from "../../schema";
import {
  disputeOpenedRoleValidator,
  disputeStatusValidator,
  withdrawalChannelValidator,
  withdrawalStatusValidator,
} from "../schema";

export type DisputeResolutionAction = Infer<
  typeof disputeResolutionActionValidator
>;
export type DisputeStatus = Doc<"disputes">["status"];
export type FeeRuleFields = Omit<
  Doc<"feeRules">,
  "_creationTime" | "_id" | "updatedAt"
>;
export type FeeRuleInput = Omit<FeeRuleFields, "active"> & {
  active?: boolean;
};
export type PricingBreakdown = Infer<typeof pricingBreakdownValidator>;
export type ServiceCategory = Doc<"feeRules">["serviceCategory"];
export type SettlementAccountingFields = {
  baseAmountFen: number;
  ownerFeeFen: number;
  ownerPayFen: number;
  platformRevenueFen: number;
  sitterFeeFen: number;
  sitterPayoutFen: number;
};
export type SettlementStatus = Doc<"settlementRecords">["status"];
export type WithdrawalPolicyLimits = {
  coolingHours: number;
  coolingMs: number;
  maxDailyFen: number;
  minFen: number;
  weeklyLimit: number;
};
export type WithdrawalStatus = Doc<"withdrawalRequests">["status"];

export const ACTIVE_REFUND_STATUSES = new Set<Doc<"refunds">["status"]>([
  "PROCESSING",
  "REQUESTED",
  "SUCCESS",
]);
export const CANCELLABLE_SETTLEMENT_STATUSES = new Set<SettlementStatus>([
  "ELIGIBLE",
  "FAILED",
  "NOT_READY",
  "ON_HOLD",
]);
export const MAX_NOTE_CHARS = 200;

export const DEFAULT_FEE_RULES: Record<ServiceCategory, FeeRuleFields> = {
  FEEDING: {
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
  },
  WALKING: {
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
  },
};

export const feeRuleDocValidator = schema.doc("feeRules");

export const disputeResolutionActionValidator = v.union(
  v.literal("REFUND"),
  v.literal("RELEASE"),
);

export const adminDisputeItemValidator = v.object({
  _creationTime: v.number(),
  _id: v.id("disputes"),
  category: v.string(),
  description: v.string(),
  openedBy: v.id("users"),
  openedRole: disputeOpenedRoleValidator,
  openerName: v.string(),
  orderAmountFen: v.number(),
  orderId: v.id("orders"),
  orderStatus: v.union(orderStatusValidator, v.null()),
  resolution: v.string(),
  resolvedAt: v.union(v.number(), v.null()),
  resolvedBy: v.string(),
  resolvedEvidenceUrls: v.array(v.string()),
  status: disputeStatusValidator,
  taskId: v.id("tasks"),
});

export const adminSettlementItemValidator = schema
  .doc("settlementRecords")
  .extend({
    hasOpenDispute: v.boolean(),
    orderStatus: v.union(orderStatusValidator, v.null()),
    sitterName: v.string(),
  });

export const adminWithdrawalItemValidator = schema
  .doc("withdrawalRequests")
  .extend({
    settlementCount: v.number(),
    sitterName: v.string(),
  });

export const disputeViewValidator = v.object({
  category: v.string(),
  createdAt: v.string(),
  description: v.string(),
  evidencePhotos: v.array(v.string()),
  id: v.id("disputes"),
  openedBy: v.id("users"),
  openedRole: disputeOpenedRoleValidator,
  orderId: v.id("orders"),
  resolution: v.optional(v.string()),
  resolvedAt: v.optional(v.string()),
  resolvedBy: v.optional(v.string()),
  status: disputeStatusValidator,
  taskId: v.id("tasks"),
});

export const withdrawalPolicyViewValidator = v.object({
  arrivalText: v.string(),
  coolingHours: v.number(),
  maxDailyFen: v.number(),
  minAmountFen: v.number(),
  scheduleText: v.string(),
  weeklyFreeLimit: v.number(),
  weeklyUsed: v.number(),
});

export const withdrawalClaimParamsValidator = v.object({
  appId: v.string(),
  mchId: v.string(),
  packageInfo: v.string(),
});

export const withdrawalRecordViewValidator = v.object({
  amountFen: v.number(),
  channel: withdrawalChannelValidator,
  channelOrderId: v.optional(v.string()),
  claimParams: v.optional(withdrawalClaimParamsValidator),
  createdAt: v.string(),
  feeFen: v.number(),
  id: v.id("withdrawalRequests"),
  netAmountFen: v.number(),
  note: v.optional(v.string()),
  outBillNo: v.optional(v.string()),
  processedAt: v.optional(v.string()),
  settlementIds: v.array(v.id("settlementRecords")),
  sitterId: v.id("users"),
  status: withdrawalStatusValidator,
  transferFailReason: v.optional(v.string()),
  transferState: v.optional(v.string()),
});

export const withdrawalTransferAttemptValidator = v.object({
  amountFen: v.number(),
  openId: v.string(),
  outBillNo: v.string(),
  remark: v.string(),
  userName: v.optional(v.string()),
  withdrawalId: v.id("withdrawalRequests"),
});

export const inFlightWithdrawalTransferValidator = v.object({
  amountFen: v.number(),
  outBillNo: v.string(),
  status: withdrawalStatusValidator,
  withdrawalId: v.id("withdrawalRequests"),
});

export const sitterWithdrawalSyncRefValidator = v.object({
  outBillNo: v.string(),
  status: withdrawalStatusValidator,
  withdrawalId: v.id("withdrawalRequests"),
});

export const earningRecordViewValidator = v.object({
  amountFen: v.number(),
  completedAt: v.optional(v.string()),
  feeFen: v.number(),
  orderId: v.id("orders"),
  petName: v.string(),
  serviceDate: v.string(),
  status: orderStatusValidator,
  studentFen: v.number(),
  taskId: v.id("tasks"),
  timeWindow: v.string(),
});

export const studentEarningsViewValidator = v.object({
  availableFen: v.number(),
  completedOrders: v.number(),
  coolingFen: v.number(),
  pendingFen: v.number(),
  policy: withdrawalPolicyViewValidator,
  records: v.array(earningRecordViewValidator),
  studentId: v.id("users"),
  totalFen: v.number(),
  withdrawals: v.array(withdrawalRecordViewValidator),
  withdrawingFen: v.number(),
  withdrawnFen: v.number(),
});

export type AdminWithdrawalItem = Infer<typeof adminWithdrawalItemValidator>;
export type DisputeView = Infer<typeof disputeViewValidator>;
export type EarningRecordView = Infer<typeof earningRecordViewValidator>;
export type InFlightWithdrawalTransfer = Infer<
  typeof inFlightWithdrawalTransferValidator
>;
export type SitterWithdrawalSyncRef = Infer<
  typeof sitterWithdrawalSyncRefValidator
>;
export type StudentEarningsView = Infer<typeof studentEarningsViewValidator>;
export type WithdrawalClaimParams = Infer<
  typeof withdrawalClaimParamsValidator
>;
export type WithdrawalRecordView = Infer<typeof withdrawalRecordViewValidator>;
export type WithdrawalTransferAttempt = Infer<
  typeof withdrawalTransferAttemptValidator
>;

export const isIntegerInRange = (
  value: number,
  min: number,
  max: number,
): boolean => {
  return Number.isInteger(value) && value >= min && value <= max;
};

export const isNonNegativeInteger = (value: number): boolean => {
  return Number.isInteger(value) && value >= 0;
};

export const validateOptionalNote = (raw: string | undefined): string => {
  const trimmed = normalizeTrimmed(raw);

  if (charLength(trimmed) > MAX_NOTE_CHARS) {
    throw createAppError("VALIDATION_ERROR", "备注请控制在 200 字以内");
  }

  return trimmed;
};

export const assertSettlementAccountingInvariants = (
  record: SettlementAccountingFields,
): void => {
  const allValid =
    isNonNegativeInteger(record.baseAmountFen) &&
    isNonNegativeInteger(record.ownerFeeFen) &&
    isNonNegativeInteger(record.ownerPayFen) &&
    isNonNegativeInteger(record.platformRevenueFen) &&
    isNonNegativeInteger(record.sitterFeeFen) &&
    isNonNegativeInteger(record.sitterPayoutFen);

  if (
    !allValid ||
    record.ownerPayFen !== record.baseAmountFen + record.ownerFeeFen ||
    record.ownerPayFen !== record.sitterPayoutFen + record.platformRevenueFen ||
    record.platformRevenueFen !== record.ownerFeeFen + record.sitterFeeFen
  ) {
    throw createAppError("CONFLICT", "结算账务守恒校验失败");
  }
};
