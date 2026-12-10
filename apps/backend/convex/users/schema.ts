import { defineTable } from "convex/server";
import { v } from "convex/values";

import {
  serviceCategoryValidator,
  studentStatusValidator,
  userAccountStatusValidator,
} from "../lib/validators";

export const usersTable = defineTable({
  acceptedCategories: v.array(serviceCategoryValidator),
  accountStatus: userAccountStatusValidator,
  avatarStorageId: v.union(v.id("_storage"), v.null()),
  avatarUrl: v.string(),
  disabledAt: v.union(v.number(), v.null()),
  disabledReason: v.string(),
  doneCount: v.number(),
  earlyBird: v.boolean(),
  earlyBirdQuota: v.number(),
  earlyBirdUsed: v.number(),
  intro: v.string(),
  locationUpdatedAt: v.union(v.number(), v.null()),
  maxDogWeightKg: v.number(),
  name: v.string(),
  openId: v.string(),
  ownerVerified: v.boolean(),
  phoneMask: v.string(),
  rating: v.number(),
  school: v.string(),
  serviceLatitude: v.union(v.number(), v.null()),
  serviceLongitude: v.union(v.number(), v.null()),
  serviceRadiusKm: v.number(),
  studentStatus: studentStatusValidator,
  studentVerified: v.boolean(),
  updatedAt: v.number(),
  verificationExpiresAt: v.union(v.number(), v.null()),
})
  .index("by_open_id", ["openId"])
  .index("by_account_status", ["accountStatus"])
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
}).index("by_user_id", ["userId"]);

export const petsTable = defineTable({
  age: v.string(),
  breed: v.string(),
  name: v.string(),
  note: v.string(),
  ownerId: v.id("users"),
  species: v.string(),
  updatedAt: v.number(),
}).index("by_owner_id", ["ownerId"]);
