import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";

import { adminMutation, adminQuery } from "../lib/functions";
import {
  adminCommunityPostItemValidator,
  approveCommunityPostAdminTx,
  buildCommunityPostsStream,
  hydrateCommunityPost,
  rejectCommunityPostAdminTx,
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

export const approvePost = adminMutation({
  args: {
    id: v.id("communityPosts"),
  },
  handler: async (ctx, args) => {
    return await approveCommunityPostAdminTx(ctx, {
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
    return await rejectCommunityPostAdminTx(ctx, {
      actor: ctx.admin.actor,
      id: args.id,
      now: Date.now(),
      reason: args.reason,
    });
  },
  returns: adminCommunityPostItemValidator,
});
