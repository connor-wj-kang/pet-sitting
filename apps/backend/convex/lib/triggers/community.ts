import type { Doc } from "../../_generated/dataModel";

import { defineTrackedAggregate } from "./helpers";

type CommunityStatus = Doc<"communityPosts">["moderationStatus"];
type CommunityVisibility = Doc<"communityPosts">["visibility"];
type PublicCommunityNamespace = `${CommunityVisibility}:${CommunityStatus}`;

export const communityPostsAggregate = defineTrackedAggregate<
  "communityPosts",
  CommunityStatus
>({
  name: "communityPostsByStatus",
  namespace: (doc) => doc.moderationStatus,
  table: "communityPosts",
});

export const publicCommunityPostsAggregate = defineTrackedAggregate<
  "communityPosts",
  PublicCommunityNamespace
>({
  name: "publicCommunityPosts",
  namespace: (doc) => `${doc.visibility}:${doc.moderationStatus}`,
  table: "communityPosts",
});
