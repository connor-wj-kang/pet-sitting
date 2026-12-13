import { v } from "convex/values";

export const serviceCategoryValidator = v.union(
  v.literal("FEEDING"),
  v.literal("WALKING"),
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

export const agreementRoleValidator = v.union(
  v.literal("OWNER"),
  v.literal("SITTER"),
);

export const pricingBreakdownValidator = v.object({
  baseAmountFen: v.number(),
  earlyBirdApplied: v.boolean(),
  ownerFeeBps: v.number(),
  ownerFeeCapFen: v.number(),
  ownerFeeFen: v.number(),
  ownerPayFen: v.number(),
  platformRevenueFen: v.number(),
  repeatOrderCount: v.number(),
  ruleId: v.string(),
  serviceCategory: serviceCategoryValidator,
  sitterFeeBps: v.number(),
  sitterFeeFen: v.number(),
  sitterPayoutFen: v.number(),
  tierLabel: v.string(),
});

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
  v.literal("LEGAL_DOCUMENT_UPDATED"),
  v.literal("ORDER_CANCELLED_BY_ADMIN"),
  v.literal("REFUND_APPROVED"),
  v.literal("REFUND_COMPLETED"),
  v.literal("REFUND_FAILED"),
  v.literal("REFUND_REJECTED"),
  v.literal("SETTLEMENT_COMPLETED"),
  v.literal("SITE_SELECTION_CSV_IMPORTED"),
  v.literal("SITE_SELECTION_OVERRIDE_UPDATED"),
  v.literal("SITE_SELECTION_SYNCED"),
  v.literal("SITTER_EARLY_BIRD_UPDATED"),
  v.literal("STUDENT_PII_VIEWED"),
  v.literal("STUDENT_VERIFICATION_APPROVED"),
  v.literal("STUDENT_VERIFICATION_REJECTED"),
  v.literal("USER_DISABLED"),
  v.literal("USER_ENABLED"),
  v.literal("USER_ROLE_UPDATED"),
  v.literal("WITHDRAWAL_APPROVE"),
  v.literal("WITHDRAWAL_CANCEL"),
  v.literal("WITHDRAWAL_REJECT"),
);
