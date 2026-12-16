import type { QueryStream } from "convex-helpers/server/stream";
import type { PaginationOptions } from "convex/server";

import { stream } from "convex-helpers/server/stream";

import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { AuditAction } from "../lib/audit";

import { clampInt } from "../lib/db";
import { normalizeTrimmed } from "../lib/text";
import schema from "../schema";

type AuditListFilters = {
  action?: AuditAction;
  resourceType?: string;
  search?: string;
};

const DEFAULT_AUDITS_PAGE_SIZE = 20;
const MAX_AUDITS_PAGE_SIZE = 100;
const MAX_AUDITS_ROWS_READ = 1000;

export const auditLogDocValidator = schema.doc("adminAuditLogs");

export const boundAuditsPaginationOpts = (
  paginationOpts: PaginationOptions,
): PaginationOptions => ({
  ...paginationOpts,
  maximumRowsRead: clampInt(paginationOpts.maximumRowsRead, {
    defaultValue: MAX_AUDITS_ROWS_READ,
    max: MAX_AUDITS_ROWS_READ,
    min: 1,
  }),
  numItems: clampInt(paginationOpts.numItems, {
    defaultValue: DEFAULT_AUDITS_PAGE_SIZE,
    max: MAX_AUDITS_PAGE_SIZE,
    min: 1,
  }),
});

const matchesAuditSearch = (
  entry: Doc<"adminAuditLogs">,
  needle: string,
): boolean => {
  return (
    entry.actor.toLowerCase().includes(needle) ||
    entry.action.toLowerCase().includes(needle) ||
    entry.resourceType.toLowerCase().includes(needle) ||
    entry.resourceId.toLowerCase().includes(needle) ||
    entry.detail.toLowerCase().includes(needle)
  );
};

export const buildAuditsStream = (
  ctx: QueryCtx,
  filters: AuditListFilters,
): QueryStream<Doc<"adminAuditLogs">> => {
  const db = stream(ctx.db, schema);
  const { action } = filters;
  const resourceType = normalizeTrimmed(filters.resourceType);
  const needle = normalizeTrimmed(filters.search).toLowerCase();

  const baseStream =
    action !== undefined
      ? db
          .query("adminAuditLogs")
          .withIndex("by_action", (q) => q.eq("action", action))
          .order("desc")
      : resourceType.length > 0
        ? db
            .query("adminAuditLogs")
            .withIndex("by_resource_type", (q) =>
              q.eq("resourceType", resourceType),
            )
            .order("desc")
        : db.query("adminAuditLogs").order("desc");

  const filterResourceType = action !== undefined && resourceType.length > 0;
  const filterSearch = needle.length > 0;

  if (!filterResourceType && !filterSearch) {
    return baseStream;
  }

  return baseStream.filterWith(async (entry) => {
    if (filterResourceType && entry.resourceType !== resourceType) {
      return false;
    }

    if (filterSearch && !matchesAuditSearch(entry, needle)) {
      return false;
    }

    return true;
  });
};
