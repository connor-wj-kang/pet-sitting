import type { StdioOptions } from "node:child_process";

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export type FullstackCliOptions = {
  help: boolean;
  playwrightArgs: string[];
  prod: boolean;
  skipBackendSpecCheck: boolean;
  skipBuild: boolean;
};

export type RunCommandOptions = {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  label: string;
  stdio?: StdioOptions;
};

export type SuiteCliOptions = {
  help: boolean;
  playwrightArgs: string[];
  prod: boolean;
  skipBuild: boolean;
  suite: "" | "admin" | "web";
};

export const assertWorkspaceReady = (
  workspaceName: string,
  workspaceDir: string,
  monorepoRoot: string,
  requiredPaths: readonly string[],
): void => {
  if (!fs.existsSync(workspaceDir)) {
    throw new Error(
      `[preflight] Missing workspace "${workspaceName}" at "${workspaceDir}".`,
    );
  }

  const hasDependencies =
    fs.existsSync(path.join(monorepoRoot, "node_modules")) ||
    fs.existsSync(path.join(workspaceDir, "node_modules"));

  if (!hasDependencies) {
    throw new Error(
      `[preflight] Dependencies not installed for ${workspaceName}. Run "npm ci" at "${monorepoRoot}".`,
    );
  }

  for (const relativePath of requiredPaths) {
    const fullPath = path.join(workspaceDir, relativePath);

    if (!fs.existsSync(fullPath)) {
      throw new Error(
        `[preflight] Expected "${fullPath}" in ${workspaceName}, but it was not found.`,
      );
    }
  }
};

export const formatErrorExitCode = (error: unknown): number => {
  if (
    typeof error === "object" &&
    error !== null &&
    "exitCode" in error &&
    typeof error.exitCode === "number" &&
    Number.isInteger(error.exitCode)
  ) {
    return error.exitCode;
  }

  return 1;
};

export const parseForwardedPlaywrightArgs = (
  raw: string | undefined,
): string[] => {
  if (!raw) {
    return [];
  }

  const parsed: unknown = JSON.parse(raw);

  if (
    !Array.isArray(parsed) ||
    !parsed.every((item): item is string => typeof item === "string")
  ) {
    throw new Error(
      "PET_SITTING_E2E_PLAYWRIGHT_ARGS_JSON must be a JSON string array.",
    );
  }

  return parsed;
};

export const parseFullstackArgs = (
  argv: readonly string[],
): FullstackCliOptions => {
  const options: FullstackCliOptions = {
    help: false,
    playwrightArgs: [],
    prod: false,
    skipBackendSpecCheck: false,
    skipBuild: false,
  };

  let forwarding = false;

  for (const arg of argv) {
    if (forwarding) {
      options.playwrightArgs.push(arg);
      continue;
    }

    if (arg === "--") {
      forwarding = true;
    } else if (arg === "--prod") {
      options.prod = true;
    } else if (arg === "--skip-build") {
      options.skipBuild = true;
    } else if (arg === "--skip-backend-spec-check") {
      options.skipBackendSpecCheck = true;
    } else if (arg === "-h" || arg === "--help") {
      options.help = true;
    } else {
      options.playwrightArgs.push(arg);
    }
  }

  return options;
};

export const parseSuiteArgs = (argv: readonly string[]): SuiteCliOptions => {
  const options: SuiteCliOptions = {
    help: false,
    playwrightArgs: [],
    prod: false,
    skipBuild: false,
    suite: "",
  };

  let forwarding = false;

  for (const arg of argv) {
    if (forwarding) {
      options.playwrightArgs.push(arg);
      continue;
    }

    if (arg === "--") {
      forwarding = true;
    } else if (arg === "-h" || arg === "--help") {
      options.help = true;
    } else if (arg === "--prod") {
      options.prod = true;
    } else if (arg === "--skip-build") {
      options.skipBuild = true;
    } else if (!options.suite && (arg === "web" || arg === "admin")) {
      options.suite = arg;
    } else {
      options.playwrightArgs.push(arg);
    }
  }

  return options;
};

export const resolveUseProdServer = (
  env: NodeJS.ProcessEnv = process.env,
): boolean => {
  if (env.PLAYWRIGHT_USE_PROD_SERVER === "1") {
    return true;
  }

  if (env.PLAYWRIGHT_USE_PROD_SERVER === "0") {
    return false;
  }

  return Boolean(env.CI);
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
    const code = result.status ?? 1;
    const error = new Error(
      `[${options.label}] Exited with code ${String(code)}.`,
    );
    throw Object.assign(error, { exitCode: code });
  }
};
