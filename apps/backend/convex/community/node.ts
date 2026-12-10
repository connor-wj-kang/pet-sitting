"use node";

import { v } from "convex/values";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { createDecipheriv, createHash, timingSafeEqual } from "node:crypto";

import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import type {
  AiModerationDecision,
  CommunityPostView,
  MachineVerdict,
  SubmissionImageInfo,
} from "./model";

import { internal } from "../_generated/api";
import { env, internalAction } from "../_generated/server";
import { buildFallbackDailyPetTips } from "../lib/dailyTips";
import {
  aiModerationDecisionValidator,
  communityPostViewValidator,
  MACHINE_MEDIA_REVIEW_TTL_MS,
} from "./model";

export type DailyTipPromptInput = {
  age: string;
  breed: string;
  date: string;
  flags: readonly string[];
  humidityPct: number;
  note: string;
  petName: string;
  species: string;
  temperatureC: number;
  weather: string;
};

export type FetchLike = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

export type MomentModerationPromptInput = {
  content: string;
  imageCount: number;
  milestoneText: string;
  mood: string;
  petName: string;
};

export type WeChatCallbackConfig = {
  aesKey?: Buffer;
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

export type WeChatSuggest = "pass" | "review" | "risky" | "unknown";

export type ZhipuClientConfig = {
  apiKey: string;
  endpoint: string;
  textModel: string;
  visionModel: string;
};

export type ZhipuDailyTipResult = {
  model: string;
  tags: string[];
  tip: string;
  title: string;
};

export type ZhipuModerationResult = {
  decision: AiModerationDecision;
  model: string;
  reason: string;
  riskLevel: "HIGH" | "LOW" | "MEDIUM";
  userFacingNote: string;
};

const DEFAULT_WECHAT_API_BASE_URL = "https://api.weixin.qq.com";
const DEFAULT_WECHAT_SCENE = 3;
const DEFAULT_CALLBACK_MAX_AGE_MS = 10 * 60 * 1000;
const WECHAT_TOKEN_CACHE_KEY = "miniprogram";
const WECHAT_HTTP_TIMEOUT_MS = 8_000;
const ZHIPU_HTTP_TIMEOUT_MS = 35_000;
const DEFAULT_ZHIPU_ENDPOINT =
  "https://open.bigmodel.cn/api/paas/v4/chat/completions";
const DEFAULT_ZHIPU_TEXT_MODEL = "glm-4-flash";
const DEFAULT_ZHIPU_VISION_MODEL = "glm-4v-flash";
const MAX_ZHIPU_VISION_IMAGES = 4;
const WECHAT_AES_BLOCK_BYTES = 16;
const WECHAT_PKCS7_MAX_PADDING = 32;
const INTEGER_PATTERN = /^\d+$/;
const WECHAT_ENCODING_AES_KEY_PATTERN = /^[A-Za-z0-9+/]{43}$/;
const HTTP_OR_DATA_IMAGE_PATTERN = /^(?:https?:\/\/|data:image\/)/i;
const HTTP_URL_PATTERN = /^https?:\/\/\S+$/i;

const XML_PARSER = new XMLParser({
  ignoreAttributes: true,
  parseTagValue: false,
  trimValues: true,
});

export const DAILY_PET_TIP_SYSTEM_PROMPT = `你是「邻宠到家」的宠物日常照护顾问，风格温暖、轻松、懂猫懂狗，像靠谱的养宠邻居。
你的任务是根据「今日天气、气温、湿度」以及「单只毛孩子的档案」，为宠物主人生成 1 条今日专属照护小贴士。

写作原则：
1. 必须紧扣今日的天气、气温与湿度，并针对猫或狗的生理习惯给出今天立刻能做的具体动作（例如：猫重点看饮水、湿度防潮防静电、保暖避风、纱窗安全；狗重点看遛弯时段、肉垫防烫或擦干防趾间炎、饮水与保暖）。
2. 如果档案里提供了品种、年龄（如幼宠/老年）、性格标签（如怕生/护食/需喂药）或备注，请自然融入 1 个贴心细节，不要生硬罗列字段。
3. 严禁涉及医疗诊断、开药或替代兽医建议；严禁使用焦虑恐吓口吻、广告推销或客服套话。
4. 只返回严格合法的 JSON 对象，不要包含任何 Markdown 代码块或额外解释。

返回 JSON 格式：
{
  "title": "10-16个汉字，温和亲切的一句话标题，不带书名号或感叹号堆砌",
  "tip": "48-88个汉字，包含今日温湿度背景与1-2个可执行的具体照护小动作，读起来像朋友叮嘱",
  "tags": ["2-4字关键词1", "2-4字关键词2"]
}`;

export const MOMENT_MODERATION_SYSTEM_PROMPT = `你是「邻宠到家 · 毛孩子时光册」的内容安全审核助手。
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

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

const readStringField = (
  record: Record<string, unknown>,
  keys: readonly string[],
): string => {
  for (const key of keys) {
    const raw = record[key];

    if (typeof raw === "string") {
      return raw.trim();
    }

    if (typeof raw === "number" && Number.isFinite(raw)) {
      return String(raw);
    }
  }

  return "";
};

const readIntField = (
  record: Record<string, unknown>,
  keys: readonly string[],
): number => {
  for (const key of keys) {
    const raw = record[key];

    if (typeof raw === "number" && Number.isFinite(raw)) {
      return Math.trunc(raw);
    }

    if (typeof raw === "string" && raw.trim().length > 0) {
      const parsed = Number.parseInt(raw.trim(), 10);

      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }

  return 0;
};

const fetchWithTimeout = async (
  fetchFn: FetchLike,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> => {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    return await fetchFn(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
};

export const normalizeSuggest = (value: string | undefined): WeChatSuggest => {
  switch ((value ?? "").trim().toLowerCase()) {
    case "pass": {
      return "pass";
    }
    case "review": {
      return "review";
    }
    case "risky": {
      return "risky";
    }
    default: {
      return "unknown";
    }
  }
};

export const suggestToMachineVerdict = (
  suggest: WeChatSuggest,
): MachineVerdict => {
  switch (suggest) {
    case "pass": {
      return "PASS";
    }
    case "review": {
      return "REVIEW";
    }
    case "risky": {
      return "RISKY";
    }
    case "unknown": {
      return "UNKNOWN";
    }
  }
};

export const computeWeChatSignature = (...parts: string[]): string => {
  const joined = [...parts].sort().join("");

  return createHash("sha1").update(joined, "utf8").digest("hex");
};

export const timingSafeEqualStrings = (
  expected: string,
  actual: string,
): boolean => {
  if (expected.length === 0 || actual.length === 0) {
    return false;
  }

  const expectedBuf = Buffer.from(expected, "utf8");
  const actualBuf = Buffer.from(actual, "utf8");

  if (expectedBuf.byteLength !== actualBuf.byteLength) {
    return false;
  }

  return timingSafeEqual(expectedBuf, actualBuf);
};

export const decodeWeChatAesKey = (encodingAesKey: string): Buffer => {
  const trimmed = encodingAesKey.trim();

  if (trimmed.length === 0) {
    throw new Error("WECHAT_CONTENT_SECURITY_AES_KEY is empty");
  }

  if (!WECHAT_ENCODING_AES_KEY_PATTERN.test(trimmed)) {
    throw new Error(
      "WECHAT_CONTENT_SECURITY_AES_KEY must be a 43-character EncodingAESKey",
    );
  }

  return Buffer.from(`${trimmed}=`, "base64");
};

export const unpadWeChatPkcs7 = (value: Buffer): Buffer => {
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
  aesKey: Buffer,
  encryptedBase64: string,
): { appId: string; message: string } => {
  const ciphertext = Buffer.from(encryptedBase64.trim(), "base64");

  if (
    ciphertext.byteLength === 0 ||
    ciphertext.byteLength % WECHAT_AES_BLOCK_BYTES !== 0
  ) {
    throw new Error("encrypted callback has an invalid length");
  }

  const iv = aesKey.subarray(0, WECHAT_AES_BLOCK_BYTES);
  const decipher = createDecipheriv("aes-256-cbc", aesKey, iv);

  decipher.setAutoPadding(false);

  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);
  const unpadded = unpadWeChatPkcs7(decrypted);

  if (unpadded.byteLength < 20) {
    throw new Error("encrypted callback payload is too short");
  }

  const messageLength = unpadded.readUInt32BE(16);

  if (unpadded.byteLength < 20 + messageLength) {
    throw new Error("encrypted callback message length is invalid");
  }

  return {
    appId: unpadded
      .subarray(20 + messageLength)
      .toString("utf8")
      .trim(),
    message: unpadded.subarray(20, 20 + messageLength).toString("utf8"),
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
    const parsed: unknown = JSON.parse(trimmed);

    if (!isRecord(parsed)) {
      throw new Error("callback JSON root must be an object");
    }

    return parsed;
  }

  if (XMLValidator.validate(trimmed) !== true) {
    throw new Error("callback body is not valid XML or JSON");
  }

  const parsed: unknown = XML_PARSER.parse(trimmed);

  if (!isRecord(parsed)) {
    throw new Error("callback XML root must be an object");
  }

  const xmlRoot = parsed.xml;

  if (isRecord(xmlRoot)) {
    return xmlRoot;
  }

  return parsed;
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

export const getZhipuClientConfigFromEnv = (): null | ZhipuClientConfig => {
  const apiKey = (env.ZHIPU_API_KEY ?? "").trim();

  if (apiKey.length === 0) {
    return null;
  }

  const endpoint = (env.ZHIPU_BASE_URL ?? "").trim();
  const textModel = (env.ZHIPU_TEXT_MODEL ?? "").trim();
  const visionModel = (env.ZHIPU_VISION_MODEL ?? "").trim();

  return {
    apiKey,
    endpoint: endpoint.length > 0 ? endpoint : DEFAULT_ZHIPU_ENDPOINT,
    textModel: textModel.length > 0 ? textModel : DEFAULT_ZHIPU_TEXT_MODEL,
    visionModel:
      visionModel.length > 0 ? visionModel : DEFAULT_ZHIPU_VISION_MODEL,
  };
};

export const verifyWeChatCallbackUrl = (
  config: WeChatCallbackConfig,
  params: WeChatCallbackQueryParams,
  nowMs: number,
): string => {
  const timestamp = (params.timestamp ?? "").trim();
  const nonce = (params.nonce ?? "").trim();
  const echostr = (params.echostr ?? "").trim();
  const signature = (params.signature ?? "").trim();

  if (timestamp.length === 0 || nonce.length === 0 || echostr.length === 0) {
    throw new Error("missing callback timestamp, nonce, or echostr");
  }

  verifyTimestampWindow(timestamp, nowMs, config.maxAgeMs);

  const expected = computeWeChatSignature(config.token, timestamp, nonce);

  if (!timingSafeEqualStrings(expected, signature)) {
    throw new Error("invalid callback URL signature");
  }

  return echostr;
};

export const verifyAndParseWeChatCallback = (
  config: WeChatCallbackConfig,
  params: WeChatCallbackQueryParams,
  rawBody: string,
  nowMs: number,
): WeChatCallbackNotification => {
  const timestamp = (params.timestamp ?? "").trim();
  const nonce = (params.nonce ?? "").trim();

  if (timestamp.length === 0 || nonce.length === 0) {
    throw new Error("missing callback timestamp or nonce");
  }

  verifyTimestampWindow(timestamp, nowMs, config.maxAgeMs);

  const envelope = parseCallbackBodyObject(rawBody);
  const encrypted = readStringField(envelope, ["Encrypt", "encrypt"]);
  const encryptType = (params.encryptType ?? "").trim().toLowerCase();
  let payload = envelope;

  if (encryptType === "aes" || encrypted.length > 0) {
    if (!config.aesKey) {
      throw new Error("encrypted callback received without an EncodingAESKey");
    }

    if (encrypted.length === 0) {
      throw new Error("encrypted callback payload is empty");
    }

    const expected = computeWeChatSignature(
      config.token,
      timestamp,
      nonce,
      encrypted,
    );

    if (!timingSafeEqualStrings(expected, (params.msgSignature ?? "").trim())) {
      throw new Error("invalid callback msg_signature");
    }

    const decrypted = decryptWeChatCallbackPayload(config.aesKey, encrypted);

    if (
      config.appId.length > 0 &&
      decrypted.appId.length > 0 &&
      decrypted.appId.toLowerCase() !== config.appId.toLowerCase()
    ) {
      throw new Error("encrypted callback appid does not match");
    }

    payload = parseCallbackBodyObject(decrypted.message);
  } else {
    const expected = computeWeChatSignature(config.token, timestamp, nonce);

    if (!timingSafeEqualStrings(expected, (params.signature ?? "").trim())) {
      throw new Error("invalid callback signature");
    }
  }

  const msgType = readStringField(payload, ["MsgType", "msgType"]);
  const event = readStringField(payload, ["Event", "event"]);
  const appId = readStringField(payload, ["appid", "AppID", "appId"]);
  const traceId = readStringField(payload, ["trace_id", "traceId"]);
  const errcode = readIntField(payload, ["errcode", "errCode"]);
  const errmsg = readStringField(payload, ["errmsg", "errMsg"]);

  if (msgType.length > 0 && msgType.toLowerCase() !== "event") {
    throw new Error("callback message is not an event");
  }

  if (event.length > 0 && event !== "wxa_media_check") {
    throw new Error("callback event is not wxa_media_check");
  }

  if (
    config.appId.length > 0 &&
    appId.length > 0 &&
    appId.toLowerCase() !== config.appId.toLowerCase()
  ) {
    throw new Error("callback appid does not match");
  }

  if (traceId.length === 0) {
    throw new Error("callback trace_id is empty");
  }

  const resultNode = isRecord(payload.result) ? payload.result : {};
  const label = readIntField(resultNode, ["label"]);
  const rawSuggest = readStringField(resultNode, ["suggest"]);
  const suggest: WeChatSuggest =
    errcode !== 0 ? "unknown" : normalizeSuggest(rawSuggest);

  return {
    appId,
    errcode,
    errmsg,
    event,
    label,
    suggest,
    traceId,
  };
};

export const getWeChatAccessToken = async (
  ctx: Pick<ActionCtx, "runMutation" | "runQuery">,
  config: WeChatSecurityClientConfig,
  nowMs: number,
  fetchFn: FetchLike = fetch,
): Promise<string> => {
  const cached: null | { accessToken: string; expiresAt: number } =
    await ctx.runQuery(internal.community.ops.getCachedWeChatToken, {
      key: WECHAT_TOKEN_CACHE_KEY,
      now: nowMs,
    });

  if (cached !== null) {
    return cached.accessToken;
  }

  const query = new URLSearchParams({
    appid: config.appId,
    grant_type: "client_credential",
    secret: config.appSecret,
  });
  const endpoint = `${config.apiBaseUrl}/cgi-bin/token?${query.toString()}`;
  const response = await fetchWithTimeout(
    fetchFn,
    endpoint,
    { method: "GET" },
    WECHAT_HTTP_TIMEOUT_MS,
  );

  if (!response.ok) {
    throw new Error(
      `wechat access token returned HTTP ${String(response.status)}`,
    );
  }

  const parsed: unknown = await response.json();

  if (!isRecord(parsed)) {
    throw new Error("decode wechat access token: response is not an object");
  }

  const accessToken = readStringField(parsed, ["access_token"]);

  if (accessToken.length === 0) {
    const errcode = readIntField(parsed, ["errcode"]);
    const errmsg = readStringField(parsed, ["errmsg"]);

    throw new Error(`wechat access token failed: ${String(errcode)} ${errmsg}`);
  }

  const rawExpiresIn = readIntField(parsed, ["expires_in"]);
  const expiresInSec = rawExpiresIn > 0 ? rawExpiresIn : 7200;

  await ctx.runMutation(internal.community.ops.upsertWeChatToken, {
    accessToken,
    expiresAt: nowMs + expiresInSec * 1000,
    key: WECHAT_TOKEN_CACHE_KEY,
    now: nowMs,
  });

  return accessToken;
};

export const callWeChatSecurityApi = async (
  ctx: Pick<ActionCtx, "runMutation" | "runQuery">,
  config: WeChatSecurityClientConfig,
  path: string,
  payload: Record<string, unknown>,
  nowMs: number,
  fetchFn: FetchLike = fetch,
): Promise<Record<string, unknown>> => {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const token = await getWeChatAccessToken(ctx, config, nowMs, fetchFn);
    const endpoint = `${config.apiBaseUrl}${path}?access_token=${encodeURIComponent(token)}`;
    const response = await fetchWithTimeout(
      fetchFn,
      endpoint,
      {
        body: JSON.stringify(payload),
        headers: {
          "Content-Type": "application/json",
        },
        method: "POST",
      },
      WECHAT_HTTP_TIMEOUT_MS,
    );

    if (!response.ok) {
      throw new Error(
        `wechat content security returned HTTP ${String(response.status)}`,
      );
    }

    const parsed: unknown = await response.json();

    if (!isRecord(parsed)) {
      throw new Error(
        "decode wechat content security response: payload is not an object",
      );
    }

    const errcode = readIntField(parsed, ["errcode"]);

    if (
      attempt === 0 &&
      (errcode === 40001 || errcode === 42001 || errcode === 40014)
    ) {
      await ctx.runMutation(internal.community.ops.invalidateWeChatToken, {
        accessToken: token,
        key: WECHAT_TOKEN_CACHE_KEY,
      });
      continue;
    }

    return parsed;
  }

  throw new Error("wechat content security access token was rejected");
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
  const errcode = readIntField(response, ["errcode"]);
  const errmsg = readStringField(response, ["errmsg"]);
  const traceId = readStringField(response, ["trace_id"]);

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

  const resultNode = isRecord(response.result) ? response.result : {};

  return {
    label: readIntField(resultNode, ["label"]),
    suggest: normalizeSuggest(readStringField(resultNode, ["suggest"])),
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
    const errcode = readIntField(response, ["errcode"]);
    const errmsg = readStringField(response, ["errmsg"]);
    const traceId = readStringField(response, ["trace_id"]);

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

const nonEmptyOr = (value: string, fallback: string): string => {
  const trimmed = value.trim();

  return trimmed.length > 0 ? trimmed : fallback;
};

export const buildDailyPetTipUserPrompt = (
  input: DailyTipPromptInput,
): string => {
  const breed = nonEmptyOr(input.breed, "未填写品种");
  const age = nonEmptyOr(input.age, "未填写年龄");
  const flags = input.flags.length > 0 ? input.flags.join("、") : "无特殊标签";
  const note = nonEmptyOr(input.note, "无额外备注");

  return [
    `日期：${input.date}`,
    `今日天气：${input.weather}，气温 ${String(input.temperatureC)}°C，相对湿度 ${String(input.humidityPct)}%`,
    `毛孩子信息：名字「${input.petName}」，物种「${input.species}」，品种「${breed}」，年龄「${age}」，性格标签「${flags}」，主人备注「${note}」`,
    "请按要求输出今日照护小贴士 JSON。",
  ].join("\n");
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

export const extractModelJson = (raw: string): Record<string, unknown> => {
  let cleaned = raw.trim();

  if (cleaned.startsWith("```")) {
    const newlineIndex = cleaned.indexOf("\n");

    if (newlineIndex >= 0) {
      cleaned = cleaned.slice(newlineIndex + 1);
    }

    const closingIndex = cleaned.lastIndexOf("```");

    if (closingIndex >= 0) {
      cleaned = cleaned.slice(0, closingIndex);
    }

    cleaned = cleaned.trim();
  }

  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");

  if (start >= 0 && end > start) {
    cleaned = cleaned.slice(start, end + 1);
  }

  const parsed: unknown = JSON.parse(cleaned);

  if (!isRecord(parsed)) {
    throw new Error("model JSON output is not an object");
  }

  return parsed;
};

export const callZhipuChat = async (
  config: ZhipuClientConfig,
  payload: Record<string, unknown>,
  fetchFn: FetchLike = fetch,
): Promise<string> => {
  const response = await fetchWithTimeout(
    fetchFn,
    config.endpoint,
    {
      body: JSON.stringify(payload),
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      method: "POST",
    },
    ZHIPU_HTTP_TIMEOUT_MS,
  );
  const rawText = await response.text();
  let parsed: unknown;

  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error(
      `zhipu status ${String(response.status)} invalid JSON: ${rawText.trim()}`,
    );
  }

  if (!isRecord(parsed)) {
    throw new Error(`zhipu status ${String(response.status)} invalid payload`);
  }

  const errorNode = isRecord(parsed.error) ? parsed.error : null;

  if (!response.ok || errorNode !== null) {
    const errMsg = errorNode
      ? readStringField(errorNode, ["message"])
      : rawText.trim();

    throw new Error(
      `zhipu API error (${String(response.status)}): ${errMsg || rawText.trim()}`,
    );
  }

  const choices = Array.isArray(parsed.choices) ? parsed.choices : [];
  const firstChoice = choices[0];

  if (!isRecord(firstChoice) || !isRecord(firstChoice.message)) {
    throw new Error("zhipu API returned no choices");
  }

  const content = readStringField(firstChoice.message, ["content"]);

  if (content.length === 0) {
    throw new Error("zhipu API returned empty message content");
  }

  return content;
};

export const generateDailyPetTipWithZhipu = async (
  config: ZhipuClientConfig,
  input: DailyTipPromptInput,
  fetchFn: FetchLike = fetch,
): Promise<ZhipuDailyTipResult> => {
  const raw = await callZhipuChat(
    config,
    {
      max_tokens: 320,
      messages: [
        { content: DAILY_PET_TIP_SYSTEM_PROMPT, role: "system" },
        { content: buildDailyPetTipUserPrompt(input), role: "user" },
      ],
      model: config.textModel,
      temperature: 0.65,
    },
    fetchFn,
  );
  const parsed = extractModelJson(raw);
  const title = readStringField(parsed, ["title"]);
  const tip = readStringField(parsed, ["tip"]);

  if (title.length === 0 || tip.length === 0) {
    throw new Error("model returned empty title or tip");
  }

  const rawTags = Array.isArray(parsed.tags) ? parsed.tags : [];
  const cleanTags: string[] = [];

  for (const tag of rawTags) {
    if (typeof tag !== "string") {
      continue;
    }

    const cleaned = tag.trim().replace(/^#/, "").trim();

    if (cleaned.length > 0 && cleanTags.length < 3) {
      cleanTags.push(cleaned);
    }
  }

  return {
    model: config.textModel,
    tags: cleanTags.length > 0 ? cleanTags : ["今日贴士", "安心照护"],
    tip,
    title,
  };
};

export const moderateMomentWithZhipu = async (
  config: ZhipuClientConfig,
  input: MomentModerationPromptInput,
  imageUrls: readonly string[],
  fetchFn: FetchLike = fetch,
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
  const rawDecision = readStringField(parsed, ["decision"]).toUpperCase();
  const decision: AiModerationDecision =
    rawDecision === "APPROVE" || rawDecision === "REJECT"
      ? rawDecision
      : "MANUAL_REVIEW";
  const rawRisk = readStringField(parsed, ["riskLevel"]).toUpperCase();
  const riskLevel: "HIGH" | "LOW" | "MEDIUM" =
    rawRisk === "HIGH" || rawRisk === "LOW" ? rawRisk : "MEDIUM";

  return {
    decision,
    model,
    reason: readStringField(parsed, ["reason"]),
    riskLevel,
    userFacingNote: readStringField(parsed, ["userFacingNote"]),
  };
};

export const verifyContentSecurityUrl = internalAction({
  args: {
    echostr: v.string(),
    nonce: v.string(),
    now: v.optional(v.number()),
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
      const echo = verifyWeChatCallbackUrl(
        config,
        {
          echostr: args.echostr,
          nonce: args.nonce,
          signature: args.signature,
          timestamp: args.timestamp,
        },
        args.now ?? Date.now(),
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
    now: v.optional(v.number()),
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

    const now = args.now ?? Date.now();
    let notification: WeChatCallbackNotification;

    try {
      notification = verifyAndParseWeChatCallback(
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

    try {
      await ctx.runMutation(internal.community.ops.handleMachineMediaResult, {
        errcode: notification.errcode,
        errmsg: notification.errmsg,
        label: notification.label,
        now,
        traceId: notification.traceId,
        verdict: suggestToMachineVerdict(notification.suggest),
      });

      return { body: "success", status: 200 as const };
    } catch (error) {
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

export const runMachineReview = internalAction({
  args: {
    now: v.optional(v.number()),
    openId: v.string(),
    postId: v.id("communityPosts"),
  },
  handler: async (ctx, args): Promise<CommunityPostView | null> => {
    const now = args.now ?? Date.now();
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

    let callbackConfig: null | WeChatCallbackConfig;

    try {
      callbackConfig = getWeChatCallbackConfigFromEnv();
    } catch {
      callbackConfig = null;
    }

    if (callbackConfig === null) {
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
    now: v.optional(v.number()),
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
        now: args.now ?? Date.now(),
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

export const generateDailyPetTipForPet = internalAction({
  args: {
    age: v.string(),
    breed: v.string(),
    flags: v.array(v.string()),
    humidityPct: v.number(),
    latitude: v.optional(v.number()),
    longitude: v.optional(v.number()),
    note: v.string(),
    now: v.optional(v.number()),
    ownerId: v.id("users"),
    petId: v.id("pets"),
    petName: v.string(),
    species: v.string(),
    temperatureC: v.number(),
    tipDate: v.string(),
    weather: v.string(),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    model: string;
    source: "ai" | "fallback";
    tipDate: string;
    title: string;
  }> => {
    const now = args.now ?? Date.now();
    const config = getZhipuClientConfigFromEnv();
    let title = "";
    let tip = "";
    let tags: string[] = [];
    let model = "fallback";
    let source: "ai" | "fallback" = "fallback";

    if (config !== null) {
      try {
        const generated = await generateDailyPetTipWithZhipu(config, {
          age: args.age,
          breed: args.breed,
          date: args.tipDate,
          flags: args.flags,
          humidityPct: args.humidityPct,
          note: args.note,
          petName: args.petName,
          species: args.species,
          temperatureC: args.temperatureC,
          weather: args.weather,
        });

        title = generated.title;
        tip = generated.tip;
        tags = generated.tags;
        model = generated.model;
        source = "ai";
      } catch (error) {
        console.warn("ZhipuAI daily pet tip failed, using fallback:", error);
      }
    }

    if (source === "fallback") {
      const coord =
        args.latitude !== undefined && args.longitude !== undefined
          ? { latitude: args.latitude, longitude: args.longitude }
          : null;
      const fallback = buildFallbackDailyPetTips(
        coord,
        [
          {
            id: args.petId,
            name: args.petName,
            species: args.species,
          },
        ],
        now,
      ).first;

      title = fallback.title;
      tip = fallback.tip;
      tags = fallback.tags;
    }

    await ctx.runMutation(internal.community.ops.upsertDailyPetTip, {
      humidityPct: args.humidityPct,
      model,
      now,
      ownerId: args.ownerId,
      petId: args.petId,
      petName: args.petName,
      species: args.species,
      tags,
      temperatureC: args.temperatureC,
      tip,
      tipDate: args.tipDate,
      title,
      weather: args.weather,
    });

    return {
      model,
      source,
      tipDate: args.tipDate,
      title,
    };
  },
  returns: v.object({
    model: v.string(),
    source: v.union(v.literal("ai"), v.literal("fallback")),
    tipDate: v.string(),
    title: v.string(),
  }),
});
