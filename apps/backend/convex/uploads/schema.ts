import { defineTable } from "convex/server";
import { v } from "convex/values";

export const uploadsTable = defineTable({
  linkedAt: v.optional(v.nullable(v.number())),
  mimeType: v.string(),
  originalName: v.string(),
  ownerId: v.id("users"),
  sizeBytes: v.number(),
  storageId: v.id("_storage"),
})
  .index("by_storage_id", ["storageId"])
  .index("by_linked_at", ["linkedAt"]);
