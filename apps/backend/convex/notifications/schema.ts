import { literals } from "convex-helpers/validators";
import { defineTable } from "convex/server";
import { v } from "convex/values";

export const notificationTemplateKeyValidator = literals(
  "AUDIT_RESULT",
  "ORDER_STATUS",
  "UNREAD_MESSAGE",
);

export const notificationDeliveryStatusValidator = literals(
  "FAILED",
  "QUEUED",
  "SENT",
  "SKIPPED",
);

export const subscribePayloadValidator = v.record(
  v.string(),
  v.object({
    value: v.string(),
  }),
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
  payload: subscribePayloadValidator,
  status: notificationDeliveryStatusValidator,
  templateId: v.string(),
  templateKey: notificationTemplateKeyValidator,
  updatedAt: v.number(),
  userId: v.id("users"),
})
  .index("by_user_id_and_created_at", ["userId", "createdAt"])
  .index("by_status_and_created_at", ["status", "createdAt"]);
