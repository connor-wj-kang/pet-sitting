import type { Infer } from "convex/values";

import type { MutationCtx } from "../_generated/server";
import type { auditActionValidator } from "./validators";

import { truncateChars } from "./text";

export type AuditAction = Infer<typeof auditActionValidator>;

const MAX_AUDIT_DETAIL_CHARS = 1000;

export const recordAuditLog = async (
  ctx: MutationCtx,
  entry: {
    action: AuditAction;
    actor: string;
    detail?: string;
    resourceId: string;
    resourceType: string;
  },
): Promise<void> => {
  const normalizedActor = entry.actor.trim() || "admin";
  const normalizedDetail = truncateChars(
    (entry.detail ?? "").trim(),
    MAX_AUDIT_DETAIL_CHARS,
  );

  await ctx.db.insert("adminAuditLogs", {
    action: entry.action,
    actor: normalizedActor,
    detail: normalizedDetail,
    resourceId: entry.resourceId.trim(),
    resourceType: entry.resourceType.trim(),
  });
};
