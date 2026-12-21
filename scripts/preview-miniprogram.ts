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

const DEFAULT_PREVIEW_PAGE_PATH = "pages/v2/schedule/index";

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

const resolvePagePath = (): string => {
  const raw = process.env.MINIPROGRAM_PAGE_PATH?.trim();
  const normalized = raw ? raw.replace(/^\/+/, "") : "";

  return normalized || DEFAULT_PREVIEW_PAGE_PATH;
};

const resolveQrcodeFormat = (): "base64" | "image" | "terminal" => {
  const raw = process.env.MINIPROGRAM_QR_FORMAT?.trim() || "image";

  if (raw === "base64" || raw === "image" || raw === "terminal") {
    return raw;
  }

  throw new Error(
    `Invalid MINIPROGRAM_QR_FORMAT "${raw}": expected "image", "base64", or "terminal"`,
  );
};

const resolveScene = (): number | undefined => {
  const raw = process.env.MINIPROGRAM_SCENE?.trim();

  if (!raw) {
    return undefined;
  }

  const parsed = Number(raw);

  if (!Number.isInteger(parsed) || parsed < 1000) {
    throw new Error("MINIPROGRAM_SCENE must be an integer >= 1000");
  }

  return parsed;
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

const formatPreviewSummary = ({
  appid,
  desc,
  pagePath,
  qrcodeFormat,
  qrcodeOutputDest,
  robot,
  searchQuery,
  subPackageInfo,
  version,
}: {
  appid: string;
  desc: string;
  pagePath: string;
  qrcodeFormat: string;
  qrcodeOutputDest: string;
  robot: number;
  searchQuery?: string;
  subPackageInfo: readonly MiniprogramSubPackageInfoItem[];
  version: string;
}): string => {
  const lines = [
    "## MiniProgram Preview QR",
    "",
    "| Field | Value |",
    "| :--- | :--- |",
    `| AppID | \`${appid}\` |`,
    `| Preview Version | \`${version}\` |`,
    `| Description | ${desc} |`,
    `| Preview Robot | \`${String(robot)}\` |`,
    `| QR Output | \`${path.basename(qrcodeOutputDest)}\` (\`${qrcodeFormat}\`) |`,
    `| miniprogram-ci | \`${MINIPROGRAM_CI_VERSION}\` |`,
    `| Landing Page | \`${pagePath}\` |`,
  ];

  if (searchQuery) {
    lines.push(`| Search Query | \`${searchQuery}\` |`);
  }

  if (subPackageInfo.length > 0) {
    lines.push(
      "",
      "### Package Size Breakdown",
      "",
      "| Package | Size (KB) |",
      "| :--- | :--- |",
    );

    for (const pkg of subPackageInfo) {
      lines.push(`| \`${pkg.name}\` | ${(pkg.size / 1024).toFixed(1)} KB |`);
    }
  }

  return `${lines.join("\n")}\n`;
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
    `preview-${new Date()
      .toISOString()
      .replace(/[-:TZ.]/g, "")
      .slice(0, 14)}`;
  const desc = process.env.MINIPROGRAM_DESC?.trim() || "ci preview";
  const robot = Number(process.env.MINIPROGRAM_PREVIEW_ROBOT || "2");
  const qrcodeFormat = resolveQrcodeFormat();
  const qrcodeOutputDest = path.resolve(
    process.env.MINIPROGRAM_QR_OUT?.trim() ||
      path.join(os.tmpdir(), "miniprogram-preview-qr.jpg"),
  );
  const pagePath = resolvePagePath();
  const searchQuery = process.env.MINIPROGRAM_SEARCH_QUERY?.trim() || undefined;
  const scene = resolveScene();
  const proxyUrl = resolveMiniprogramProxy();
  const threads = resolveThreads();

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
    throw new Error(
      "MINIPROGRAM_PREVIEW_ROBOT must be an integer between 1 and 30",
    );
  }

  fs.mkdirSync(path.dirname(qrcodeOutputDest), { recursive: true });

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

    const result = await withIsolatedMiniprogramCiWorkdir(async () => {
      const project = new ci.Project({
        appid,
        ignores: ["node_modules/**/*", "**/.*", "project.private.config.json"],
        privateKeyPath: keyPath,
        projectPath,
        type: "miniProgram",
      });

      return await ci.preview({
        desc,
        onProgressUpdate: (info) => {
          process.stdout.write(`${JSON.stringify(info)}\n`);
        },
        pagePath,
        project,
        qrcodeFormat,
        qrcodeOutputDest,
        robot,
        ...(scene !== undefined ? { scene } : {}),
        ...(searchQuery ? { searchQuery } : {}),
        setting: {
          useProjectConfig: true,
        },
        threads,
        version,
      });
    });

    if (qrcodeFormat !== "terminal" && !fs.existsSync(qrcodeOutputDest)) {
      throw new Error(
        `Expected preview QR output at ${qrcodeOutputDest}, but file was not created`,
      );
    }

    const subPackageInfo = parseSubPackageInfo(result.subPackageInfo);
    const summaryPath = process.env.GITHUB_STEP_SUMMARY?.trim();

    if (summaryPath) {
      fs.appendFileSync(
        summaryPath,
        formatPreviewSummary({
          appid,
          desc,
          pagePath,
          qrcodeFormat,
          qrcodeOutputDest,
          robot,
          searchQuery,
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
          pagePath,
          qrcodeFormat,
          qrcodeOutputDest,
          result,
          robot,
          scene,
          searchQuery,
          version,
        },
        null,
        2,
      )}\n`,
    );
  } finally {
    fs.rmSync(keyDir, { force: true, recursive: true });
  }
};

let exitCode = 0;

try {
  await main();
} catch (error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`MiniProgram preview failed: ${message}\n`);
  exitCode = 1;
}

process.exit(exitCode);
