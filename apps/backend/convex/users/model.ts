import type { QueryStream } from "convex-helpers/server/stream";

import { stream } from "convex-helpers/server/stream";
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

import { createAppError } from "../lib/errors";
import { charLength, normalizeTrimmed } from "../lib/text";
import schema from "../schema";

type UserAccountStatus = Doc<"users">["accountStatus"];

type UserListFilters = {
  search?: string;
  status?: UserAccountStatus;
};

export const ACTIVE_ORDER_STATUSES = [
  "UNPAID",
  "PAID",
  "IN_SERVICE",
  "PENDING_CONFIRM",
] as const satisfies readonly Doc<"orders">["status"][];

const DEFAULT_EARLY_BIRD_QUOTA = 10;
const MAX_DISABLE_REASON_LENGTH = 200;
const MAX_EARLY_BIRD_QUOTA = 100;

export const userDocValidator = schema.doc("users");

export const adminUserItemValidator = userDocValidator.extend({
  activeOrders: v.number(),
  resolvedAvatarUrl: v.union(v.string(), v.null()),
});

export const getUserOrThrow = async (
  ctx: MutationCtx | QueryCtx,
  id: Id<"users">,
): Promise<Doc<"users">> => {
  const existing = await ctx.db.get("users", id);

  if (!existing) {
    throw createAppError("NOT_FOUND", "用户不存在");
  }

  return existing;
};

export const countUserActiveOrders = async (
  ctx: MutationCtx | QueryCtx,
  userId: Id<"users">,
): Promise<number> => {
  const activeOrderIds = new Set<Id<"orders">>();

  for (const status of ACTIVE_ORDER_STATUSES) {
    for await (const order of ctx.db
      .query("orders")
      .withIndex("by_owner_id_and_status", (q) =>
        q.eq("ownerId", userId).eq("status", status),
      )) {
      activeOrderIds.add(order._id);
    }

    for await (const order of ctx.db
      .query("orders")
      .withIndex("by_student_id_and_status", (q) =>
        q.eq("studentId", userId).eq("status", status),
      )) {
      activeOrderIds.add(order._id);
    }
  }

  return activeOrderIds.size;
};

export const resolveUserAvatarUrl = async (
  ctx: MutationCtx | QueryCtx,
  user: Pick<Doc<"users">, "avatarStorageId" | "avatarUrl">,
): Promise<null | string> => {
  if (user.avatarStorageId !== null) {
    return await ctx.storage.getUrl(user.avatarStorageId);
  }

  const trimmed = user.avatarUrl.trim();

  return trimmed.length > 0 ? trimmed : null;
};

export const hydrateAdminUser = async (
  ctx: MutationCtx | QueryCtx,
  user: Doc<"users">,
) => {
  const [activeOrders, resolvedAvatarUrl] = await Promise.all([
    countUserActiveOrders(ctx, user._id),
    resolveUserAvatarUrl(ctx, user),
  ]);

  return {
    ...user,
    activeOrders,
    resolvedAvatarUrl,
  };
};

const matchesUserSearch = (user: Doc<"users">, needle: string): boolean => {
  return (
    user.name.toLowerCase().includes(needle) ||
    user._id.toLowerCase().includes(needle) ||
    user.phoneMask.toLowerCase().includes(needle) ||
    user.school.toLowerCase().includes(needle)
  );
};

export const buildUsersStream = (
  ctx: QueryCtx,
  filters: UserListFilters,
): QueryStream<Doc<"users">> => {
  const db = stream(ctx.db, schema);
  const { status } = filters;
  const trimmedSearch = normalizeTrimmed(filters.search);

  const baseStream =
    status !== undefined
      ? db
          .query("users")
          .withIndex("by_account_status", (q) => q.eq("accountStatus", status))
          .order("desc")
      : db.query("users").order("desc");

  if (trimmedSearch.length === 0) {
    return baseStream;
  }

  const needle = trimmedSearch.toLowerCase();

  return baseStream.filterWith(async (user) => matchesUserSearch(user, needle));
};

export const validateDisableReason = (
  status: UserAccountStatus,
  reason?: string,
): string => {
  const trimmed = normalizeTrimmed(reason);

  if (charLength(trimmed) > MAX_DISABLE_REASON_LENGTH) {
    throw createAppError("VALIDATION_ERROR", "停用原因不能超过 200 字");
  }

  if (status === "DISABLED" && trimmed.length === 0) {
    throw createAppError("VALIDATION_ERROR", "停用账号必须填写原因");
  }

  return trimmed;
};

export const validateEarlyBirdQuota = (quota?: number): number => {
  if (quota === undefined) {
    return DEFAULT_EARLY_BIRD_QUOTA;
  }

  if (!Number.isInteger(quota)) {
    throw createAppError("VALIDATION_ERROR", "早鸟配额必须为整数");
  }

  if (quota <= 0) {
    return DEFAULT_EARLY_BIRD_QUOTA;
  }

  if (quota > MAX_EARLY_BIRD_QUOTA) {
    throw createAppError("VALIDATION_ERROR", "早鸟配额不能超过 100 单");
  }

  return quota;
};
