import type { Infer } from "convex/values";

import { v } from "convex/values";

import type { Doc } from "../../_generated/dataModel";

import { serviceCategoryValidator } from "../../lib/validators";
import schema from "../../schema";
import { sitterPersonaValidator, userPrimaryRoleValidator } from "../schema";

export type AdminUserItem = Infer<typeof adminUserItemValidator>;
export type LoginSessionView = Infer<typeof loginSessionValidator>;
export type MatchedSitterView = Infer<typeof matchedSitterValidator>;
export type OwnerAddressView = Infer<typeof ownerAddressViewValidator>;
export type PetView = Infer<typeof petViewValidator>;
export type ProfileView = Infer<typeof profileViewValidator>;
export type ReviewView = Infer<typeof reviewViewValidator>;
export type ServiceCategory = Doc<"users">["acceptedCategories"][number];
export type SitterMatchResultView = Infer<typeof sitterMatchResultValidator>;
export type SitterPersona = Infer<typeof sitterPersonaValidator>;
export type SitterRegistrationView = Infer<
  typeof sitterRegistrationViewValidator
>;
export type SitterReviewSnippet = Infer<typeof sitterReviewSnippetValidator>;
export type StudentLocationView = Infer<typeof studentLocationViewValidator>;
export type StudentView = Infer<typeof studentViewValidator>;
export type UserAccountStatus = Doc<"users">["accountStatus"];
export type UserPrimaryRole = Infer<typeof userPrimaryRoleValidator>;

export const ADMIN_ACTIVE_ORDER_STATUSES = [
  "UNPAID",
  "PAID",
  "IN_SERVICE",
  "PENDING_CONFIRM",
  "DISPUTED",
  "REFUNDING",
] as const satisfies readonly Doc<"orders">["status"][];

export const DEFAULT_EARLY_BIRD_QUOTA = 10;
export const MAX_NAME_CHARS = 24;
export const MAX_WALK_DOG_WEIGHT_KG = 15;

export const pruneExpiredSessionsResultValidator = v.object({
  deleted: v.number(),
  hasMore: v.boolean(),
});

export const userDocValidator = schema.doc("users");

export const authenticatedUserValidator = userDocValidator.pick(
  "_id",
  "accountStatus",
  "name",
  "openId",
  "ownerVerified",
  "studentStatus",
  "studentVerified",
);

export const adminUserItemValidator = userDocValidator
  .omit(
    "avatarStorageId",
    "introVideoStorageId",
    "openId",
    "privacyPolicyAcceptedAt",
    "serviceGeohash4",
    "serviceGeohash5",
    "serviceLatitude",
    "serviceLongitude",
    "userAgreementAcceptedAt",
    "userAgreementHash",
  )
  .extend({
    activeOrders: v.number(),
    resolvedAvatarUrl: v.nullable(v.string()),
  });

export const profileViewValidator = v.object({
  avatar: v.string(),
  badges: v.array(v.string()),
  completedOrders: v.number(),
  doneCount: v.number(),
  earlyBird: v.boolean(),
  earlyBirdQuota: v.number(),
  earlyBirdUsed: v.number(),
  id: v.id("users"),
  identityMasked: v.string(),
  identityStatus: v.string(),
  intro: v.string(),
  isSitter: v.boolean(),
  name: v.string(),
  nextRoleSwitchAt: v.nullable(v.number()),
  onboardingCompleted: v.boolean(),
  onboardingCompletedAt: v.nullable(v.number()),
  phoneMask: v.string(),
  primaryRole: userPrimaryRoleValidator,
  rating: v.number(),
  roleSwitchedAt: v.nullable(v.number()),
  school: v.string(),
  serviceRadiusKm: v.number(),
  studentStatus: v.string(),
  studentVerified: v.boolean(),
  userAgreementVersion: v.string(),
  verified: v.boolean(),
});

export const loginSessionValidator = v.object({
  expiresAt: v.string(),
  isNewUser: v.boolean(),
  profile: profileViewValidator,
  token: v.string(),
});

export const ownerAddressViewValidator = schema
  .doc("ownerAddresses")
  .pick("community", "detail", "latitude", "locationName", "longitude");

export const petViewValidator = v.object({
  age: v.string(),
  breed: v.string(),
  flags: v.array(v.string()),
  id: v.id("pets"),
  image: v.string(),
  name: v.string(),
  note: v.string(),
  ownerId: v.id("users"),
  species: v.string(),
});

export const studentViewValidator = v.object({
  acceptedCategories: v.array(serviceCategoryValidator),
  avatar: v.string(),
  badges: v.array(v.string()),
  distanceKm: v.number(),
  doneCount: v.number(),
  earlyBird: v.boolean(),
  earlyBirdRemaining: v.number(),
  id: v.id("users"),
  intro: v.string(),
  isSitter: v.boolean(),
  locationEnabled: v.boolean(),
  maxDogWeightKg: v.number(),
  name: v.string(),
  primaryRole: userPrimaryRoleValidator,
  rating: v.number(),
  school: v.string(),
  serviceCommunity: v.optional(v.string()),
  serviceRadiusKm: v.number(),
  sitterPersona: v.optional(sitterPersonaValidator),
  verification: v.string(),
  verificationExpiresAt: v.optional(v.string()),
  verificationNote: v.string(),
  verificationStatus: v.string(),
  verified: v.boolean(),
});

export const sitterRegistrationViewValidator = v.object({
  profile: profileViewValidator,
  student: studentViewValidator,
});

export const studentLocationViewValidator = v.object({
  latitude: v.number(),
  locationEnabled: v.boolean(),
  longitude: v.number(),
  radiusKm: v.number(),
  updatedAt: v.string(),
});

export const sitterReviewSnippetValidator = v.object({
  comment: v.string(),
  dateText: v.string(),
  reviewerName: v.string(),
  stars: v.number(),
});

export const matchedSitterValidator = v.object({
  acceptedCategories: v.array(serviceCategoryValidator),
  avatar: v.string(),
  badges: v.array(v.string()),
  distanceKm: v.number(),
  distanceTier: v.string(),
  doneCount: v.number(),
  id: v.id("users"),
  intro: v.string(),
  name: v.string(),
  rating: v.number(),
  recommended: v.boolean(),
  recommendReason: v.string(),
  reviews: v.array(sitterReviewSnippetValidator),
  school: v.string(),
});

export const sitterMatchResultValidator = v.object({
  expandedTo10Km: v.boolean(),
  matchSummary: v.string(),
  originName: v.string(),
  searchRadiusKm: v.number(),
  sitters: v.array(matchedSitterValidator),
});

export const reviewViewValidator = v.object({
  comment: v.string(),
  createdAt: v.string(),
  dimensions: v.record(v.string(), v.number()),
  id: v.id("reviews"),
  revieweeId: v.id("users"),
  reviewerName: v.string(),
  role: v.literal("OWNER"),
  stars: v.number(),
});
