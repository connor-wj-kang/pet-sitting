import { v } from "convex/values";

export const adminAccountRoleValidator = v.union(
  v.literal("OPERATOR"),
  v.literal("SUPER_ADMIN"),
);

export const adminAccountStatusValidator = v.union(
  v.literal("ACTIVE"),
  v.literal("DISABLED"),
);

export const userAccountStatusValidator = v.union(
  v.literal("ACTIVE"),
  v.literal("DISABLED"),
);

export const studentStatusValidator = v.union(
  v.literal("EXPIRED"),
  v.literal("PENDING"),
  v.literal("REJECTED"),
  v.literal("UNVERIFIED"),
  v.literal("VERIFIED"),
);

export const studentVerificationStatusValidator = v.union(
  v.literal("EXPIRED"),
  v.literal("PENDING"),
  v.literal("REJECTED"),
  v.literal("VERIFIED"),
);

export const identityVerificationStatusValidator = v.union(
  v.literal("PENDING"),
  v.literal("REJECTED"),
  v.literal("VERIFIED"),
);

export const identityProviderValidator = v.union(
  v.literal("MANUAL_REVIEW"),
  v.literal("TENCENT_FACEID"),
);

export const serviceCategoryValidator = v.union(
  v.literal("FEEDING"),
  v.literal("WALKING"),
);

export const taskModeValidator = v.union(
  v.literal("bid"),
  v.literal("direct"),
  v.literal("fixed"),
);

export const taskStatusValidator = v.union(
  v.literal("BIDDING"),
  v.literal("BOOKED"),
  v.literal("CANCELLED"),
  v.literal("COMPLETED"),
  v.literal("DISPUTED"),
  v.literal("EXPIRED"),
  v.literal("IN_SERVICE"),
  v.literal("PENDING_CONFIRM"),
  v.literal("PENDING_PAYMENT"),
  v.literal("REFUNDING"),
  v.literal("SETTLED"),
);

export const orderStatusValidator = v.union(
  v.literal("CANCELLED"),
  v.literal("COMPLETED"),
  v.literal("DISPUTED"),
  v.literal("IN_SERVICE"),
  v.literal("PAID"),
  v.literal("PENDING_CONFIRM"),
  v.literal("REFUNDED"),
  v.literal("REFUNDING"),
  v.literal("SETTLED"),
  v.literal("UNPAID"),
);

export const paymentStatusValidator = v.union(
  v.literal("CLOSED"),
  v.literal("FAILED"),
  v.literal("PAID"),
  v.literal("PAID_LATE"),
  v.literal("PREPARED"),
  v.literal("PREPARING"),
);

export const refundStatusValidator = v.union(
  v.literal("FAILED"),
  v.literal("PROCESSING"),
  v.literal("REJECTED"),
  v.literal("REQUESTED"),
  v.literal("SUCCESS"),
);

export const communityModerationStatusValidator = v.union(
  v.literal("APPROVED"),
  v.literal("MACHINE_REVIEWING"),
  v.literal("PENDING"),
  v.literal("REJECTED"),
);

export const communityRiskLevelValidator = v.union(
  v.literal("HIGH"),
  v.literal("LOW"),
  v.literal("MEDIUM"),
);

export const communityVisibilityValidator = v.union(
  v.literal("PRIVATE"),
  v.literal("PUBLIC"),
);

export const disputeOpenedRoleValidator = v.union(
  v.literal("OWNER"),
  v.literal("SITTER"),
);

export const disputeStatusValidator = v.union(
  v.literal("CLOSED"),
  v.literal("OPEN"),
  v.literal("RESOLVED_REFUND"),
  v.literal("RESOLVED_RELEASE"),
  v.literal("UNDER_REVIEW"),
);

export const settlementStatusValidator = v.union(
  v.literal("CANCELLED"),
  v.literal("ELIGIBLE"),
  v.literal("FAILED"),
  v.literal("NOT_READY"),
  v.literal("ON_HOLD"),
  v.literal("PROCESSING"),
  v.literal("SETTLED"),
);

export const withdrawalChannelValidator = v.literal("WECHAT_CHANGE");

export const withdrawalStatusValidator = v.union(
  v.literal("PAID"),
  v.literal("PENDING"),
  v.literal("REJECTED"),
);

export const auditActionValidator = v.union(
  v.literal("ADMIN_ACCOUNT_STATUS_UPDATED"),
  v.literal("COMMUNITY_POST_APPROVED"),
  v.literal("COMMUNITY_POST_REJECTED"),
  v.literal("DISPUTE_RESOLVED"),
  v.literal("FEE_RULE_UPDATED"),
  v.literal("IDENTITY_PII_VIEWED"),
  v.literal("IDENTITY_VERIFICATION_APPROVED"),
  v.literal("IDENTITY_VERIFICATION_REJECTED"),
  v.literal("LEAD_REMOVED"),
  v.literal("LEAD_UPDATED"),
  v.literal("REFUND_APPROVED"),
  v.literal("REFUND_COMPLETED"),
  v.literal("REFUND_FAILED"),
  v.literal("REFUND_REJECTED"),
  v.literal("SETTLEMENT_COMPLETED"),
  v.literal("SITTER_EARLY_BIRD_UPDATED"),
  v.literal("STUDENT_VERIFICATION_APPROVED"),
  v.literal("STUDENT_VERIFICATION_REJECTED"),
  v.literal("USER_DISABLED"),
  v.literal("USER_ENABLED"),
  v.literal("WITHDRAWAL_APPROVE"),
  v.literal("WITHDRAWAL_REJECT"),
);
