import { defineTable } from "convex/server";
import { v } from "convex/values";

export const adminAccountRoleValidator = v.union(
  v.literal("OPERATOR"),
  v.literal("SUPER_ADMIN"),
);

export const adminAccountStatusValidator = v.union(
  v.literal("ACTIVE"),
  v.literal("DISABLED"),
);

export const adminAccountsTable = defineTable({
  displayName: v.string(),
  lastSignInAt: v.union(v.number(), v.null()),
  role: adminAccountRoleValidator,
  status: adminAccountStatusValidator,
  updatedAt: v.number(),
  username: v.optional(v.string()),
}).index("by_status", ["status"]);
