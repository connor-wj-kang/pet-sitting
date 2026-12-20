import { literals } from "convex-helpers/validators";
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { serviceCategoryValidator } from "../lib/validators";

export const userAccountStatusValidator = literals("ACTIVE", "DISABLED");

export const userPrimaryRoleValidator = literals("OWNER", "SITTER");

export const sitterPersonaValidator = literals(
  "HOMEMAKER",
  "NEIGHBOR",
  "PRO_SITTER",
  "STUDENT",
);

export const studentStatusValidator = literals(
  "EXPIRED",
  "PENDING",
  "REJECTED",
  "UNVERIFIED",
  "VERIFIED",
);

export const usersTable = defineTable({
  acceptedCategories: v.array(serviceCategoryValidator),
  accountStatus: userAccountStatusValidator,
  avatarStorageId: v.nullable(v.id("_storage")),
  avatarUrl: v.string(),
  disabledAt: v.nullable(v.number()),
  disabledReason: v.string(),
  doneCount: v.number(),
  earlyBird: v.boolean(),
  earlyBirdQuota: v.number(),
  earlyBirdUsed: v.number(),
  extraPetPriceFen: v.optional(v.number()),
  feedBasePriceFen: v.optional(v.number()),
  holidayPriceFen: v.optional(v.number()),
  intro: v.string(),
  introVideoDurationSec: v.optional(v.number()),
  introVideoStorageId: v.optional(v.nullable(v.id("_storage"))),
  isSitter: v.optional(v.boolean()),
  locationUpdatedAt: v.nullable(v.number()),
  maxDogWeightKg: v.number(),
  name: v.string(),
  onboardingCompletedAt: v.optional(v.number()),
  openId: v.string(),
  ownerVerified: v.boolean(),
  phoneMask: v.string(),
  primaryRole: v.optional(userPrimaryRoleValidator),
  privacyPolicyAcceptedAt: v.optional(v.number()),
  rating: v.number(),
  roleSwitchedAt: v.optional(v.number()),
  school: v.string(),
  serviceCommunity: v.optional(v.string()),
  serviceGeohash4: v.optional(v.string()),
  serviceGeohash5: v.optional(v.string()),
  serviceLatitude: v.nullable(v.number()),
  serviceLongitude: v.nullable(v.number()),
  serviceRadiusKm: v.number(),
  sitterLocationActive: v.optional(v.boolean()),
  sitterPersona: v.optional(sitterPersonaValidator),
  sitterRegisteredAt: v.optional(v.number()),
  sitterTags: v.optional(v.array(v.string())),
  studentStatus: studentStatusValidator,
  studentVerified: v.boolean(),
  updatedAt: v.number(),
  userAgreementAcceptedAt: v.optional(v.number()),
  userAgreementHash: v.optional(v.string()),
  userAgreementVersion: v.optional(v.string()),
  verificationExpiresAt: v.nullable(v.number()),
  walkBasePriceFen: v.optional(v.number()),
})
  .index("by_open_id", ["openId"])
  .index("by_account_status", ["accountStatus"])
  .index("by_owner_verified_and_account_status", [
    "ownerVerified",
    "accountStatus",
  ])
  .index("by_sitter_active_and_geohash5", [
    "sitterLocationActive",
    "serviceGeohash5",
  ])
  .index("by_sitter_active_and_geohash4", [
    "sitterLocationActive",
    "serviceGeohash4",
  ])
  .index("by_student_verified_and_account_and_student_status", [
    "studentVerified",
    "accountStatus",
    "studentStatus",
    "rating",
    "doneCount",
  ])
  .index("by_student_verified_and_expiry", [
    "studentVerified",
    "verificationExpiresAt",
  ]);

export const userSessionsTable = defineTable({
  expiresAt: v.number(),
  tokenHash: v.string(),
  userId: v.id("users"),
})
  .index("by_user_id", ["userId"])
  .index("by_token_hash", ["tokenHash"])
  .index("by_expires_at", ["expiresAt"]);

export const ownerAddressesTable = defineTable({
  community: v.string(),
  detail: v.string(),
  latitude: v.number(),
  locationName: v.string(),
  longitude: v.number(),
  ownerId: v.id("users"),
  updatedAt: v.number(),
}).index("by_owner_id", ["ownerId"]);

export const petsTable = defineTable({
  age: v.string(),
  breed: v.string(),
  flags: v.optional(v.array(v.string())),
  imageStorageId: v.optional(v.nullable(v.id("_storage"))),
  imageUrl: v.optional(v.string()),
  name: v.string(),
  note: v.string(),
  ownerId: v.id("users"),
  species: v.string(),
  updatedAt: v.number(),
}).index("by_owner_id", ["ownerId"]);
