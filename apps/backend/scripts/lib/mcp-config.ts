import fs from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";

export const DEFAULT_PROD_API_URL = "https://api.homepet.cn";
export const DEFAULT_PROD_SITE_URL = "https://site.homepet.cn";
const DEFAULT_ENV_FILE_NAME = ".env.production";
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;

export type McpConfig = {
  adminKey?: string;
  allowOneoffQuery: boolean;
  allowSensitiveTables: boolean;
  apiUrl: string;
  envFileExists: boolean;
  envFilePath: string;
  siteUrl: string;
  timeoutMs: number;
};

export type ResolveMcpConfigOptions = {
  allowOneoffQuery?: boolean;
  allowSensitiveTables?: boolean;
  apiUrlOverride?: string;
  backendDir: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  envFileOverride?: string;
  siteUrlOverride?: string;
  timeoutMs?: number;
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

const parseBooleanFlag = (value: string | undefined): boolean => {
  if (value === undefined) {
    return false;
  }

  const normalized = value.trim().toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "yes";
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
  const fileValues: Record<string, string | undefined> = envFileExists
    ? parseEnv(fs.readFileSync(envFilePath, "utf8"))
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
  const allowOneoffQuery =
    options.allowOneoffQuery ??
    parseBooleanFlag(env.CONVEX_MCP_ALLOW_ONEOFF_QUERY);
  const allowSensitiveTables =
    options.allowSensitiveTables ??
    parseBooleanFlag(env.CONVEX_MCP_ALLOW_SENSITIVE_TABLES);

  return {
    ...(adminKey !== undefined ? { adminKey } : {}),
    allowOneoffQuery,
    allowSensitiveTables,
    apiUrl: normalizeHttpOrigin(rawApiUrl, "CONVEX_SELF_HOSTED_URL"),
    envFileExists,
    envFilePath,
    siteUrl: normalizeHttpOrigin(rawSiteUrl, "CONVEX_SELF_HOSTED_SITE_URL"),
    timeoutMs: options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
  };
};
