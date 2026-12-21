import type { SelectablePost } from "@miniprogram-legacy/utils/community-selection";

import {
  applyPostSelectionOrder,
  buildCommunityFeedUrl,
  filterMilestoneSelectablePosts,
  MAX_MILESTONE_MOMENTS,
  resolveSelectedMilestoneMoments,
  toggleMilestoneSelection,
} from "@miniprogram-legacy/utils/community-selection";
import { decoratePost } from "@miniprogram-legacy/utils/format";
import { describe, expect, it } from "vitest";

const makePost = (
  overrides: {
    content?: string;
    id?: string;
    mine?: boolean;
    mood?: string;
    selectOrder?: number;
  } = {},
): SelectablePost => ({
  ...decoratePost({
    content: overrides.content ?? "晒太阳",
    id: overrides.id,
    mine: overrides.mine,
    mood: overrides.mood ?? "HAPPY",
  }),
  selectOrder: overrides.selectOrder ?? 0,
});

describe("community milestone selection helpers", () => {
  it("builds community feed URLs with mine=true only when requested", () => {
    expect(buildCommunityFeedUrl({})).toBe("/v1/community/posts?limit=10");
    expect(
      buildCommunityFeedUrl({
        activeMood: "ALL",
        cursor: "",
        limit: 10,
        mineOnly: false,
      }),
    ).toBe("/v1/community/posts?limit=10");
    expect(
      buildCommunityFeedUrl({
        activeMood: "BIRTHDAY",
        cursor: '[123,"post_1"]',
        limit: 20,
        mineOnly: true,
      }),
    ).toBe(
      "/v1/community/posts?limit=20&cursor=%5B123%2C%22post_1%22%5D&mood=BIRTHDAY&mine=true",
    );
  });

  it("filters out other users' posts in select mode while keeping all in browse mode", () => {
    const minePost = makePost({ id: "p_mine", mine: true });
    const otherPost = makePost({ id: "p_other", mine: false });

    expect(
      filterMilestoneSelectablePosts([minePost, otherPost], false),
    ).toEqual([minePost, otherPost]);
    expect(filterMilestoneSelectablePosts([minePost, otherPost], true)).toEqual(
      [minePost],
    );
  });

  it("assigns 1-based selection order and ignores posts without id", () => {
    const p1 = makePost({ id: "p1", mine: true });
    const p2 = makePost({ id: "p2", mine: true });
    const noId = makePost({ mine: true });

    const ordered = applyPostSelectionOrder([p1, p2, noId], ["p2", "p1"]);

    expect(ordered.map((item) => item.selectOrder)).toEqual([2, 1, 0]);
  });

  it("blocks selecting other users' posts or posts without an id", () => {
    const otherPost = makePost({ id: "p_other", mine: false });
    const noIdPost = makePost({ mine: true });

    expect(
      toggleMilestoneSelection({
        post: otherPost,
        selectedMomentsById: {},
        selectedPostIds: [],
      }),
    ).toEqual({ status: "not_mine" });
    expect(
      toggleMilestoneSelection({
        post: noIdPost,
        selectedMomentsById: {},
        selectedPostIds: [],
      }),
    ).toEqual({ status: "not_mine" });
  });

  it("adds, removes, and enforces max selection count for own posts", () => {
    let selectedPostIds: string[] = [];
    let selectedMomentsById: Record<string, SelectablePost> = {};

    for (let i = 1; i <= MAX_MILESTONE_MOMENTS; i += 1) {
      const post = makePost({ id: `p${String(i)}`, mine: true });
      const res = toggleMilestoneSelection({
        post,
        selectedMomentsById,
        selectedPostIds,
      });

      expect(res.status).toBe("updated");

      if (res.status === "updated") {
        selectedPostIds = res.selectedPostIds;
        selectedMomentsById = res.selectedMomentsById;
      }
    }

    expect(selectedPostIds).toEqual(["p1", "p2", "p3", "p4", "p5", "p6"]);

    const seventh = makePost({ id: "p7", mine: true });
    expect(
      toggleMilestoneSelection({
        post: seventh,
        selectedMomentsById,
        selectedPostIds,
      }),
    ).toEqual({ status: "limit_reached" });

    const removed = toggleMilestoneSelection({
      post: makePost({ id: "p2", mine: true }),
      selectedMomentsById,
      selectedPostIds,
    });

    expect(removed.status).toBe("updated");

    if (removed.status === "updated") {
      expect(removed.selectedPostIds).toEqual(["p1", "p3", "p4", "p5", "p6"]);
      expect(removed.selectedMomentsById.p2).toBeUndefined();
      expect(removed.selectedMomentsById.p1?.id).toBe("p1");
    }
  });

  it("resolves selected own moments across mood filters and drops non-mine entries", () => {
    const freshMine = makePost({ content: "最新文案", id: "p1", mine: true });
    const cachedMine = makePost({
      content: "其它心情里已选",
      id: "p2",
      mine: true,
      mood: "BIRTHDAY",
    });
    const forgedOther = makePost({ id: "p_other", mine: false });
    const noId = makePost({ mine: true });

    const resolved = resolveSelectedMilestoneMoments(
      [freshMine, forgedOther, noId],
      ["p2", "p1", "p_other", "missing"],
      {
        p1: makePost({ content: "旧文案", id: "p1", mine: true }),
        p2: cachedMine,
        p_other: forgedOther,
      },
    );

    expect(resolved.map((item) => item.id)).toEqual(["p2", "p1"]);
    expect(resolved[1]?.content).toBe("最新文案");
  });
});
