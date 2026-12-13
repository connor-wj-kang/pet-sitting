import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import type {
  AiModerationDecision,
  CommunityAiReviewStatus,
  CommunityModerationStatus,
  CommunityRiskLevel,
  MachineVerdict,
  MediaReviewStatus,
  ModerationPolicy,
  ModerationResult,
} from "./validators";

import { env } from "../../_generated/server";
import { createAppError } from "../../lib/errors";
import { isZhipuAiConfigured } from "../../lib/zhipu";
import {
  clampBatchSize,
  DEFAULT_EXPIRE_BATCH_SIZE,
  getRiskPriority,
  higherRisk,
  MAX_EXPIRE_BATCH_SIZE,
} from "./validators";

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

export { isZhipuAiConfigured };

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

export const isAiReviewedPost = (
  post: Pick<Doc<"communityPosts">, "aiReviewStatus" | "reviewedBy">,
): boolean => {
  return (
    post.aiReviewStatus === "REVIEWED" || post.reviewedBy.startsWith("ai:")
  );
};

export const resolveNextAiReviewStatus = (
  post: Pick<Doc<"communityPosts">, "aiReviewStatus" | "reviewedBy">,
  nextStatus: CommunityModerationStatus,
): CommunityAiReviewStatus => {
  if (isAiReviewedPost(post)) {
    return "REVIEWED";
  }

  if (nextStatus === "APPROVED" || nextStatus === "REJECTED") {
    return "SKIPPED";
  }

  return "PENDING";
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
    const policy = getModerationPolicyFromEnv();
    const local = reviewLocalContent(policy, post.content, 0);

    if (local.action === "REJECT") {
      nextStatus = "REJECTED";
      nextRisk = "HIGH";
      nextReason = local.reasons.join("；");
      nextReviewedBy = "machine";
      nextReviewedAt = now;
    } else if (local.action === "REVIEW") {
      nextStatus = "PENDING";
      nextRisk = higherRisk("MEDIUM", local.level);
      nextReason = `${local.reasons.join("；")}；图片机审通过，等待人工复核`;
      nextReviewedBy = "";
      nextReviewedAt = null;
    } else if (policy.requireImageReview) {
      nextStatus = "PENDING";
      nextRisk = "LOW";
      nextReason = "图片机审通过，等待人工复核";
      nextReviewedBy = "";
      nextReviewedAt = null;
    } else {
      nextStatus = "APPROVED";
      nextRisk = "LOW";
      nextReason = "";
      nextReviewedBy = "machine";
      nextReviewedAt = now;
    }
  }

  const nextRiskPriority = getRiskPriority(nextRisk);
  const nextAiReviewStatus = resolveNextAiReviewStatus(post, nextStatus);

  if (
    post.moderationStatus === nextStatus &&
    post.moderationReason === nextReason &&
    post.moderationRisk === nextRisk &&
    post.reviewedBy === nextReviewedBy &&
    post.reviewedAt === nextReviewedAt &&
    post.riskPriority === nextRiskPriority &&
    post.aiReviewStatus === nextAiReviewStatus
  ) {
    return nextStatus;
  }

  await ctx.db.patch("communityPosts", postId, {
    aiReviewStatus: nextAiReviewStatus,
    moderationReason: nextReason,
    moderationRisk: nextRisk,
    moderationStatus: nextStatus,
    reviewedAt: nextReviewedAt,
    reviewedBy: nextReviewedBy,
    riskPriority: nextRiskPriority,
  });

  return nextStatus;
};

export const handleMachineMediaResultTx = async (
  ctx: MutationCtx,
  args: {
    errcode: number;
    errmsg: string;
    label: number;
    now: number;
    traceId: string;
    verdict: MachineVerdict;
  },
): Promise<{
  postStatus: CommunityModerationStatus | null;
  reviewStatus: MediaReviewStatus;
}> => {
  const traceId = args.traceId.trim();
  const review = await ctx.db
    .query("communityMediaReviews")
    .withIndex("by_trace_id", (q) => q.eq("traceId", traceId))
    .unique();

  if (!review) {
    throw createAppError("NOT_FOUND", "图片审核记录不存在");
  }

  if (review.status === "PENDING" && args.now >= review.expiresAt) {
    await ctx.db.patch("communityMediaReviews", review._id, {
      status: "EXPIRED",
      updatedAt: args.now,
    });
    const postStatus = await reconcileMachinePost(ctx, review.postId, args.now);

    return {
      postStatus,
      reviewStatus: "EXPIRED",
    };
  }

  if (review.status !== "PENDING") {
    const postStatus = await reconcileMachinePost(ctx, review.postId, args.now);

    return {
      postStatus,
      reviewStatus: review.status,
    };
  }

  let nextReviewStatus: MediaReviewStatus;

  switch (args.verdict) {
    case "PASS": {
      nextReviewStatus = "PASS";
      break;
    }
    case "REVIEW": {
      nextReviewStatus = "REVIEW";
      break;
    }
    case "RISKY": {
      nextReviewStatus = "RISKY";
      break;
    }
    case "UNKNOWN": {
      nextReviewStatus = "ERROR";
      break;
    }
  }

  await ctx.db.patch("communityMediaReviews", review._id, {
    errcode: args.errcode,
    errmsg: args.errmsg.trim(),
    label: args.label,
    status: nextReviewStatus,
    suggest: args.verdict,
    updatedAt: args.now,
  });

  const postStatus = await reconcileMachinePost(ctx, review.postId, args.now);

  return {
    postStatus,
    reviewStatus: nextReviewStatus,
  };
};

export const expireMachineReviewsTx = async (
  ctx: MutationCtx,
  args: {
    batchSize?: number;
    now: number;
  },
): Promise<{ batchSize: number; expiredCount: number; hasMore: boolean }> => {
  const batchSize = clampBatchSize(
    args.batchSize,
    DEFAULT_EXPIRE_BATCH_SIZE,
    MAX_EXPIRE_BATCH_SIZE,
  );
  const overdue = await ctx.db
    .query("communityMediaReviews")
    .withIndex("by_status_and_expires_at", (q) =>
      q.eq("status", "PENDING").lte("expiresAt", args.now),
    )
    .take(batchSize + 1);

  const hasMore = overdue.length > batchSize;
  const batch = hasMore ? overdue.slice(0, batchSize) : overdue;
  const affectedPosts = new Set<Id<"communityPosts">>();

  for (const review of batch) {
    await ctx.db.patch("communityMediaReviews", review._id, {
      status: "EXPIRED",
      updatedAt: args.now,
    });
    affectedPosts.add(review.postId);
  }

  for (const postId of affectedPosts) {
    await reconcileMachinePost(ctx, postId, args.now);
  }

  return {
    batchSize,
    expiredCount: batch.length,
    hasMore,
  };
};

export const applyAiModerationResultTx = async (
  ctx: MutationCtx,
  args: {
    decision: AiModerationDecision;
    model: string;
    now: number;
    postId: Id<"communityPosts">;
    reason: string;
    riskLevel: CommunityRiskLevel;
    userFacingNote: string;
  },
): Promise<{ applied: boolean }> => {
  const post = await ctx.db.get("communityPosts", args.postId);

  if (
    !post ||
    post.visibility !== "PUBLIC" ||
    post.moderationStatus !== "PENDING" ||
    isAiReviewedPost(post)
  ) {
    return { applied: false };
  }

  const trimmedModel = args.model.trim();
  const reviewer = trimmedModel.length > 0 ? `ai:${trimmedModel}` : "ai:zhipu";
  const trimmedReason = args.reason.trim();
  const riskPriority = getRiskPriority(args.riskLevel);

  switch (args.decision) {
    case "APPROVE": {
      await ctx.db.patch("communityPosts", post._id, {
        aiReviewStatus: "REVIEWED",
        moderationReason:
          trimmedReason.length > 0
            ? `AI初审建议通过（待人工复核）：${trimmedReason}`
            : "AI初审建议通过，等待人工复核",
        moderationRisk: args.riskLevel,
        moderationStatus: "PENDING",
        reviewedAt: args.now,
        reviewedBy: reviewer,
        reviewNote: "",
        riskPriority,
      });
      break;
    }
    case "MANUAL_REVIEW": {
      await ctx.db.patch("communityPosts", post._id, {
        aiReviewStatus: "REVIEWED",
        moderationReason: `AI建议人工复核：${trimmedReason}`,
        moderationRisk: args.riskLevel,
        moderationStatus: "PENDING",
        reviewedAt: args.now,
        reviewedBy: reviewer,
        riskPriority,
      });
      break;
    }
    case "REJECT": {
      const note =
        args.userFacingNote.trim().length > 0
          ? args.userFacingNote.trim()
          : "内容暂不符合社区规范，请修改后重新发布";

      await ctx.db.patch("communityPosts", post._id, {
        aiReviewStatus: "REVIEWED",
        moderationReason: trimmedReason,
        moderationRisk: args.riskLevel,
        moderationStatus: "REJECTED",
        reviewedAt: args.now,
        reviewedBy: reviewer,
        reviewNote: note,
        riskPriority,
      });
      break;
    }
  }

  return { applied: true };
};

export const collectPendingMomentsForAiTx = async (
  ctx: MutationCtx,
  limit: number,
): Promise<Id<"communityPosts">[]> => {
  const postIds: Id<"communityPosts">[] = [];
  const aiBuckets: readonly ("PENDING" | undefined)[] = ["PENDING", undefined];

  for (const aiStatus of aiBuckets) {
    const remaining = limit - postIds.length;

    if (remaining <= 0) {
      return postIds;
    }

    const candidates = await ctx.db
      .query("communityPosts")
      .withIndex("by_moderation_status_and_ai_review_status", (q) =>
        q.eq("moderationStatus", "PENDING").eq("aiReviewStatus", aiStatus),
      )
      .take(remaining);

    for (const post of candidates) {
      if (post.visibility !== "PUBLIC") {
        await ctx.db.patch("communityPosts", post._id, {
          aiReviewStatus: "SKIPPED",
        });
        continue;
      }

      if (post.reviewedBy.startsWith("ai:")) {
        await ctx.db.patch("communityPosts", post._id, {
          aiReviewStatus: "REVIEWED",
        });
        continue;
      }

      postIds.push(post._id);
    }
  }

  return postIds;
};
