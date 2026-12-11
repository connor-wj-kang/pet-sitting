import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { MONOREPO_ROOT } from "./eslint-workspaces.ts";

const DEPLOY_ROOT = path.join(MONOREPO_ROOT, "apps", "backend", "deploy");

type RunShellcheckOptions = {
  requireShellcheck?: boolean;
  stdio?: "inherit" | ["ignore", "pipe", "pipe"];
};

const collectShellScripts = (dir: string, acc: string[]): void => {
  if (!fs.existsSync(dir)) {
    return;
  }

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      collectShellScripts(fullPath, acc);
    } else if (entry.isFile() && entry.name.endsWith(".sh")) {
      acc.push(fullPath);
    }
  }
};

const findDeployShellScripts = (): string[] => {
  const files: string[] = [];
  collectShellScripts(DEPLOY_ROOT, files);
  return files.sort();
};

const isMissingBinaryError = (error: unknown): boolean => {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  );
};

const formatCommandFailure = (
  label: string,
  stdout: null | string,
  stderr: null | string,
  status: null | number,
): Error => {
  const details = `${stdout ?? ""}${stderr ?? ""}`.trim();
  const suffix = details ? `\n${details}` : "";

  return new Error(
    `${label} failed with exit code ${String(status ?? 1)}.${suffix}`,
  );
};

const runPosixSyntaxFallback = (
  files: ReadonlyArray<string>,
  stdio: "inherit" | ["ignore", "pipe", "pipe"],
): void => {
  for (const file of files) {
    const result = spawnSync("sh", ["-n", file], {
      cwd: MONOREPO_ROOT,
      encoding: "utf8",
      stdio,
    });

    if (result.error) {
      if (isMissingBinaryError(result.error)) {
        return;
      }

      throw result.error;
    }

    if (result.status !== 0) {
      throw formatCommandFailure(
        `sh -n ${path.relative(MONOREPO_ROOT, file)}`,
        result.stdout,
        result.stderr,
        result.status,
      );
    }
  }
};

export const runShellcheck = (
  targetFiles?: ReadonlyArray<string>,
  options: RunShellcheckOptions = {},
): void => {
  const files =
    targetFiles && targetFiles.length > 0
      ? [...targetFiles]
      : findDeployShellScripts();

  if (files.length === 0) {
    return;
  }

  const stdio = options.stdio ?? "inherit";
  const shellcheckBin = process.env.SHELLCHECK_BIN?.trim() || "shellcheck";
  const result = spawnSync(shellcheckBin, files, {
    cwd: MONOREPO_ROOT,
    encoding: "utf8",
    stdio,
  });

  if (result.error) {
    if (!isMissingBinaryError(result.error)) {
      throw result.error;
    }

    const requireShellcheck =
      options.requireShellcheck ?? process.env.CI === "true";

    if (requireShellcheck) {
      throw new Error(
        `shellcheck binary "${shellcheckBin}" not found on PATH. Install shellcheck or set SHELLCHECK_BIN.`,
      );
    }

    runPosixSyntaxFallback(files, stdio);

    if (stdio === "inherit") {
      process.stderr.write(
        "[lint:shell] shellcheck not found on PATH; verified POSIX syntax with sh -n. Install shellcheck or set SHELLCHECK_BIN for full ShellCheck analysis.\n",
      );
    }

    return;
  }

  if (result.status !== 0) {
    throw formatCommandFailure(
      "shellcheck",
      result.stdout,
      result.stderr,
      result.status,
    );
  }
};

const entryPath = process.argv[1];
const isDirectExecution =
  entryPath !== undefined &&
  path.resolve(entryPath) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const rawArgs = process.argv.slice(2);
  const requireShellcheck = rawArgs.includes("--require");
  const fileArgs = rawArgs
    .filter((arg) => arg !== "--require")
    .map((file) => path.resolve(process.cwd(), file));

  try {
    runShellcheck(fileArgs, {
      ...(requireShellcheck ? { requireShellcheck: true } : {}),
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}
