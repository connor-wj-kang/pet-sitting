import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { generateApiSpec } from "./generate-api-spec.ts";
import {
  buildLocalToolEnv,
  formatErrorExitCode,
  isExecutedDirectly,
  readLocalConvexConfig,
  readLocalDashboardPort,
  resolveBin,
  resolveMonorepoRoot,
  runCommandChecked,
  runWithEphemeralConvexBackend,
} from "./lib/workspace.ts";

type TestLocalBackendOptions = {
  checkApiSpec: boolean;
  execCommand: string;
  help: boolean;
  internalRun: boolean;
  keepBackend: boolean;
  runSmoke: boolean;
  testPort: string;
  testSiteProxyPort: string;
};

const SELF_PATH = fileURLToPath(import.meta.url);
const BACKEND_DIR = path.resolve(path.dirname(SELF_PATH), "..");

const USAGE = `Usage: node scripts/test-local-backend.ts [--keep] [--no-smoke] [--check-api-spec] [--exec <command>]

Starts a fresh ephemeral Convex CLI anonymous local backend in an isolated
temporary workspace (leaving backend .env.local and .convex/local/default/ dev
state untouched), pushes functions with typechecking enabled, sets IS_TEST=true,
runs backend integration and read-only smoke tests (or a custom --exec command),
and cleans up on exit.

Options:
  --keep            Keep the local test backend running after tests pass (Ctrl+C to stop)
  --no-smoke        Skip read-only smoke tests after backend integration tests
  --check-api-spec  Regenerate TypeScript API spec and verify api-spec/api.ts is up to date
  --exec <command>  Run a custom command in the caller's cwd against the ephemeral backend
                    instead of the default backend Vitest/smoke suites (exports
                    CONVEX_SELF_HOSTED_URL, CONVEX_SELF_HOSTED_ADMIN_KEY, and
                    CONVEX_SELF_HOSTED_SITE_URL)
  -h, --help        Show this help message

Environment variables:
  TEST_PORT             Local API port (default: 3220)
  TEST_SITE_PROXY_PORT  Local HTTP actions port (default: 3221)
  EXEC_COMMAND          Alternative to --exec <command>
`;

export const parseTestLocalBackendArgs = (
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): TestLocalBackendOptions => {
  const { values } = parseArgs({
    allowPositionals: false,
    args: [...argv],
    options: {
      "check-api-spec": { type: "boolean" },
      exec: { type: "string" },
      help: { short: "h", type: "boolean" },
      "internal-run": { type: "boolean" },
      keep: { type: "boolean" },
      "no-smoke": { type: "boolean" },
    },
  });

  if (values.exec !== undefined && values.exec.length === 0) {
    throw new Error("--exec requires a non-empty command argument.");
  }

  return {
    checkApiSpec:
      values["check-api-spec"] === true || env.CHECK_API_SPEC === "true",
    execCommand: values.exec ?? env.EXEC_COMMAND ?? "",
    help: values.help ?? false,
    internalRun: values["internal-run"] ?? false,
    keepBackend: values.keep === true || env.KEEP_BACKEND === "true",
    runSmoke:
      values["no-smoke"] === true
        ? false
        : (env.RUN_SMOKE ?? "true") === "true",
    testPort: env.TEST_PORT ?? "3220",
    testSiteProxyPort: env.TEST_SITE_PROXY_PORT ?? "3221",
  };
};

const formatApiSpecDiff = (
  committedPath: string,
  generatedPath: string,
): string => {
  const result = spawnSync(
    "git",
    [
      "diff",
      "--no-index",
      "--no-color",
      "--no-ext-diff",
      "--",
      committedPath,
      generatedPath,
    ],
    {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  if (
    result.error === undefined &&
    (result.status === 0 || result.status === 1) &&
    result.stdout.length > 0
  ) {
    return result.stdout.endsWith("\n") ? result.stdout : `${result.stdout}\n`;
  }

  return `Files differ: ${committedPath} !== ${generatedPath}\n`;
};

export const verifyApiSpecMatches = (
  committedPath: string,
  generatedPath: string,
): void => {
  const committed = fs.readFileSync(committedPath, "utf8");
  const generated = fs.readFileSync(generatedPath, "utf8");

  if (committed === generated) {
    return;
  }

  process.stderr.write(formatApiSpecDiff(committedPath, generatedPath));
  throw new Error(
    "Committed apps/backend/api-spec/api.ts is out of date. Run 'npm run api-spec:refresh' and commit the result.",
  );
};

const runSuite = (): void => {
  const testWorkDir = process.env.PET_SITTING_TEST_WORK_DIR;
  if (!testWorkDir) {
    throw new Error("Missing PET_SITTING_TEST_WORK_DIR.");
  }

  const monorepoRoot =
    process.env.PET_SITTING_MONOREPO_ROOT || resolveMonorepoRoot(BACKEND_DIR);
  const callerPwd = process.env.PET_SITTING_CALLER_PWD || BACKEND_DIR;
  const execCommand = process.env.PET_SITTING_EXEC_COMMAND ?? "";
  const runSmoke = (process.env.PET_SITTING_RUN_SMOKE ?? "true") === "true";
  const checkApiSpec = process.env.PET_SITTING_CHECK_API_SPEC === "true";
  const keepBackend = process.env.PET_SITTING_KEEP_BACKEND === "true";
  const extraNodePath = process.env.PET_SITTING_EXTRA_NODE_PATH ?? "";

  const configFile = path.join(
    testWorkDir,
    ".convex",
    "local",
    "default",
    "config.json",
  );
  const { adminKey, cloudPort, sitePort } = readLocalConvexConfig(configFile);
  const convexBin = resolveBin("convex", BACKEND_DIR, monorepoRoot);

  if (!convexBin) {
    throw new Error(
      "Local Convex CLI not found. Run 'npm ci' at the monorepo root first.",
    );
  }

  const backendUrl = `http://127.0.0.1:${String(cloudPort)}`;
  const siteUrl =
    sitePort !== undefined ? `http://127.0.0.1:${String(sitePort)}` : undefined;
  const localToolEnv = buildLocalToolEnv({
    backendDir: BACKEND_DIR,
    extraNodePath,
    monorepoRoot,
  });

  process.stdout.write(
    `Configuring IS_TEST=true on local test backend (${backendUrl})...\n`,
  );
  runCommandChecked(convexBin, ["env", "set", "IS_TEST", "true"], {
    cwd: testWorkDir,
    env: localToolEnv,
    label: "convex env set IS_TEST",
  });

  if (checkApiSpec) {
    process.stdout.write(
      "Generating and verifying workspace TypeScript API spec...\n",
    );
    const generatedApiSpec = path.join(testWorkDir, "api-spec.ts");
    generateApiSpec({
      backendDir: BACKEND_DIR,
      cwd: testWorkDir,
      env: localToolEnv,
      outputFile: generatedApiSpec,
    });
    verifyApiSpecMatches(
      path.join(BACKEND_DIR, "api-spec", "api.ts"),
      generatedApiSpec,
    );
  }

  const targetEnv: NodeJS.ProcessEnv = {
    ...process.env,
    CONVEX_SELF_HOSTED_ADMIN_KEY: adminKey,
    CONVEX_SELF_HOSTED_URL: backendUrl,
    ...(siteUrl !== undefined ? { CONVEX_SELF_HOSTED_SITE_URL: siteUrl } : {}),
  };

  if (execCommand.length > 0) {
    process.stdout.write(`Running custom command against ${backendUrl}...\n`);
    runCommandChecked(execCommand, [], {
      cwd: callerPwd,
      env: targetEnv,
      label: "custom exec",
      shell: true,
    });
  } else {
    const vitestBin = resolveBin("vitest", BACKEND_DIR, monorepoRoot);
    if (!vitestBin) {
      throw new Error(
        "Local Vitest CLI not found. Run 'npm ci' at the monorepo root first.",
      );
    }

    process.stdout.write(
      `Running backend integration tests against ${backendUrl}...\n`,
    );
    runCommandChecked(
      vitestBin,
      ["run", "--config", "vitest.backend.config.mts"],
      {
        cwd: BACKEND_DIR,
        env: targetEnv,
        label: "backend integration tests",
      },
    );

    if (runSmoke) {
      process.stdout.write(
        `Running read-only smoke tests against ${backendUrl}...\n`,
      );
      runCommandChecked(
        vitestBin,
        ["run", "--config", "vitest.smoke.config.mts"],
        {
          cwd: BACKEND_DIR,
          env: targetEnv,
          label: "backend smoke tests",
        },
      );
    }
  }

  if (keepBackend) {
    process.stdout.write(
      `\nKeeping local test backend running at ${backendUrl}.\n`,
    );
    const dashboardFile = path.join(
      testWorkDir,
      ".convex",
      "local",
      "default",
      "dashboard.json",
    );
    const dashboardPort = readLocalDashboardPort(dashboardFile);
    if (dashboardPort !== undefined) {
      process.stdout.write(
        `Local test dashboard: http://127.0.0.1:${String(dashboardPort)}/\n`,
      );
    }
    process.stdout.write(
      "Press Ctrl+C to stop and wipe ephemeral test data.\n",
    );
  }
};

const runOrchestrator = async (
  options: TestLocalBackendOptions,
): Promise<void> => {
  const callerPwd = process.cwd();

  await runWithEphemeralConvexBackend({
    backendDir: BACKEND_DIR,
    cloudPort: options.testPort,
    extraEnv: ({ workDir }) => ({
      PET_SITTING_CALLER_PWD: callerPwd,
      PET_SITTING_CHECK_API_SPEC: String(options.checkApiSpec),
      PET_SITTING_EXEC_COMMAND: options.execCommand,
      PET_SITTING_KEEP_BACKEND: String(options.keepBackend),
      PET_SITTING_RUN_SMOKE: String(options.runSmoke),
      PET_SITTING_TEST_WORK_DIR: workDir,
    }),
    keepBackend: options.keepBackend,
    label: "convex dev",
    selfPath: SELF_PATH,
    sitePort: options.testSiteProxyPort,
    startupMessage: `Starting fresh ephemeral Convex CLI local test backend on http://127.0.0.1:${options.testPort}...`,
    typecheck: "enable",
    workspacePrefix: "pet-sitting-test-convex.",
  });
};

const main = async (): Promise<void> => {
  try {
    const options = parseTestLocalBackendArgs(process.argv.slice(2));
    if (options.internalRun) {
      runSuite();
      return;
    }

    if (options.help) {
      process.stdout.write(USAGE);
      return;
    }

    await runOrchestrator(options);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`ERROR: ${message}\n`);
    process.exitCode = formatErrorExitCode(error);
  }
};

if (isExecutedDirectly(import.meta.url)) {
  await main();
}
