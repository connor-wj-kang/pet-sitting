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

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

const isUnknownArray = (value: unknown): value is readonly unknown[] => {
  return Array.isArray(value);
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

const fetchWithTimeout = async (
  fetchFn: ZhipuFetchLike,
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

  const parsed: unknown = JSON.parse(cleaned);

  if (!isRecord(parsed)) {
    throw new Error("model JSON output is not an object");
  }

  return parsed;
};

export const readZhipuStringField = (
  record: Record<string, unknown>,
  keys: readonly string[],
): string => {
  return readStringField(record, keys);
};

export const callZhipuChat = async (
  config: ZhipuClientConfig,
  payload: Record<string, unknown>,
  fetchFn: ZhipuFetchLike = fetch,
  timeoutMs = ZHIPU_HTTP_TIMEOUT_MS,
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
    timeoutMs,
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

  const choices = isUnknownArray(parsed.choices) ? parsed.choices : [];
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
