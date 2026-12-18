import { literals } from "convex-helpers/validators";
import { defineTable } from "convex/server";
import { v } from "convex/values";

export const standaloneReportPetTypeValidator = literals("CAT", "DOG", "OTHER");

export const standaloneVisitReportsTable = defineTable({
  checkItems: v.array(v.string()),
  communityLabel: v.string(),
  createdAt: v.number(),
  durationMinutes: v.number(),
  locationLabel: v.string(),
  note: v.string(),
  ownerLabel: v.string(),
  petName: v.string(),
  petType: standaloneReportPetTypeValidator,
  photoStorageIds: v.array(v.id("_storage")),
  publicVisible: v.boolean(),
  shareCode: v.string(),
  sitterId: v.id("users"),
  updatedAt: v.number(),
  visitDate: v.string(),
  visitTimeLabel: v.string(),
})
  .index("by_sitter_id", ["sitterId"])
  .index("by_share_code", ["shareCode"]);
