import { literals } from "convex-helpers/validators";
import { defineTable } from "convex/server";
import { v } from "convex/values";

export const petPlaceCategoryValidator = literals("GROOMING", "PARK", "VET");

export const petPlaceSourceValidator = literals(
  "AMAP",
  "BEIJING_OPEN_DATA",
  "MANUAL",
);

export const dogPolicyValidator = literals(
  "FORBIDDEN",
  "FRIENDLY",
  "LEASH_ONLY",
  "OUTER_ONLY",
  "UNKNOWN",
);

export const partnerStatusValidator = literals(
  "CONTACTED",
  "NONE",
  "PARTNERED",
  "TARGET",
);

export const petPlacesTable = defineTable({
  acceptsLargeDog: v.boolean(),
  adcode: v.string(),
  address: v.string(),
  amapPoiId: v.optional(v.string()),
  amapTypeCode: v.string(),
  businessArea: v.string(),
  category: petPlaceCategoryValidator,
  catFriendly: v.boolean(),
  city: v.string(),
  costText: v.string(),
  district: v.string(),
  dogPolicy: dogPolicyValidator,
  geohash4: v.optional(v.string()),
  geohash5: v.optional(v.string()),
  hasOffLeashArea: v.boolean(),
  hasSelfWash: v.boolean(),
  hasWasteBag: v.boolean(),
  latitude: v.nullable(v.number()),
  longitude: v.nullable(v.number()),
  name: v.string(),
  nameKey: v.string(),
  openDataAuthority: v.string(),
  openDataParkLevel: v.string(),
  openTime: v.string(),
  operatorNote: v.string(),
  parkingNote: v.string(),
  partnerStatus: partnerStatusValidator,
  phone: v.string(),
  rating: v.nullable(v.number()),
  source: petPlaceSourceValidator,
  sources: v.array(petPlaceSourceValidator),
  syncedAt: v.number(),
  updatedAt: v.number(),
  verifiedAt: v.nullable(v.number()),
})
  .index("by_amap_poi_id", ["amapPoiId"])
  .index("by_name_key", ["nameKey"])
  .index("by_category_and_updated_at", ["category", "updatedAt"])
  .index("by_district_and_updated_at", ["district", "updatedAt"])
  .index("by_dog_policy_and_updated_at", ["dogPolicy", "updatedAt"])
  .index("by_partner_status_and_updated_at", ["partnerStatus", "updatedAt"])
  .index("by_geohash4", ["geohash4"])
  .index("by_geohash5", ["geohash5"]);
