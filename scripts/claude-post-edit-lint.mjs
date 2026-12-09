import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import {
  getHoistedBinPath,
  MONOREPO_ROOT,
  runWorkspaceEslint,
} from "./eslint-workspaces.mjs";

const FORMATTABLE_ONLY_EXTENSION = /\.(?:css|json|md|yml|yaml)$/;
const IGNORED_PATH_PREFIXES = [
  ".agents/",
  ".claude/",
  "apps/admin/components/ui/",
  "apps/backend/api-spec/",
  "apps/backend/convex/_generated/",
  "apps/web/components/ui/",
];
const IGNORED_SEGMENTS = new Set([
  ".convex",
  ".next",
  ".turbo",
  ".uizze",
  "build",
  "coverage",
  "node_modules",
  "out",
  "playwright-report",
  "test-results",
]);
const LINTABLE_EXTENSION = /\.(?:js|jsx|ts|tsx|mjs|cjs|mts|cts)$/;

const isIgnoredPath = (relativePath) => {
  if (IGNORED_PATH_PREFIXES.some((prefix) => relativePath.startsWith(prefix))) {
    return true;
  }

  return relativePath
    .split("/")
    .some((segment) => IGNORED_SEGMENTS.has(segment));
};

const readStdin = async () => {
  const chunks = [];

  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }

  return Buffer.concat(chunks).toString("utf8");
};

const runPrettier = (absolutePath) => {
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

const extractEditedFilePath = (rawInput) => {
  if (!rawInput.trim()) {
    return null;
  }

  let payload;

  try {
    payload = JSON.parse(rawInput);
  } catch {
    return null;
  }

  const filePath = payload?.tool_input?.file_path ?? payload?.tool_input?.path;

  return typeof filePath === "string" && filePath.trim() ? filePath : null;
};

const resolveEditableTarget = (filePath) => {
  const absolutePath = path.isAbsolute(filePath)
    ? filePath
    : path.resolve(process.cwd(), filePath);
  const relativePath = path
    .relative(MONOREPO_ROOT, absolutePath)
    .split(path.sep)
    .join("/");

  const isLintable = LINTABLE_EXTENSION.test(relativePath);
  const isFormattableOnly = FORMATTABLE_ONLY_EXTENSION.test(relativePath);

  if (
    relativePath.startsWith("..") ||
    (!isLintable && !isFormattableOnly) ||
    isIgnoredPath(relativePath) ||
    !fs.existsSync(absolutePath)
  ) {
    return null;
  }

  return { absolutePath, isLintable };
};

const formatProcessError = (error) => {
  const stdout = typeof error?.stdout === "string" ? error.stdout : "";
  const stderr = typeof error?.stderr === "string" ? error.stderr : "";

  return `${stdout}${stderr}`.trim();
};

const main = async () => {
  const rawInput = await readStdin();
  const filePath = extractEditedFilePath(rawInput);

  if (!filePath) {
    return;
  }

  const target = resolveEditableTarget(filePath);

  if (!target) {
    return;
  }

  try {
    runPrettier(target.absolutePath);

    if (target.isLintable) {
      runWorkspaceEslint([target.absolutePath], {
        allowMissingBin: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    }
  } catch (error) {
    const output = formatProcessError(error);

    if (output) {
      process.stderr.write(`${output}\n`);
    }

    process.exitCode = 2;
  }
};

await main();
