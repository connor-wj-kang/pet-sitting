import { v } from "convex/values";

import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import type { ZhipuClientConfig, ZhipuFetchLike } from "../lib/zhipu";
import type { FetchLike } from "../wechat/client";
import type {
  AiModerationDecision,
  CommunityPostView,
  MachineVerdict,
  SubmissionImageInfo,
  WeChatSuggest,
} from "./model";

import { internal } from "../_generated/api";
import { env, internalAction } from "../_generated/server";
import {
  callZhipuChat,
  extractModelJson,
  getZhipuClientConfigFromEnv,
  readZhipuStringField,
} from "../lib/zhipu";
import {
  callWeChatApiWithTokenRetry,
  DEFAULT_WECHAT_API_BASE_URL,
  isWeChatRecord,
  readWeChatIntField,
  readWeChatStringField,
} from "../wechat/client";
import {
  aiModerationDecisionValidator,
  communityPostViewValidator,
  MACHINE_MEDIA_REVIEW_TTL_MS,
  normalizeSuggest,
  suggestToMachineVerdict,
} from "./model";

export type MomentModerationPromptInput = {
  content: string;
  imageCount: number;
  milestoneText: string;
  mood: string;
  petName: string;
};

export type WeChatSecurityClientConfig = {
  apiBaseUrl: string;
  appId: string;
  appSecret: string;
  scene: number;
};

export type ZhipuModerationResult = {
  decision: AiModerationDecision;
  model: string;
  reason: string;
  riskLevel: "HIGH" | "LOW" | "MEDIUM";
  userFacingNote: string;
};

const DEFAULT_WECHAT_SCENE = 3;
const MAX_ZHIPU_VISION_IMAGES = 4;
const WECHAT_ENCODING_AES_KEY_PATTERN = /^[A-Za-z0-9+/]{43}$/;
const HTTP_OR_DATA_IMAGE_PATTERN = /^(?:https?:\/\/|data:image\/)/i;
const HTTP_URL_PATTERN = /^https?:\/\/\S+$/i;

export const MOMENT_MODERATION_SYSTEM_PROMPT = `你是「喂宠到家 · 毛孩子时光册」的内容安全审核助手。
时光册是一个无评论区的安静宠物纪念空间，主人会在这里用图文记录毛孩子的生日、纪念日、快乐日常，也会记录毛孩子生病养病、想念离世宠物或自己情绪低落的时刻。

审核判定标准（务必精准，避免误杀正常情感内容）：
1. APPROVE（通过）：
   - 正常的宠物照片、居家生活照、喂食遛狗日常、生日/纪念日庆祝。
   - 正常的毛孩子生病护理/复查记录（只要没有令人不适的血腥/开放性创口特写）。
   - 对毛孩子的想念、难过、宠物离世悼念、主人工作疲惫/情绪小低落等真实温和的情感表达（注意：不得将正常的伤感或思念误判为自残风险）。
2. REJECT（拒绝）：
   - 色情低俗、裸露挑逗、暴力血腥、虐待或伤害动物、恐怖惊悚画面。
   - 明显的血腥伤口特写或令大众强烈不适的病理特写照片。
   - 涉政敏感、违法违禁品、赌博诈骗、涉毒、明确的自杀自残诱导。
   - 明显的站外引流或垃圾广告（微信号、手机号、二维码收款/加群、刷单、卖假药/私下导流交易）。
3. MANUAL_REVIEW（转人工复核）：
   - 图文存在明显歧义、图片极度模糊无法辨认但文字疑似高风险、或你无法确定是否违规时，请保守选择 MANUAL_REVIEW。

只返回严格合法的 JSON 对象，不要包含任何 Markdown 代码块或多余文字：
{
  "decision": "APPROVE 或 REJECT 或 MANUAL_REVIEW",
  "riskLevel": "LOW 或 MEDIUM 或 HIGH",
  "reason": "给审核后台看的简短中文判断依据（10-40字）",
  "userFacingNote": "当 decision 为 REJECT 时，给主人看的温和修改提示（15-40字）；APPROVE 或 MANUAL_REVIEW 时返回空字符串"
}`;

const nonEmptyOr = (value: string, fallback: string): string => {
  const trimmed = value.trim();

  return trimmed.length > 0 ? trimmed : fallback;
};

export const getWeChatSecurityClientConfigFromEnv =
  (): null | WeChatSecurityClientConfig => {
    const appId = (env.WECHAT_APP_ID ?? "").trim();
    const appSecret = (env.WECHAT_APP_SECRET ?? "").trim();

    if (appId.length === 0 || appSecret.length === 0) {
      return null;
    }

    const baseUrl = (env.WECHAT_CONTENT_SECURITY_API_BASE_URL ?? "")
      .trim()
      .replace(/\/+$/, "");

    return {
      apiBaseUrl: baseUrl.length > 0 ? baseUrl : DEFAULT_WECHAT_API_BASE_URL,
      appId,
      appSecret,
      scene: DEFAULT_WECHAT_SCENE,
    };
  };

export const hasWeChatCallbackConfigFromEnv = (): boolean => {
  const token = (env.WECHAT_CONTENT_SECURITY_TOKEN ?? "").trim();

  if (token.length === 0) {
    return false;
  }

  const rawAesKey = (env.WECHAT_CONTENT_SECURITY_AES_KEY ?? "").trim();

  if (
    rawAesKey.length > 0 &&
    !WECHAT_ENCODING_AES_KEY_PATTERN.test(rawAesKey)
  ) {
    return false;
  }

  return true;
};

export const callWeChatSecurityApi = async (
  ctx: Pick<ActionCtx, "runMutation" | "runQuery">,
  config: WeChatSecurityClientConfig,
  path: string,
  payload: Record<string, unknown>,
  nowMs: number,
  fetchFn: FetchLike = fetch,
): Promise<Record<string, unknown>> => {
  return await callWeChatApiWithTokenRetry(
    ctx,
    config,
    {
      errorLabel: "wechat content security",
      path,
      payload,
    },
    nowMs,
    fetchFn,
  );
};

export const checkWeChatText = async (
  ctx: Pick<ActionCtx, "runMutation" | "runQuery">,
  config: WeChatSecurityClientConfig,
  openId: string,
  content: string,
  nowMs: number,
  fetchFn: FetchLike = fetch,
): Promise<{ label: number; suggest: WeChatSuggest; traceId: string }> => {
  const response = await callWeChatSecurityApi(
    ctx,
    config,
    "/wxa/msg_sec_check",
    {
      content,
      openid: openId,
      scene: config.scene,
      version: 2,
    },
    nowMs,
    fetchFn,
  );
  const errcode = readWeChatIntField(response, ["errcode"]);
  const errmsg = readWeChatStringField(response, ["errmsg"]);
  const traceId = readWeChatStringField(response, ["trace_id"]);

  if (errcode === 87014) {
    return {
      label: 0,
      suggest: "risky",
      traceId,
    };
  }

  if (errcode !== 0) {
    throw new Error(`wechat msg_sec_check: ${String(errcode)} ${errmsg}`);
  }

  const resultNode = isWeChatRecord(response.result) ? response.result : {};

  return {
    label: readWeChatIntField(resultNode, ["label"]),
    suggest: normalizeSuggest(readWeChatStringField(resultNode, ["suggest"])),
    traceId,
  };
};

export const submitWeChatImages = async (
  ctx: Pick<ActionCtx, "runMutation" | "runQuery">,
  config: WeChatSecurityClientConfig,
  openId: string,
  imageUrls: readonly string[],
  nowMs: number,
  fetchFn: FetchLike = fetch,
): Promise<{ traceId: string; url: string }[]> => {
  const submissions: { traceId: string; url: string }[] = [];

  for (const imageUrl of imageUrls) {
    const response = await callWeChatSecurityApi(
      ctx,
      config,
      "/wxa/media_check_async",
      {
        media_type: 2,
        media_url: imageUrl,
        openid: openId,
        scene: config.scene,
        version: 2,
      },
      nowMs,
      fetchFn,
    );
    const errcode = readWeChatIntField(response, ["errcode"]);
    const errmsg = readWeChatStringField(response, ["errmsg"]);
    const traceId = readWeChatStringField(response, ["trace_id"]);

    if (errcode !== 0) {
      throw new Error(`wechat media_check_async: ${String(errcode)} ${errmsg}`);
    }

    if (traceId.length === 0) {
      throw new Error("wechat media_check_async returned an empty trace id");
    }

    submissions.push({ traceId, url: imageUrl });
  }

  return submissions;
};

export const buildMomentModerationUserPrompt = (
  input: MomentModerationPromptInput,
): string => {
  const content = nonEmptyOr(input.content, "（无文字，纯图片分享）");

  return [
    `情绪印记：${input.mood}`,
    `关联毛孩子：${nonEmptyOr(input.petName, "未填写")}`,
    `里程碑标签：${nonEmptyOr(input.milestoneText, "无")}`,
    `附带图片数量：${String(input.imageCount)} 张`,
    `正文内容：${content}`,
    "请结合文字与所有附带图片综合判断，并严格输出审核结果 JSON。",
  ].join("\n");
};

export const moderateMomentWithZhipu = async (
  config: ZhipuClientConfig,
  input: MomentModerationPromptInput,
  imageUrls: readonly string[],
  fetchFn: ZhipuFetchLike = fetch,
): Promise<ZhipuModerationResult> => {
  const promptText = buildMomentModerationUserPrompt(input);
  const validImages = imageUrls
    .map((url) => url.trim())
    .filter((url) => HTTP_OR_DATA_IMAGE_PATTERN.test(url))
    .slice(0, MAX_ZHIPU_VISION_IMAGES);

  let model = config.textModel;
  let userContent: unknown = promptText;

  if (validImages.length > 0) {
    model = config.visionModel;
    userContent = [
      { text: promptText, type: "text" },
      ...validImages.map((url) => ({
        image_url: { url },
        type: "image_url",
      })),
    ];
  }

  const raw = await callZhipuChat(
    config,
    {
      max_tokens: 260,
      messages: [
        { content: MOMENT_MODERATION_SYSTEM_PROMPT, role: "system" },
        { content: userContent, role: "user" },
      ],
      model,
      temperature: 0.1,
    },
    fetchFn,
  );
  const parsed = extractModelJson(raw);
  const rawDecision = readZhipuStringField(parsed, ["decision"]).toUpperCase();
  const decision: AiModerationDecision =
    rawDecision === "APPROVE" || rawDecision === "REJECT"
      ? rawDecision
      : "MANUAL_REVIEW";
  const rawRisk = readZhipuStringField(parsed, ["riskLevel"]).toUpperCase();
  const riskLevel: "HIGH" | "LOW" | "MEDIUM" =
    rawRisk === "HIGH" || rawRisk === "LOW" ? rawRisk : "MEDIUM";

  return {
    decision,
    model,
    reason: readZhipuStringField(parsed, ["reason"]),
    riskLevel,
    userFacingNote: readZhipuStringField(parsed, ["userFacingNote"]),
  };
};

export const runMachineReview = internalAction({
  args: {
    openId: v.string(),
    postId: v.id("communityPosts"),
  },
  handler: async (ctx, args): Promise<CommunityPostView | null> => {
    const now = Date.now();
    const postInfo: null | {
      authorId: Id<"users">;
      content: string;
      moderationStatus:
        "APPROVED" | "MACHINE_REVIEWING" | "PENDING" | "REJECTED";
      postId: Id<"communityPosts">;
    } = await ctx.runQuery(internal.community.ops.getPostForMachineReview, {
      postId: args.postId,
    });

    if (postInfo === null) {
      return null;
    }

    const fallback = async (reason: string): Promise<CommunityPostView> => {
      const updated: {
        needsImages: boolean;
        post: CommunityPostView;
        submissionImages: SubmissionImageInfo[];
      } = await ctx.runMutation(internal.community.ops.applyMachineTextReview, {
        now,
        postId: args.postId,
        reasons: [reason],
        verdict: "UNKNOWN",
      });

      return updated.post;
    };

    const clientConfig = getWeChatSecurityClientConfigFromEnv();

    if (clientConfig === null) {
      return await fallback("机器审核配置不完整，转人工复核");
    }

    let verdict: MachineVerdict = "PASS";

    if (postInfo.content.trim().length > 0) {
      try {
        const textResult = await checkWeChatText(
          ctx,
          clientConfig,
          args.openId,
          postInfo.content,
          now,
        );

        verdict = suggestToMachineVerdict(textResult.suggest);
      } catch (error) {
        console.warn("WeChat text security check failed:", error);

        return await fallback("文字机器审核服务暂时不可用，转人工复核");
      }
    }

    const textApplied: {
      needsImages: boolean;
      post: CommunityPostView;
      submissionImages: SubmissionImageInfo[];
    } = await ctx.runMutation(internal.community.ops.applyMachineTextReview, {
      now,
      postId: args.postId,
      verdict,
    });

    if (!textApplied.needsImages) {
      return textApplied.post;
    }

    if (!hasWeChatCallbackConfigFromEnv()) {
      return await fallback("图片机器审核未配置回调验签，转人工复核");
    }

    const urls = textApplied.submissionImages.map((item) => item.url.trim());

    if (urls.some((url) => !HTTP_URL_PATTERN.test(url))) {
      return await fallback("图片机器审核未配置公网访问地址，转人工复核");
    }

    let submitted: { traceId: string; url: string }[];

    try {
      submitted = await submitWeChatImages(
        ctx,
        clientConfig,
        args.openId,
        urls,
        now,
      );
    } catch (error) {
      console.warn("WeChat image security submission failed:", error);

      return await fallback("图片机器审核提交失败，转人工复核");
    }

    if (submitted.length !== textApplied.submissionImages.length) {
      return await fallback("图片机器审核返回结果不完整，转人工复核");
    }

    const submissions = textApplied.submissionImages.map((item, index) => ({
      imagePath: item.imagePath,
      storageId: item.storageId,
      traceId: submitted[index]?.traceId ?? "",
    }));

    const marked: CommunityPostView = await ctx.runMutation(
      internal.community.ops.markMachineReviewing,
      {
        expiresAt: now + MACHINE_MEDIA_REVIEW_TTL_MS,
        now,
        postId: args.postId,
        submissions,
      },
    );

    return marked;
  },
  returns: v.union(communityPostViewValidator, v.null()),
});

export const moderateMomentWithAi = internalAction({
  args: {
    postId: v.id("communityPosts"),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    applied: boolean;
    decision: AiModerationDecision | null;
    reason: string;
  }> => {
    const config = getZhipuClientConfigFromEnv();

    if (config === null) {
      return {
        applied: false,
        decision: null,
        reason: "ZHIPU_API_KEY not configured",
      };
    }

    const post: null | {
      content: string;
      imageUrls: string[];
      milestoneText: string;
      mood: string;
      petName: string;
      postId: Id<"communityPosts">;
    } = await ctx.runQuery(internal.community.ops.getPostForAiModeration, {
      postId: args.postId,
    });

    if (post === null) {
      return {
        applied: false,
        decision: null,
        reason: "post not eligible for AI moderation",
      };
    }

    const verdict = await moderateMomentWithZhipu(
      config,
      {
        content: post.content,
        imageCount: post.imageUrls.length,
        milestoneText: post.milestoneText,
        mood: post.mood,
        petName: post.petName,
      },
      post.imageUrls,
    );

    const appliedResult: { applied: boolean } = await ctx.runMutation(
      internal.community.ops.applyAiModerationResult,
      {
        decision: verdict.decision,
        model: verdict.model,
        now: Date.now(),
        postId: args.postId,
        reason: verdict.reason,
        riskLevel: verdict.riskLevel,
        userFacingNote: verdict.userFacingNote,
      },
    );

    return {
      applied: appliedResult.applied,
      decision: verdict.decision,
      reason: verdict.reason,
    };
  },
  returns: v.object({
    applied: v.boolean(),
    decision: v.union(aiModerationDecisionValidator, v.null()),
    reason: v.string(),
  }),
});
