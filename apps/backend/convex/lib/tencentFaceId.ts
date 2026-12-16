import { z } from "zod";

import { env } from "../_generated/server";
import { bytesToHex, encodeUtf8, hmacSha256Bytes, sha256Hex } from "./crypto";
import { createAppError } from "./errors";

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

const DEFAULT_FACEID_SERVICE = "faceid";
const FACEID_TIMEOUT_MS = 12_000;
const TC3_ALGORITHM = "TC3-HMAC-SHA256";
const TC3_SIGNED_HEADERS = "content-type;host";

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

const CHINA_ID_NUMBER_PATTERN = /(?<!\d)\d{17}[\dXx](?!\d)/g;

const detectInfoTextSchema = z.object({
  CompareLibType: z.string().optional(),
  Comparemsg: z.string().optional(),
  Comparestatus: z.number().optional(),
  ErrCode: z.number().optional(),
  ErrMsg: z.string().optional(),
  LiveMsg: z.string().optional(),
  Livemsg: z.string().optional(),
  LivenessMode: z.number().optional(),
  LiveStatus: z.number().optional(),
  Livestatus: z.number().optional(),
  Sim: z.string().optional(),
});

const detectInfoResponseSchema = z.object({
  Response: z.object({
    Error: tcErrorSchema.optional(),
    RequestId: z.string().optional(),
    Text: detectInfoTextSchema.nullable().optional(),
  }),
});

type DetectInfoPayload = z.infer<typeof detectInfoResponseSchema>["Response"];
type DetectInfoText = z.infer<typeof detectInfoTextSchema>;

const redactTelemetryMessage = (value: string): string => {
  return value.replaceAll(CHINA_ID_NUMBER_PATTERN, "[REDACTED_ID]");
};

const pickRedactedDetectInfoText = (
  text: DetectInfoText,
): Record<string, number | string> => {
  const summary: Record<string, number | string> = {};
  const liveStatus = text.Livestatus ?? text.LiveStatus;
  const liveMsg = text.Livemsg ?? text.LiveMsg;

  if (text.CompareLibType !== undefined) {
    summary.CompareLibType = text.CompareLibType;
  }

  if (text.Comparemsg !== undefined) {
    summary.Comparemsg = redactTelemetryMessage(text.Comparemsg);
  }

  if (text.Comparestatus !== undefined) {
    summary.Comparestatus = text.Comparestatus;
  }

  if (text.ErrCode !== undefined) {
    summary.ErrCode = text.ErrCode;
  }

  if (text.ErrMsg !== undefined) {
    summary.ErrMsg = redactTelemetryMessage(text.ErrMsg);
  }

  if (liveMsg !== undefined) {
    summary.LiveMsg = redactTelemetryMessage(liveMsg);
  }

  if (text.LivenessMode !== undefined) {
    summary.LivenessMode = text.LivenessMode;
  }

  if (liveStatus !== undefined) {
    summary.LiveStatus = liveStatus;
  }

  if (text.Sim !== undefined) {
    summary.Sim = text.Sim;
  }

  return summary;
};

export const buildRedactedDetectInfoJson = (
  resp: DetectInfoPayload,
): string => {
  const responseSummary: Record<string, unknown> = {};

  if (resp.Error !== undefined) {
    responseSummary.Error = {
      Code: resp.Error.Code,
      Message: redactTelemetryMessage(resp.Error.Message),
    };
  }

  if (resp.RequestId !== undefined) {
    responseSummary.RequestId = resp.RequestId;
  }

  if (resp.Text === null) {
    responseSummary.Text = null;
  } else if (resp.Text !== undefined) {
    responseSummary.Text = pickRedactedDetectInfoText(resp.Text);
  }

  return JSON.stringify({ Response: responseSummary });
};

export const sanitizeFaceIdProviderResultJson = (rawResult: string): string => {
  const trimmed = rawResult.trim();

  if (trimmed.length === 0) {
    return "";
  }

  let decoded: unknown;

  try {
    decoded = JSON.parse(trimmed);
  } catch {
    return "";
  }

  const parsed = detectInfoResponseSchema.safeParse(decoded);

  if (!parsed.success) {
    return "";
  }

  return buildRedactedDetectInfoJson(parsed.data.Response);
};

const parseTencentResponse = <T>(
  rawText: string,
  schema: z.ZodType<T>,
  action: string,
): T => {
  let decoded: unknown;

  try {
    decoded = JSON.parse(rawText);
  } catch {
    throw new Error(`decode ${action} response failed`);
  }

  const parsed = schema.safeParse(decoded);

  if (!parsed.success) {
    throw new Error(`decode ${action} response failed`);
  }

  return parsed.data;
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

export const getEnvFaceIdConfig = (): null | TencentFaceIdConfig => {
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

const callTencentApi = async (params: {
  action: string;
  config: TencentFaceIdConfig;
  fetchFn?: typeof fetch;
  nowMs: number;
  payload: Record<string, string>;
}): Promise<string> => {
  const body = JSON.stringify(params.payload);
  const endpointUrl = new URL(
    /^https?:\/\//i.test(params.config.endpoint)
      ? params.config.endpoint
      : `https://${params.config.endpoint}`,
  );
  const host = endpointUrl.host;

  const { authorization, timestamp } = await signTencentTc3({
    host,
    nowMs: params.nowMs,
    payload: body,
    secretId: params.config.secretId,
    secretKey: params.config.secretKey,
    service: DEFAULT_FACEID_SERVICE,
  });
  const fetchImpl = params.fetchFn ?? fetch;
  const response = await fetchImpl(endpointUrl.toString(), {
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
  const { Response: resp } = parseTencentResponse(
    rawText,
    detectAuthResponseSchema,
    "DetectAuth",
  );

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
  const { Response: resp } = parseTencentResponse(
    rawText,
    detectInfoResponseSchema,
    "GetDetectInfoEnhanced",
  );
  const redactedJson = buildRedactedDetectInfoJson(resp);

  if (resp.Error !== undefined) {
    const code = resp.Error.Code;

    if (code.includes("UnFinished") || code.includes("NotFinish")) {
      return {
        bizToken,
        passed: false,
        pending: true,
        rawJson: redactedJson,
        reason: "人脸核身尚未完成，请先在腾讯慧眼页面完成认证",
        similarity: 0,
      };
    }

    throw new Error(
      `tencent faceid GetDetectInfoEnhanced ${code}: ${redactTelemetryMessage(resp.Error.Message)}`,
    );
  }

  const txt = resp.Text;

  if (txt === null || txt === undefined) {
    return {
      bizToken,
      passed: false,
      pending: true,
      rawJson: redactedJson,
      reason: "人脸核身结果尚未生成，请稍后再查",
      similarity: 0,
    };
  }

  const parsedSim = txt.Sim ? Number.parseFloat(txt.Sim) : 0;
  const similarity = Number.isFinite(parsedSim) ? parsedSim : 0;
  const errCode = txt.ErrCode ?? -1;
  const liveStatus = txt.Livestatus ?? txt.LiveStatus ?? -1;
  const liveMsg = (txt.Livemsg ?? txt.LiveMsg ?? "").trim();
  const compareStatus = txt.Comparestatus ?? -1;

  if (errCode === 0 && liveStatus === 0 && compareStatus === 0) {
    return {
      bizToken,
      passed: true,
      pending: false,
      rawJson: redactedJson,
      reason: "",
      similarity,
    };
  }

  const reasons: string[] = [];

  if (liveStatus !== 0 && liveMsg.length > 0) {
    reasons.push(liveMsg);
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
    rawJson: redactedJson,
    reason: redactTelemetryMessage(reasons.join("；")),
    similarity,
  };
};

export const startTencentFaceIdDetectAuth = async (params: {
  config: TencentFaceIdConfig;
  fetchFn?: typeof fetch;
  idNumber: string;
  nowMs: number;
  realName: string;
  userId: string;
}): Promise<FaceIdStartResult> => {
  try {
    return await callTencentStartDetectAuth(params);
  } catch (error) {
    console.error("tencent faceid StartDetectAuth failed:", error);
    throw createAppError(
      "FACEID_START_FAILED",
      "拉起腾讯云慧眼人脸核身失败，请稍后重试",
    );
  }
};

export const getTencentFaceIdDetectResult = async (params: {
  bizToken: string;
  config: TencentFaceIdConfig;
  fetchFn?: typeof fetch;
  nowMs: number;
}): Promise<FaceIdDetectResult> => {
  try {
    return await callTencentGetDetectResult(params);
  } catch (error) {
    console.error("tencent faceid GetDetectResult failed:", error);
    throw createAppError(
      "FACEID_QUERY_FAILED",
      "查询人脸核身结果失败，请稍后重试",
    );
  }
};
