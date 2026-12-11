import type { StdioOptions } from "node:child_process";

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type LocalConvexConfig = {
  adminKey: string;
  cloudPort: number;
  sitePort?: number;
};

export type NodeModulesContext = {
  extraNodePath: string;
  rootNodeModules: string;
};

export type RunCommandOptions = {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  label: string;
  stdio?: StdioOptions;
};

const DEFAULT_STRIPPED_CONVEX_ENV_KEYS = [
  "CONVEX_DEPLOY_KEY",
  "CONVEX_DEPLOYMENT_TOKEN",
  "CONVEX_SELF_HOSTED_ADMIN_KEY",
  "CONVEX_SELF_HOSTED_URL",
] as const;

export const ALL_EPHEMERAL_CONVEX_ENV_KEYS = [
  ...DEFAULT_STRIPPED_CONVEX_ENV_KEYS,
  "CONVEX_DEPLOYMENT",
  "CONVEX_SITE_URL",
  "CONVEX_URL",
] as const;

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

const isExecutableFile = (filePath: string): boolean => {
  try {
    const stats = fs.statSync(filePath);
    if (!stats.isFile()) {
      return false;
    }
    if (process.platform === "win32") {
      return true;
    }
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

export const isExecutedDirectly = (moduleUrl: string): boolean => {
  const entryPath = process.argv[1];
  if (!entryPath) {
    return false;
  }
  try {
    return (
      fs.realpathSync(entryPath) === fs.realpathSync(fileURLToPath(moduleUrl))
    );
  } catch {
    return path.resolve(entryPath) === path.resolve(fileURLToPath(moduleUrl));
  }
};

const hasWorkspacesPackageJson = (pkgPath: string): boolean => {
  if (!fs.existsSync(pkgPath)) {
    return false;
  }

  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    return isRecord(parsed) && "workspaces" in parsed;
  } catch {
    return false;
  }
};

export const resolveMonorepoRoot = (backendDir: string): string | undefined => {
  let dir = path.resolve(backendDir);
  let fallback: string | undefined;

  for (;;) {
    if (fs.existsSync(path.join(dir, "node_modules"))) {
      fallback = dir;
    }
    const pkgPath = path.join(dir, "package.json");
    if (hasWorkspacesPackageJson(pkgPath)) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      return fallback;
    }
    dir = parent;
  }
};

export const resolveBin = (
  binName: string,
  backendDir: string,
  monorepoRoot?: string,
  pathEnv: string | undefined = process.env.PATH,
): string | undefined => {
  const candidates =
    process.platform === "win32" ? [`${binName}.cmd`, binName] : [binName];
  const searchDirs: string[] = [path.join(backendDir, "node_modules", ".bin")];

  if (monorepoRoot && monorepoRoot !== backendDir) {
    searchDirs.push(path.join(monorepoRoot, "node_modules", ".bin"));
  }
  if (pathEnv) {
    for (const entry of pathEnv.split(path.delimiter)) {
      if (entry.length > 0) {
        searchDirs.push(entry);
      }
    }
  }

  for (const dir of searchDirs) {
    for (const candidate of candidates) {
      const fullPath = path.join(dir, candidate);
      if (isExecutableFile(fullPath)) {
        return fullPath;
      }
    }
  }

  return undefined;
};

export const buildBinPath = (
  backendDir: string,
  monorepoRoot?: string,
): string => {
  const dirs: string[] = [];
  const backendBinDir = path.join(backendDir, "node_modules", ".bin");
  if (fs.existsSync(backendBinDir)) {
    dirs.push(backendBinDir);
  }
  if (monorepoRoot && monorepoRoot !== backendDir) {
    const rootBinDir = path.join(monorepoRoot, "node_modules", ".bin");
    if (fs.existsSync(rootBinDir)) {
      dirs.push(rootBinDir);
    }
  }
  return dirs.join(path.delimiter);
};

export const resolveNodeModulesContext = (
  backendDir: string,
  monorepoRoot?: string,
): NodeModulesContext => {
  const rootModulesCandidate = monorepoRoot
    ? path.join(monorepoRoot, "node_modules")
    : undefined;
  const backendModulesCandidate = path.join(backendDir, "node_modules");

  let rootNodeModules: string;
  if (rootModulesCandidate && fs.existsSync(rootModulesCandidate)) {
    rootNodeModules = rootModulesCandidate;
  } else if (fs.existsSync(backendModulesCandidate)) {
    rootNodeModules = backendModulesCandidate;
  } else {
    throw new Error(
      "node_modules directory not found. Run 'npm ci' at the monorepo root first.",
    );
  }

  const extraNodePath =
    fs.existsSync(backendModulesCandidate) &&
    backendModulesCandidate !== rootNodeModules
      ? `${backendModulesCandidate}${path.delimiter}${rootNodeModules}`
      : "";

  return { extraNodePath, rootNodeModules };
};

export const buildCleanConvexEnv = (
  baseEnv: NodeJS.ProcessEnv,
  keysToDelete: readonly string[] = DEFAULT_STRIPPED_CONVEX_ENV_KEYS,
  overrides: Record<string, string | undefined> = {},
): NodeJS.ProcessEnv => {
  const nextEnv: NodeJS.ProcessEnv = { ...baseEnv };
  for (const key of keysToDelete) {
    delete nextEnv[key];
  }
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) {
      delete nextEnv[key];
    } else {
      nextEnv[key] = value;
    }
  }
  return nextEnv;
};

export const prependEnvPath = (
  prefix: string,
  existing: string | undefined,
): string => {
  if (prefix.length === 0) {
    return existing ?? "";
  }
  return existing && existing.length > 0
    ? `${prefix}${path.delimiter}${existing}`
    : prefix;
};

export const createEphemeralConvexWorkspace = (
  backendDir: string,
  rootNodeModules: string,
  prefix: string,
): string => {
  const baseTempDir = process.env.TMPDIR ?? os.tmpdir();
  const workDir = fs.mkdtempSync(path.join(baseTempDir, prefix));
  const linkType = process.platform === "win32" ? "junction" : "dir";

  fs.symlinkSync(
    path.join(backendDir, "package.json"),
    path.join(workDir, "package.json"),
  );
  fs.symlinkSync(rootNodeModules, path.join(workDir, "node_modules"), linkType);
  fs.symlinkSync(
    path.join(backendDir, "tsconfig.json"),
    path.join(workDir, "tsconfig.json"),
  );

  const convexJsonPath = path.join(backendDir, "convex.json");
  if (fs.existsSync(convexJsonPath)) {
    fs.symlinkSync(convexJsonPath, path.join(workDir, "convex.json"));
  }

  fs.cpSync(path.join(backendDir, "convex"), path.join(workDir, "convex"), {
    recursive: true,
  });

  return workDir;
};

export const readLocalConvexConfig = (
  configFile: string,
): LocalConvexConfig => {
  if (!fs.existsSync(configFile)) {
    throw new Error(`Expected local Convex config at ${configFile}.`);
  }

  const parsed: unknown = JSON.parse(fs.readFileSync(configFile, "utf8"));
  if (!isRecord(parsed)) {
    throw new Error(`Invalid local Convex config JSON at ${configFile}.`);
  }

  const adminKey = parsed.adminKey;
  if (typeof adminKey !== "string" || adminKey.length === 0) {
    throw new Error(
      `Missing adminKey in local Convex config at ${configFile}.`,
    );
  }

  const ports = parsed.ports;
  if (!isRecord(ports) || typeof ports.cloud !== "number") {
    throw new Error(
      `Missing ports.cloud in local Convex config at ${configFile}.`,
    );
  }

  const rawSitePort = ports.site ?? ports.siteProxy;
  const sitePort = typeof rawSitePort === "number" ? rawSitePort : undefined;

  return {
    adminKey,
    cloudPort: ports.cloud,
    ...(sitePort !== undefined ? { sitePort } : {}),
  };
};

export const readLocalDashboardPort = (
  dashboardFile: string,
): number | undefined => {
  if (!fs.existsSync(dashboardFile)) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(dashboardFile, "utf8"));
    if (isRecord(parsed) && typeof parsed.port === "number") {
      return parsed.port;
    }
    return undefined;
  } catch {
    return undefined;
  }
};

export const runCommandChecked = (
  command: string,
  args: readonly string[],
  options: RunCommandOptions,
): void => {
  const result = spawnSync(command, [...args], {
    cwd: options.cwd,
    env: options.env,
    shell: process.platform === "win32" && command.endsWith(".cmd"),
    stdio: options.stdio ?? "inherit",
  });

  if (result.error) {
    throw new Error(
      `[${options.label}] Failed to execute "${command}": ${result.error.message}`,
    );
  }

  if (result.status !== 0) {
    const exitCode = result.status ?? 1;
    const error = new Error(
      `[${options.label}] Exited with code ${String(exitCode)}.`,
    );
    throw Object.assign(error, { exitCode });
  }
};

export const formatErrorExitCode = (error: unknown): number => {
  if (
    isRecord(error) &&
    typeof error.exitCode === "number" &&
    Number.isInteger(error.exitCode)
  ) {
    return error.exitCode;
  }
  return 1;
};
