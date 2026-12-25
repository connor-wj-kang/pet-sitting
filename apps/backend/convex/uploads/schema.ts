import { defineTable } from "convex/server";
import { v } from "convex/values";

export const uploadSecurityStatusValidator = v.union(
  v.literal("ERROR"),
  v.literal("PASS"),
  v.literal("PENDING"),
  v.literal("REVIEW"),
  v.literal("RISKY"),
);

export const uploadsTable = defineTable({
  linkedAt: v.optional(v.nullable(v.number())),
  mimeType: v.string(),
  originalName: v.string(),
  ownerId: v.id("users"),
  securityStatus: v.optional(uploadSecurityStatusValidator),
  securityTraceId: v.optional(v.string()),
  sizeBytes: v.number(),
  storageId: v.id("_storage"),
})
  .index("by_storage_id", ["storageId"])
  .index("by_linked_at", ["linkedAt"])
  .index("by_security_trace_id", ["securityTraceId"]);
