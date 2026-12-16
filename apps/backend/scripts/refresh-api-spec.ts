import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { generateApiSpec } from "./generate-api-spec.ts";
import {
  buildLocalToolEnv,
  formatErrorExitCode,
  isExecutedDirectly,
  resolveMonorepoRoot,
  runWithEphemeralConvexBackend,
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

  const monorepoRoot =
    process.env.PET_SITTING_MONOREPO_ROOT || resolveMonorepoRoot(BACKEND_DIR);
  const generatedApiSpec = path.join(workDir, "api-spec.ts");
  const env = buildLocalToolEnv({
    backendDir: BACKEND_DIR,
    extraNodePath: process.env.PET_SITTING_EXTRA_NODE_PATH ?? "",
    monorepoRoot,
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

const runOrchestrator = async (): Promise<void> => {
  const refreshPort = process.env.REFRESH_PORT ?? "3225";
  const refreshSiteProxyPort = process.env.REFRESH_SITE_PROXY_PORT ?? "3226";

  await runWithEphemeralConvexBackend({
    backendDir: BACKEND_DIR,
    cloudPort: refreshPort,
    extraEnv: ({ workDir }) => ({
      PET_SITTING_REFRESH_WORK_DIR: workDir,
    }),
    label: "convex dev --once",
    selfPath: SELF_PATH,
    sitePort: refreshSiteProxyPort,
    startupMessage: `Refreshing convex/_generated/ and api-spec/api.ts via ephemeral Convex backend on http://127.0.0.1:${refreshPort}...`,
    typecheck: "disable",
    workspacePrefix: "pet-sitting-refresh-convex.",
  });
};

const main = async (): Promise<void> => {
  try {
    const { values } = parseArgs({
      allowPositionals: false,
      args: process.argv.slice(2),
      options: {
        help: { short: "h", type: "boolean" },
        "internal-run": { type: "boolean" },
      },
    });

    if (values["internal-run"]) {
      runRefresh();
      return;
    }

    if (values.help) {
      process.stdout.write(USAGE);
      return;
    }

    await runOrchestrator();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`ERROR: ${message}\n`);
    process.exitCode = formatErrorExitCode(error);
  }
};

if (isExecutedDirectly(import.meta.url)) {
  await main();
}
