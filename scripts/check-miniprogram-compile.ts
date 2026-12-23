import { Buffer } from "node:buffer";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import type {
  MiniprogramAnalyseResult,
  MiniprogramQualityCheckItem,
} from "./miniprogram-ci-loader.ts";

import {
  loadMiniprogramCi,
  MINIPROGRAM_CI_VERSION,
  withIsolatedMiniprogramCiWorkdir,
} from "./miniprogram-ci-loader.ts";
import { validateMiniprogram } from "./validate-miniprogram.ts";

type CompileCheckEvaluation = {
  advisories: string[];
  errors: string[];
};

type MiniprogramCompileReport = {
  advisories: string[];
  analysisFileCount: number;
  analysisModuleCount: number;
  appid: string;
  ciVersion: string;
  compiledFileCount: number;
  compiledTotalBytes: number;
  durationMs: number;
  errors: string[];
  extensionBytes: Record<string, number>;
  qualityChecks: MiniprogramQualityCheckItem[];
  unreachableTsFiles: string[];
};

type RunMiniprogramCompileCheckOptions = {
  maxCompiledBytes?: number;
  projectDir?: string;
  strictMediaLimit?: boolean;
  threads?: number;
};

const MAX_COMPILED_MAIN_PACKAGE_BYTES = 1536 * 1024;

const HARD_QUALITY_CHECK_NAMES = new Set([
  "CONTAINS_OTHER_PKG_COMPONENTS",
  "CONTAINS_OTHER_PKG_JS",
  "CONTAINS_UNUSED_CODES",
  "CONTAINS_UNUSED_COMPONENTS",
  "CONTAINS_UNUSED_PLUGINS",
  "JS_COMPRESS_OPEN",
  "LAZYCODE_LOADING_OPEN",
  "PACKAGE_SIZE_LIMIT",
  "WXML_COMPRESS_OPEN",
  "WXSS_COMPRESS_OPEN",
]);

const ADVISORY_QUALITY_CHECK_NAMES = new Set(["IMAGE_AND_AUDIO_LIMIT"]);

const DEFAULT_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "apps",
  "miniprogram",
  "miniprogram",
);

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

const collectTsRelativePaths = (
  rootDir: string,
  currentDir: string = rootDir,
  files: string[] = [],
): string[] => {
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const fullPath = path.join(currentDir, entry.name);

    if (entry.isDirectory()) {
      collectTsRelativePaths(rootDir, fullPath, files);
    } else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts")) {
      const relativePosix = path
        .relative(rootDir, fullPath)
        .split(path.sep)
        .join("/");
      files.push(relativePosix);
    }
  }

  return files.sort();
};

const normalizeCompiledKey = (key: string): string => {
  return key.replace(/^\/+/, "").split(path.sep).join("/");
};

const findUnreachableTsFiles = (
  sourceTsFiles: readonly string[],
  compiledKeys: readonly string[],
): string[] => {
  const compiledKeySet = new Set(compiledKeys.map(normalizeCompiledKey));

  return sourceTsFiles.filter((tsRelativePath) => {
    const expectedJsPath = `${tsRelativePath.slice(0, -3)}.js`;

    return !compiledKeySet.has(expectedJsPath);
  });
};

const getAnalysisCounts = (
  analysis: MiniprogramAnalyseResult | undefined,
): { fileCount: number; moduleCount: number } => {
  if (!analysis) {
    return { fileCount: 0, moduleCount: 0 };
  }

  const fileCount = Array.isArray(analysis.files) ? analysis.files.length : 0;
  const moduleCount = Array.isArray(analysis.modules)
    ? analysis.modules.length
    : isRecord(analysis.modules)
      ? Object.keys(analysis.modules).length
      : 0;

  return { fileCount, moduleCount };
};

const evaluateCompileReport = ({
  analysisFileCount,
  analysisModuleCount,
  compiledFileCount,
  compiledTotalBytes,
  maxCompiledBytes = MAX_COMPILED_MAIN_PACKAGE_BYTES,
  qualityChecks,
  strictMediaLimit = false,
  unreachableTsFiles,
}: {
  analysisFileCount: number;
  analysisModuleCount: number;
  compiledFileCount: number;
  compiledTotalBytes: number;
  maxCompiledBytes?: number;
  qualityChecks: readonly MiniprogramQualityCheckItem[];
  strictMediaLimit?: boolean;
  unreachableTsFiles: readonly string[];
}): CompileCheckEvaluation => {
  const errors: string[] = [];
  const advisories: string[] = [];

  if (compiledFileCount === 0) {
    errors.push("miniprogram-ci returned zero compiled output files");
  }

  if (analysisFileCount === 0 || analysisModuleCount === 0) {
    errors.push(
      `miniprogram-ci analyseCode produced an empty dependency graph (files=${String(analysisFileCount)}, modules=${String(analysisModuleCount)})`,
    );
  }

  if (unreachableTsFiles.length > 0) {
    errors.push(
      `Unreachable TypeScript modules excluded by WeChat compiler: ${unreachableTsFiles.join(", ")}`,
    );
  }

  if (compiledTotalBytes > maxCompiledBytes) {
    errors.push(
      `Compiled MiniProgram bundle size (${(compiledTotalBytes / 1024).toFixed(1)} KB) exceeds budget (${(maxCompiledBytes / 1024).toFixed(1)} KB)`,
    );
  }

  for (const item of qualityChecks) {
    if (item.success) {
      continue;
    }

    const summary = `${item.name}: ${item.text}`;

    if (ADVISORY_QUALITY_CHECK_NAMES.has(item.name) && !strictMediaLimit) {
      advisories.push(summary);
    } else if (
      HARD_QUALITY_CHECK_NAMES.has(item.name) ||
      (ADVISORY_QUALITY_CHECK_NAMES.has(item.name) && strictMediaLimit)
    ) {
      errors.push(`WeChat quality check failed — ${summary}`);
    } else {
      advisories.push(summary);
    }
  }

  return { advisories, errors };
};

const formatStepSummary = (report: MiniprogramCompileReport): string => {
  const lines = [
    "## MiniProgram Offline Compile & Quality Check",
    "",
    "| Metric | Value |",
    "| :--- | :--- |",
    `| AppID | \`${report.appid}\` |`,
    `| miniprogram-ci | \`${report.ciVersion}\` |`,
    `| Compiled files | ${String(report.compiledFileCount)} |`,
    `| Compiled total size | ${(report.compiledTotalBytes / 1024).toFixed(1)} KB |`,
    `| Dependency graph | ${String(report.analysisFileCount)} files / ${String(report.analysisModuleCount)} modules |`,
    `| Duration | ${String(report.durationMs)} ms |`,
    "",
    "### WeChat Code Quality Checks",
    "",
    "| Check | Status | Details |",
    "| :--- | :--- | :--- |",
  ];

  for (const check of report.qualityChecks) {
    const isAdvisoryFailure =
      !check.success && ADVISORY_QUALITY_CHECK_NAMES.has(check.name);
    const status = check.success ? "PASS" : isAdvisoryFailure ? "WARN" : "FAIL";
    lines.push(`| \`${check.name}\` | ${status} | ${check.text} |`);
  }

  if (report.advisories.length > 0) {
    lines.push("", "### Advisories", "");

    for (const advisory of report.advisories) {
      lines.push(`- ${advisory}`);
    }
  }

  if (report.errors.length > 0) {
    lines.push("", "### Failures", "");

    for (const error of report.errors) {
      lines.push(`- ${error}`);
    }
  }

  return `${lines.join("\n")}\n`;
};

const readProjectAppId = (projectDir: string): string => {
  const configPath = path.join(projectDir, "project.config.json");
  const parsed: unknown = JSON.parse(fs.readFileSync(configPath, "utf8"));

  if (
    !isRecord(parsed) ||
    typeof parsed.appid !== "string" ||
    !parsed.appid.trim()
  ) {
    throw new Error(`Missing non-empty appid in ${configPath}`);
  }

  return parsed.appid.trim();
};

const runMiniprogramCompileCheck = async ({
  maxCompiledBytes = MAX_COMPILED_MAIN_PACKAGE_BYTES,
  projectDir = DEFAULT_ROOT,
  strictMediaLimit = false,
  threads = Math.min(4, Math.max(1, os.availableParallelism())),
}: RunMiniprogramCompileCheckOptions = {}): Promise<MiniprogramCompileReport> => {
  const startedAt = Date.now();
  const resolvedProjectDir = path.resolve(projectDir);
  validateMiniprogram(resolvedProjectDir);

  const appid = readProjectAppId(resolvedProjectDir);
  const loadedCi = loadMiniprogramCi();
  const sourceTsFiles = collectTsRelativePaths(resolvedProjectDir);

  const compiled = await withIsolatedMiniprogramCiWorkdir(async () => {
    const sourceProject = new loadedCi.Project({
      appid,
      attr: async () => loadedCi.DefaultProjectAttr,
      ignores: ["node_modules/**/*", "**/.*", "project.private.config.json"],
      privateKey: "offline-compile-check",
      projectPath: resolvedProjectDir,
      type: "miniProgram",
    });

    return await loadedCi.getCompiledResult({
      includedMap: false,
      project: sourceProject,
      setting: {
        useProjectConfig: true,
      },
      threads,
      version: "0.0.0-ci-check",
    });
  });

  const compiledEntries = Object.entries(compiled);
  const compiledKeys = compiledEntries.map(([key]) =>
    normalizeCompiledKey(key),
  );
  const extensionBytes: Record<string, number> = {};
  let compiledTotalBytes = 0;

  for (const [rawKey, content] of compiledEntries) {
    const normalizedKey = normalizeCompiledKey(rawKey);
    const size = Buffer.byteLength(content);
    compiledTotalBytes += size;
    const ext = path.extname(normalizedKey).toLowerCase() || "<none>";
    extensionBytes[ext] = (extensionBytes[ext] ?? 0) + size;
  }

  const unreachableTsFiles = findUnreachableTsFiles(
    sourceTsFiles,
    compiledKeys,
  );
  const materializedDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "miniprogram-compiled-check-"),
  );

  let analysis: MiniprogramAnalyseResult | undefined;
  let qualityChecks: MiniprogramQualityCheckItem[];

  try {
    for (const [rawKey, content] of compiledEntries) {
      const normalizedKey = normalizeCompiledKey(rawKey);
      const destPath = path.join(materializedDir, normalizedKey);
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.writeFileSync(destPath, content);
    }

    fs.copyFileSync(
      path.join(resolvedProjectDir, "project.config.json"),
      path.join(materializedDir, "project.config.json"),
    );

    const sitemapDestPath = path.join(materializedDir, "sitemap.json");

    if (!fs.existsSync(sitemapDestPath)) {
      fs.copyFileSync(
        path.join(resolvedProjectDir, "sitemap.json"),
        sitemapDestPath,
      );
    }

    const compiledResult = await withIsolatedMiniprogramCiWorkdir(async () => {
      const compiledProject = new loadedCi.Project({
        appid,
        attr: async () => loadedCi.DefaultProjectAttr,
        ignores: ["node_modules/**/*", "**/.*", "project.private.config.json"],
        privateKey: "offline-compile-check",
        projectPath: materializedDir,
        type: "miniProgram",
      });

      const nextAnalysis = await loadedCi.analyseCode(compiledProject, {
        silent: true,
      });
      const nextQualityChecks =
        await loadedCi.checkCodeQuality(compiledProject);

      return {
        analysis: nextAnalysis,
        qualityChecks: nextQualityChecks,
      };
    });

    analysis = compiledResult.analysis;
    qualityChecks = compiledResult.qualityChecks;
  } finally {
    fs.rmSync(materializedDir, { force: true, recursive: true });
  }

  const { fileCount: analysisFileCount, moduleCount: analysisModuleCount } =
    getAnalysisCounts(analysis);
  const evaluation = evaluateCompileReport({
    analysisFileCount,
    analysisModuleCount,
    compiledFileCount: compiledKeys.length,
    compiledTotalBytes,
    maxCompiledBytes,
    qualityChecks,
    strictMediaLimit,
    unreachableTsFiles,
  });

  const report: MiniprogramCompileReport = {
    advisories: evaluation.advisories,
    analysisFileCount,
    analysisModuleCount,
    appid,
    ciVersion: MINIPROGRAM_CI_VERSION,
    compiledFileCount: compiledKeys.length,
    compiledTotalBytes,
    durationMs: Date.now() - startedAt,
    errors: evaluation.errors,
    extensionBytes,
    qualityChecks,
    unreachableTsFiles,
  };

  const summaryPath = process.env.GITHUB_STEP_SUMMARY?.trim();

  if (summaryPath) {
    fs.appendFileSync(summaryPath, formatStepSummary(report), "utf8");
  }

  return report;
};

const parseCliArgs = (
  argv: readonly string[],
): {
  json: boolean;
  projectDir?: string;
  strictMediaLimit: boolean;
  threads?: number;
} => {
  let json = false;
  let projectDir: string | undefined;
  let strictMediaLimit = false;
  let threads: number | undefined;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === undefined) {
      continue;
    }

    if (arg === "--json") {
      json = true;
    } else if (arg === "--strict-media-limit") {
      strictMediaLimit = true;
    } else if (arg === "--threads") {
      const next = argv[index + 1];
      const parsed = Number(next);

      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error(`Invalid --threads value: ${String(next)}`);
      }

      threads = parsed;
      index += 1;
    } else if (!arg.startsWith("-")) {
      projectDir = path.resolve(arg);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return { json, projectDir, strictMediaLimit, threads };
};

const entryPath = process.argv[1];
const isDirectExecution =
  entryPath !== undefined &&
  path.resolve(entryPath) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const cli = parseCliArgs(process.argv.slice(2));
  let exitCode = 0;

  try {
    const report = await runMiniprogramCompileCheck({
      projectDir: cli.projectDir,
      strictMediaLimit: cli.strictMediaLimit,
      threads: cli.threads,
    });

    if (cli.json) {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } else {
      const passedCount = report.qualityChecks.filter((c) => c.success).length;
      process.stdout.write(
        `MiniProgram offline compile OK: ${String(report.compiledFileCount)} compiled files (${(report.compiledTotalBytes / 1024).toFixed(1)} KB), dependency graph ${String(report.analysisFileCount)} files / ${String(report.analysisModuleCount)} modules, quality checks ${String(passedCount)}/${String(report.qualityChecks.length)} passed (${String(report.durationMs)} ms)\n`,
      );

      for (const advisory of report.advisories) {
        process.stderr.write(`Advisory: ${advisory}\n`);
      }
    }

    if (report.errors.length > 0) {
      for (const error of report.errors) {
        process.stderr.write(`Error: ${error}\n`);
      }

      exitCode = 1;
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`MiniProgram compile check failed: ${message}\n`);
    exitCode = 1;
  }

  process.exit(exitCode);
}
