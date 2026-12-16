import { z } from "zod";

import { env } from "../_generated/server";

export type ZhipuClientConfig = {
  apiKey: string;
  endpoint: string;
  textModel: string;
  visionModel: string;
};

export type ZhipuFetchLike = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

const DEFAULT_ZHIPU_ENDPOINT =
  "https://open.bigmodel.cn/api/paas/v4/chat/completions";
const DEFAULT_ZHIPU_TEXT_MODEL = "glm-4-flash";
const DEFAULT_ZHIPU_VISION_MODEL = "glm-4v-flash";
const ZHIPU_HTTP_TIMEOUT_MS = 35_000;

const jsonObjectSchema = z.record(z.string(), z.unknown());

const trimmedStringFieldSchema = z
  .union([z.string(), z.number().finite()])
  .transform((value) => String(value).trim());

const zhipuChoiceSchema = z.object({
  message: z.object({
    content: trimmedStringFieldSchema.catch(""),
  }),
});

const zhipuErrorSchema = z.object({
  message: trimmedStringFieldSchema.catch(""),
});

const zhipuResponseSchema = z.object({
  choices: z.array(z.unknown()).catch([]),
  error: zhipuErrorSchema.optional().catch(undefined),
});

export const isZhipuAiConfigured = (): boolean => {
  return (env.ZHIPU_API_KEY ?? "").trim().length > 0;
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

  const parsed = jsonObjectSchema.safeParse(JSON.parse(cleaned));

  if (!parsed.success) {
    throw new Error("model JSON output is not an object");
  }

  return parsed.data;
};

export const readZhipuStringField = (
  record: Record<string, unknown>,
  keys: readonly string[],
): string => {
  for (const key of keys) {
    const parsed = trimmedStringFieldSchema.safeParse(record[key]);

    if (parsed.success) {
      return parsed.data;
    }
  }

  return "";
};

export const callZhipuChat = async (
  config: ZhipuClientConfig,
  payload: Record<string, unknown>,
  fetchFn: ZhipuFetchLike = fetch,
  timeoutMs = ZHIPU_HTTP_TIMEOUT_MS,
): Promise<string> => {
  const response = await fetchFn(config.endpoint, {
    body: JSON.stringify(payload),
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
    },
    method: "POST",
    signal: AbortSignal.timeout(timeoutMs),
  });
  const rawText = await response.text();
  let decoded: unknown;

  try {
    decoded = JSON.parse(rawText);
  } catch {
    throw new Error(
      `zhipu status ${String(response.status)} invalid JSON: ${rawText.trim()}`,
    );
  }

  const parsed = zhipuResponseSchema.safeParse(decoded);

  if (!parsed.success) {
    throw new Error(`zhipu status ${String(response.status)} invalid payload`);
  }

  const { choices, error } = parsed.data;

  if (!response.ok || error !== undefined) {
    const errMsg = error?.message ?? rawText.trim();

    throw new Error(
      `zhipu API error (${String(response.status)}): ${errMsg || rawText.trim()}`,
    );
  }

  const firstChoice = zhipuChoiceSchema.safeParse(choices[0]);

  if (!firstChoice.success) {
    throw new Error("zhipu API returned no choices");
  }

  const content = firstChoice.data.message.content;

  if (content.length === 0) {
    throw new Error("zhipu API returned empty message content");
  }

  return content;
};
