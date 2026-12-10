import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";

import { query } from "../_generated/server";
import { recordAuditLog } from "../lib/audit";
import { requireAdmin } from "../lib/auth";
import { createAppError } from "../lib/errors";
import { mutation } from "../lib/functions";
import { communityModerationStatusValidator } from "../lib/validators";
import {
  adminCommunityPostItemValidator,
  buildCommunityPostsStream,
  getCommunityPostOrThrow,
  hydrateCommunityPost,
  validatePostRejectReason,
} from "./model";

export const listPosts = query({
  args: {
    paginationOpts: paginationOptsValidator,
    status: v.optional(communityModerationStatusValidator),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    const result = await buildCommunityPostsStream(ctx, {
      status: args.status,
    }).paginate(args.paginationOpts);

    const page = await Promise.all(
      result.page.map(async (post) => await hydrateCommunityPost(ctx, post)),
    );

    return {
      ...result,
      page,
    };
  },
  returns: paginationResultValidator(adminCommunityPostItemValidator),
});

export const approvePost = mutation({
  args: {
    id: v.id("communityPosts"),
  },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    const existing = await getCommunityPostOrThrow(ctx, args.id);

    if (existing.moderationStatus === "MACHINE_REVIEWING") {
      throw createAppError("CONFLICT", "动态正在机审中，请等待机审完成");
    }

    const now = Date.now();
    const patch = {
      moderationStatus: "APPROVED" as const,
      reviewedAt: now,
      reviewedBy: admin.actor,
      reviewNote: "",
    };

    await ctx.db.patch("communityPosts", existing._id, patch);

    await recordAuditLog(ctx, {
      action: "COMMUNITY_POST_APPROVED",
      actor: admin.actor,
      detail: "人工审核通过动态",
      resourceId: existing._id,
      resourceType: "community_post",
    });

    return await hydrateCommunityPost(ctx, {
      ...existing,
      ...patch,
    });
  },
  returns: adminCommunityPostItemValidator,
});

export const rejectPost = mutation({
  args: {
    id: v.id("communityPosts"),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    const existing = await getCommunityPostOrThrow(ctx, args.id);

    if (existing.moderationStatus === "MACHINE_REVIEWING") {
      throw createAppError("CONFLICT", "动态正在机审中，请等待机审完成");
    }

    const reason = validatePostRejectReason(args.reason);
    const now = Date.now();
    const patch = {
      moderationStatus: "REJECTED" as const,
      reviewedAt: now,
      reviewedBy: admin.actor,
      reviewNote: reason,
    };

    await ctx.db.patch("communityPosts", existing._id, patch);

    await recordAuditLog(ctx, {
      action: "COMMUNITY_POST_REJECTED",
      actor: admin.actor,
      detail: reason,
      resourceId: existing._id,
      resourceType: "community_post",
    });

    return await hydrateCommunityPost(ctx, {
      ...existing,
      ...patch,
    });
  },
  returns: adminCommunityPostItemValidator,
});
