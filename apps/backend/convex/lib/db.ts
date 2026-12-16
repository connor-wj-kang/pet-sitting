import { getAll } from "convex-helpers/server/relationships";

import type { Doc, Id, TableNames } from "../_generated/dataModel";
import type { DatabaseReader, QueryCtx } from "../_generated/server";

import { createAppError } from "./errors";

export const batchGetById = async <TableName extends TableNames>(
  db: DatabaseReader,
  table: TableName,
  ids: Iterable<Id<TableName>>,
): Promise<Map<Id<TableName>, Doc<TableName>>> => {
  const uniqueIds = [...new Set(ids)];
  const result = new Map<Id<TableName>, Doc<TableName>>();

  if (uniqueIds.length === 0) {
    return result;
  }

  const docs = await getAll(db, table, uniqueIds);

  for (const doc of docs) {
    if (doc !== null) {
      result.set(doc._id, doc);
    }
  }

  return result;
};

export const getDocByRawIdOrThrow = async <TableName extends TableNames>(
  ctx: Pick<QueryCtx, "db">,
  table: TableName,
  rawId: string,
  message = "记录不存在",
): Promise<Doc<TableName>> => {
  const id = ctx.db.normalizeId(table, rawId.trim());

  if (id === null) {
    throw createAppError("NOT_FOUND", message);
  }

  const doc = await ctx.db.get(table, id);

  if (doc === null) {
    throw createAppError("NOT_FOUND", message);
  }

  return doc;
};

export const clampInt = (
  value: number | undefined,
  bounds: { defaultValue: number; max: number; min: number },
): number => {
  if (value === undefined || !Number.isFinite(value)) {
    return bounds.defaultValue;
  }

  return Math.min(bounds.max, Math.max(bounds.min, Math.trunc(value))) + 0;
};
