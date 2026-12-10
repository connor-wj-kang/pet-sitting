import type { QueryStream } from "convex-helpers/server/stream";
import type { Infer } from "convex/values";

import { mergedStream, stream } from "convex-helpers/server/stream";
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

import { env } from "../_generated/server";
import { createAppError } from "../lib/errors";
import { STORAGE_REF_PREFIX } from "../lib/media";
import { charLength } from "../lib/text";
import { toIsoString } from "../lib/time";
import { publicCommunityPostsAggregate } from "../lib/triggers";
import {
  communityModerationStatusValidator,
  communityRiskLevelValidator,
  communityVisibilityValidator,
} from "../lib/validators";
import schema from "../schema";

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
type CommunityModerationStatus = Doc<"communityPosts">["moderationStatus"];
type CommunityPostListFilters = {
  status?: CommunityModerationStatus;
};

type CommunityRiskLevel = Doc<"communityPosts">["moderationRisk"];

type CommunityVisibility = Doc<"communityPosts">["visibility"];

type MediaReviewStatus = Doc<"communityMediaReviews">["status"];

const MAX_POST_REJECT_REASON_CHARS = 200;
const NEW_USER_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_SUMMARY_LIMIT = 3;
const MAX_SUMMARY_LIMIT = 20;

const PHONE_PATTERN = /(?:86)?1[3-9]\d{9}/;
const ID_PATTERN = /\d{17}[\dx]/;
const URL_PATTERN =
  /(https?:\/\/|www\.|[a-z0-9-]+\.(?:com|cn|net|org|io|me|top|xyz)\b)/i;
const WHITESPACE_OR_PUNCT_OR_SYMBOL_PATTERN = /[\s\p{P}\p{S}\u3000]/u;

export const DEFAULT_BLOCKED_TERMS: readonly string[] = [
  "色情",
  "裸聊",
  "约炮",
  "成人视频",
  "涉黄",
  "赌博",
  "博彩",
  "六合彩",
  "洗钱",
  "刷单",
  "杀猪盘",
  "诈骗",
  "毒品",
  "冰毒",
  "海洛因",
  "大麻",
  "摇头丸",
  "枪支",
  "弹药",
  "炸药",
  "雷管",
  "代开发票",
  "办假证",
  "假证",
  "黑客",
  "木马",
  "钓鱼网站",
  "虐猫",
  "虐狗",
  "毒狗",
  "捕杀",
  "活体投喂",
];

export const REVIEW_TERMS: readonly string[] = [
  "微信",
  "vx",
  "威信",
  "薇信",
  "加我",
  "私聊",
  "手机号",
  "留个电话",
  "扫码",
  "二维码",
  "支付宝",
  "转账",
  "闲鱼",
  "淘宝",
  "私下交易",
  "现金交易",
  "加群",
  "招代理",
  "兼职",
  "出售",
  "转让",
  "代购",
  "配种",
  "繁殖",
  "活体",
];

export const RISK_PRIORITY: Record<CommunityRiskLevel, number> = {
  HIGH: 0,
  LOW: 2,
  MEDIUM: 1,
};

export const COMMUNITY_NEW_USER_WINDOW_MS = NEW_USER_WINDOW_MS;
export const MACHINE_MEDIA_REVIEW_TTL_MS = 30 * 60 * 1000;
export const MAX_COMMUNITY_CONTENT_CHARS = 500;
export const MAX_COMMUNITY_IMAGES = 9;
export const MAX_COMMUNITY_MILESTONE_CHARS = 24;

export const communityMoodValidator = v.union(
  v.literal("ANNIVERSARY"),
  v.literal("BIRTHDAY"),
  v.literal("DAILY"),
  v.literal("HAPPY"),
  v.literal("LOW"),
  v.literal("SAD"),
  v.literal("SICK"),
);

export type CommunityMood = Infer<typeof communityMoodValidator>;

export const machineVerdictValidator = v.union(
  v.literal("PASS"),
  v.literal("REVIEW"),
  v.literal("RISKY"),
  v.literal("UNKNOWN"),
);

export type MachineVerdict = Infer<typeof machineVerdictValidator>;

export const aiModerationDecisionValidator = v.union(
  v.literal("APPROVE"),
  v.literal("MANUAL_REVIEW"),
  v.literal("REJECT"),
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
  switch ((value ?? "").trim().toUpperCase()) {
    case "ANNIVERSARY": {
      return "ANNIVERSARY";
    }
    case "BIRTHDAY": {
      return "BIRTHDAY";
    }
    case "HAPPY": {
      return "HAPPY";
    }
    case "LOW": {
      return "LOW";
    }
    case "SAD": {
      return "SAD";
    }
    case "SICK": {
      return "SICK";
    }
    default: {
      return "DAILY";
    }
  }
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

export const parseEnvBool = (
  raw: string | undefined,
  fallback: boolean,
): boolean => {
  const trimmed = (raw ?? "").trim();

  if (trimmed.length === 0) {
    return fallback;
  }

  const lower = trimmed.toLowerCase();

  return lower === "1" || lower === "true" || lower === "yes";
};

export const parseBlockedTermsEnv = (raw: string | undefined): string[] => {
  const trimmed = (raw ?? "").trim();

  if (trimmed.length === 0) {
    return [];
  }

  return trimmed
    .split(",")
    .map((term) => term.trim())
    .filter((term) => term.length > 0);
};

export const getDefaultModerationPolicy = (): ModerationPolicy => {
  return {
    autoApproveText: false,
    blockedTerms: [...DEFAULT_BLOCKED_TERMS],
    requireImageReview: true,
  };
};

export const getModerationPolicyFromEnv = (): ModerationPolicy => {
  const extraBlocked = parseBlockedTermsEnv(env.UGC_BLOCKED_TERMS);

  return {
    autoApproveText: parseEnvBool(env.UGC_AUTO_APPROVE_TEXT, false),
    blockedTerms: [...DEFAULT_BLOCKED_TERMS, ...extraBlocked],
    requireImageReview: parseEnvBool(env.UGC_REQUIRE_IMAGE_REVIEW, true),
  };
};

export const isWeChatMachineReviewEnabled = (): boolean => {
  return (
    parseEnvBool(env.UGC_MACHINE_REVIEW_ENABLED, false) &&
    (env.WECHAT_APP_ID ?? "").trim().length > 0 &&
    (env.WECHAT_APP_SECRET ?? "").trim().length > 0
  );
};

export const isZhipuAiConfigured = (): boolean => {
  return (env.ZHIPU_API_KEY ?? "").trim().length > 0;
};

export const compactModerationText = (value: string): string => {
  let result = "";

  for (const ch of value.toLowerCase()) {
    const code = ch.codePointAt(0);

    if (
      code === undefined ||
      code === 0x200b ||
      code === 0x200c ||
      code === 0x200d ||
      code === 0xfeff
    ) {
      continue;
    }

    const normalizedChar =
      code >= 0xff01 && code <= 0xff5e
        ? String.fromCodePoint(code - 0xfee0)
        : ch;

    if (WHITESPACE_OR_PUNCT_OR_SYMBOL_PATTERN.test(normalizedChar)) {
      continue;
    }

    result += normalizedChar;
  }

  return result;
};

export const widthNormalizeText = (value: string): string => {
  let result = "";

  for (const ch of value.toLowerCase()) {
    const code = ch.codePointAt(0);

    if (code === undefined) {
      continue;
    }

    if (code >= 0xff01 && code <= 0xff5e) {
      result += String.fromCodePoint(code - 0xfee0);
    } else if (code === 0x3000) {
      result += " ";
    } else {
      result += ch;
    }
  }

  return result;
};

const appendUnique = (values: string[], value: string): void => {
  if (!values.includes(value)) {
    values.push(value);
  }
};

export const reviewLocalContent = (
  policy: ModerationPolicy,
  content: string,
  imageCount: number,
): ModerationResult => {
  const compact = compactModerationText(content);
  const blockedList =
    policy.blockedTerms.length > 0
      ? policy.blockedTerms
      : DEFAULT_BLOCKED_TERMS;
  const matches: string[] = [];

  for (const term of blockedList) {
    const normalized = compactModerationText(term);

    if (normalized.length > 0 && compact.includes(normalized)) {
      matches.push(term);
    }
  }

  if (matches.length > 0) {
    return {
      action: "REJECT",
      level: "HIGH",
      matches,
      reasons: ["内容包含平台禁止的违法、低俗或伤害动物信息"],
    };
  }

  const reasons: string[] = [];
  let level: CommunityRiskLevel = "LOW";

  if (URL_PATTERN.test(widthNormalizeText(content))) {
    reasons.push("包含外部链接或站外导流信息");
    level = "MEDIUM";
  }

  if (PHONE_PATTERN.test(compact)) {
    reasons.push("疑似包含手机号等联系方式");

    if (level === "LOW") {
      level = "MEDIUM";
    }
  }

  if (ID_PATTERN.test(compact)) {
    reasons.push("疑似包含身份证号等敏感个人信息");
    level = "HIGH";
  }

  for (const term of REVIEW_TERMS) {
    if (compact.includes(compactModerationText(term))) {
      appendUnique(reasons, "包含站外联系或交易引导");

      if (level === "LOW") {
        level = "MEDIUM";
      }

      break;
    }
  }

  if (imageCount > 0 && policy.requireImageReview) {
    reasons.push("包含图片，需人工复核图片内容");

    if (level === "LOW") {
      level = "MEDIUM";
    }
  }

  if (reasons.length > 0) {
    return {
      action: "REVIEW",
      level,
      matches: [],
      reasons,
    };
  }

  return {
    action: "APPROVE",
    level: "LOW",
    matches: [],
    reasons: [],
  };
};

export const reviewContent = (
  policy: ModerationPolicy,
  content: string,
  imageCount: number,
): ModerationResult => {
  const local = reviewLocalContent(policy, content, imageCount);

  if (local.action !== "APPROVE") {
    return local;
  }

  if (!policy.autoApproveText) {
    return {
      action: "REVIEW",
      level: "MEDIUM",
      matches: [],
      reasons: ["新动态需人工审核"],
    };
  }

  return local;
};

export const pickMachineReason = (
  reasons: readonly string[] | undefined,
  fallback: string,
): string => {
  if (reasons) {
    for (const reason of reasons) {
      const trimmed = reason.trim();

      if (trimmed.length > 0) {
        return trimmed;
      }
    }
  }

  return fallback;
};

export const adminCommunityPostItemValidator = v.object({
  _creationTime: v.number(),
  _id: v.id("communityPosts"),
  authorAvatarUrl: v.union(v.string(), v.null()),
  authorId: v.id("users"),
  authorName: v.string(),
  content: v.string(),
  hugCount: v.number(),
  milestoneText: v.string(),
  moderationReason: v.string(),
  moderationRisk: communityRiskLevelValidator,
  moderationStatus: communityModerationStatusValidator,
  mood: v.string(),
  petBreed: v.string(),
  petName: v.string(),
  resolvedImageUrls: v.array(v.string()),
  reviewedAt: v.union(v.number(), v.null()),
  reviewedBy: v.string(),
  reviewNote: v.string(),
  riskPriority: v.number(),
  visibility: communityVisibilityValidator,
});

export type AdminCommunityPostItem = Infer<
  typeof adminCommunityPostItemValidator
>;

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

export const getCommunityPostOrThrow = async (
  ctx: MutationCtx | QueryCtx,
  id: Id<"communityPosts">,
): Promise<Doc<"communityPosts">> => {
  const existing = await ctx.db.get("communityPosts", id);

  if (!existing) {
    throw createAppError("NOT_FOUND", "动态不存在");
  }

  return existing;
};

export const getVisibleCommunityPostOrThrow = async (
  ctx: MutationCtx | QueryCtx,
  rawId: string,
  viewerId: Id<"users">,
): Promise<Doc<"communityPosts">> => {
  const trimmed = rawId.trim();

  if (trimmed.length === 0) {
    throw createAppError("VALIDATION_ERROR", "时光卡 ID 无效");
  }

  const normalizedId = ctx.db.normalizeId("communityPosts", trimmed);

  if (normalizedId === null) {
    throw createAppError("NOT_FOUND", "这张时光卡不存在");
  }

  const existing = await ctx.db.get("communityPosts", normalizedId);

  if (!existing) {
    throw createAppError("NOT_FOUND", "这张时光卡不存在");
  }

  const isMine = existing.authorId === viewerId;
  const visibility = normalizeVisibility(existing.visibility);

  if (
    !isMine &&
    (existing.moderationStatus !== "APPROVED" || visibility !== "PUBLIC")
  ) {
    throw createAppError("NOT_FOUND", "这张时光卡未公开");
  }

  return existing;
};

const resolveAuthorAvatarUrl = async (
  ctx: MutationCtx | QueryCtx,
  author: Doc<"users"> | null,
): Promise<null | string> => {
  if (!author) {
    return null;
  }

  if (author.avatarStorageId !== null) {
    const storageUrl = await ctx.storage.getUrl(author.avatarStorageId);

    if (storageUrl !== null) {
      return storageUrl;
    }
  }

  const trimmedUrl = author.avatarUrl.trim();

  return trimmedUrl.length > 0 ? trimmedUrl : null;
};

export const resolvePostImageUrls = async (
  ctx: MutationCtx | QueryCtx,
  post: Doc<"communityPosts">,
): Promise<string[]> => {
  const storageUrls = await Promise.all(
    post.imageStorageIds.map(
      async (storageId) => await ctx.storage.getUrl(storageId),
    ),
  );
  const seen = new Set<string>();
  const resolved: string[] = [];

  for (const url of storageUrls) {
    if (url !== null && url.length > 0 && !seen.has(url)) {
      seen.add(url);
      resolved.push(url);
    }
  }

  for (const rawUrl of post.imageUrls) {
    const trimmed = rawUrl.trim();

    if (trimmed.length > 0 && !seen.has(trimmed)) {
      seen.add(trimmed);
      resolved.push(trimmed);
    }
  }

  return resolved;
};

export const resolvePostSubmissionImages = async (
  ctx: MutationCtx | QueryCtx,
  post: Doc<"communityPosts">,
): Promise<SubmissionImageInfo[]> => {
  const storageEntries = await Promise.all(
    post.imageStorageIds.map(async (storageId) => {
      const url = (await ctx.storage.getUrl(storageId)) ?? "";

      return {
        imagePath: `${STORAGE_REF_PREFIX}${storageId}`,
        storageId,
        url,
      };
    }),
  );
  const urlEntries: SubmissionImageInfo[] = [];

  for (const rawUrl of post.imageUrls) {
    const trimmed = rawUrl.trim();

    if (trimmed.length > 0) {
      urlEntries.push({
        imagePath: trimmed,
        storageId: null,
        url: trimmed,
      });
    }
  }

  return [...storageEntries, ...urlEntries];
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

  if (!Array.isArray(parsed)) {
    throw createAppError("VALIDATION_ERROR", "分页游标无效");
  }

  if (parsed.length === 0) {
    return;
  }

  if (
    parsed.length !== 2 ||
    typeof parsed[0] !== "number" ||
    !Number.isFinite(parsed[0]) ||
    typeof parsed[1] !== "string" ||
    parsed[1].length === 0
  ) {
    throw createAppError("VALIDATION_ERROR", "分页游标无效");
  }
};

export const buildCommunityPostsStream = (
  ctx: QueryCtx,
  filters: CommunityPostListFilters,
): QueryStream<Doc<"communityPosts">> => {
  const db = stream(ctx.db, schema);
  const { status } = filters;

  if (status === "PENDING") {
    return db
      .query("communityPosts")
      .withIndex("by_moderation_status_and_risk_priority", (q) =>
        q.eq("moderationStatus", "PENDING"),
      )
      .order("asc");
  }

  if (status !== undefined) {
    return mergedStream(
      [0, 1, 2].map((priority) =>
        db
          .query("communityPosts")
          .withIndex("by_moderation_status_and_risk_priority", (q) =>
            q.eq("moderationStatus", status).eq("riskPriority", priority),
          )
          .order("desc"),
      ),
      ["_creationTime"],
    );
  }

  return db.query("communityPosts").order("desc");
};

export const buildViewerCommunityFeedStream = (
  ctx: QueryCtx,
  options: {
    mood?: CommunityMood;
    viewerId: Id<"users">;
  },
): QueryStream<Doc<"communityPosts">> => {
  const db = stream(ctx.db, schema);
  const { mood, viewerId } = options;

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

  const ownDisjointStream = ownRawStream.filterWith(async (doc) => {
    return doc.visibility !== "PUBLIC" || doc.moderationStatus !== "APPROVED";
  });

  return mergedStream([publicStream, ownDisjointStream], ["_creationTime"]);
};

export const buildPendingMomentsForAiStream = (
  ctx: MutationCtx | QueryCtx,
): QueryStream<Doc<"communityPosts">> => {
  const db = stream(ctx.db, schema);

  return mergedStream(
    (["PENDING", "MACHINE_REVIEWING"] as const).map((status) =>
      db
        .query("communityPosts")
        .withIndex("by_moderation_status_and_risk_priority", (q) =>
          q.eq("moderationStatus", status),
        )
        .order("asc"),
    ),
    ["riskPriority", "_creationTime"],
  );
};

export const hydrateCommunityPost = async (
  ctx: MutationCtx | QueryCtx,
  post: Doc<"communityPosts">,
): Promise<AdminCommunityPostItem> => {
  const [author, resolvedImageUrls] = await Promise.all([
    ctx.db.get("users", post.authorId),
    resolvePostImageUrls(ctx, post),
  ]);
  const authorAvatarUrl = await resolveAuthorAvatarUrl(ctx, author);

  return {
    _creationTime: post._creationTime,
    _id: post._id,
    authorAvatarUrl,
    authorId: post.authorId,
    authorName: author?.name ?? "",
    content: post.content,
    hugCount: post.hugCount,
    milestoneText: post.milestoneText,
    moderationReason: post.moderationReason,
    moderationRisk: post.moderationRisk,
    moderationStatus: post.moderationStatus,
    mood: post.mood,
    petBreed: post.petBreed,
    petName: post.petName,
    resolvedImageUrls,
    reviewedAt: post.reviewedAt,
    reviewedBy: post.reviewedBy,
    reviewNote: post.reviewNote,
    riskPriority: post.riskPriority,
    visibility: post.visibility,
  };
};

export const hydrateCommunityPostView = async (
  ctx: MutationCtx | QueryCtx,
  post: Doc<"communityPosts">,
  viewerId: Id<"users">,
): Promise<CommunityPostView> => {
  const [author, images, hug] = await Promise.all([
    ctx.db.get("users", post.authorId),
    resolvePostImageUrls(ctx, post),
    ctx.db
      .query("communityPostHugs")
      .withIndex("by_post_id_and_user_id", (q) =>
        q.eq("postId", post._id).eq("userId", viewerId),
      )
      .unique(),
  ]);
  const avatar = (await resolveAuthorAvatarUrl(ctx, author)) ?? "";
  const mine = post.authorId === viewerId;
  const exposeModeration = mine && post.moderationStatus !== "APPROVED";

  const view: CommunityPostView = {
    author: {
      avatar,
      id: post.authorId,
      name: author?.name ?? "",
      ownerVerified: author?.ownerVerified ?? false,
      studentVerified: author?.studentVerified ?? false,
    },
    content: post.content,
    createdAt: toIsoString(post._creationTime),
    hugCount: post.hugCount,
    huggedByMe: hug !== null,
    id: post._id,
    images,
    mine,
    moderationStatus: post.moderationStatus,
    mood: normalizeMood(post.mood),
    visibility: normalizeVisibility(post.visibility),
  };

  if (post.petId !== undefined && post.petId !== null) {
    view.petId = post.petId;
  }

  if (post.petName.length > 0) {
    view.petName = post.petName;
  }

  if (post.petBreed.length > 0) {
    view.petBreed = post.petBreed;
  }

  if (post.milestoneText.length > 0) {
    view.milestoneText = post.milestoneText;
  }

  if (exposeModeration) {
    if (post.moderationReason.length > 0) {
      view.moderationReason = post.moderationReason;
    }

    view.riskLevel = post.moderationRisk;

    if (post.reviewNote.length > 0) {
      view.reviewNote = post.reviewNote;
    }

    if (post.reviewedAt !== null) {
      view.reviewedAt = toIsoString(post.reviewedAt);
    }
  }

  return view;
};

export const getCommunitySummaryData = async (
  ctx: QueryCtx,
  viewerId: Id<"users">,
  rawLimit?: number,
): Promise<CommunitySummary> => {
  const limit =
    rawLimit !== undefined && rawLimit > 0 && rawLimit <= MAX_SUMMARY_LIMIT
      ? Math.floor(rawLimit)
      : DEFAULT_SUMMARY_LIMIT;

  const [total, latestDocs] = await Promise.all([
    publicCommunityPostsAggregate.count(ctx, {
      namespace: "PUBLIC:APPROVED",
    }),
    ctx.db
      .query("communityPosts")
      .withIndex("by_visibility_and_moderation_status", (q) =>
        q.eq("visibility", "PUBLIC").eq("moderationStatus", "APPROVED"),
      )
      .order("desc")
      .take(limit),
  ]);

  const latest = await Promise.all(
    latestDocs.map(
      async (post) => await hydrateCommunityPostView(ctx, post, viewerId),
    ),
  );

  return { latest, total };
};

export const reconcileMachinePost = async (
  ctx: MutationCtx,
  postId: Id<"communityPosts">,
  now: number,
): Promise<CommunityModerationStatus | null> => {
  const post = await ctx.db.get("communityPosts", postId);

  if (!post) {
    return null;
  }

  if (post.moderationStatus !== "MACHINE_REVIEWING") {
    return post.moderationStatus;
  }

  const counts: Record<MediaReviewStatus, number> = {
    ERROR: 0,
    EXPIRED: 0,
    PASS: 0,
    PENDING: 0,
    REVIEW: 0,
    RISKY: 0,
  };

  for await (const review of ctx.db
    .query("communityMediaReviews")
    .withIndex("by_post_id_and_status", (q) => q.eq("postId", postId))) {
    counts[review.status] += 1;
  }

  let nextStatus: CommunityModerationStatus = "MACHINE_REVIEWING";
  let nextRisk: CommunityRiskLevel = "MEDIUM";
  let nextReason = "图片机器审核中";
  let nextReviewedBy = "";
  let nextReviewedAt: null | number = null;

  if (counts.RISKY > 0) {
    nextStatus = "REJECTED";
    nextRisk = "HIGH";
    nextReason = "图片机器审核未通过";
    nextReviewedBy = "machine";
    nextReviewedAt = now;
  } else if (counts.PENDING > 0) {
    nextStatus = "MACHINE_REVIEWING";
  } else if (counts.REVIEW > 0 || counts.ERROR > 0 || counts.EXPIRED > 0) {
    nextStatus = "PENDING";
    nextReason = "图片机器审核结果不确定，转人工复核";
  } else if (counts.PASS > 0) {
    nextStatus = "APPROVED";
    nextRisk = "LOW";
    nextReason = "";
    nextReviewedBy = "machine";
    nextReviewedAt = now;
  }

  const nextRiskPriority = getRiskPriority(nextRisk);

  if (
    post.moderationStatus === nextStatus &&
    post.moderationReason === nextReason &&
    post.moderationRisk === nextRisk &&
    post.reviewedBy === nextReviewedBy &&
    post.reviewedAt === nextReviewedAt &&
    post.riskPriority === nextRiskPriority
  ) {
    return nextStatus;
  }

  await ctx.db.patch("communityPosts", postId, {
    moderationReason: nextReason,
    moderationRisk: nextRisk,
    moderationStatus: nextStatus,
    reviewedAt: nextReviewedAt,
    reviewedBy: nextReviewedBy,
    riskPriority: nextRiskPriority,
  });

  return nextStatus;
};
