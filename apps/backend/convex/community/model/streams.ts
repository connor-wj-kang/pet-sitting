import type { QueryStream } from "convex-helpers/server/stream";

import { mergedStream, stream } from "convex-helpers/server/stream";

import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import type { CommunityMood, CommunityPostListFilters } from "./validators";

import schema from "../../schema";

export const buildCommunityPostsStream = (
  ctx: QueryCtx,
  filters: CommunityPostListFilters,
): QueryStream<Doc<"communityPosts">> => {
  const db = stream(ctx.db, schema);
  const { status } = filters;

  const baseStream =
    status === "PENDING"
      ? db
          .query("communityPosts")
          .withIndex("by_moderation_status_and_risk_priority", (q) =>
            q.eq("moderationStatus", "PENDING"),
          )
          .order("asc")
      : status !== undefined
        ? mergedStream(
            [0, 1, 2].map((priority) =>
              db
                .query("communityPosts")
                .withIndex("by_moderation_status_and_risk_priority", (q) =>
                  q.eq("moderationStatus", status).eq("riskPriority", priority),
                )
                .order("desc"),
            ),
            ["_creationTime"],
          )
        : db.query("communityPosts").order("desc");

  return baseStream.filterWith(async (doc) => doc.visibility === "PUBLIC");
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

  if (mineOnly) {
    return mergedStream([ownRawStream], ["_creationTime"]);
  }

  const publicStream =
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

  const ownDisjointStream = ownRawStream.filterWith(async (doc) => {
    return doc.visibility !== "PUBLIC" || doc.moderationStatus !== "APPROVED";
  });

  return mergedStream([publicStream, ownDisjointStream], ["_creationTime"]);
};
