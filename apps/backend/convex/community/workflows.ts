import { v } from "convex/values";

import type {
  ApplyMachineTextReviewResult,
  BeginMachineImageReviewResult,
  CommunityModerationStatus,
  MachineVerdict,
  PostForMachineReview,
} from "./model";

import { internal } from "../_generated/api";
import { workflow } from "../lib/workflow";
import { communityModerationStatusValidator } from "./schema";

const MACHINE_REVIEW_STEP_RETRY = {
  base: 2,
  initialBackoffMs: 1000,
  maxAttempts: 3,
} as const;

export const communityMachineReviewWorkflow = workflow.define({
  args: {
    openId: v.string(),
    postId: v.id("communityPosts"),
  },
  handler: async (
    step,
    args,
  ): Promise<{
    moderationStatus: CommunityModerationStatus | null;
    submittedImages: number;
  }> => {
    const postInfo: null | PostForMachineReview = await step.runQuery(
      internal.community.ops.getPostForMachineReview,
      { postId: args.postId },
      { name: "load-post" },
    );

    if (postInfo === null || postInfo.moderationStatus !== "PENDING") {
      return {
        moderationStatus: postInfo?.moderationStatus ?? null,
        submittedImages: 0,
      };
    }

    let verdict: MachineVerdict;
    let fallbackReason: string | undefined;
    let checkedAt: number;

    try {
      const textStep = await step.runAction(
        internal.community.actions.checkMachineTextStep,
        {
          content: postInfo.content,
          openId: args.openId,
        },
        {
          name: "check-text",
          retry: MACHINE_REVIEW_STEP_RETRY,
        },
      );

      checkedAt = textStep.checkedAt;

      if (textStep.kind === "fallback") {
        verdict = "UNKNOWN";
        fallbackReason = textStep.reason;
      } else {
        verdict = textStep.verdict;
      }
    } catch {
      const status: CommunityModerationStatus | null = await step.runMutation(
        internal.community.ops.failMachineImageReview,
        {
          postId: args.postId,
          reason: "文字机器审核服务暂时不可用，转人工复核",
        },
        { name: "fallback-text" },
      );

      return {
        moderationStatus: status,
        submittedImages: 0,
      };
    }

    const textApplied: ApplyMachineTextReviewResult = await step.runMutation(
      internal.community.ops.applyMachineTextReview,
      {
        now: checkedAt,
        postId: args.postId,
        reasons: fallbackReason !== undefined ? [fallbackReason] : undefined,
        verdict,
      },
      { name: "apply-text-review" },
    );

    if (!textApplied.needsImages) {
      return {
        moderationStatus: textApplied.post.moderationStatus,
        submittedImages: 0,
      };
    }

    const prepared: BeginMachineImageReviewResult = await step.runMutation(
      internal.community.ops.beginMachineImageReview,
      { postId: args.postId },
      { name: "begin-image-review" },
    );

    if (!prepared.ready) {
      return {
        moderationStatus: prepared.status,
        submittedImages: 0,
      };
    }

    let submittedImages = 0;

    for (const [index, image] of prepared.submissionImages.entries()) {
      try {
        await step.runAction(
          internal.community.actions.submitSingleMachineImage,
          {
            expiresAt: prepared.expiresAt,
            imagePath: image.imagePath,
            openId: args.openId,
            postId: args.postId,
            storageId: image.storageId,
            url: image.url,
          },
          {
            name: `submit-image-${String(index)}`,
            retry: MACHINE_REVIEW_STEP_RETRY,
          },
        );
        submittedImages += 1;
      } catch {
        const status: CommunityModerationStatus | null = await step.runMutation(
          internal.community.ops.failMachineImageReview,
          {
            postId: args.postId,
            reason: "图片机器审核提交失败，转人工复核",
          },
          { name: `fallback-image-${String(index)}` },
        );

        return {
          moderationStatus: status,
          submittedImages,
        };
      }
    }

    const finalStatus: CommunityModerationStatus | null =
      await step.runMutation(
        internal.community.ops.reconcileMachinePostStep,
        { postId: args.postId },
        { name: "reconcile-post" },
      );

    return {
      moderationStatus: finalStatus,
      submittedImages,
    };
  },
  returns: v.object({
    moderationStatus: v.union(communityModerationStatusValidator, v.null()),
    submittedImages: v.number(),
  }),
});
