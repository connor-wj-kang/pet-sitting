import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { generateApiSpec } from "./generate-api-spec.ts";
import {
  ALL_EPHEMERAL_CONVEX_ENV_KEYS,
  buildBinPath,
  buildCleanConvexEnv,
  createEphemeralConvexWorkspace,
  formatErrorExitCode,
  isExecutedDirectly,
  prependEnvPath,
  resolveBin,
  resolveMonorepoRoot,
  resolveNodeModulesContext,
  runCommandChecked,
} from "./lib/workspace.ts";

const SELF_PATH = fileURLToPath(import.meta.url);
const BACKEND_DIR = path.resolve(path.dirname(SELF_PATH), "..");

const USAGE = `Usage: node scripts/refresh-api-spec.ts

Starts a fresh ephemeral Convex CLI anonymous local backend in an isolated
temporary workspace (leaving backend .env.local and .convex/local/default/ dev
state untouched), regenerates convex/_generated/ and api-spec/api.ts, copies
them back into apps/backend, and cleans up on exit.

Environment variables:
  REFRESH_PORT             Local API port (default: 3225)
  REFRESH_SITE_PROXY_PORT  Local HTTP actions port (default: 3226)
`;

const runRefresh = (): void => {
  const workDir = process.env.PET_SITTING_REFRESH_WORK_DIR;
  if (!workDir) {
    throw new Error("Missing PET_SITTING_REFRESH_WORK_DIR.");
  }

  const envMonorepoRoot = process.env.PET_SITTING_MONOREPO_ROOT;
  const monorepoRoot =
    envMonorepoRoot && envMonorepoRoot.length > 0
      ? envMonorepoRoot
      : resolveMonorepoRoot(BACKEND_DIR);
  const generatedApiSpec = path.join(workDir, "api-spec.ts");
  const binPath = buildBinPath(BACKEND_DIR, monorepoRoot);
  const extraNodePath = process.env.PET_SITTING_EXTRA_NODE_PATH ?? "";

  const env = buildCleanConvexEnv(process.env, undefined, {
    ...(extraNodePath.length > 0
      ? { NODE_PATH: prependEnvPath(extraNodePath, process.env.NODE_PATH) }
      : {}),
    PATH: prependEnvPath(binPath, process.env.PATH),
  });

  generateApiSpec({
    backendDir: BACKEND_DIR,
    cwd: workDir,
    env,
    outputFile: generatedApiSpec,
  });

  const targetGeneratedDir = path.join(BACKEND_DIR, "convex", "_generated");
  fs.rmSync(targetGeneratedDir, { force: true, recursive: true });
  fs.cpSync(path.join(workDir, "convex", "_generated"), targetGeneratedDir, {
    recursive: true,
  });

  const targetApiSpecDir = path.join(BACKEND_DIR, "api-spec");
  fs.mkdirSync(targetApiSpecDir, { recursive: true });
  fs.copyFileSync(generatedApiSpec, path.join(targetApiSpecDir, "api.ts"));

  process.stdout.write(
    "Updated apps/backend/convex/_generated/ and apps/backend/api-spec/api.ts.\n",
  );
};

const runOrchestrator = (): void => {
  const refreshPort = process.env.REFRESH_PORT ?? "3225";
  const refreshSiteProxyPort = process.env.REFRESH_SITE_PROXY_PORT ?? "3226";
  const monorepoRoot = resolveMonorepoRoot(BACKEND_DIR);
  const convexBin = resolveBin("convex", BACKEND_DIR, monorepoRoot);

  if (!convexBin) {
    throw new Error(
      `Local Convex CLI not found under ${BACKEND_DIR}/node_modules/.bin/convex or ${monorepoRoot ?? "<monorepo-root>"}/node_modules/.bin/convex. Run 'npm ci' at the monorepo root first.`,
    );
  }

  const { extraNodePath, rootNodeModules } = resolveNodeModulesContext(
    BACKEND_DIR,
    monorepoRoot,
  );
  const workDir = createEphemeralConvexWorkspace(
    BACKEND_DIR,
    rootNodeModules,
    "pet-sitting-refresh-convex.",
  );

  try {
    const env = buildCleanConvexEnv(
      process.env,
      ALL_EPHEMERAL_CONVEX_ENV_KEYS,
      {
        CONVEX_AGENT_MODE: "anonymous",
        ...(extraNodePath.length > 0
          ? { NODE_PATH: prependEnvPath(extraNodePath, process.env.NODE_PATH) }
          : {}),
        PET_SITTING_EXTRA_NODE_PATH: extraNodePath,
        PET_SITTING_MONOREPO_ROOT: monorepoRoot ?? "",
        PET_SITTING_NODE_BIN: process.execPath,
        PET_SITTING_REFRESH_WORK_DIR: workDir,
        PET_SITTING_SELF_PATH: SELF_PATH,
      },
    );

    process.stdout.write(
      `Refreshing convex/_generated/ and api-spec/api.ts via ephemeral Convex backend on http://127.0.0.1:${refreshPort}...\n`,
    );

    runCommandChecked(
      convexBin,
      [
        "dev",
        "--once",
        "--typecheck",
        "disable",
        "--local-cloud-port",
        refreshPort,
        "--local-site-port",
        refreshSiteProxyPort,
        "--tail-logs",
        "disable",
        "--start",
        '"$PET_SITTING_NODE_BIN" "$PET_SITTING_SELF_PATH" --internal-run',
      ],
      {
        cwd: workDir,
        env,
        label: "convex dev --once",
      },
    );
  } finally {
    fs.rmSync(workDir, { force: true, recursive: true });
  }
};

const main = (): void => {
  try {
    const argv = process.argv.slice(2);
    if (argv[0] === "--internal-run") {
      runRefresh();
      return;
    }

    if (argv[0] === "-h" || argv[0] === "--help") {
      process.stdout.write(USAGE);
      return;
    }

    if (argv.length > 0) {
      throw new Error(`Unknown option: ${argv[0] ?? ""}`);
    }

    runOrchestrator();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`ERROR: ${message}\n`);
    process.exitCode = formatErrorExitCode(error);
  }
};

if (isExecutedDirectly(import.meta.url)) {
  main();
}
