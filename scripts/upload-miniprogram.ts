import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import type { MiniprogramSubPackageInfoItem } from "./miniprogram-ci-loader.ts";

import {
  loadMiniprogramCi,
  MINIPROGRAM_CI_VERSION,
  resolveMiniprogramProxy,
  withIsolatedMiniprogramCiWorkdir,
} from "./miniprogram-ci-loader.ts";
import { validateMiniprogram } from "./validate-miniprogram.ts";

const QUALITY_MAIN_PACKAGE_WARN_BYTES = 1536 * 1024;
const WECHAT_MAIN_PACKAGE_HARD_LIMIT_BYTES = 2048 * 1024;

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

const readProjectConfig = (filePath: string): Record<string, unknown> => {
  const parsed: unknown = JSON.parse(fs.readFileSync(filePath, "utf8"));

  if (!isRecord(parsed)) {
    throw new Error(`Expected JSON object in ${filePath}`);
  }

  return parsed;
};

const parseSubPackageInfo = (raw: unknown): MiniprogramSubPackageInfoItem[] => {
  if (!Array.isArray(raw)) {
    return [];
  }

  const items: MiniprogramSubPackageInfoItem[] = [];

  for (const entry of raw) {
    if (
      isRecord(entry) &&
      typeof entry.name === "string" &&
      typeof entry.size === "number" &&
      Number.isFinite(entry.size)
    ) {
      items.push({ name: entry.name, size: entry.size });
    }
  }

  return items;
};

const formatReleaseSummary = ({
  appid,
  desc,
  robot,
  sourceMapBytes,
  sourceMapOut,
  subPackageInfo,
  version,
}: {
  appid: string;
  desc: string;
  robot: number;
  sourceMapBytes?: number;
  sourceMapOut?: string;
  subPackageInfo: readonly MiniprogramSubPackageInfoItem[];
  version: string;
}): string => {
  const lines = [
    "## MiniProgram Release Upload",
    "",
    "| Field | Value |",
    "| :--- | :--- |",
    `| AppID | \`${appid}\` |`,
    `| Version | \`${version}\` |`,
    `| Description | ${desc} |`,
    `| CI Robot | \`${String(robot)}\` |`,
    `| miniprogram-ci | \`${MINIPROGRAM_CI_VERSION}\` |`,
  ];

  if (sourceMapOut && sourceMapBytes !== undefined) {
    lines.push(
      `| SourceMap | \`${path.basename(sourceMapOut)}\` (${(sourceMapBytes / 1024).toFixed(1)} KB) |`,
    );
  }

  if (subPackageInfo.length > 0) {
    lines.push(
      "",
      "### Package Size Breakdown",
      "",
      "| Package | Size (KB) | Budget Status |",
      "| :--- | :--- | :--- |",
    );

    for (const pkg of subPackageInfo) {
      const kb = (pkg.size / 1024).toFixed(1);
      const status =
        pkg.name === "__APP__"
          ? pkg.size > WECHAT_MAIN_PACKAGE_HARD_LIMIT_BYTES
            ? "OVER 2 MB LIMIT"
            : pkg.size > QUALITY_MAIN_PACKAGE_WARN_BYTES
              ? "WARN (> 1.5 MB)"
              : "OK (< 1.5 MB)"
          : "OK";
      lines.push(`| \`${pkg.name}\` | ${kb} KB | ${status} |`);
    }
  }

  return `${lines.join("\n")}\n`;
};

const resolveThreads = (): number => {
  const raw = process.env.MINIPROGRAM_THREADS?.trim();

  if (!raw) {
    return Math.min(4, Math.max(1, os.availableParallelism()));
  }

  const parsed = Number(raw);

  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error("MINIPROGRAM_THREADS must be a positive integer");
  }

  return parsed;
};

const main = async (): Promise<void> => {
  const repoRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
  );
  const projectPath = process.env.MINIPROGRAM_PROJECT_PATH?.trim()
    ? path.resolve(process.env.MINIPROGRAM_PROJECT_PATH.trim())
    : path.join(repoRoot, "apps", "miniprogram", "miniprogram");

  validateMiniprogram(projectPath);

  const projectConfig = readProjectConfig(
    path.join(projectPath, "project.config.json"),
  );
  const configAppid =
    typeof projectConfig.appid === "string" ? projectConfig.appid.trim() : "";

  const appid = process.env.WECHAT_APPID?.trim() || configAppid;
  const privateKey = process.env.WECHAT_MINIPROGRAM_PRIVATE_KEY?.trim();
  const version =
    process.env.MINIPROGRAM_VERSION?.trim() ||
    new Date()
      .toISOString()
      .replace(/[-:TZ.]/g, "")
      .slice(0, 14);
  const desc = process.env.MINIPROGRAM_DESC?.trim() || "ci upload";
  const robot = Number(process.env.MINIPROGRAM_ROBOT || "1");
  const proxyUrl = resolveMiniprogramProxy();
  const threads = resolveThreads();
  const sourceMapOut = process.env.MINIPROGRAM_SOURCEMAP_OUT?.trim()
    ? path.resolve(process.env.MINIPROGRAM_SOURCEMAP_OUT.trim())
    : undefined;
  const rawMaxAppKb = process.env.MINIPROGRAM_MAX_APP_KB?.trim();
  const maxAppBytes = rawMaxAppKb
    ? Number(rawMaxAppKb) * 1024
    : WECHAT_MAIN_PACKAGE_HARD_LIMIT_BYTES;

  if (!appid) {
    throw new Error("missing WECHAT_APPID / project.config.json appid");
  }

  if (!/^[a-zA-Z0-9_-]+$/.test(appid)) {
    throw new Error("WECHAT_APPID contains invalid characters");
  }

  if (!privateKey) {
    throw new Error("missing WECHAT_MINIPROGRAM_PRIVATE_KEY");
  }

  if (!Number.isInteger(robot) || robot < 1 || robot > 30) {
    throw new Error("MINIPROGRAM_ROBOT must be an integer between 1 and 30");
  }

  if (!Number.isFinite(maxAppBytes) || maxAppBytes <= 0) {
    throw new Error("MINIPROGRAM_MAX_APP_KB must be a positive number");
  }

  const ci = loadMiniprogramCi();

  if (proxyUrl) {
    ci.proxy(proxyUrl);
  }

  const keyDir = fs.mkdtempSync(path.join(os.tmpdir(), "miniprogram-key-"));
  const keyPath = path.join(keyDir, "private.key");

  try {
    fs.writeFileSync(keyPath, privateKey.replace(/\\n/g, "\n"), {
      mode: 0o600,
    });

    const { result, sourceMapBytes } = await withIsolatedMiniprogramCiWorkdir(
      async () => {
        const project = new ci.Project({
          appid,
          ignores: [
            "node_modules/**/*",
            "**/.*",
            "project.private.config.json",
          ],
          privateKeyPath: keyPath,
          projectPath,
          type: "miniProgram",
        });

        const uploadResult = await ci.upload({
          desc,
          onProgressUpdate: (info) => {
            process.stdout.write(`${JSON.stringify(info)}\n`);
          },
          project,
          robot,
          setting: {
            useProjectConfig: true,
          },
          threads,
          version,
        });

        let downloadedSourceMapBytes: number | undefined;

        if (sourceMapOut) {
          fs.mkdirSync(path.dirname(sourceMapOut), { recursive: true });
          await ci.getDevSourceMap({
            project,
            robot,
            sourceMapSavePath: sourceMapOut,
          });

          if (!fs.existsSync(sourceMapOut)) {
            throw new Error(
              `Expected SourceMap archive at ${sourceMapOut}, but file was not created`,
            );
          }

          downloadedSourceMapBytes = fs.statSync(sourceMapOut).size;

          if (downloadedSourceMapBytes === 0) {
            throw new Error(
              `Downloaded SourceMap archive ${sourceMapOut} is empty`,
            );
          }
        }

        return {
          result: uploadResult,
          sourceMapBytes: downloadedSourceMapBytes,
        };
      },
    );

    const subPackageInfo = parseSubPackageInfo(result.subPackageInfo);
    const mainPackage = subPackageInfo.find((item) => item.name === "__APP__");

    if (mainPackage && mainPackage.size > QUALITY_MAIN_PACKAGE_WARN_BYTES) {
      process.stderr.write(
        `Warning: __APP__ main package size (${(mainPackage.size / 1024).toFixed(1)} KB) exceeds 1.5 MB quality threshold\n`,
      );
    }

    const summaryPath = process.env.GITHUB_STEP_SUMMARY?.trim();

    if (summaryPath) {
      fs.appendFileSync(
        summaryPath,
        formatReleaseSummary({
          appid,
          desc,
          robot,
          sourceMapBytes,
          sourceMapOut,
          subPackageInfo,
          version,
        }),
        "utf8",
      );
    }

    process.stdout.write(
      `${JSON.stringify(
        {
          appid,
          ciVersion: MINIPROGRAM_CI_VERSION,
          desc,
          result,
          robot,
          sourceMapBytes,
          sourceMapOut,
          version,
        },
        null,
        2,
      )}\n`,
    );

    if (mainPackage && mainPackage.size > maxAppBytes) {
      throw new Error(
        `__APP__ main package size (${(mainPackage.size / 1024).toFixed(1)} KB) exceeds budget (${(maxAppBytes / 1024).toFixed(1)} KB)`,
      );
    }
  } finally {
    fs.rmSync(keyDir, { force: true, recursive: true });
  }
};

let exitCode = 0;

try {
  await main();
} catch (error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`MiniProgram upload failed: ${message}\n`);
  exitCode = 1;
}

process.exit(exitCode);
