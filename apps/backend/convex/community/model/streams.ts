import type { QueryStream } from "convex-helpers/server/stream";

import { mergedStream, stream } from "convex-helpers/server/stream";

import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import type {
  CommunityModerationStatus,
  CommunityMood,
  CommunityPostListFilters,
} from "./validators";

import schema from "../../schema";

const ALL_MODERATION_STATUSES: readonly CommunityModerationStatus[] = [
  "APPROVED",
  "MACHINE_REVIEWING",
  "PENDING",
  "REJECTED",
];

const NON_APPROVED_MODERATION_STATUSES: readonly CommunityModerationStatus[] = [
  "MACHINE_REVIEWING",
  "PENDING",
  "REJECTED",
];

export const buildCommunityPostsStream = (
  ctx: QueryCtx,
  filters: CommunityPostListFilters,
): QueryStream<Doc<"communityPosts">> => {
  const db = stream(ctx.db, schema);
  const { status } = filters;

  if (status === "PENDING") {
    return db
      .query("communityPosts")
      .withIndex("by_moderation_status_and_visibility_and_risk_priority", (q) =>
        q.eq("moderationStatus", "PENDING").eq("visibility", "PUBLIC"),
      )
      .order("asc");
  }

  if (status !== undefined) {
    return db
      .query("communityPosts")
      .withIndex("by_visibility_and_moderation_status", (q) =>
        q.eq("visibility", "PUBLIC").eq("moderationStatus", status),
      )
      .order("desc");
  }

  return mergedStream(
    ALL_MODERATION_STATUSES.map((moderationStatus) =>
      db
        .query("communityPosts")
        .withIndex("by_visibility_and_moderation_status", (q) =>
          q.eq("visibility", "PUBLIC").eq("moderationStatus", moderationStatus),
        )
        .order("desc"),
    ),
    ["_creationTime"],
  );
};

export const buildViewerCommunityFeedStream = (
  ctx: QueryCtx,
  options: {
    mineOnly?: boolean;
    mood?: CommunityMood;
    viewerId: Id<"users">;
  },
): QueryStream<Doc<"communityPosts">> => {
  const db = stream(ctx.db, schema);
  const { mineOnly = false, mood, viewerId } = options;

  if (mineOnly) {
    const ownRawStream =
      mood !== undefined
        ? db
            .query("communityPosts")
            .withIndex("by_mood_and_author_id", (q) =>
              q.eq("mood", mood).eq("authorId", viewerId),
            )
            .order("desc")
        : db
            .query("communityPosts")
            .withIndex("by_author_id", (q) => q.eq("authorId", viewerId))
            .order("desc");

    return mergedStream([ownRawStream], ["_creationTime"]);
  }

  const publicApprovedStream =
    mood !== undefined
      ? db
          .query("communityPosts")
          .withIndex("by_mood_and_visibility_and_moderation_status", (q) =>
            q
              .eq("mood", mood)
              .eq("visibility", "PUBLIC")
              .eq("moderationStatus", "APPROVED"),
          )
          .order("desc")
      : db
          .query("communityPosts")
          .withIndex("by_visibility_and_moderation_status", (q) =>
            q.eq("visibility", "PUBLIC").eq("moderationStatus", "APPROVED"),
          )
          .order("desc");

  const ownPrivateStream =
    mood !== undefined
      ? db
          .query("communityPosts")
          .withIndex("by_visibility_and_mood_and_author_id", (q) =>
            q
              .eq("visibility", "PRIVATE")
              .eq("mood", mood)
              .eq("authorId", viewerId),
          )
          .order("desc")
      : db
          .query("communityPosts")
          .withIndex("by_visibility_and_author_id", (q) =>
            q.eq("visibility", "PRIVATE").eq("authorId", viewerId),
          )
          .order("desc");

  const ownPublicNonApprovedStreams = NON_APPROVED_MODERATION_STATUSES.map(
    (status) =>
      mood !== undefined
        ? db
            .query("communityPosts")
            .withIndex(
              "by_moderation_status_and_mood_and_visibility_and_author_id",
              (q) =>
                q
                  .eq("moderationStatus", status)
                  .eq("mood", mood)
                  .eq("visibility", "PUBLIC")
                  .eq("authorId", viewerId),
            )
            .order("desc")
        : db
            .query("communityPosts")
            .withIndex(
              "by_moderation_status_and_visibility_and_author_id",
              (q) =>
                q
                  .eq("moderationStatus", status)
                  .eq("visibility", "PUBLIC")
                  .eq("authorId", viewerId),
            )
            .order("desc"),
  );

  return mergedStream(
    [publicApprovedStream, ownPrivateStream, ...ownPublicNonApprovedStreams],
    ["_creationTime"],
  );
};
