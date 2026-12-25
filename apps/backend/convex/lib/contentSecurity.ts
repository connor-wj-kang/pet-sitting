import type { ActionCtx } from "../_generated/server";

import { internal } from "../_generated/api";
import { env } from "../_generated/server";
import { createAppError } from "./errors";

export const CONTENT_VIOLATION_MESSAGE = "所发布内容含违规信息，请修改后重试";

export const WECHAT_CONTENT_SCENE = {
  COMMENT: 2,
  FORUM: 3,
  PROFILE: 1,
  SOCIAL_LOG: 4,
} as const;

export type TextContentCheckResult = {
  verdict: "ERROR" | "PASS" | "REVIEW" | "SKIPPED" | "UNKNOWN";
};

export type WeChatContentScene =
  (typeof WECHAT_CONTENT_SCENE)[keyof typeof WECHAT_CONTENT_SCENE];

const COMPACT_MODERATION_STRIP_PATTERN = /[\u200b-\u200d\ufeff\s\p{P}\p{S}]+/gu;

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

export const compactModerationText = (value: string): string => {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(COMPACT_MODERATION_STRIP_PATTERN, "");
};

const NORMALIZED_DEFAULT_BLOCKED_TERMS: readonly {
  normalized: string;
  term: string;
}[] = DEFAULT_BLOCKED_TERMS.map((term) => ({
  normalized: compactModerationText(term),
  term,
}));

export const parseEnvBoolFlag = (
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

export const isDeliverableWeChatOpenId = (openId: string): boolean => {
  const trimmed = openId.trim();

  return trimmed.length > 0 && !trimmed.startsWith("dev:");
};

export const isWeChatContentSecurityEnabled = (): boolean => {
  return (
    parseEnvBoolFlag(env.UGC_MACHINE_REVIEW_ENABLED, true) &&
    (env.WECHAT_APP_ID ?? "").trim().length > 0 &&
    (env.WECHAT_APP_SECRET ?? "").trim().length > 0
  );
};

export const findLocalBlockedTerms = (
  text: string,
  extraTerms: readonly string[] = [],
): string[] => {
  const compact = compactModerationText(text);

  if (compact.length === 0) {
    return [];
  }

  const matches: string[] = [];

  for (const { normalized, term } of NORMALIZED_DEFAULT_BLOCKED_TERMS) {
    if (normalized.length > 0 && compact.includes(normalized)) {
      matches.push(term);
    }
  }

  for (const rawTerm of extraTerms) {
    const normalized = compactModerationText(rawTerm);

    if (
      normalized.length > 0 &&
      compact.includes(normalized) &&
      !matches.includes(rawTerm)
    ) {
      matches.push(rawTerm);
    }
  }

  return matches;
};

export const joinContentFields = (
  fields: readonly (null | string | undefined)[],
): string => {
  return fields
    .map((field) => (field ?? "").trim())
    .filter((field) => field.length > 0)
    .join("\n");
};

export const parseContentScene = (
  raw: string | undefined,
  fallback: WeChatContentScene = WECHAT_CONTENT_SCENE.FORUM,
): WeChatContentScene => {
  const trimmed = (raw ?? "").trim();

  if (trimmed === "1") {
    return WECHAT_CONTENT_SCENE.PROFILE;
  }

  if (trimmed === "2") {
    return WECHAT_CONTENT_SCENE.COMMENT;
  }

  if (trimmed === "3") {
    return WECHAT_CONTENT_SCENE.FORUM;
  }

  if (trimmed === "4") {
    return WECHAT_CONTENT_SCENE.SOCIAL_LOG;
  }

  return fallback;
};

export const assertTextContentSafe = async (
  ctx: Pick<ActionCtx, "runAction">,
  params: {
    fields: readonly (null | string | undefined)[];
    openId: string;
    scene: WeChatContentScene;
    throwOnReview?: boolean;
  },
): Promise<TextContentCheckResult> => {
  const combined = joinContentFields(params.fields);

  if (combined.length === 0) {
    return { verdict: "PASS" };
  }

  const extraTerms = parseBlockedTermsEnv(env.UGC_BLOCKED_TERMS);

  if (findLocalBlockedTerms(combined, extraTerms).length > 0) {
    throw createAppError("VALIDATION_ERROR", CONTENT_VIOLATION_MESSAGE);
  }

  if (
    !isWeChatContentSecurityEnabled() ||
    !isDeliverableWeChatOpenId(params.openId)
  ) {
    return { verdict: "SKIPPED" };
  }

  const result = await ctx.runAction(internal.wechat.actions.checkTextContent, {
    content: combined,
    openId: params.openId.trim(),
    scene: params.scene,
  });

  if (
    result.verdict === "RISKY" ||
    (params.throwOnReview === true && result.verdict === "REVIEW")
  ) {
    throw createAppError("VALIDATION_ERROR", CONTENT_VIOLATION_MESSAGE);
  }

  return { verdict: result.verdict };
};
