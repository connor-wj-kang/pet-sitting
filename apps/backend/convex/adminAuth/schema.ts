import { defineTable } from "convex/server";
import { v } from "convex/values";

import {
  adminAccountRoleValidator,
  adminAccountStatusValidator,
} from "../lib/validators";

export const adminAccountsTable = defineTable({
  displayName: v.string(),
  lastSignInAt: v.union(v.number(), v.null()),
  role: adminAccountRoleValidator,
  status: adminAccountStatusValidator,
  updatedAt: v.number(),
}).index("by_status", ["status"]);
