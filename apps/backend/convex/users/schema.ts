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
  .index("by_owner_verified_and_account_status", [
    "ownerVerified",
    "accountStatus",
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
  imageStorageId: v.optional(v.union(v.id("_storage"), v.null())),
  imageUrl: v.optional(v.string()),
  name: v.string(),
  note: v.string(),
  ownerId: v.id("users"),
  species: v.string(),
  updatedAt: v.number(),
}).index("by_owner_id", ["ownerId"]);

export const petDailyTipsTable = defineTable({
  humidityPct: v.number(),
  model: v.string(),
  ownerId: v.id("users"),
  petId: v.id("pets"),
  petName: v.string(),
  species: v.string(),
  tags: v.array(v.string()),
  temperatureC: v.number(),
  tip: v.string(),
  tipDate: v.string(),
  title: v.string(),
  updatedAt: v.number(),
  weather: v.string(),
})
  .index("by_pet_id_and_tip_date", ["petId", "tipDate"])
  .index("by_owner_id_and_tip_date", ["ownerId", "tipDate"]);
