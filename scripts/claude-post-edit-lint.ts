import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import {
  getHoistedBinPath,
  MONOREPO_ROOT,
  runWorkspaceEslint,
} from "./eslint-workspaces.ts";
import { runShellcheck } from "./run-shellcheck.ts";
import { validateMiniprogram } from "./validate-miniprogram.ts";

const DEPLOY_SHELL_SCRIPT = /^apps\/backend\/deploy\/.*\.sh$/;
const FORMATTABLE_ONLY_EXTENSION = /\.(?:css|json|md|wxss|yaml|yml)$/;
const IGNORED_BUILD_PATH = /^(?:apps\/[^/]+\/)?build\//;
const IGNORED_PATH_PREFIXES = [
  ".agents/",
  ".claude/skills/",
  "apps/admin/components/ui/",
  "apps/backend/api-spec/",
  "apps/backend/convex/_generated/",
  "apps/web/components/ui/",
] as const;
const IGNORED_SEGMENTS = new Set([
  ".convex",
  ".next",
  ".turbo",
  ".uizze",
  "coverage",
  "node_modules",
  "out",
  "playwright-report",
  "test-results",
]);
const LINTABLE_EXTENSION = /\.(?:js|jsx|ts|tsx|mjs|cjs|mts|cts)$/;
const MINIPROGRAM_ROOT_PREFIX = "apps/miniprogram/miniprogram/";
const WORKFLOW_FILE = /^\.github\/workflows\/[^/]+\.(?:ya?ml)$/;

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

const isIgnoredPath = (relativePath: string): boolean => {
  if (
    IGNORED_BUILD_PATH.test(relativePath) ||
    IGNORED_PATH_PREFIXES.some((prefix) => relativePath.startsWith(prefix))
  ) {
    return true;
  }

  return relativePath
    .split("/")
    .some((segment) => IGNORED_SEGMENTS.has(segment));
};

const extractFilePath = (payload: unknown): string | undefined => {
  if (!isRecord(payload) || !isRecord(payload.tool_input)) {
    return undefined;
  }

  const candidate = payload.tool_input.file_path ?? payload.tool_input.path;

  return typeof candidate === "string" && candidate.trim().length > 0
    ? candidate
    : undefined;
};

const readCommandOutput = (
  error: unknown,
  field: "stderr" | "stdout",
): string => {
  if (!isRecord(error)) {
    return "";
  }

  const value = error[field];

  return typeof value === "string" ? value : "";
};

const readStdin = async (): Promise<string> => {
  const chunks: Buffer[] = [];

  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }

  return Buffer.concat(chunks).toString("utf8");
};

const runActionlint = (absolutePath: string): void => {
  execFileSync(
    process.execPath,
    [path.join(MONOREPO_ROOT, "scripts", "run-actionlint.ts"), absolutePath],
    {
      cwd: MONOREPO_ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
};

const runPrettier = (absolutePath: string): void => {
  const prettierBin = getHoistedBinPath("prettier");

  if (!fs.existsSync(prettierBin)) {
    return;
  }

  execFileSync(prettierBin, ["--write", absolutePath], {
    cwd: MONOREPO_ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
};

const main = async (): Promise<void> => {
  const rawInput = await readStdin();

  if (!rawInput.trim()) {
    return;
  }

  let payload: unknown;

  try {
    payload = JSON.parse(rawInput);
  } catch {
    return;
  }

  const filePath = extractFilePath(payload);

  if (filePath === undefined) {
    return;
  }

  const absolutePath = path.isAbsolute(filePath)
    ? filePath
    : path.resolve(process.cwd(), filePath);
  const relativePath = path
    .relative(MONOREPO_ROOT, absolutePath)
    .split(path.sep)
    .join("/");

  const isDeployShellScript = DEPLOY_SHELL_SCRIPT.test(relativePath);
  const isFormattableOnly = FORMATTABLE_ONLY_EXTENSION.test(relativePath);
  const isLintable = LINTABLE_EXTENSION.test(relativePath);
  const isMiniprogramSource = relativePath.startsWith(MINIPROGRAM_ROOT_PREFIX);
  const isWorkflowFile = WORKFLOW_FILE.test(relativePath);

  if (
    relativePath.startsWith("..") ||
    (!isLintable &&
      !isFormattableOnly &&
      !isMiniprogramSource &&
      !isWorkflowFile &&
      !isDeployShellScript) ||
    isIgnoredPath(relativePath) ||
    !fs.existsSync(absolutePath)
  ) {
    return;
  }

  let phase = "post-edit";

  try {
    if (isLintable) {
      phase = "eslint";
      runWorkspaceEslint([absolutePath], {
        allowMissingBin: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    }

    if (isLintable || isFormattableOnly) {
      phase = "prettier";
      runPrettier(absolutePath);
    }

    if (isMiniprogramSource) {
      phase = "validate-miniprogram";
      validateMiniprogram();
    }

    if (isWorkflowFile) {
      phase = "actionlint";
      runActionlint(absolutePath);
    }

    if (isDeployShellScript) {
      phase = "shellcheck";
      runShellcheck([absolutePath], {
        stdio: ["ignore", "pipe", "pipe"],
      });
    }
  } catch (error: unknown) {
    const stdout = readCommandOutput(error, "stdout");
    const stderr = readCommandOutput(error, "stderr");
    const fallbackMessage =
      error instanceof Error ? error.message : String(error);
    const output = `${stdout}${stderr}`.trim() || fallbackMessage;

    if (output) {
      process.stderr.write(`[${phase}] ${output}\n`);
    }

    process.exitCode = 2;
  }
};

await main();
