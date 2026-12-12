import type { Triggers } from "convex-helpers/server/triggers";

import { TableAggregate } from "@convex-dev/aggregate";

import type { DataModel, Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";

import { components } from "../../_generated/api";

type CommunityStatus = Doc<"communityPosts">["moderationStatus"];
type CommunityVisibility = Doc<"communityPosts">["visibility"];
type PublicCommunityNamespace = `${CommunityVisibility}:${CommunityStatus}`;

export const communityPostsAggregate = new TableAggregate<{
  DataModel: DataModel;
  Key: null;
  Namespace: CommunityStatus;
  TableName: "communityPosts";
}>(components.aggregate, {
  name: "communityPostsByStatus",
  namespace: (doc) => doc.moderationStatus,
  sortKey: () => null,
});

export const publicCommunityPostsAggregate = new TableAggregate<{
  DataModel: DataModel;
  Key: null;
  Namespace: PublicCommunityNamespace;
  TableName: "communityPosts";
}>(components.aggregate, {
  name: "publicCommunityPosts",
  namespace: (doc) => `${doc.visibility}:${doc.moderationStatus}`,
  sortKey: () => null,
});

const communityPostsTrigger = communityPostsAggregate.idempotentTrigger();
const publicCommunityPostsTrigger =
  publicCommunityPostsAggregate.idempotentTrigger();

export const registerCommunityTriggers = (
  triggers: Triggers<DataModel>,
): void => {
  triggers.register("communityPosts", async (ctx, change) => {
    if (change.operation !== "update") {
      await communityPostsTrigger(ctx, change);
      await publicCommunityPostsTrigger(ctx, change);
      return;
    }

    const statusChanged =
      change.oldDoc.moderationStatus !== change.newDoc.moderationStatus;

    if (statusChanged) {
      await communityPostsTrigger(ctx, change);
    }

    if (
      statusChanged ||
      change.oldDoc.visibility !== change.newDoc.visibility
    ) {
      await publicCommunityPostsTrigger(ctx, change);
    }
  });
};

export const clearCommunityAggregates = async (
  ctx: MutationCtx,
): Promise<void> => {
  await Promise.all([
    communityPostsAggregate.clearAll(ctx),
    publicCommunityPostsAggregate.clearAll(ctx),
  ]);
};
