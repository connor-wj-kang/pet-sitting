import type { PaginationOptions } from "convex/server";
import type { Infer } from "convex/values";

import { literals } from "convex-helpers/validators";
import { v } from "convex/values";
import { z } from "zod";

import type { Doc } from "../../_generated/dataModel";
import type { communityAiReviewStatusValidator } from "../schema";

import { clampInt } from "../../lib/db";
import { createAppError } from "../../lib/errors";
import { charLength } from "../../lib/text";
import schema from "../../schema";
import {
  communityModerationStatusValidator,
  communityRiskLevelValidator,
  communityVisibilityValidator,
  mediaReviewStatusValidator,
} from "../schema";

export type CommunityAiReviewStatus = Infer<
  typeof communityAiReviewStatusValidator
>;

export type CommunityModerationStatus =
  Doc<"communityPosts">["moderationStatus"];

export type CommunityPostListFilters = {
  status?: CommunityModerationStatus;
};

export type CommunityRiskLevel = Doc<"communityPosts">["moderationRisk"];

export type CommunityVisibility = Doc<"communityPosts">["visibility"];

export type MediaReviewStatus = Doc<"communityMediaReviews">["status"];

export type ModerationAction = "APPROVE" | "REJECT" | "REVIEW";

export type ModerationPolicy = {
  autoApproveText: boolean;
  blockedTerms: string[];
  requireImageReview: boolean;
};

export type ModerationResult = {
  action: ModerationAction;
  level: CommunityRiskLevel;
  matches: string[];
  reasons: string[];
};

export type WeChatSuggest = "pass" | "review" | "risky" | "unknown";

const MAX_POST_REJECT_REASON_CHARS = 200;

export const COMMUNITY_NEW_USER_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const MACHINE_MEDIA_REVIEW_TTL_MS = 30 * 60 * 1000;
export const MAX_COMMUNITY_CONTENT_CHARS = 500;
export const MAX_COMMUNITY_IMAGES = 9;
export const MAX_COMMUNITY_MILESTONE_CHARS = 24;
export const MAX_COMMUNITY_PET_LABEL_CHARS = 32;
export const MAX_COMMUNITY_PAGE_ITEMS = 100;
export const MAX_COMMUNITY_PAGINATION_ROWS_READ = 1000;
export const DEFAULT_EXPIRE_BATCH_SIZE = 50;
export const MAX_EXPIRE_BATCH_SIZE = 100;
export const DEFAULT_AI_SWEEP_LIMIT = 20;
export const MAX_AI_SWEEP_LIMIT = 100;

export const RISK_PRIORITY: Record<CommunityRiskLevel, number> = {
  HIGH: 0,
  LOW: 2,
  MEDIUM: 1,
};

export const communityMoodValidator = literals(
  "ANNIVERSARY",
  "BIRTHDAY",
  "DAILY",
  "HAPPY",
  "LOW",
  "SAD",
  "SICK",
);

export type CommunityMood = Infer<typeof communityMoodValidator>;

export const machineVerdictValidator = literals(
  "PASS",
  "REVIEW",
  "RISKY",
  "UNKNOWN",
);

export type MachineVerdict = Infer<typeof machineVerdictValidator>;

export const aiModerationDecisionValidator = literals(
  "APPROVE",
  "MANUAL_REVIEW",
  "REJECT",
);

export type AiModerationDecision = Infer<typeof aiModerationDecisionValidator>;

export const communityAuthorValidator = v.object({
  avatar: v.string(),
  id: v.id("users"),
  name: v.string(),
  ownerVerified: v.boolean(),
  studentVerified: v.boolean(),
});

export const communityPostViewValidator = v.object({
  author: communityAuthorValidator,
  content: v.string(),
  createdAt: v.string(),
  hugCount: v.number(),
  huggedByMe: v.boolean(),
  id: v.id("communityPosts"),
  images: v.array(v.string()),
  milestoneText: v.optional(v.string()),
  mine: v.boolean(),
  moderationReason: v.optional(v.string()),
  moderationStatus: communityModerationStatusValidator,
  mood: communityMoodValidator,
  petBreed: v.optional(v.string()),
  petId: v.optional(v.string()),
  petName: v.optional(v.string()),
  reviewedAt: v.optional(v.string()),
  reviewNote: v.optional(v.string()),
  riskLevel: v.optional(communityRiskLevelValidator),
  visibility: communityVisibilityValidator,
});

export type CommunityPostView = Infer<typeof communityPostViewValidator>;

export const communitySummaryValidator = v.object({
  latest: v.array(communityPostViewValidator),
  total: v.number(),
});

export type CommunitySummary = Infer<typeof communitySummaryValidator>;

export const machineImageSubmissionValidator = v.object({
  imagePath: v.string(),
  storageId: v.union(v.id("_storage"), v.null()),
  traceId: v.string(),
});

export const submissionImageInfoValidator = v.object({
  imagePath: v.string(),
  storageId: v.union(v.id("_storage"), v.null()),
  url: v.string(),
});

export type SubmissionImageInfo = Infer<typeof submissionImageInfoValidator>;

export const adminCommunityPostItemValidator = schema
  .doc("communityPosts")
  .omit("aiReviewStatus", "imageStorageIds", "imageUrls", "petId")
  .extend({
    authorAvatarUrl: v.union(v.string(), v.null()),
    authorName: v.string(),
    resolvedImageUrls: v.array(v.string()),
  });

export type AdminCommunityPostItem = Infer<
  typeof adminCommunityPostItemValidator
>;

export const toggleHugResultValidator = v.object({
  huggedByMe: v.boolean(),
  postId: v.id("communityPosts"),
});

export const createPostResultValidator = v.object({
  needsMachineReview: v.boolean(),
  post: communityPostViewValidator,
});

export const postForMachineReviewValidator = v.object({
  authorId: v.id("users"),
  content: v.string(),
  moderationStatus: communityModerationStatusValidator,
  postId: v.id("communityPosts"),
});

export type PostForMachineReview = Infer<typeof postForMachineReviewValidator>;

export const applyMachineTextReviewResultValidator = v.object({
  needsImages: v.boolean(),
  post: communityPostViewValidator,
  submissionImages: v.array(submissionImageInfoValidator),
});

export type ApplyMachineTextReviewResult = Infer<
  typeof applyMachineTextReviewResultValidator
>;

export const beginMachineImageReviewResultValidator = v.object({
  expiresAt: v.number(),
  ready: v.boolean(),
  status: communityModerationStatusValidator,
  submissionImages: v.array(submissionImageInfoValidator),
});

export type BeginMachineImageReviewResult = Infer<
  typeof beginMachineImageReviewResultValidator
>;

export const recordMachineMediaSubmissionResultValidator = v.object({
  postStatus: v.union(communityModerationStatusValidator, v.null()),
  recorded: v.boolean(),
});

export type RecordMachineMediaSubmissionResult = Infer<
  typeof recordMachineMediaSubmissionResultValidator
>;

export const handleMachineMediaResultValidator = v.object({
  postStatus: v.union(communityModerationStatusValidator, v.null()),
  reviewStatus: mediaReviewStatusValidator,
});

export const expireMachineReviewsResultValidator = v.object({
  expiredCount: v.number(),
  hasMore: v.boolean(),
});

export const postForAiModerationValidator = v.object({
  content: v.string(),
  imageUrls: v.array(v.string()),
  milestoneText: v.string(),
  mood: communityMoodValidator,
  petBreed: v.string(),
  petName: v.string(),
  postId: v.id("communityPosts"),
});

export type PostForAiModeration = Infer<typeof postForAiModerationValidator>;

export const applyAiModerationResultValidator = v.object({
  applied: v.boolean(),
});

export type ApplyAiModerationResult = Infer<
  typeof applyAiModerationResultValidator
>;

export const enqueuePendingMomentsForAiResultValidator = v.object({
  enqueuedCount: v.number(),
  skippedUnconfigured: v.boolean(),
});

const COMMUNITY_MOOD_MAP = new Map<string, CommunityMood>([
  ["ANNIVERSARY", "ANNIVERSARY"],
  ["BIRTHDAY", "BIRTHDAY"],
  ["DAILY", "DAILY"],
  ["HAPPY", "HAPPY"],
  ["LOW", "LOW"],
  ["SAD", "SAD"],
  ["SICK", "SICK"],
]);

const WECHAT_SUGGEST_MAP = new Map<string, WeChatSuggest>([
  ["pass", "pass"],
  ["review", "review"],
  ["risky", "risky"],
]);

const SUGGEST_TO_MACHINE_VERDICT: Record<WeChatSuggest, MachineVerdict> = {
  pass: "PASS",
  review: "REVIEW",
  risky: "RISKY",
  unknown: "UNKNOWN",
};

const streamCursorSchema = z.union([
  z.tuple([]),
  z.tuple([z.number().finite(), z.string().min(1)]),
]);

export const getRiskPriority = (risk: CommunityRiskLevel): number => {
  return RISK_PRIORITY[risk];
};

export const higherRisk = (
  current: CommunityRiskLevel,
  candidate: CommunityRiskLevel,
): CommunityRiskLevel => {
  return RISK_PRIORITY[candidate] < RISK_PRIORITY[current]
    ? candidate
    : current;
};

export const normalizeMood = (value: string | undefined): CommunityMood => {
  return COMMUNITY_MOOD_MAP.get((value ?? "").trim().toUpperCase()) ?? "DAILY";
};

export const normalizeOptionalMoodFilter = (
  value: string | undefined,
): CommunityMood | undefined => {
  const upper = (value ?? "").trim().toUpperCase();

  if (upper.length === 0 || upper === "ALL") {
    return undefined;
  }

  return normalizeMood(upper);
};

export const normalizeVisibility = (
  value: string | undefined,
): CommunityVisibility => {
  return (value ?? "").trim().toUpperCase() === "PRIVATE"
    ? "PRIVATE"
    : "PUBLIC";
};

export const normalizeSuggest = (value: string | undefined): WeChatSuggest => {
  return (
    WECHAT_SUGGEST_MAP.get((value ?? "").trim().toLowerCase()) ?? "unknown"
  );
};

export const suggestToMachineVerdict = (
  suggest: WeChatSuggest,
): MachineVerdict => {
  return SUGGEST_TO_MACHINE_VERDICT[suggest];
};

export const clampBatchSize = (
  raw: number | undefined,
  fallback: number,
  max: number,
): number => {
  return clampInt(raw, {
    defaultValue: fallback,
    max,
    min: 1,
  });
};

export const clampCommunityPaginationOpts = (
  paginationOpts: PaginationOptions,
): PaginationOptions => {
  const numItems = clampInt(paginationOpts.numItems, {
    defaultValue: 20,
    max: MAX_COMMUNITY_PAGE_ITEMS,
    min: 1,
  });
  const maximumRowsRead =
    paginationOpts.maximumRowsRead !== undefined &&
    Number.isFinite(paginationOpts.maximumRowsRead) &&
    paginationOpts.maximumRowsRead >= 1
      ? Math.min(
          Math.trunc(paginationOpts.maximumRowsRead),
          MAX_COMMUNITY_PAGINATION_ROWS_READ,
        )
      : MAX_COMMUNITY_PAGINATION_ROWS_READ;

  return {
    ...paginationOpts,
    maximumRowsRead,
    numItems,
  };
};

export const validatePostRejectReason = (reason: string): string => {
  const trimmed = reason.trim();

  if (
    trimmed.length === 0 ||
    charLength(trimmed) > MAX_POST_REJECT_REASON_CHARS
  ) {
    throw createAppError("VALIDATION_ERROR", "请填写驳回原因（200字以内）");
  }

  return trimmed;
};

export const validateStreamCursor = (cursor: null | string): void => {
  if (cursor === null) {
    return;
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(cursor);
  } catch {
    throw createAppError("VALIDATION_ERROR", "分页游标无效");
  }

  if (!streamCursorSchema.safeParse(parsed).success) {
    throw createAppError("VALIDATION_ERROR", "分页游标无效");
  }
};
