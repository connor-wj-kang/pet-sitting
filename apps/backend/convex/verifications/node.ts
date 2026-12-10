"use node";

import { v } from "convex/values";
import { z } from "zod";

import { env, internalAction } from "../_generated/server";
import { createAppError } from "../lib/errors";
import { bytesToHex, sha256Hex } from "../lib/session";

export type FaceIdDetectResult = {
  bizToken: string;
  passed: boolean;
  pending: boolean;
  rawJson: string;
  reason: string;
  similarity: number;
};

export type FaceIdStartResult = {
  bizToken: string;
  mpAppId: string;
  provider: string;
  requestId: string;
  verifyUrl: string;
};

export type TencentFaceIdConfig = {
  endpoint: string;
  mpAppId: string;
  redirectUrl: string;
  region: string;
  ruleId: string;
  secretId: string;
  secretKey: string;
};

export const DEFAULT_FACEID_API_VERSION = "2018-03-01";
export const DEFAULT_FACEID_ENDPOINT = "faceid.tencentcloudapi.com";
export const DEFAULT_FACEID_MP_APP_ID = "wx1ece204642793251";
export const DEFAULT_FACEID_PROVIDER = "TENCENT_FACEID";
export const DEFAULT_FACEID_REGION = "ap-beijing";
export const DEFAULT_FACEID_SERVICE = "faceid";

const FACEID_TIMEOUT_MS = 12_000;
const TC3_ALGORITHM = "TC3-HMAC-SHA256";
const TC3_SIGNED_HEADERS = "content-type;host";
const TEXT_ENCODER = new TextEncoder();

const tcErrorSchema = z.object({
  Code: z.string(),
  Message: z.string(),
});

const detectAuthResponseSchema = z.object({
  Response: z.object({
    BizToken: z.string().optional(),
    Error: tcErrorSchema.optional(),
    RequestId: z.string().optional(),
    Url: z.string().optional(),
  }),
});

const detectInfoResponseSchema = z.object({
  Response: z.object({
    Error: tcErrorSchema.optional(),
    Text: z
      .object({
        Comparemsg: z.string().optional(),
        Comparestatus: z.number().optional(),
        ErrCode: z.number().optional(),
        ErrMsg: z.string().optional(),
        IdCard: z.string().optional(),
        Livemsg: z.string().optional(),
        Livestatus: z.number().optional(),
        Name: z.string().optional(),
        Sim: z.string().optional(),
      })
      .nullable()
      .optional(),
  }),
});

const encodeUtf8 = (value: string): Uint8Array<ArrayBuffer> => {
  const encoded = TEXT_ENCODER.encode(value);
  const copy = new Uint8Array(new ArrayBuffer(encoded.byteLength));

  copy.set(encoded);

  return copy;
};

const hmacSha256Bytes = async (
  keyBytes: Uint8Array<ArrayBuffer>,
  message: string,
): Promise<Uint8Array<ArrayBuffer>> => {
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encodeUtf8(message));

  return new Uint8Array(signature);
};

export const signTencentTc3 = async (params: {
  host: string;
  nowMs: number;
  payload: string;
  secretId: string;
  secretKey: string;
  service?: string;
}): Promise<{ authorization: string; timestamp: string }> => {
  const service = params.service ?? DEFAULT_FACEID_SERVICE;
  const dateObj = new Date(params.nowMs);
  const date = dateObj.toISOString().slice(0, 10);
  const timestamp = String(Math.floor(params.nowMs / 1000));
  const canonicalHeaders = `content-type:application/json; charset=utf-8\nhost:${params.host.toLowerCase()}\n`;
  const hashedPayload = await sha256Hex(params.payload);
  const canonicalRequest = [
    "POST",
    "/",
    "",
    canonicalHeaders,
    TC3_SIGNED_HEADERS,
    hashedPayload,
  ].join("\n");
  const credentialScope = `${date}/${service}/tc3_request`;
  const stringToSign = [
    TC3_ALGORITHM,
    timestamp,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join("\n");

  const secretDate = await hmacSha256Bytes(
    encodeUtf8(`TC3${params.secretKey}`),
    date,
  );
  const secretService = await hmacSha256Bytes(secretDate, service);
  const secretSigning = await hmacSha256Bytes(secretService, "tc3_request");
  const signature = bytesToHex(
    await hmacSha256Bytes(secretSigning, stringToSign),
  );

  return {
    authorization: `${TC3_ALGORITHM} Credential=${params.secretId}/${credentialScope}, SignedHeaders=${TC3_SIGNED_HEADERS}, Signature=${signature}`,
    timestamp,
  };
};

export const parseTencentFaceIdConfig = (source: {
  endpoint?: string;
  mpAppId?: string;
  redirectUrl?: string;
  region?: string;
  ruleId?: string;
  secretId?: string;
  secretKey?: string;
}): null | TencentFaceIdConfig => {
  const secretId = (source.secretId ?? "").trim();
  const secretKey = (source.secretKey ?? "").trim();
  const ruleId = (source.ruleId ?? "").trim();

  if (secretId.length === 0 || secretKey.length === 0 || ruleId.length === 0) {
    return null;
  }

  return {
    endpoint: (source.endpoint ?? "").trim() || DEFAULT_FACEID_ENDPOINT,
    mpAppId: (source.mpAppId ?? "").trim() || DEFAULT_FACEID_MP_APP_ID,
    redirectUrl: (source.redirectUrl ?? "").trim(),
    region: (source.region ?? "").trim() || DEFAULT_FACEID_REGION,
    ruleId,
    secretId,
    secretKey,
  };
};

const callTencentApi = async (params: {
  action: string;
  config: TencentFaceIdConfig;
  fetchFn?: typeof fetch;
  nowMs: number;
  payload: Record<string, string>;
}): Promise<string> => {
  const body = JSON.stringify(params.payload);
  let scheme = "https://";
  let host = params.config.endpoint;

  if (host.startsWith("http://")) {
    scheme = "http://";
    host = host.slice("http://".length);
  } else if (host.startsWith("https://")) {
    host = host.slice("https://".length);
  }

  const { authorization, timestamp } = await signTencentTc3({
    host,
    nowMs: params.nowMs,
    payload: body,
    secretId: params.config.secretId,
    secretKey: params.config.secretKey,
    service: DEFAULT_FACEID_SERVICE,
  });
  const fetchImpl = params.fetchFn ?? fetch;
  const response = await fetchImpl(`${scheme}${host}`, {
    body,
    headers: {
      Authorization: authorization,
      "Content-Type": "application/json; charset=utf-8",
      Host: host,
      "X-TC-Action": params.action,
      "X-TC-Region": params.config.region,
      "X-TC-Timestamp": timestamp,
      "X-TC-Version": DEFAULT_FACEID_API_VERSION,
    },
    method: "POST",
    signal: AbortSignal.timeout(FACEID_TIMEOUT_MS),
  });
  const rawText = await response.text();

  if (!response.ok) {
    throw new Error(
      `tencent faceid HTTP ${String(response.status)}: ${rawText.trim()}`,
    );
  }

  return rawText;
};

export const callTencentStartDetectAuth = async (params: {
  config: TencentFaceIdConfig;
  fetchFn?: typeof fetch;
  idNumber: string;
  nowMs: number;
  realName: string;
  redirectUrl?: string;
  userId: string;
}): Promise<FaceIdStartResult> => {
  const payload: Record<string, string> = {
    IdCard: params.idNumber.trim(),
    Name: params.realName.trim(),
    RuleId: params.config.ruleId,
  };
  const redirect =
    (params.redirectUrl ?? "").trim() || params.config.redirectUrl;

  if (redirect.length > 0) {
    payload.RedirectUrl = redirect;
  }

  if (params.userId.trim().length > 0) {
    payload.Extra = params.userId.trim();
  }

  const rawText = await callTencentApi({
    action: "DetectAuth",
    config: params.config,
    fetchFn: params.fetchFn,
    nowMs: params.nowMs,
    payload,
  });
  const parsed = detectAuthResponseSchema.safeParse(JSON.parse(rawText));

  if (!parsed.success) {
    throw new Error("decode DetectAuth response failed");
  }

  const { Response: resp } = parsed.data;

  if (resp.Error !== undefined) {
    throw new Error(
      `tencent faceid DetectAuth ${resp.Error.Code}: ${resp.Error.Message}`,
    );
  }

  const bizToken = (resp.BizToken ?? "").trim();

  if (bizToken.length === 0) {
    throw new Error("tencent faceid DetectAuth returned empty BizToken");
  }

  return {
    bizToken,
    mpAppId: params.config.mpAppId,
    provider: DEFAULT_FACEID_PROVIDER,
    requestId: resp.RequestId ?? "",
    verifyUrl: resp.Url ?? "",
  };
};

export const callTencentGetDetectResult = async (params: {
  bizToken: string;
  config: TencentFaceIdConfig;
  fetchFn?: typeof fetch;
  nowMs: number;
}): Promise<FaceIdDetectResult> => {
  const bizToken = params.bizToken.trim();

  if (bizToken.length === 0) {
    throw new Error("bizToken is required");
  }

  const rawText = await callTencentApi({
    action: "GetDetectInfoEnhanced",
    config: params.config,
    fetchFn: params.fetchFn,
    nowMs: params.nowMs,
    payload: {
      BizToken: bizToken,
      InfoType: "1",
      RuleId: params.config.ruleId,
    },
  });
  const parsed = detectInfoResponseSchema.safeParse(JSON.parse(rawText));

  if (!parsed.success) {
    throw new Error("decode GetDetectInfoEnhanced response failed");
  }

  const { Response: resp } = parsed.data;

  if (resp.Error !== undefined) {
    const code = resp.Error.Code;

    if (code.includes("UnFinished") || code.includes("NotFinish")) {
      return {
        bizToken,
        passed: false,
        pending: true,
        rawJson: rawText,
        reason: "人脸核身尚未完成，请先在腾讯慧眼页面完成认证",
        similarity: 0,
      };
    }

    throw new Error(
      `tencent faceid GetDetectInfoEnhanced ${code}: ${resp.Error.Message}`,
    );
  }

  const txt = resp.Text;

  if (txt === null || txt === undefined) {
    return {
      bizToken,
      passed: false,
      pending: true,
      rawJson: rawText,
      reason: "人脸核身结果尚未生成，请稍后再查",
      similarity: 0,
    };
  }

  const parsedSim = txt.Sim ? Number.parseFloat(txt.Sim) : 0;
  const similarity = Number.isFinite(parsedSim) ? parsedSim : 0;
  const errCode = txt.ErrCode ?? -1;
  const liveStatus = txt.Livestatus ?? -1;
  const compareStatus = txt.Comparestatus ?? -1;

  if (errCode === 0 && liveStatus === 0 && compareStatus === 0) {
    return {
      bizToken,
      passed: true,
      pending: false,
      rawJson: rawText,
      reason: "",
      similarity,
    };
  }

  const reasons: string[] = [];

  if (liveStatus !== 0 && (txt.Livemsg ?? "").trim().length > 0) {
    reasons.push((txt.Livemsg ?? "").trim());
  }

  if (compareStatus !== 0 && (txt.Comparemsg ?? "").trim().length > 0) {
    reasons.push((txt.Comparemsg ?? "").trim());
  }

  if (reasons.length === 0 && (txt.ErrMsg ?? "").trim().length > 0) {
    reasons.push((txt.ErrMsg ?? "").trim());
  }

  if (reasons.length === 0) {
    reasons.push("人脸核身未通过，请确认本人光线充足后重试");
  }

  return {
    bizToken,
    passed: false,
    pending: false,
    rawJson: rawText,
    reason: reasons.join("；"),
    similarity,
  };
};

const getEnvFaceIdConfig = (): null | TencentFaceIdConfig => {
  return parseTencentFaceIdConfig({
    endpoint: env.TENCENT_FACEID_ENDPOINT,
    mpAppId: env.TENCENT_FACEID_MP_APP_ID,
    redirectUrl: env.TENCENT_FACEID_REDIRECT_URL,
    region: env.TENCENT_FACEID_REGION,
    ruleId: env.TENCENT_FACEID_RULE_ID,
    secretId: env.TENCENT_FACEID_SECRET_ID,
    secretKey: env.TENCENT_FACEID_SECRET_KEY,
  });
};

export const startDetectAuth = internalAction({
  args: {
    idNumber: v.string(),
    realName: v.string(),
    userId: v.string(),
  },
  handler: async (_ctx, args) => {
    const config = getEnvFaceIdConfig();

    if (config === null) {
      throw createAppError(
        "FACEID_NOT_CONFIGURED",
        "人脸核身服务暂未配置，请先使用人工实名审核通道",
      );
    }

    try {
      return await callTencentStartDetectAuth({
        config,
        idNumber: args.idNumber,
        nowMs: Date.now(),
        realName: args.realName,
        userId: args.userId,
      });
    } catch (error) {
      console.error("tencent faceid StartDetectAuth failed:", error);
      throw createAppError(
        "FACEID_START_FAILED",
        "拉起腾讯云慧眼人脸核身失败，请稍后重试",
      );
    }
  },
  returns: v.object({
    bizToken: v.string(),
    mpAppId: v.string(),
    provider: v.string(),
    requestId: v.string(),
    verifyUrl: v.string(),
  }),
});

export const getDetectResult = internalAction({
  args: {
    bizToken: v.string(),
  },
  handler: async (_ctx, args) => {
    const config = getEnvFaceIdConfig();

    if (config === null) {
      throw createAppError("FACEID_NOT_CONFIGURED", "人脸核身服务暂未配置");
    }

    try {
      return await callTencentGetDetectResult({
        bizToken: args.bizToken,
        config,
        nowMs: Date.now(),
      });
    } catch (error) {
      console.error("tencent faceid GetDetectResult failed:", error);
      throw createAppError(
        "FACEID_QUERY_FAILED",
        "查询人脸核身结果失败，请稍后重试",
      );
    }
  },
  returns: v.object({
    bizToken: v.string(),
    passed: v.boolean(),
    pending: v.boolean(),
    rawJson: v.string(),
    reason: v.string(),
    similarity: v.number(),
  }),
});
