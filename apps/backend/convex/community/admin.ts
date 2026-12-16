import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";

import { adminMutation, adminQuery } from "../lib/functions";
import {
  adminCommunityPostItemValidator,
  buildCommunityPostsStream,
  clampCommunityPaginationOpts,
  hydrateCommunityPosts,
  reviewCommunityPostAdminTx,
} from "./model";
import { communityModerationStatusValidator } from "./schema";

export const listPosts = adminQuery({
  args: {
    paginationOpts: paginationOptsValidator,
    status: v.optional(communityModerationStatusValidator),
  },
  handler: async (ctx, args) => {
    const result = await buildCommunityPostsStream(ctx, {
      status: args.status,
    }).paginate(clampCommunityPaginationOpts(args.paginationOpts));

    const page = await hydrateCommunityPosts(ctx, result.page);

    return {
      ...result,
      page,
    };
  },
  returns: paginationResultValidator(adminCommunityPostItemValidator),
});

export const approvePost = adminMutation({
  args: {
    id: v.id("communityPosts"),
  },
  handler: async (ctx, args) => {
    return await reviewCommunityPostAdminTx(ctx, {
      action: "APPROVE",
      actor: ctx.admin.actor,
      id: args.id,
      now: Date.now(),
    });
  },
  returns: adminCommunityPostItemValidator,
});

export const rejectPost = adminMutation({
  args: {
    id: v.id("communityPosts"),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    return await reviewCommunityPostAdminTx(ctx, {
      action: "REJECT",
      actor: ctx.admin.actor,
      id: args.id,
      now: Date.now(),
      reason: args.reason,
    });
  },
  returns: adminCommunityPostItemValidator,
});
