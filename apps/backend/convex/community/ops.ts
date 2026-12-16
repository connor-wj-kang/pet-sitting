import { vOnCompleteArgs } from "@convex-dev/workpool";
import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";

import type { CommunityPostView } from "./model";

import { internal } from "../_generated/api";
import { internalQuery } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import { workflow } from "../lib/workflow";
import { aiWorkpool } from "../lib/workpool";
import { isZhipuAiConfigured } from "../lib/zhipu";
import {
  aiModerationDecisionValidator,
  applyAiModerationResultTx,
  applyAiModerationResultValidator,
  applyMachineTextReviewResultValidator,
  applyMachineTextReviewTx,
  beginMachineImageReviewResultValidator,
  beginMachineImageReviewTx,
  buildViewerCommunityFeedStream,
  clampBatchSize,
  clampCommunityPaginationOpts,
  collectPendingMomentsForAiTx,
  communityPostViewValidator,
  communitySummaryValidator,
  createPostResultValidator,
  createPostTx,
  DEFAULT_AI_SWEEP_LIMIT,
  enqueuePendingMomentsForAiResultValidator,
  expireMachineReviewsResultValidator,
  expireMachineReviewsTx,
  failMachineImageReviewTx,
  getCommunitySummaryData,
  getPostForAiModerationQuery,
  getPostForMachineReviewQuery,
  getPostHugCountQuery,
  getVisibleCommunityPostOrThrow,
  handleAiModerationCompleteTx,
  handleMachineMediaResultTx,
  handleMachineMediaResultValidator,
  hydrateCommunityPostView,
  hydrateCommunityPostViews,
  machineImageSubmissionValidator,
  machineVerdictValidator,
  markMachineReviewingTx,
  MAX_AI_SWEEP_LIMIT,
  normalizeOptionalMoodFilter,
  postForAiModerationValidator,
  postForMachineReviewValidator,
  reconcileMachinePost,
  recordMachineMediaSubmissionResultValidator,
  recordMachineMediaSubmissionTx,
  toggleHugResultValidator,
  toggleHugTx,
  validateStreamCursor,
} from "./model";
import {
  communityModerationStatusValidator,
  communityRiskLevelValidator,
} from "./schema";

export const listPosts = internalQuery({
  args: {
    mineOnly: v.optional(v.boolean()),
    mood: v.optional(v.string()),
    paginationOpts: paginationOptsValidator,
    viewerId: v.id("users"),
  },
  handler: async (ctx, args) => {
    validateStreamCursor(args.paginationOpts.cursor);

    const mood = normalizeOptionalMoodFilter(args.mood);
    const result = await buildViewerCommunityFeedStream(ctx, {
      mineOnly: args.mineOnly ?? false,
      mood,
      viewerId: args.viewerId,
    }).paginate(clampCommunityPaginationOpts(args.paginationOpts));

    const page = await hydrateCommunityPostViews(
      ctx,
      result.page,
      args.viewerId,
    );

    return {
      ...result,
      page,
    };
  },
  returns: paginationResultValidator(communityPostViewValidator),
});

export const getCommunitySummary = internalQuery({
  args: {
    limit: v.optional(v.number()),
    viewerId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await getCommunitySummaryData(ctx, args.viewerId, args.limit);
  },
  returns: communitySummaryValidator,
});

export const getPostDetail = internalQuery({
  args: {
    id: v.string(),
    viewerId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const post = await getVisibleCommunityPostOrThrow(
      ctx,
      args.id,
      args.viewerId,
    );

    return await hydrateCommunityPostView(ctx, post, args.viewerId);
  },
  returns: communityPostViewValidator,
});

export const toggleHug = internalMutation({
  args: {
    id: v.string(),
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await toggleHugTx(ctx, args);
  },
  returns: toggleHugResultValidator,
});

export const getPostHugCount = internalQuery({
  args: {
    postId: v.id("communityPosts"),
  },
  handler: async (ctx, args) => {
    return await getPostHugCountQuery(ctx, args.postId);
  },
  returns: v.number(),
});

export const createPost = internalMutation({
  args: {
    authorId: v.id("users"),
    content: v.string(),
    images: v.array(v.string()),
    milestoneText: v.optional(v.string()),
    mood: v.optional(v.string()),
    now: v.number(),
    petBreed: v.optional(v.string()),
    petId: v.optional(v.string()),
    petName: v.optional(v.string()),
    visibility: v.optional(v.string()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ needsMachineReview: boolean; post: CommunityPostView }> => {
    const created = await createPostTx(ctx, args);

    if (created.needsMachineReview) {
      await workflow.start(
        ctx,
        internal.community.workflows.communityMachineReviewWorkflow,
        {
          openId: created.authorOpenId,
          postId: created.post.id,
        },
      );
    } else if (created.needsAiModeration) {
      await aiWorkpool.enqueueAction(
        ctx,
        internal.community.actions.moderateMomentWithAi,
        { postId: created.post.id },
        {
          context: { postId: created.post.id },
          onComplete: internal.community.ops.onAiModerationComplete,
        },
      );
    }

    return {
      needsMachineReview: created.needsMachineReview,
      post: created.post,
    };
  },
  returns: createPostResultValidator,
});

export const getPostForMachineReview = internalQuery({
  args: {
    postId: v.id("communityPosts"),
  },
  handler: async (ctx, args) => {
    return await getPostForMachineReviewQuery(ctx, args.postId);
  },
  returns: v.union(postForMachineReviewValidator, v.null()),
});

export const applyMachineTextReview = internalMutation({
  args: {
    now: v.number(),
    postId: v.id("communityPosts"),
    reasons: v.optional(v.array(v.string())),
    verdict: machineVerdictValidator,
  },
  handler: async (ctx, args) => {
    return await applyMachineTextReviewTx(ctx, args);
  },
  returns: applyMachineTextReviewResultValidator,
});

export const beginMachineImageReview = internalMutation({
  args: {
    postId: v.id("communityPosts"),
  },
  handler: async (ctx, args) => {
    return await beginMachineImageReviewTx(ctx, {
      now: Date.now(),
      postId: args.postId,
    });
  },
  returns: beginMachineImageReviewResultValidator,
});

export const recordMachineMediaSubmission = internalMutation({
  args: {
    expiresAt: v.number(),
    imagePath: v.string(),
    now: v.number(),
    postId: v.id("communityPosts"),
    storageId: v.union(v.id("_storage"), v.null()),
    traceId: v.string(),
  },
  handler: async (ctx, args) => {
    return await recordMachineMediaSubmissionTx(ctx, args);
  },
  returns: recordMachineMediaSubmissionResultValidator,
});

export const failMachineImageReview = internalMutation({
  args: {
    postId: v.id("communityPosts"),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    return await failMachineImageReviewTx(ctx, args);
  },
  returns: v.union(communityModerationStatusValidator, v.null()),
});

export const reconcileMachinePostStep = internalMutation({
  args: {
    postId: v.id("communityPosts"),
  },
  handler: async (ctx, args) => {
    return await reconcileMachinePost(ctx, args.postId, Date.now());
  },
  returns: v.union(communityModerationStatusValidator, v.null()),
});

export const markMachineReviewing = internalMutation({
  args: {
    expiresAt: v.number(),
    now: v.number(),
    postId: v.id("communityPosts"),
    submissions: v.array(machineImageSubmissionValidator),
  },
  handler: async (ctx, args) => {
    return await markMachineReviewingTx(ctx, args);
  },
  returns: communityPostViewValidator,
});

export const handleMachineMediaResult = internalMutation({
  args: {
    errcode: v.number(),
    errmsg: v.string(),
    label: v.number(),
    now: v.number(),
    traceId: v.string(),
    verdict: machineVerdictValidator,
  },
  handler: async (ctx, args) => {
    return await handleMachineMediaResultTx(ctx, args);
  },
  returns: handleMachineMediaResultValidator,
});

export const expireMachineReviews = internalMutation({
  args: {
    batchSize: v.optional(v.number()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ expiredCount: number; hasMore: boolean }> => {
    const result = await expireMachineReviewsTx(ctx, {
      batchSize: args.batchSize,
      now: Date.now(),
    });

    if (result.hasMore) {
      await ctx.scheduler.runAfter(
        0,
        internal.community.ops.expireMachineReviews,
        {
          batchSize: result.batchSize,
        },
      );
    }

    return {
      expiredCount: result.expiredCount,
      hasMore: result.hasMore,
    };
  },
  returns: expireMachineReviewsResultValidator,
});

export const getPostForAiModeration = internalQuery({
  args: {
    postId: v.id("communityPosts"),
  },
  handler: async (ctx, args) => {
    return await getPostForAiModerationQuery(ctx, args.postId);
  },
  returns: v.union(postForAiModerationValidator, v.null()),
});

export const applyAiModerationResult = internalMutation({
  args: {
    decision: aiModerationDecisionValidator,
    model: v.string(),
    now: v.number(),
    postId: v.id("communityPosts"),
    reason: v.string(),
    riskLevel: communityRiskLevelValidator,
    userFacingNote: v.string(),
  },
  handler: async (ctx, args) => {
    return await applyAiModerationResultTx(ctx, args);
  },
  returns: applyAiModerationResultValidator,
});

export const onAiModerationComplete = internalMutation({
  args: vOnCompleteArgs(
    v.object({
      postId: v.id("communityPosts"),
    }),
  ),
  handler: async (ctx, args) => {
    if (args.result.kind === "failed") {
      console.warn(
        "Community AI moderation failed after retries:",
        args.result.error,
      );
    }

    await handleAiModerationCompleteTx(ctx, {
      postId: args.context.postId,
      result: args.result,
    });

    return null;
  },
  returns: v.null(),
});

export const enqueuePendingMomentsForAi = internalMutation({
  args: {
    limit: v.optional(v.number()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ enqueuedCount: number; skippedUnconfigured: boolean }> => {
    if (!isZhipuAiConfigured()) {
      return {
        enqueuedCount: 0,
        skippedUnconfigured: true,
      };
    }

    const limit = clampBatchSize(
      args.limit,
      DEFAULT_AI_SWEEP_LIMIT,
      MAX_AI_SWEEP_LIMIT,
    );
    const postIds = await collectPendingMomentsForAiTx(ctx, limit);

    if (postIds.length > 0) {
      await Promise.all(
        postIds.map(
          async (postId) =>
            await aiWorkpool.enqueueAction(
              ctx,
              internal.community.actions.moderateMomentWithAi,
              { postId },
              {
                context: { postId },
                onComplete: internal.community.ops.onAiModerationComplete,
              },
            ),
        ),
      );
    }

    return {
      enqueuedCount: postIds.length,
      skippedUnconfigured: false,
    };
  },
  returns: enqueuePendingMomentsForAiResultValidator,
});
