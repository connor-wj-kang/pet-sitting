import { defineTable } from "convex/server";
import { v } from "convex/values";

export const leadRoleValidator = v.union(
  v.literal("owner"),
  v.literal("student"),
);

export const leadStatusValidator = v.union(
  v.literal("CLOSED"),
  v.literal("CONTACTED"),
  v.literal("NEW"),
);

export const leadsTable = defineTable({
  adminNote: v.string(),
  community: v.string(),
  contactedAt: v.union(v.number(), v.null()),
  name: v.string(),
  note: v.string(),
  phone: v.string(),
  phoneHash: v.optional(v.string()),
  role: leadRoleValidator,
  source: v.string(),
  status: leadStatusValidator,
  updatedAt: v.number(),
})
  .index("by_phone", ["phone"])
  .index("by_phone_hash", ["phoneHash"])
  .index("by_role", ["role"])
  .index("by_status_and_role", ["status", "role"]);
