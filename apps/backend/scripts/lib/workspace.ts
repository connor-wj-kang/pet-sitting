import type { StdioOptions } from "node:child_process";

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

type BuildLocalToolEnvOptions = {
  backendDir: string;
  baseEnv?: NodeJS.ProcessEnv;
  extraNodePath?: string;
  monorepoRoot?: string;
};

type EphemeralConvexBackendOptions = {
  backendDir: string;
  baseEnv?: NodeJS.ProcessEnv;
  cloudPort: string;
  extraEnv?: (context: {
    extraNodePath: string;
    monorepoRoot: string | undefined;
    workDir: string;
  }) => Record<string, string | undefined>;
  keepBackend?: boolean;
  label: string;
  selfPath: string;
  sitePort: string;
  startupMessage?: string;
  typecheck: "disable" | "enable";
  workspacePrefix: string;
};

type LocalConvexConfig = {
  adminKey: string;
  cloudPort: number;
  sitePort?: number;
};

type NodeModulesContext = {
  extraNodePath: string;
  rootNodeModules: string;
};

type RunCommandOptions = {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  label: string;
  shell?: boolean;
  stdio?: StdioOptions;
};

const DEFAULT_STRIPPED_CONVEX_ENV_KEYS = [
  "CONVEX_DEPLOY_KEY",
  "CONVEX_DEPLOYMENT_TOKEN",
  "CONVEX_SELF_HOSTED_ADMIN_KEY",
  "CONVEX_SELF_HOSTED_URL",
] as const;

const ALL_EPHEMERAL_CONVEX_ENV_KEYS = [
  ...DEFAULT_STRIPPED_CONVEX_ENV_KEYS,
  "CONVEX_DEPLOYMENT",
  "CONVEX_SITE_URL",
  "CONVEX_URL",
] as const;

const workspacesPackageSchema = z.looseObject({
  workspaces: z.unknown(),
});

const localConvexConfigSchema = z
  .object({
    adminKey: z.string().min(1),
    ports: z.object({
      cloud: z.number(),
      site: z.number().optional().catch(undefined),
      siteProxy: z.number().optional().catch(undefined),
    }),
  })
  .transform(({ adminKey, ports }): LocalConvexConfig => {
    const sitePort = ports.site ?? ports.siteProxy;
    return {
      adminKey,
      cloudPort: ports.cloud,
      ...(sitePort !== undefined ? { sitePort } : {}),
    };
  });

const localDashboardConfigSchema = z.object({
  port: z.number(),
});

const errorWithExitCodeSchema = z.object({
  exitCode: z.number().int(),
});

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
    return workspacesPackageSchema.safeParse(
      JSON.parse(fs.readFileSync(pkgPath, "utf8")),
    ).success;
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

const buildBinPath = (backendDir: string, monorepoRoot?: string): string => {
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

const resolveNodeModulesContext = (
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

const prependEnvPath = (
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

export const buildLocalToolEnv = (
  options: BuildLocalToolEnvOptions,
): NodeJS.ProcessEnv => {
  const baseEnv = options.baseEnv ?? process.env;
  const extraNodePath = options.extraNodePath ?? "";
  const binPath = buildBinPath(options.backendDir, options.monorepoRoot);

  return buildCleanConvexEnv(baseEnv, undefined, {
    ...(extraNodePath.length > 0
      ? { NODE_PATH: prependEnvPath(extraNodePath, baseEnv.NODE_PATH) }
      : {}),
    PATH: prependEnvPath(binPath, baseEnv.PATH),
  });
};

export const resolveTempRoot = (
  env: NodeJS.ProcessEnv = process.env,
): string => {
  return env.RUNNER_TEMP ?? env.TMPDIR ?? os.tmpdir();
};

const createEphemeralConvexWorkspace = (
  backendDir: string,
  rootNodeModules: string,
  prefix: string,
  env: NodeJS.ProcessEnv = process.env,
): string => {
  const baseTempDir = resolveTempRoot(env);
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

  const parsed = localConvexConfigSchema.safeParse(
    JSON.parse(fs.readFileSync(configFile, "utf8")),
  );
  if (!parsed.success) {
    throw new Error(
      `Invalid local Convex config at ${configFile}: ${z.prettifyError(parsed.error)}`,
    );
  }

  return parsed.data;
};

export const readLocalDashboardPort = (
  dashboardFile: string,
): number | undefined => {
  if (!fs.existsSync(dashboardFile)) {
    return undefined;
  }
  try {
    const parsed = localDashboardConfigSchema.safeParse(
      JSON.parse(fs.readFileSync(dashboardFile, "utf8")),
    );
    return parsed.success ? parsed.data.port : undefined;
  } catch {
    return undefined;
  }
};

const buildSpawnOptions = (command: string, options: RunCommandOptions) => ({
  cwd: options.cwd,
  env: options.env,
  shell:
    options.shell ?? (process.platform === "win32" && command.endsWith(".cmd")),
  stdio: options.stdio ?? "inherit",
});

export const runCommandChecked = (
  command: string,
  args: readonly string[],
  options: RunCommandOptions,
): void => {
  const spawnOptions = buildSpawnOptions(command, options);
  const result =
    args.length > 0
      ? spawnSync(command, [...args], spawnOptions)
      : spawnSync(command, spawnOptions);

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

const signalExitCode = (signal: NodeJS.Signals): number => {
  const signalNumber = os.constants.signals[signal];
  return typeof signalNumber === "number" ? 128 + signalNumber : 1;
};

const runCommandCheckedAsync = async (
  command: string,
  args: readonly string[],
  options: RunCommandOptions,
): Promise<void> => {
  await new Promise<void>((resolve, reject) => {
    const spawnOptions = buildSpawnOptions(command, options);
    const child =
      args.length > 0
        ? spawn(command, [...args], spawnOptions)
        : spawn(command, spawnOptions);

    let receivedSignal: NodeJS.Signals | undefined;

    const forwardSignal = (signal: NodeJS.Signals): void => {
      receivedSignal = signal;
      if (child.exitCode === null && child.signalCode === null) {
        child.kill(signal);
      }
    };

    const onSigint = (): void => {
      forwardSignal("SIGINT");
    };
    const onSigterm = (): void => {
      forwardSignal("SIGTERM");
    };

    const detachSignalHandlers = (): void => {
      process.off("SIGINT", onSigint);
      process.off("SIGTERM", onSigterm);
    };

    process.on("SIGINT", onSigint);
    process.on("SIGTERM", onSigterm);

    child.once("error", (error) => {
      detachSignalHandlers();
      reject(
        new Error(
          `[${options.label}] Failed to execute "${command}": ${error.message}`,
        ),
      );
    });

    child.once("close", (code, signal) => {
      detachSignalHandlers();
      if (code === 0) {
        resolve();
        return;
      }

      if (code !== null) {
        const error = new Error(
          `[${options.label}] Exited with code ${String(code)}.`,
        );
        reject(Object.assign(error, { exitCode: code }));
        return;
      }

      const terminatedBy = signal ?? receivedSignal;
      const exitCode =
        terminatedBy !== undefined ? signalExitCode(terminatedBy) : 1;
      const error = new Error(
        terminatedBy !== undefined
          ? `[${options.label}] Terminated by signal ${terminatedBy}.`
          : `[${options.label}] Exited abnormally.`,
      );
      reject(Object.assign(error, { exitCode }));
    });
  });
};

export const runWithEphemeralConvexBackend = async (
  options: EphemeralConvexBackendOptions,
): Promise<void> => {
  const baseEnv = options.baseEnv ?? process.env;
  const monorepoRoot = resolveMonorepoRoot(options.backendDir);
  const convexBin = resolveBin(
    "convex",
    options.backendDir,
    monorepoRoot,
    baseEnv.PATH,
  );

  if (!convexBin) {
    throw new Error(
      `Local Convex CLI not found under ${options.backendDir}/node_modules/.bin/convex or ${monorepoRoot ?? "<monorepo-root>"}/node_modules/.bin/convex. Run 'npm ci' at the monorepo root first.`,
    );
  }

  const { extraNodePath, rootNodeModules } = resolveNodeModulesContext(
    options.backendDir,
    monorepoRoot,
  );
  const workDir = createEphemeralConvexWorkspace(
    options.backendDir,
    rootNodeModules,
    options.workspacePrefix,
    baseEnv,
  );

  try {
    const env = buildCleanConvexEnv(baseEnv, ALL_EPHEMERAL_CONVEX_ENV_KEYS, {
      CONVEX_AGENT_MODE: "anonymous",
      ...(extraNodePath.length > 0
        ? { NODE_PATH: prependEnvPath(extraNodePath, baseEnv.NODE_PATH) }
        : {}),
      PET_SITTING_EXTRA_NODE_PATH: extraNodePath,
      PET_SITTING_MONOREPO_ROOT: monorepoRoot ?? "",
      PET_SITTING_NODE_BIN: process.execPath,
      PET_SITTING_SELF_PATH: options.selfPath,
      ...(options.extraEnv
        ? options.extraEnv({ extraNodePath, monorepoRoot, workDir })
        : {}),
    });

    const devArgs = [
      "dev",
      ...(options.keepBackend ? [] : ["--once"]),
      "--typecheck",
      options.typecheck,
      "--local-cloud-port",
      options.cloudPort,
      "--local-site-port",
      options.sitePort,
      "--tail-logs",
      "disable",
      "--start",
      '"$PET_SITTING_NODE_BIN" "$PET_SITTING_SELF_PATH" --internal-run',
    ];

    if (options.startupMessage) {
      process.stdout.write(`${options.startupMessage}\n`);
    }

    await runCommandCheckedAsync(convexBin, devArgs, {
      cwd: workDir,
      env,
      label: options.label,
    });
  } finally {
    fs.rmSync(workDir, { force: true, recursive: true });
  }
};

export const formatErrorExitCode = (error: unknown): number => {
  const parsed = errorWithExitCodeSchema.safeParse(error);
  return parsed.success ? parsed.data.exitCode : 1;
};
