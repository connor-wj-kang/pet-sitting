import fs from "node:fs";
import path from "node:path";

export const DEFAULT_PROD_API_URL = "https://api.homepet.cn";
export const DEFAULT_PROD_SITE_URL = "https://site.homepet.cn";
const DEFAULT_ENV_FILE_NAME = ".env.production";
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;

export type McpConfig = {
  adminKey?: string;
  apiUrl: string;
  envFileExists: boolean;
  envFilePath: string;
  siteUrl: string;
  timeoutMs: number;
};

export type ResolveMcpConfigOptions = {
  apiUrlOverride?: string;
  backendDir: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  envFileOverride?: string;
  siteUrlOverride?: string;
  timeoutMs?: number;
};

const stripInlineComment = (raw: string): string => {
  for (let index = 0; index < raw.length; index += 1) {
    const ch = raw[index];
    if (ch === "#" && (index === 0 || /\s/.test(raw[index - 1] ?? ""))) {
      return raw.slice(0, index).trim();
    }
  }
  return raw.trim();
};

const unquoteEnvValue = (raw: string): string => {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed
      .slice(1, -1)
      .replaceAll("\\n", "\n")
      .replaceAll("\\r", "\r")
      .replaceAll('\\"', '"')
      .replaceAll("\\\\", "\\");
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1);
  }
  return stripInlineComment(trimmed);
};

export const parseEnvFileContent = (
  content: string,
): Record<string, string> => {
  const result: Record<string, string> = {};
  const lines = content.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith("#")) {
      continue;
    }

    const normalized = line.startsWith("export ") ? line.slice(7).trim() : line;
    const eqIndex = normalized.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }

    const key = normalized.slice(0, eqIndex).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      continue;
    }

    const rawValue = normalized.slice(eqIndex + 1);
    result[key] = unquoteEnvValue(rawValue);
  }

  return result;
};

export const normalizeHttpOrigin = (rawUrl: string, label: string): string => {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid ${label}: "${rawUrl}". Expected an HTTP(S) URL.`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      `Invalid ${label}: "${rawUrl}". Protocol must be http: or https:.`,
    );
  }

  return parsed.origin;
};

const firstNonEmpty = (
  ...candidates: ReadonlyArray<string | undefined>
): string | undefined => {
  for (const candidate of candidates) {
    if (typeof candidate === "string") {
      const trimmed = candidate.trim();
      if (trimmed.length > 0) {
        return trimmed;
      }
    }
  }
  return undefined;
};

export const resolveMcpConfig = (
  options: ResolveMcpConfigOptions,
): McpConfig => {
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();
  const explicitEnvFile = firstNonEmpty(
    options.envFileOverride,
    env.CONVEX_MCP_ENV_FILE,
  );
  const envFilePath =
    explicitEnvFile !== undefined
      ? path.resolve(cwd, explicitEnvFile)
      : path.resolve(options.backendDir, DEFAULT_ENV_FILE_NAME);

  const envFileExists = fs.existsSync(envFilePath);
  const fileValues = envFileExists
    ? parseEnvFileContent(fs.readFileSync(envFilePath, "utf8"))
    : {};

  const rawApiUrl =
    firstNonEmpty(
      options.apiUrlOverride,
      env.CONVEX_SELF_HOSTED_URL,
      fileValues.CONVEX_SELF_HOSTED_URL,
      DEFAULT_PROD_API_URL,
    ) ?? DEFAULT_PROD_API_URL;

  const rawSiteUrl =
    firstNonEmpty(
      options.siteUrlOverride,
      env.CONVEX_SELF_HOSTED_SITE_URL,
      fileValues.CONVEX_SELF_HOSTED_SITE_URL,
      DEFAULT_PROD_SITE_URL,
    ) ?? DEFAULT_PROD_SITE_URL;

  const adminKey = firstNonEmpty(
    env.CONVEX_SELF_HOSTED_ADMIN_KEY,
    fileValues.CONVEX_SELF_HOSTED_ADMIN_KEY,
  );

  const apiUrl = normalizeHttpOrigin(rawApiUrl, "CONVEX_SELF_HOSTED_URL");
  const siteUrl = normalizeHttpOrigin(
    rawSiteUrl,
    "CONVEX_SELF_HOSTED_SITE_URL",
  );

  return {
    ...(adminKey !== undefined ? { adminKey } : {}),
    apiUrl,
    envFileExists,
    envFilePath,
    siteUrl,
    timeoutMs: options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
  };
};
