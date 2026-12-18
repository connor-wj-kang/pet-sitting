import { literals } from "convex-helpers/validators";
import { v } from "convex/values";

export const serviceCategoryValidator = literals("FEEDING", "WALKING");

export const taskStatusValidator = literals(
  "BIDDING",
  "BOOKED",
  "CANCELLED",
  "COMPLETED",
  "DISPUTED",
  "EXPIRED",
  "IN_SERVICE",
  "PENDING_CONFIRM",
  "PENDING_PAYMENT",
  "REFUNDING",
  "SETTLED",
);

export const agreementRoleValidator = literals("OWNER", "SITTER");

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

export const orderStatusValidator = literals(
  "CANCELLED",
  "COMPLETED",
  "DISPUTED",
  "IN_SERVICE",
  "PAID",
  "PENDING_CONFIRM",
  "REFUNDED",
  "REFUNDING",
  "SETTLED",
  "UNPAID",
);

export const auditActionValidator = literals(
  "ADMIN_ACCOUNT_CREATED",
  "ADMIN_ACCOUNT_STATUS_UPDATED",
  "COMMUNITY_POST_APPROVED",
  "COMMUNITY_POST_REJECTED",
  "DISPUTE_RESOLVED",
  "FEE_RULE_UPDATED",
  "IDENTITY_PII_VIEWED",
  "IDENTITY_VERIFICATION_APPROVED",
  "IDENTITY_VERIFICATION_REJECTED",
  "LEAD_CREATED",
  "LEAD_REMOVED",
  "LEAD_UPDATED",
  "LEGAL_DOCUMENT_UPDATED",
  "ORDER_CANCELLED_BY_ADMIN",
  "PET_PLACE_CREATED",
  "PET_PLACE_DELETED",
  "PET_PLACE_UPDATED",
  "PET_PLACES_AMAP_SYNCED",
  "PET_PLACES_OPEN_DATA_IMPORTED",
  "REFUND_APPROVED",
  "REFUND_COMPLETED",
  "REFUND_FAILED",
  "REFUND_REJECTED",
  "SETTLEMENT_COMPLETED",
  "SITE_SELECTION_CSV_IMPORTED",
  "SITE_SELECTION_OVERRIDE_UPDATED",
  "SITE_SELECTION_SYNCED",
  "SITTER_EARLY_BIRD_UPDATED",
  "STUDENT_PII_VIEWED",
  "STUDENT_VERIFICATION_APPROVED",
  "STUDENT_VERIFICATION_REJECTED",
  "USER_DISABLED",
  "USER_ENABLED",
  "USER_ROLE_UPDATED",
  "WITHDRAWAL_APPROVE",
  "WITHDRAWAL_CANCEL",
  "WITHDRAWAL_REJECT",
);
