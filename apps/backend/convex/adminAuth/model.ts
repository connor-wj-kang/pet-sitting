import type { Infer } from "convex/values";

import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

import { recordAuditLog } from "../lib/audit";
import { createAppError } from "../lib/errors";
import { charLength } from "../lib/text";
import {
  adminAccountRoleValidator,
  adminAccountStatusValidator,
} from "./schema";

export type AdminAccountRole = Doc<"adminAccounts">["role"];

export type AdminAccountStatus = Doc<"adminAccounts">["status"];

export type AdminProfile = Infer<typeof adminProfileValidator>;

export type LookupAdminUsername = (
  userId: Id<"adminAccounts">,
) => Promise<null | string>;

type AdminProfileAccount = Pick<
  Doc<"adminAccounts">,
  "_creationTime" | "_id" | "displayName" | "lastSignInAt" | "role" | "status"
>;

type AuthComponentMutationResult =
  | {
      success: false;
      userError: { error: string };
    }
  | {
      success: true;
    };

const MAX_DISPLAY_NAME_LENGTH = 40;
const MIN_OPERATOR_PASSWORD_LENGTH = 8;

export const adminProfileValidator = v.object({
  createdAt: v.number(),
  displayName: v.string(),
  id: v.id("adminAccounts"),
  lastSignInAt: v.nullable(v.number()),
  role: adminAccountRoleValidator,
  status: adminAccountStatusValidator,
  username: v.string(),
});

export const toAdminProfile = (
  account: AdminProfileAccount,
  username: null | string,
): AdminProfile => {
  return {
    createdAt: account._creationTime,
    displayName: account.displayName,
    id: account._id,
    lastSignInAt: account.lastSignInAt,
    role: account.role,
    status: account.status,
    username: username ?? account.displayName,
  };
};

export const getCachedAdminUsername = (
  account: Pick<Doc<"adminAccounts">, "username">,
): null | string => {
  return account.username !== undefined && account.username.length > 0
    ? account.username
    : null;
};

export const resolveAdminUsername = async (
  account: Pick<Doc<"adminAccounts">, "_id" | "username">,
  lookupUsername: LookupAdminUsername,
): Promise<null | string> => {
  return getCachedAdminUsername(account) ?? (await lookupUsername(account._id));
};

export const listAdminAccounts = async (
  ctx: QueryCtx,
  lookupUsername: LookupAdminUsername,
): Promise<AdminProfile[]> => {
  const accounts = await ctx.db.query("adminAccounts").order("desc").take(50);

  return await Promise.all(
    accounts.map(async (account) => {
      const username = await resolveAdminUsername(account, lookupUsername);

      return toAdminProfile(account, username);
    }),
  );
};

export const createOperatorTx = async (
  ctx: MutationCtx,
  params: {
    actor: string;
    displayName: string;
    markUserIdCreated: (userId: Id<"adminAccounts">) => Promise<void>;
    now: number;
    password: string;
    role: AdminAccountRole;
    setPassword: (
      userId: Id<"adminAccounts">,
      password: string,
      minimumLength: number,
    ) => Promise<AuthComponentMutationResult>;
    setUsername: (
      userId: Id<"adminAccounts">,
      username: string,
    ) => Promise<AuthComponentMutationResult>;
    username: string;
  },
): Promise<AdminProfile> => {
  const displayName = params.displayName.trim();

  if (
    displayName.length === 0 ||
    charLength(displayName) > MAX_DISPLAY_NAME_LENGTH
  ) {
    throw createAppError("VALIDATION_ERROR", "请填写显示名称（40字以内）");
  }

  const normalizedUsername = params.username.trim();
  const accountId = await ctx.db.insert("adminAccounts", {
    displayName,
    lastSignInAt: null,
    role: params.role,
    status: "ACTIVE",
    updatedAt: params.now,
    username: normalizedUsername,
  });

  const usernameResult = await params.setUsername(
    accountId,
    normalizedUsername,
  );

  if (!usernameResult.success) {
    throw createAppError(
      "VALIDATION_ERROR",
      `用户名无效或已被占用（${usernameResult.userError.error}）`,
    );
  }

  const passwordResult = await params.setPassword(
    accountId,
    params.password,
    MIN_OPERATOR_PASSWORD_LENGTH,
  );

  if (!passwordResult.success) {
    throw createAppError(
      "VALIDATION_ERROR",
      `密码不符合安全要求（${passwordResult.userError.error}）`,
    );
  }

  await params.markUserIdCreated(accountId);

  await recordAuditLog(ctx, {
    action: "ADMIN_ACCOUNT_STATUS_UPDATED",
    actor: params.actor,
    detail: `创建管理员账号 ${normalizedUsername}（${params.role}）`,
    resourceId: accountId,
    resourceType: "admin_account",
  });

  return toAdminProfile(
    {
      _creationTime: params.now,
      _id: accountId,
      displayName,
      lastSignInAt: null,
      role: params.role,
      status: "ACTIVE",
    },
    normalizedUsername,
  );
};

export const updateAdminAccountStatusTx = async (
  ctx: MutationCtx,
  params: {
    actor: string;
    currentAdminId: Id<"adminAccounts">;
    id: Id<"adminAccounts">;
    lookupUsername: LookupAdminUsername;
    now: number;
    revokeUserSessions: (userId: Id<"adminAccounts">) => Promise<void>;
    status: AdminAccountStatus;
  },
): Promise<AdminProfile> => {
  if (params.id === params.currentAdminId && params.status === "DISABLED") {
    throw createAppError("CONFLICT", "不能停用当前登录的管理员账号");
  }

  const target = await ctx.db.get("adminAccounts", params.id);

  if (!target) {
    throw createAppError("NOT_FOUND", "管理员账号不存在");
  }

  if (target.status !== params.status) {
    await ctx.db.patch("adminAccounts", target._id, {
      status: params.status,
      updatedAt: params.now,
    });

    if (params.status === "DISABLED") {
      await params.revokeUserSessions(target._id);
    }

    await recordAuditLog(ctx, {
      action: "ADMIN_ACCOUNT_STATUS_UPDATED",
      actor: params.actor,
      detail: `账号状态变更为 ${params.status}`,
      resourceId: target._id,
      resourceType: "admin_account",
    });
  }

  const username = await resolveAdminUsername(target, params.lookupUsername);

  return toAdminProfile({ ...target, status: params.status }, username);
};

export const createBootstrapAdminAccountTx = async (
  ctx: MutationCtx,
  now: number,
): Promise<Id<"adminAccounts">> => {
  const existing = await ctx.db.query("adminAccounts").first();

  if (existing !== null) {
    throw createAppError(
      "FORBIDDEN",
      "管理员公开注册已关闭，请联系超级管理员创建账号",
    );
  }

  // WHY: @convex-dev/auth invokes createUser before authUsername.setUsername, so username is backfilled on sign-in or resolved lazily in getOptionalAdmin.
  return await ctx.db.insert("adminAccounts", {
    displayName: "超级管理员",
    lastSignInAt: null,
    role: "SUPER_ADMIN",
    status: "ACTIVE",
    updatedAt: now,
  });
};

export const recordAdminSignInTx = async (
  ctx: MutationCtx,
  params: {
    lookupUsername: LookupAdminUsername;
    now: number;
    userId: Id<"adminAccounts">;
  },
): Promise<void> => {
  const account = await ctx.db.get("adminAccounts", params.userId);

  if (!account || account.status !== "ACTIVE") {
    throw createAppError("FORBIDDEN", "管理员账号已被停用，无法登录");
  }

  const cachedUsername = getCachedAdminUsername(account);
  const resolvedUsername = await resolveAdminUsername(
    account,
    params.lookupUsername,
  );

  await ctx.db.patch("adminAccounts", params.userId, {
    lastSignInAt: params.now,
    updatedAt: params.now,
    ...(cachedUsername === null &&
    resolvedUsername !== null &&
    resolvedUsername.length > 0
      ? { username: resolvedUsername }
      : {}),
  });
};
