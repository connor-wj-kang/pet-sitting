"use node";

import { v } from "convex/values";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { createDecipheriv, createHash, timingSafeEqual } from "node:crypto";

import type { WeChatSuggest } from "./model";

import { internal } from "../_generated/api";
import { env, internalAction } from "../_generated/server";
import { normalizeSuggest, suggestToMachineVerdict } from "./model";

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

const DEFAULT_CALLBACK_MAX_AGE_MS = 10 * 60 * 1000;
const WECHAT_AES_BLOCK_BYTES = 16;
const WECHAT_PKCS7_MAX_PADDING = 32;
const INTEGER_PATTERN = /^\d+$/;
const WECHAT_ENCODING_AES_KEY_PATTERN = /^[A-Za-z0-9+/]{43}$/;

const XML_PARSER = new XMLParser({
  ignoreAttributes: true,
  parseTagValue: false,
  trimValues: true,
});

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
      const echo = verifyWeChatCallbackUrl(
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
