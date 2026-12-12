import { defineTable } from "convex/server";
import { v } from "convex/values";

export const notificationTemplateKeyValidator = v.union(
  v.literal("AUDIT_RESULT"),
  v.literal("ORDER_STATUS"),
  v.literal("UNREAD_MESSAGE"),
);

export const notificationDeliveryStatusValidator = v.union(
  v.literal("FAILED"),
  v.literal("QUEUED"),
  v.literal("SENT"),
  v.literal("SKIPPED"),
);

export const notificationSubscriptionsTable = defineTable({
  lastStatus: v.string(),
  remainingCount: v.number(),
  templateId: v.string(),
  templateKey: notificationTemplateKeyValidator,
  updatedAt: v.number(),
  userId: v.id("users"),
}).index("by_user_id_and_template_key", ["userId", "templateKey"]);

export const notificationDeliveriesTable = defineTable({
  createdAt: v.number(),
  errcode: v.number(),
  errmsg: v.string(),
  eventType: v.string(),
  page: v.string(),
  payload: v.record(
    v.string(),
    v.object({
      value: v.string(),
    }),
  ),
  status: notificationDeliveryStatusValidator,
  templateId: v.string(),
  templateKey: notificationTemplateKeyValidator,
  updatedAt: v.number(),
  userId: v.id("users"),
})
  .index("by_user_id_and_created_at", ["userId", "createdAt"])
  .index("by_status_and_created_at", ["status", "createdAt"]);
