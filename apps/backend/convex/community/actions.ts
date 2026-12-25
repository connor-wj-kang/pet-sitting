import { cbc } from "@noble/ciphers/aes.js";
import { v } from "convex/values";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { decodeBase64 } from "hono/utils/encode";
import { z } from "zod";

import type { ActionCtx } from "../_generated/server";
import type { ZhipuClientConfig, ZhipuFetchLike } from "../lib/zhipu";
import type { FetchLike } from "../wechat/client";
import type {
  AiModerationDecision,
  ApplyAiModerationResult,
  CommunityRiskLevel,
  MachineVerdict,
  PostForAiModeration,
  WeChatSuggest,
} from "./model";

import { internal } from "../_generated/api";
import { env, internalAction } from "../_generated/server";
import { bytesToHex, encodeUtf8 } from "../lib/crypto";
import { parseAppError } from "../lib/errors";
import {
  callZhipuChat,
  extractModelJson,
  getZhipuClientConfigFromEnv,
  nonEmptyOr,
  zhipuStringFieldSchema,
} from "../lib/zhipu";
import {
  callWeChatApiWithTokenRetry,
  readWeChatAppConfigFromEnv,
  weChatIntSchema,
  weChatJsonRecordSchema,
  weChatStringSchema,
} from "../wechat/client";
import {
  aiModerationDecisionValidator,
  hasWeChatCallbackConfigFromEnv,
  higherRisk,
  machineVerdictValidator,
  MAX_COMMUNITY_IMAGES,
  normalizeSuggest,
  suggestToMachineVerdict,
} from "./model";

export { hasWeChatCallbackConfigFromEnv };

export type MomentModerationPromptInput = {
  content: string;
  imageCount: number;
  milestoneText: string;
  mood: string;
  petBreed?: string;
  petName: string;
};

export type WeChatCallbackConfig = {
  aesKey?: Uint8Array<ArrayBuffer>;
  appId: string;
  maxAgeMs: number;
  token: string;
};

export type WeChatCallbackNotification = {
  appId: string;
  errcode: number;
  errmsg: string;
  event: string;
  label: number;
  suggest: WeChatSuggest;
  traceId: string;
};

export type WeChatCallbackQueryParams = {
  echostr?: string;
  encryptType?: string;
  msgSignature?: string;
  nonce?: string;
  signature?: string;
  timestamp?: string;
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
  riskLevel: CommunityRiskLevel;
  userFacingNote: string;
};

const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const DEFAULT_CALLBACK_MAX_AGE_MS = 10 * 60 * 1000;
const DEFAULT_WECHAT_SCENE = 3;
const HTTP_OR_DATA_IMAGE_PATTERN = /^(?:https?:\/\/|data:image\/)/i;
const INTEGER_PATTERN = /^\d+$/;
const MAX_CALLBACK_BODY_BYTES = 64 * 1024;
const MAX_ZHIPU_VISION_IMAGES = 4;
const TEXT_DECODER = new TextDecoder();
const WECHAT_AES_BLOCK_BYTES = 16;
const WECHAT_ENCODING_AES_KEY_PATTERN = /^[A-Za-z0-9+/]{43}$/;
const WECHAT_PKCS7_MAX_PADDING = 32;

const XML_PARSER = new XMLParser({
  ignoreAttributes: true,
  parseTagValue: false,
  trimValues: true,
});

const optionalWeChatStringSchema = z
  .union([z.string(), z.number().finite()])
  .transform((value) => String(value).trim())
  .optional()
  .catch(undefined);

const optionalWeChatIntSchema = z
  .union([
    z
      .number()
      .finite()
      .transform((value) => Math.trunc(value)),
    z
      .string()
      .transform((value) => Number.parseInt(value.trim(), 10))
      .refine((value) => Number.isFinite(value)),
  ])
  .optional()
  .catch(undefined);

const weChatMsgSecCheckResponseSchema = z.object({
  errcode: weChatIntSchema,
  errmsg: weChatStringSchema,
  result: z
    .object({
      label: weChatIntSchema,
      suggest: weChatStringSchema,
    })
    .catch({ label: 0, suggest: "" }),
  trace_id: weChatStringSchema,
});

const weChatMediaCheckResponseSchema = z.object({
  errcode: weChatIntSchema,
  errmsg: weChatStringSchema,
  trace_id: weChatStringSchema,
});

const callbackEnvelopeSchema = z.object({
  Encrypt: optionalWeChatStringSchema,
  encrypt: optionalWeChatStringSchema,
});

const callbackPayloadSchema = z.object({
  AppID: optionalWeChatStringSchema,
  appId: optionalWeChatStringSchema,
  appid: optionalWeChatStringSchema,
  errCode: optionalWeChatIntSchema,
  errcode: optionalWeChatIntSchema,
  errMsg: optionalWeChatStringSchema,
  errmsg: optionalWeChatStringSchema,
  Event: optionalWeChatStringSchema,
  event: optionalWeChatStringSchema,
  MsgType: optionalWeChatStringSchema,
  msgType: optionalWeChatStringSchema,
  result: z
    .object({
      label: weChatIntSchema,
      suggest: weChatStringSchema,
    })
    .catch({ label: 0, suggest: "" }),
  trace_id: optionalWeChatStringSchema,
  traceId: optionalWeChatStringSchema,
});

const zhipuModerationResponseSchema = z.object({
  decision: zhipuStringFieldSchema.transform((value): AiModerationDecision => {
    const upper = value.toUpperCase();

    return upper === "APPROVE" || upper === "REJECT" ? upper : "MANUAL_REVIEW";
  }),
  reason: zhipuStringFieldSchema,
  riskLevel: zhipuStringFieldSchema.transform((value): CommunityRiskLevel => {
    const upper = value.toUpperCase();

    return upper === "HIGH" || upper === "LOW" ? upper : "MEDIUM";
  }),
  userFacingNote: zhipuStringFieldSchema,
});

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
  "userFacingNote": "当 decision 为 REJECT 时，固定返回「所发布内容含违规信息，请修改后重试」；APPROVE 或 MANUAL_REVIEW 时返回空字符串"
}`;

export const getWeChatSecurityClientConfigFromEnv =
  (): null | WeChatSecurityClientConfig => {
    const base = readWeChatAppConfigFromEnv(
      env.WECHAT_CONTENT_SECURITY_API_BASE_URL,
    );

    return base === null ? null : { ...base, scene: DEFAULT_WECHAT_SCENE };
  };

export const computeWeChatSignature = async (
  ...parts: string[]
): Promise<string> => {
  const joined = [...parts].sort().join("");
  const digest = await crypto.subtle.digest("SHA-1", encodeUtf8(joined));

  return bytesToHex(new Uint8Array(digest));
};

export const timingSafeEqualStrings = (
  expected: string,
  actual: string,
): boolean => {
  if (expected.length === 0 || actual.length === 0) {
    return false;
  }

  const expectedBytes = encodeUtf8(expected);
  const actualBytes = encodeUtf8(actual);

  if (expectedBytes.byteLength !== actualBytes.byteLength) {
    return false;
  }

  let diff = 0;

  for (let index = 0; index < expectedBytes.byteLength; index += 1) {
    diff |= (expectedBytes[index] ?? 0) ^ (actualBytes[index] ?? 0);
  }

  return diff === 0;
};

export const decodeWeChatAesKey = (
  encodingAesKey: string,
): Uint8Array<ArrayBuffer> => {
  const trimmed = encodingAesKey.trim();

  if (trimmed.length === 0) {
    throw new Error("WECHAT_CONTENT_SECURITY_AES_KEY is empty");
  }

  if (!WECHAT_ENCODING_AES_KEY_PATTERN.test(trimmed)) {
    throw new Error(
      "WECHAT_CONTENT_SECURITY_AES_KEY must be a 43-character EncodingAESKey",
    );
  }

  return decodeBase64(`${trimmed}=`);
};

export const unpadWeChatPkcs7 = (value: Uint8Array): Uint8Array => {
  if (
    value.byteLength === 0 ||
    value.byteLength % WECHAT_AES_BLOCK_BYTES !== 0
  ) {
    throw new Error("invalid PKCS7 payload length");
  }

  const padding = value.at(-1);

  if (
    padding === undefined ||
    padding === 0 ||
    padding > WECHAT_PKCS7_MAX_PADDING ||
    padding > value.byteLength
  ) {
    throw new Error("invalid PKCS7 padding");
  }

  for (
    let index = value.byteLength - padding;
    index < value.byteLength;
    index += 1
  ) {
    if (value[index] !== padding) {
      throw new Error("invalid PKCS7 padding");
    }
  }

  return value.subarray(0, value.byteLength - padding);
};

export const decryptWeChatCallbackPayload = (
  aesKey: Uint8Array,
  encryptedBase64: string,
): { appId: string; message: string } => {
  const compactBase64 = encryptedBase64.replace(/\s+/gu, "");

  if (
    compactBase64.length === 0 ||
    compactBase64.length % 4 !== 0 ||
    !BASE64_PATTERN.test(compactBase64)
  ) {
    throw new Error("encrypted callback has an invalid length");
  }

  const ciphertext = decodeBase64(compactBase64);

  if (
    ciphertext.byteLength === 0 ||
    ciphertext.byteLength % WECHAT_AES_BLOCK_BYTES !== 0
  ) {
    throw new Error("encrypted callback has an invalid length");
  }

  const iv = aesKey.subarray(0, WECHAT_AES_BLOCK_BYTES);
  const decrypted = cbc(aesKey, iv, { disablePadding: true }).decrypt(
    ciphertext,
  );
  const unpadded = unpadWeChatPkcs7(decrypted);

  if (unpadded.byteLength < 20) {
    throw new Error("encrypted callback payload is too short");
  }

  const messageLength = new DataView(
    unpadded.buffer,
    unpadded.byteOffset,
    unpadded.byteLength,
  ).getUint32(16, false);

  if (unpadded.byteLength < 20 + messageLength) {
    throw new Error("encrypted callback message length is invalid");
  }

  return {
    appId: TEXT_DECODER.decode(unpadded.subarray(20 + messageLength)).trim(),
    message: TEXT_DECODER.decode(unpadded.subarray(20, 20 + messageLength)),
  };
};

export const parseCallbackBodyObject = (
  rawBody: string,
): Record<string, unknown> => {
  const trimmed = rawBody.trim();

  if (trimmed.length === 0) {
    throw new Error("callback body is empty");
  }

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    const parsed = weChatJsonRecordSchema.safeParse(JSON.parse(trimmed));

    if (!parsed.success) {
      throw new Error("callback JSON root must be an object");
    }

    return parsed.data;
  }

  if (XMLValidator.validate(trimmed) !== true) {
    throw new Error("callback body is not valid XML or JSON");
  }

  const parsed = weChatJsonRecordSchema.safeParse(XML_PARSER.parse(trimmed));

  if (!parsed.success) {
    throw new Error("callback XML root must be an object");
  }

  const xmlRoot = weChatJsonRecordSchema.safeParse(parsed.data.xml);

  return xmlRoot.success ? xmlRoot.data : parsed.data;
};

const verifyTimestampWindow = (
  timestampRaw: string,
  nowMs: number,
  maxAgeMs: number,
): void => {
  if (!INTEGER_PATTERN.test(timestampRaw)) {
    throw new Error("invalid callback timestamp");
  }

  const seconds = Number.parseInt(timestampRaw, 10);

  if (!Number.isSafeInteger(seconds)) {
    throw new Error("invalid callback timestamp");
  }

  const deltaMs = Math.abs(nowMs - seconds * 1000);

  if (deltaMs > maxAgeMs) {
    throw new Error("callback timestamp is outside the allowed window");
  }
};

export const getWeChatCallbackConfigFromEnv =
  (): null | WeChatCallbackConfig => {
    const token = (env.WECHAT_CONTENT_SECURITY_TOKEN ?? "").trim();

    if (token.length === 0) {
      return null;
    }

    const rawAesKey = (env.WECHAT_CONTENT_SECURITY_AES_KEY ?? "").trim();
    const aesKey =
      rawAesKey.length > 0 ? decodeWeChatAesKey(rawAesKey) : undefined;

    return {
      aesKey,
      appId: (env.WECHAT_APP_ID ?? "").trim(),
      maxAgeMs: DEFAULT_CALLBACK_MAX_AGE_MS,
      token,
    };
  };

export const verifyWeChatCallbackUrl = async (
  config: WeChatCallbackConfig,
  params: WeChatCallbackQueryParams,
  nowMs: number,
): Promise<string> => {
  const timestamp = (params.timestamp ?? "").trim();
  const nonce = (params.nonce ?? "").trim();
  const echostr = (params.echostr ?? "").trim();
  const signature = (params.signature ?? "").trim();

  if (timestamp.length === 0 || nonce.length === 0 || echostr.length === 0) {
    throw new Error("missing callback timestamp, nonce, or echostr");
  }

  verifyTimestampWindow(timestamp, nowMs, config.maxAgeMs);

  const expected = await computeWeChatSignature(config.token, timestamp, nonce);

  if (!timingSafeEqualStrings(expected, signature)) {
    throw new Error("invalid callback URL signature");
  }

  return echostr;
};

export const verifyAndParseWeChatCallback = async (
  config: WeChatCallbackConfig,
  params: WeChatCallbackQueryParams,
  rawBody: string,
  nowMs: number,
): Promise<WeChatCallbackNotification> => {
  const timestamp = (params.timestamp ?? "").trim();
  const nonce = (params.nonce ?? "").trim();

  if (timestamp.length === 0 || nonce.length === 0) {
    throw new Error("missing callback timestamp or nonce");
  }

  verifyTimestampWindow(timestamp, nowMs, config.maxAgeMs);

  const encryptType = (params.encryptType ?? "").trim().toLowerCase();
  const msgSignature = (params.msgSignature ?? "").trim();
  const signature = (params.signature ?? "").trim();

  if (config.aesKey !== undefined) {
    if (encryptType !== "aes") {
      throw new Error(
        "encrypted callback is required when EncodingAESKey is configured",
      );
    }

    if (msgSignature.length === 0) {
      throw new Error("invalid callback msg_signature");
    }
  } else {
    if (encryptType === "aes") {
      throw new Error("encrypted callback received without an EncodingAESKey");
    }

    const expected = await computeWeChatSignature(
      config.token,
      timestamp,
      nonce,
    );

    if (!timingSafeEqualStrings(expected, signature)) {
      throw new Error("invalid callback signature");
    }
  }

  if (encodeUtf8(rawBody).byteLength > MAX_CALLBACK_BODY_BYTES) {
    throw new Error("callback body exceeds size limit");
  }

  const envelope = parseCallbackBodyObject(rawBody);
  const parsedEnvelope = callbackEnvelopeSchema.parse(envelope);
  const encrypted = parsedEnvelope.Encrypt ?? parsedEnvelope.encrypt ?? "";
  let decryptedAppId = "";
  let payload = envelope;

  if (config.aesKey !== undefined) {
    if (encrypted.length === 0) {
      throw new Error("encrypted callback payload is empty");
    }

    const expected = await computeWeChatSignature(
      config.token,
      timestamp,
      nonce,
      encrypted,
    );

    if (!timingSafeEqualStrings(expected, msgSignature)) {
      throw new Error("invalid callback msg_signature");
    }

    const decrypted = decryptWeChatCallbackPayload(config.aesKey, encrypted);

    if (
      config.appId.length > 0 &&
      decrypted.appId.toLowerCase() !== config.appId.toLowerCase()
    ) {
      throw new Error("encrypted callback appid does not match");
    }

    decryptedAppId = decrypted.appId;
    payload = parseCallbackBodyObject(decrypted.message);
  } else if (encrypted.length > 0) {
    throw new Error("encrypted callback received without an EncodingAESKey");
  }

  const decoded = callbackPayloadSchema.parse(payload);
  const msgType = decoded.MsgType ?? decoded.msgType ?? "";
  const event = decoded.Event ?? decoded.event ?? "";
  const bodyAppId = decoded.appid ?? decoded.AppID ?? decoded.appId ?? "";
  const appId = bodyAppId.length > 0 ? bodyAppId : decryptedAppId;
  const traceId = decoded.trace_id ?? decoded.traceId ?? "";
  const errcode = decoded.errcode ?? decoded.errCode ?? 0;
  const errmsg = decoded.errmsg ?? decoded.errMsg ?? "";

  if (msgType.toLowerCase() !== "event") {
    throw new Error("callback message is not an event");
  }

  if (event !== "wxa_media_check") {
    throw new Error("callback event is not wxa_media_check");
  }

  if (
    config.appId.length > 0 &&
    appId.toLowerCase() !== config.appId.toLowerCase()
  ) {
    throw new Error("callback appid does not match");
  }

  if (traceId.length === 0) {
    throw new Error("callback trace_id is empty");
  }

  const suggest: WeChatSuggest =
    errcode !== 0 ? "unknown" : normalizeSuggest(decoded.result.suggest);

  return {
    appId,
    errcode,
    errmsg,
    event,
    label: decoded.result.label,
    suggest,
    traceId,
  };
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
  const response = weChatMsgSecCheckResponseSchema.parse(
    await callWeChatSecurityApi(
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
    ),
  );

  if (response.errcode === 87014) {
    return {
      label: 0,
      suggest: "risky",
      traceId: response.trace_id,
    };
  }

  if (response.errcode !== 0) {
    throw new Error(
      `wechat msg_sec_check: ${String(response.errcode)} ${response.errmsg}`,
    );
  }

  return {
    label: response.result.label,
    suggest: normalizeSuggest(response.result.suggest),
    traceId: response.trace_id,
  };
};

export const submitWeChatImage = async (
  ctx: Pick<ActionCtx, "runMutation" | "runQuery">,
  config: WeChatSecurityClientConfig,
  openId: string,
  imageUrl: string,
  nowMs: number,
  fetchFn: FetchLike = fetch,
): Promise<{ traceId: string; url: string }> => {
  const response = weChatMediaCheckResponseSchema.parse(
    await callWeChatSecurityApi(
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
    ),
  );

  if (response.errcode !== 0) {
    throw new Error(
      `wechat media_check_async: ${String(response.errcode)} ${response.errmsg}`,
    );
  }

  if (response.trace_id.length === 0) {
    throw new Error("wechat media_check_async returned an empty trace id");
  }

  return { traceId: response.trace_id, url: imageUrl };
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
    submissions.push(
      await submitWeChatImage(ctx, config, openId, imageUrl, nowMs, fetchFn),
    );
  }

  return submissions;
};

export const buildMomentModerationUserPrompt = (
  input: MomentModerationPromptInput,
): string => {
  const content = nonEmptyOr(input.content, "（无文字，纯图片分享）");
  const lines = [
    `情绪印记：${input.mood}`,
    `关联毛孩子：${nonEmptyOr(input.petName, "未填写")}`,
  ];

  if (input.petBreed !== undefined && input.petBreed.trim().length > 0) {
    lines.push(`宠物品种：${input.petBreed.trim()}`);
  }

  lines.push(
    `里程碑标签：${nonEmptyOr(input.milestoneText, "无")}`,
    `附带图片数量：${String(input.imageCount)} 张`,
    `正文内容：${content}`,
    "请结合文字与所有附带图片综合判断，并严格输出审核结果 JSON。",
  );

  return lines.join("\n");
};

const moderateSingleZhipuBatch = async (
  config: ZhipuClientConfig,
  model: string,
  userContent: unknown,
  fetchFn: ZhipuFetchLike,
): Promise<ZhipuModerationResult> => {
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
  const parsed = zhipuModerationResponseSchema.parse(extractModelJson(raw));

  return {
    ...parsed,
    model,
  };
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
    .filter((url) => HTTP_OR_DATA_IMAGE_PATTERN.test(url));

  if (validImages.length === 0) {
    return await moderateSingleZhipuBatch(
      config,
      config.textModel,
      promptText,
      fetchFn,
    );
  }

  const imagesToCheck = validImages.slice(0, MAX_COMMUNITY_IMAGES);
  const hasUncheckedImages = validImages.length > imagesToCheck.length;
  const imageChunks: string[][] = [];

  for (
    let index = 0;
    index < imagesToCheck.length;
    index += MAX_ZHIPU_VISION_IMAGES
  ) {
    imageChunks.push(
      imagesToCheck.slice(index, index + MAX_ZHIPU_VISION_IMAGES),
    );
  }

  let finalDecision: AiModerationDecision = "APPROVE";
  let worstRisk: CommunityRiskLevel = "LOW";
  let finalReason = "";

  for (const [chunkIndex, chunk] of imageChunks.entries()) {
    const batchPrompt =
      imageChunks.length > 1
        ? `${promptText}\n当前为第 ${String(chunkIndex + 1)}/${String(imageChunks.length)} 批图片审核（本批 ${String(chunk.length)} 张）。`
        : promptText;
    const result = await moderateSingleZhipuBatch(
      config,
      config.visionModel,
      [
        { text: batchPrompt, type: "text" },
        ...chunk.map((url) => ({
          image_url: { url },
          type: "image_url",
        })),
      ],
      fetchFn,
    );

    worstRisk = higherRisk(worstRisk, result.riskLevel);

    if (result.decision === "REJECT") {
      return {
        ...result,
        riskLevel: worstRisk,
      };
    }

    if (result.decision === "MANUAL_REVIEW") {
      finalDecision = "MANUAL_REVIEW";

      if (result.reason.length > 0) {
        finalReason = result.reason;
      }
    } else if (finalDecision === "APPROVE" && finalReason.length === 0) {
      finalReason = result.reason;
    }
  }

  if (hasUncheckedImages) {
    return {
      decision: "MANUAL_REVIEW",
      model: config.visionModel,
      reason:
        finalReason.length > 0
          ? `${finalReason}；部分图片未完成AI视觉审核，转人工复核`
          : "图片数量超出AI单次审核上限，转人工复核",
      riskLevel: higherRisk(worstRisk, "MEDIUM"),
      userFacingNote: "",
    };
  }

  return {
    decision: finalDecision,
    model: config.visionModel,
    reason: finalReason,
    riskLevel: worstRisk,
    userFacingNote: "",
  };
};

export const checkMachineTextStep = internalAction({
  args: {
    content: v.string(),
    openId: v.string(),
  },
  handler: async (
    ctx,
    args,
  ): Promise<
    | { checkedAt: number; kind: "fallback"; reason: string }
    | { checkedAt: number; kind: "verdict"; verdict: MachineVerdict }
  > => {
    const checkedAt = Date.now();
    const clientConfig = getWeChatSecurityClientConfigFromEnv();

    if (clientConfig === null) {
      return {
        checkedAt,
        kind: "fallback" as const,
        reason: "机器审核配置不完整，转人工复核",
      };
    }

    if (args.content.trim().length === 0) {
      return {
        checkedAt,
        kind: "verdict" as const,
        verdict: "PASS" as const,
      };
    }

    const textResult = await checkWeChatText(
      ctx,
      clientConfig,
      args.openId,
      args.content,
      checkedAt,
    );

    return {
      checkedAt,
      kind: "verdict" as const,
      verdict: suggestToMachineVerdict(textResult.suggest),
    };
  },
  returns: v.union(
    v.object({
      checkedAt: v.number(),
      kind: v.literal("fallback"),
      reason: v.string(),
    }),
    v.object({
      checkedAt: v.number(),
      kind: v.literal("verdict"),
      verdict: machineVerdictValidator,
    }),
  ),
});

export const submitSingleMachineImage = internalAction({
  args: {
    expiresAt: v.number(),
    imagePath: v.string(),
    openId: v.string(),
    postId: v.id("communityPosts"),
    storageId: v.union(v.id("_storage"), v.null()),
    url: v.string(),
  },
  handler: async (ctx, args): Promise<{ traceId: string }> => {
    const clientConfig = getWeChatSecurityClientConfigFromEnv();

    if (clientConfig === null) {
      throw new Error("WeChat content security config missing");
    }

    const now = Date.now();
    const submitted = await submitWeChatImage(
      ctx,
      clientConfig,
      args.openId,
      args.url,
      now,
    );

    await ctx.runMutation(internal.community.ops.recordMachineMediaSubmission, {
      expiresAt: args.expiresAt,
      imagePath: args.imagePath,
      now: Date.now(),
      postId: args.postId,
      storageId: args.storageId,
      traceId: submitted.traceId,
    });

    return { traceId: submitted.traceId };
  },
  returns: v.object({
    traceId: v.string(),
  }),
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

    const post: null | PostForAiModeration = await ctx.runQuery(
      internal.community.ops.getPostForAiModeration,
      {
        postId: args.postId,
      },
    );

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
        petBreed: post.petBreed,
        petName: post.petName,
      },
      post.imageUrls,
    );

    const appliedResult: ApplyAiModerationResult = await ctx.runMutation(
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

export const verifyContentSecurityUrl = internalAction({
  args: {
    echostr: v.string(),
    nonce: v.string(),
    signature: v.string(),
    timestamp: v.string(),
  },
  handler: async (
    _ctx,
    args,
  ): Promise<{ body: string; status: 200 | 403 | 404 }> => {
    let config: null | WeChatCallbackConfig;

    try {
      config = getWeChatCallbackConfigFromEnv();
    } catch (error) {
      console.error("Invalid WeChat content security callback config:", error);

      return { body: "Not Found", status: 404 as const };
    }

    if (config === null) {
      return { body: "Not Found", status: 404 as const };
    }

    try {
      const echo = await verifyWeChatCallbackUrl(
        config,
        {
          echostr: args.echostr,
          nonce: args.nonce,
          signature: args.signature,
          timestamp: args.timestamp,
        },
        Date.now(),
      );

      return { body: echo, status: 200 as const };
    } catch (error) {
      console.warn(
        "Reject WeChat content security URL verification:",
        error instanceof Error ? error.message : String(error),
      );

      return { body: "fail", status: 403 as const };
    }
  },
  returns: v.object({
    body: v.string(),
    status: v.union(v.literal(200), v.literal(403), v.literal(404)),
  }),
});

export const handleContentSecurityCallback = internalAction({
  args: {
    body: v.string(),
    encryptType: v.string(),
    msgSignature: v.string(),
    nonce: v.string(),
    signature: v.string(),
    timestamp: v.string(),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ body: string; status: 200 | 403 | 404 | 500 }> => {
    let config: null | WeChatCallbackConfig;

    try {
      config = getWeChatCallbackConfigFromEnv();
    } catch (error) {
      console.error("Invalid WeChat content security callback config:", error);

      return { body: "Not Found", status: 404 as const };
    }

    if (config === null) {
      return { body: "Not Found", status: 404 as const };
    }

    const now = Date.now();
    let notification: WeChatCallbackNotification;

    try {
      notification = await verifyAndParseWeChatCallback(
        config,
        {
          encryptType: args.encryptType,
          msgSignature: args.msgSignature,
          nonce: args.nonce,
          signature: args.signature,
          timestamp: args.timestamp,
        },
        args.body,
        now,
      );
    } catch (error) {
      console.warn(
        "Reject WeChat content security callback:",
        error instanceof Error ? error.message : String(error),
      );

      return { body: "fail", status: 403 as const };
    }

    const verdict = suggestToMachineVerdict(notification.suggest);

    try {
      await ctx.runMutation(internal.community.ops.handleMachineMediaResult, {
        errcode: notification.errcode,
        errmsg: notification.errmsg,
        label: notification.label,
        now,
        traceId: notification.traceId,
        verdict,
      });

      return { body: "success", status: 200 as const };
    } catch (error) {
      const appError = parseAppError(error);

      if (appError?.code === "NOT_FOUND") {
        try {
          const uploadHandled = await ctx.runMutation(
            internal.uploads.ops.handleUploadSecurityResult,
            {
              traceId: notification.traceId,
              verdict,
            },
          );

          if (uploadHandled.handled) {
            return { body: "success", status: 200 as const };
          }
        } catch (uploadError) {
          console.error(
            "Apply WeChat upload security callback failed:",
            uploadError,
          );

          return { body: "fail", status: 500 as const };
        }
      }

      console.error("Apply WeChat content security callback failed:", error);

      return { body: "fail", status: 500 as const };
    }
  },
  returns: v.object({
    body: v.string(),
    status: v.union(
      v.literal(200),
      v.literal(403),
      v.literal(404),
      v.literal(500),
    ),
  }),
});
