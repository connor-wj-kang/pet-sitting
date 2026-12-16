import { getAuthUserId } from "@convex-dev/auth/server";

import type { Doc, Id } from "../_generated/dataModel";
import type { ActionCtx, MutationCtx, QueryCtx } from "../_generated/server";

import { components, internal } from "../_generated/api";
import { createAppError } from "./errors";

export type AdminActor = {
  account: Doc<"adminAccounts">;
  actor: string;
  userId: Id<"adminAccounts">;
};

export const getCachedAdminUsername = (
  account: Pick<Doc<"adminAccounts">, "username">,
): null | string => {
  return account.username !== undefined && account.username.length > 0
    ? account.username
    : null;
};

export const resolveAdminUsername = async (
  ctx: Pick<QueryCtx, "runQuery">,
  account: Pick<Doc<"adminAccounts">, "_id" | "username">,
): Promise<null | string> => {
  const cached = getCachedAdminUsername(account);

  if (cached !== null) {
    return cached;
  }

  return await ctx.runQuery(components.authUsername.public.getUsername, {
    userId: account._id,
  });
};

export const getOptionalAdmin = async (
  ctx: MutationCtx | QueryCtx,
): Promise<AdminActor | null> => {
  const userId = await getAuthUserId<"adminAccounts">(ctx);

  if (userId === null) {
    return null;
  }

  const account = await ctx.db.get("adminAccounts", userId);

  if (!account) {
    return null;
  }

  const username = await resolveAdminUsername(ctx, account);

  return {
    account,
    actor: username ?? account.displayName,
    userId,
  };
};

export const requireAdmin = async (
  ctx: ActionCtx | MutationCtx | QueryCtx,
): Promise<AdminActor> => {
  if (!("db" in ctx)) {
    return await ctx.runQuery(internal.adminAuth.ops.getRequiredAdmin, {});
  }

  const admin = await getOptionalAdmin(ctx);

  if (!admin) {
    throw createAppError("UNAUTHORIZED", "请先登录管理后台");
  }

  if (admin.account.status !== "ACTIVE") {
    throw createAppError("FORBIDDEN", "管理员账号已停用，无权访问");
  }

  return admin;
};

export const requireSuperAdmin = async (
  ctx: ActionCtx | MutationCtx | QueryCtx,
): Promise<AdminActor> => {
  const admin = await requireAdmin(ctx);

  if (admin.account.role !== "SUPER_ADMIN") {
    throw createAppError("FORBIDDEN", "需要超级管理员权限");
  }

  return admin;
};
