import type { Buffer } from "node:buffer";

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { URL } from "node:url";

import { MONOREPO_ROOT } from "./eslint-workspaces.ts";

export const MINIPROGRAM_CI_VERSION = "2.1.31";

export type MiniprogramAnalyseResult = {
  compilerPlugins?: unknown;
  files?: MiniprogramAnalyseFile[];
  modules?: Record<string, unknown> | unknown[];
};

export type MiniprogramPreviewResult = {
  pluginInfo?: unknown[];
  subPackageInfo?: MiniprogramSubPackageInfoItem[];
};

export type MiniprogramQualityCheckItem = {
  detail?: unknown;
  docURL?: string;
  name: string;
  success: boolean;
  text: string;
};

export type MiniprogramSubPackageInfoItem = {
  name: string;
  size: number;
};

export type MiniprogramUploadResult = {
  devPluginId?: string;
  pluginInfo?: unknown[];
  subPackageInfo?: MiniprogramSubPackageInfoItem[];
};

type LoadMiniprogramCiOptions = {
  autoInstall?: boolean;
  ciDir?: string;
  registry?: string;
};

type MiniprogramAnalyseFile = {
  ext?: string;
  moduleId?: null | string;
  path: string;
  size?: number;
  subPackage?: null | string;
};

type MiniprogramCiModule = {
  analyseCode: (
    project: MiniprogramProject,
    options?: { silent?: boolean },
  ) => Promise<MiniprogramAnalyseResult | undefined>;
  checkCodeQuality: (
    project: MiniprogramProject,
  ) => Promise<MiniprogramQualityCheckItem[]>;
  DefaultProjectAttr: Record<string, unknown>;
  getCompiledResult: (
    options: MiniprogramGetCompiledResultOptions,
    savePath?: string,
  ) => Promise<Record<string, Buffer | string>>;
  getDevSourceMap: (
    options: MiniprogramGetDevSourceMapOptions,
  ) => Promise<unknown>;
  preview: (
    options: MiniprogramPreviewOptions,
  ) => Promise<MiniprogramPreviewResult>;
  Project: new (options: MiniprogramProjectOptions) => MiniprogramProject;
  proxy: (proxyUrl: string) => void;
  upload: (
    options: MiniprogramUploadOptions,
  ) => Promise<MiniprogramUploadResult>;
};

type MiniprogramCompileSettings = {
  autoPrefixWXSS?: boolean;
  codeProtect?: boolean;
  es6?: boolean;
  es7?: boolean;
  minify?: boolean;
  minifyJS?: boolean;
  minifyWXML?: boolean;
  minifyWXSS?: boolean;
  useProjectConfig?: boolean;
};

type MiniprogramGetCompiledResultOptions = {
  includedMap?: boolean;
  onProgressUpdate?: (info: unknown) => void;
  project: MiniprogramProject;
  setting?: MiniprogramCompileSettings;
  threads?: number;
  version: string;
};

type MiniprogramGetDevSourceMapOptions = {
  project: MiniprogramProject;
  robot: number;
  sourceMapSavePath: string;
};

type MiniprogramPreviewOptions = {
  desc: string;
  onProgressUpdate?: (info: unknown) => void;
  pagePath?: string;
  project: MiniprogramProject;
  qrcodeFormat?: "base64" | "image" | "terminal";
  qrcodeOutputDest?: string;
  robot: number;
  scene?: number;
  searchQuery?: string;
  setting: MiniprogramCompileSettings;
  threads?: number;
  version?: string;
};

type MiniprogramProject = object;

type MiniprogramProjectOptions = {
  appid: string;
  attr?: () => Promise<Record<string, unknown>>;
  ignores?: string[];
  privateKey?: string;
  privateKeyPath?: string;
  projectPath: string;
  type: "miniProgram";
};

type MiniprogramUploadOptions = {
  desc: string;
  onProgressUpdate: (info: unknown) => void;
  project: MiniprogramProject;
  robot: number;
  setting: MiniprogramCompileSettings;
  threads?: number;
  version: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

const isMiniprogramCiExports = (
  value: unknown,
): value is Omit<MiniprogramCiModule, "DefaultProjectAttr"> => {
  return (
    isRecord(value) &&
    typeof value.Project === "function" &&
    typeof value.proxy === "function" &&
    typeof value.upload === "function" &&
    typeof value.preview === "function" &&
    typeof value.getDevSourceMap === "function" &&
    typeof value.getCompiledResult === "function" &&
    typeof value.analyseCode === "function" &&
    typeof value.checkCodeQuality === "function"
  );
};

const getMiniprogramCiCacheDir = (
  version: string = MINIPROGRAM_CI_VERSION,
): string => {
  return path.join(
    MONOREPO_ROOT,
    "node_modules",
    ".cache",
    "miniprogram-ci",
    version,
  );
};

const readInstalledVersion = (installDir: string): string | undefined => {
  const pkgPath = path.join(
    installDir,
    "node_modules",
    "miniprogram-ci",
    "package.json",
  );

  if (!fs.existsSync(pkgPath)) {
    return undefined;
  }

  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(pkgPath, "utf8"));

    return isRecord(parsed) && typeof parsed.version === "string"
      ? parsed.version
      : undefined;
  } catch {
    return undefined;
  }
};

const ensureMiniprogramCiInstalled = ({
  cacheDir = getMiniprogramCiCacheDir(),
  registry = process.env.MINIPROGRAM_CI_REGISTRY?.trim(),
  version = MINIPROGRAM_CI_VERSION,
}: {
  cacheDir?: string;
  registry?: string;
  version?: string;
} = {}): string => {
  const resolvedCacheDir = path.resolve(cacheDir);

  if (readInstalledVersion(resolvedCacheDir) === version) {
    return resolvedCacheDir;
  }

  const cacheParent = path.dirname(resolvedCacheDir);
  fs.mkdirSync(cacheParent, { recursive: true });
  const stagingDir = fs.mkdtempSync(path.join(cacheParent, ".install-"));
  const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";
  const installArgs = [
    "install",
    "--prefix",
    stagingDir,
    "--no-save",
    "--no-audit",
    "--no-fund",
    "--ignore-scripts",
    ...(registry ? [`--registry=${registry}`] : []),
    `miniprogram-ci@${version}`,
  ];

  try {
    process.stderr.write(
      `Installing pinned miniprogram-ci@${version} into ${resolvedCacheDir}...\n`,
    );
    execFileSync(npmBin, installArgs, {
      cwd: MONOREPO_ROOT,
      stdio: ["ignore", "pipe", "inherit"],
    });

    const installedVersion = readInstalledVersion(stagingDir);

    if (installedVersion !== version) {
      throw new Error(
        `Expected miniprogram-ci@${version}, found ${installedVersion ?? "missing"}`,
      );
    }

    fs.rmSync(resolvedCacheDir, { force: true, recursive: true });
    fs.renameSync(stagingDir, resolvedCacheDir);

    return resolvedCacheDir;
  } catch (error: unknown) {
    fs.rmSync(stagingDir, { force: true, recursive: true });
    throw error;
  }
};

export const loadMiniprogramCi = ({
  autoInstall = true,
  ciDir = process.env.MINIPROGRAM_CI_DIR?.trim(),
  registry = process.env.MINIPROGRAM_CI_REGISTRY?.trim(),
}: LoadMiniprogramCiOptions = {}): MiniprogramCiModule => {
  const targetDir = ciDir ? path.resolve(ciDir) : getMiniprogramCiCacheDir();
  const resolvedDir =
    autoInstall && readInstalledVersion(targetDir) !== MINIPROGRAM_CI_VERSION
      ? ensureMiniprogramCiInstalled({ cacheDir: targetDir, registry })
      : targetDir;

  const basePath = path.join(resolvedDir, "package.json");
  const requireFromBase = createRequire(basePath);
  const packageName = ["miniprogram", "ci"].join("-");
  const loaded: unknown = requireFromBase(packageName);

  if (!isMiniprogramCiExports(loaded)) {
    throw new Error(
      "Loaded miniprogram-ci module does not expose Project, proxy, upload, preview, getDevSourceMap, getCompiledResult, analyseCode, and checkCodeQuality.",
    );
  }

  const configModule: unknown = requireFromBase(
    `${packageName}/dist/config/config`,
  );
  const DefaultProjectAttr =
    isRecord(configModule) && isRecord(configModule.DefaultProjectAttr)
      ? configModule.DefaultProjectAttr
      : {};

  return {
    analyseCode: loaded.analyseCode,
    checkCodeQuality: loaded.checkCodeQuality,
    DefaultProjectAttr,
    getCompiledResult: loaded.getCompiledResult,
    getDevSourceMap: loaded.getDevSourceMap,
    preview: loaded.preview,
    Project: loaded.Project,
    proxy: loaded.proxy,
    upload: loaded.upload,
  };
};

export const resolveMiniprogramProxy = (): string | undefined => {
  const raw = process.env.MINIPROGRAM_PROXY?.trim();

  if (!raw) {
    return undefined;
  }

  let parsed: URL;

  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(
      "Invalid MINIPROGRAM_PROXY: expected a valid http:// or https:// URL",
    );
  }

  if (
    (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
    !parsed.hostname
  ) {
    throw new Error(
      "Invalid MINIPROGRAM_PROXY: expected a valid http:// or https:// URL with hostname",
    );
  }

  return raw;
};

export const withIsolatedMiniprogramCiWorkdir = async <T>(
  run: () => Promise<T>,
): Promise<T> => {
  const previousCwd = process.cwd();
  const workDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "miniprogram-ci-workdir-"),
  );

  try {
    process.chdir(workDir);
    return await run();
  } finally {
    process.chdir(previousCwd);
    fs.rmSync(workDir, { force: true, recursive: true });
  }
};
