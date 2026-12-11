import type { StdioOptions } from "node:child_process";

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

type RunWorkspaceEslintOptions = {
  allowMissingBin?: boolean;
  stdio?: StdioOptions;
};

const WORKSPACE_PREFIXES = [
  "apps/admin",
  "apps/backend",
  "apps/miniprogram",
  "apps/web",
  "e2e",
] as const;

export const MONOREPO_ROOT = path.resolve(import.meta.dirname, "..");

export const getHoistedBinPath = (binName: string): string => {
  const executable = process.platform === "win32" ? `${binName}.cmd` : binName;

  return path.join(MONOREPO_ROOT, "node_modules", ".bin", executable);
};

export const resolveWorkspaceDir = (filePath: string): null | string => {
  const absolutePath = path.isAbsolute(filePath)
    ? filePath
    : path.resolve(MONOREPO_ROOT, filePath);
  const relativePath = path
    .relative(MONOREPO_ROOT, absolutePath)
    .split(path.sep)
    .join("/");

  if (relativePath.startsWith("..")) {
    return null;
  }

  const matchedPrefix = WORKSPACE_PREFIXES.find(
    (prefix) =>
      relativePath === prefix || relativePath.startsWith(`${prefix}/`),
  );

  return matchedPrefix
    ? path.join(MONOREPO_ROOT, matchedPrefix)
    : MONOREPO_ROOT;
};

export const runWorkspaceEslint = (
  filePaths: readonly string[],
  {
    allowMissingBin = false,
    stdio = "inherit",
  }: RunWorkspaceEslintOptions = {},
): void => {
  const eslintBin = getHoistedBinPath("eslint");

  if (!fs.existsSync(eslintBin)) {
    if (allowMissingBin) {
      return;
    }

    throw new Error(
      `ESLint binary not found at "${eslintBin}". Run "npm install" at the monorepo root first.`,
    );
  }

  const filesByWorkspace = new Map<string, string[]>();

  for (const rawPath of filePaths) {
    const absolutePath = path.isAbsolute(rawPath)
      ? rawPath
      : path.resolve(process.cwd(), rawPath);

    if (!fs.existsSync(absolutePath)) {
      continue;
    }

    const workspaceDir = resolveWorkspaceDir(absolutePath);

    if (!workspaceDir) {
      continue;
    }

    const bucket = filesByWorkspace.get(workspaceDir) ?? [];
    bucket.push(absolutePath);
    filesByWorkspace.set(workspaceDir, bucket);
  }

  for (const [workspaceDir, workspaceFiles] of filesByWorkspace) {
    execFileSync(
      eslintBin,
      ["--fix", "--max-warnings", "0", "--no-warn-ignored", ...workspaceFiles],
      {
        cwd: workspaceDir,
        encoding: "utf8",
        stdio,
      },
    );
  }
};

const entryPath = process.argv[1];
const isDirectExecution =
  entryPath !== undefined &&
  path.resolve(entryPath) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const cliFiles = process.argv.slice(2);

  if (cliFiles.length > 0) {
    try {
      runWorkspaceEslint(cliFiles, {
        allowMissingBin: false,
        stdio: "inherit",
      });
    } catch (error: unknown) {
      if (
        typeof error === "object" &&
        error !== null &&
        "status" in error &&
        typeof error.status === "number"
      ) {
        process.exitCode = error.status;
      } else {
        const message = error instanceof Error ? error.message : String(error);
        process.stderr.write(`${message}\n`);
        process.exitCode = 1;
      }
    }
  }
}
