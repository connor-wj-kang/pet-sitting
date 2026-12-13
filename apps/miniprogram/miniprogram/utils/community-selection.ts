import type { DecoratedPost } from "./format.js";

export type SelectablePost = DecoratedPost & {
  selectOrder: number;
};

type CommunityFeedUrlOptions = {
  activeMood?: string;
  cursor?: string;
  limit?: number;
  mineOnly?: boolean;
};

type ToggleMilestoneSelectionParams = {
  maxCount?: number;
  post: SelectablePost;
  selectedMomentsById: Record<string, SelectablePost>;
  selectedPostIds: string[];
};

type ToggleMilestoneSelectionResult =
  | {
      selectedMomentsById: Record<string, SelectablePost>;
      selectedPostIds: string[];
      status: "updated";
    }
  | {
      status: "limit_reached";
    }
  | {
      status: "not_mine";
    };

const DEFAULT_FEED_LIMIT = 10;
const MAX_MILESTONE_MOMENTS = 6;

const buildCommunityFeedUrl = (options: CommunityFeedUrlOptions): string => {
  const limit = options.limit ?? DEFAULT_FEED_LIMIT;
  const parts = [`limit=${String(limit)}`];

  if (options.cursor) {
    parts.push(`cursor=${encodeURIComponent(options.cursor)}`);
  }

  if (options.activeMood && options.activeMood !== "ALL") {
    parts.push(`mood=${encodeURIComponent(options.activeMood)}`);
  }

  if (options.mineOnly) {
    parts.push("mine=true");
  }

  return `/v1/community/posts?${parts.join("&")}`;
};

const filterMilestoneSelectablePosts = <T extends { mine: boolean }>(
  posts: T[],
  selectMode: boolean,
): T[] => {
  if (!selectMode) {
    return posts;
  }

  return posts.filter((post) => post.mine);
};

const applyPostSelectionOrder = <T extends DecoratedPost>(
  posts: T[],
  selectedPostIds: string[],
): SelectablePost[] =>
  posts.map((post) => {
    const idx = post.id ? selectedPostIds.indexOf(post.id) : -1;

    return { ...post, selectOrder: idx >= 0 ? idx + 1 : 0 };
  });

const toggleMilestoneSelection = (
  params: ToggleMilestoneSelectionParams,
): ToggleMilestoneSelectionResult => {
  const {
    maxCount = MAX_MILESTONE_MOMENTS,
    post,
    selectedMomentsById,
    selectedPostIds,
  } = params;

  if (!post.id || !post.mine) {
    return { status: "not_mine" };
  }

  const nextIds = selectedPostIds.slice();
  const existingIndex = nextIds.indexOf(post.id);

  if (existingIndex >= 0) {
    nextIds.splice(existingIndex, 1);
    const remainingById: Record<string, SelectablePost> = {};

    for (const [key, value] of Object.entries(selectedMomentsById)) {
      if (key !== post.id) {
        remainingById[key] = value;
      }
    }

    return {
      selectedMomentsById: remainingById,
      selectedPostIds: nextIds,
      status: "updated",
    };
  }

  if (nextIds.length >= maxCount) {
    return { status: "limit_reached" };
  }

  nextIds.push(post.id);

  return {
    selectedMomentsById: {
      ...selectedMomentsById,
      [post.id]: post,
    },
    selectedPostIds: nextIds,
    status: "updated",
  };
};

const resolveSelectedMilestoneMoments = (
  posts: SelectablePost[],
  selectedPostIds: string[],
  selectedMomentsById: Record<string, SelectablePost>,
): SelectablePost[] => {
  const currentById: Record<string, SelectablePost> = {};

  for (const post of posts) {
    if (post.id && post.mine) {
      currentById[post.id] = post;
    }
  }

  return selectedPostIds
    .map((id) => {
      const candidate = currentById[id] ?? selectedMomentsById[id];

      return candidate?.mine ? candidate : undefined;
    })
    .filter((item): item is SelectablePost => item !== undefined);
};

export {
  applyPostSelectionOrder,
  buildCommunityFeedUrl,
  filterMilestoneSelectablePosts,
  MAX_MILESTONE_MOMENTS,
  resolveSelectedMilestoneMoments,
  toggleMilestoneSelection,
};
