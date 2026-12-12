import { ShardedCounter } from "@convex-dev/sharded-counter";

import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

import { components } from "../_generated/api";

export const shardedCounter = new ShardedCounter<string>(
  components.shardedCounter,
);

export const communityHugCounterKey = (
  postId: Id<"communityPosts">,
): string => {
  return `communityPostHug:${postId}`;
};

export const resetCommunityHugCounter = async (
  ctx: Pick<MutationCtx, "runMutation" | "runQuery">,
  postId: Id<"communityPosts">,
): Promise<void> => {
  await shardedCounter.reset(ctx, communityHugCounterKey(postId));
};

export const clearAllCommunityHugCounters = async (
  ctx: MutationCtx,
): Promise<void> => {
  const postIds = new Set<Id<"communityPosts">>();

  for await (const post of ctx.db.query("communityPosts")) {
    postIds.add(post._id);
  }

  for await (const hug of ctx.db.query("communityPostHugs")) {
    postIds.add(hug.postId);
  }

  if (postIds.size === 0) {
    return;
  }

  await Promise.all(
    [...postIds].map((postId) =>
      shardedCounter.reset(ctx, communityHugCounterKey(postId)),
    ),
  );
};
