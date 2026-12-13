import { defineTable } from "convex/server";
import { v } from "convex/values";

export const siteSelectionPoiSourceValidator = v.union(
  v.literal("AMAP"),
  v.literal("BASELINE"),
);

export const siteSelectionPoiSampleValidator = v.object({
  address: v.string(),
  distanceM: v.number(),
  name: v.string(),
});

export const siteSelectionSnapshotsTable = defineTable({
  amapSyncedAt: v.union(v.number(), v.null()),
  competitorAvgPriceYuan: v.union(v.number(), v.null()),
  district: v.string(),
  groundPromoEaseScore: v.union(v.number(), v.null()),
  officeCount: v.number(),
  opsNote: v.string(),
  opsUpdatedAt: v.union(v.number(), v.null()),
  opsUpdatedBy: v.string(),
  parkCount: v.number(),
  petHospitalCount: v.number(),
  petShopCount: v.number(),
  poiSource: siteSelectionPoiSourceValidator,
  residentialCount: v.number(),
  sampleCommunities: v.array(siteSelectionPoiSampleValidator),
  sampleParks: v.array(siteSelectionPoiSampleValidator),
  samplePetHospitals: v.array(siteSelectionPoiSampleValidator),
  samplePetShops: v.array(siteSelectionPoiSampleValidator),
  socialHeatScore: v.union(v.number(), v.null()),
  subwayStationCount: v.number(),
  updatedAt: v.number(),
  zoneCode: v.string(),
})
  .index("by_zone_code", ["zoneCode"])
  .index("by_district", ["district"]);
