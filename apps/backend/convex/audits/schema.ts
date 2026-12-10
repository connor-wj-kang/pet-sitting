import { defineTable } from "convex/server";
import { v } from "convex/values";

import { auditActionValidator } from "../lib/validators";

export const adminAuditLogsTable = defineTable({
  action: auditActionValidator,
  actor: v.string(),
  detail: v.string(),
  resourceId: v.string(),
  resourceType: v.string(),
})
  .index("by_action", ["action"])
  .index("by_resource_type", ["resourceType"]);
