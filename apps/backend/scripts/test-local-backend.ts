import { spawnSync } from "node:child_process";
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
  readLocalConvexConfig,
  readLocalDashboardPort,
  resolveBin,
  resolveMonorepoRoot,
  resolveNodeModulesContext,
  runCommandChecked,
} from "./lib/workspace.ts";

export type TestLocalBackendOptions = {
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
  --no-smoke        Skip npm run test:smoke after backend integration tests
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

const requireExecArgument = (value: string | undefined): string => {
  if (!value) {
    throw new Error("--exec requires a non-empty command argument.");
  }
  return value;
};

const applyCliOption = (
  options: TestLocalBackendOptions,
  argv: readonly string[],
  index: number,
): number => {
  const arg = argv[index];
  if (arg === undefined) {
    return index;
  }

  if (arg === "--keep") {
    options.keepBackend = true;
    return index;
  }
  if (arg === "--no-smoke") {
    options.runSmoke = false;
    return index;
  }
  if (arg === "--check-api-spec") {
    options.checkApiSpec = true;
    return index;
  }
  if (arg === "--exec") {
    options.execCommand = requireExecArgument(argv[index + 1]);
    return index + 1;
  }
  if (arg.startsWith("--exec=")) {
    options.execCommand = requireExecArgument(arg.slice("--exec=".length));
    return index;
  }
  if (arg === "-h" || arg === "--help") {
    options.help = true;
    return index;
  }

  throw new Error(`Unknown option: ${arg}`);
};

export const parseTestLocalBackendArgs = (
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): TestLocalBackendOptions => {
  const options: TestLocalBackendOptions = {
    checkApiSpec: env.CHECK_API_SPEC === "true",
    execCommand: env.EXEC_COMMAND ?? "",
    help: false,
    internalRun: false,
    keepBackend: env.KEEP_BACKEND === "true",
    runSmoke: (env.RUN_SMOKE ?? "true") === "true",
    testPort: env.TEST_PORT ?? "3220",
    testSiteProxyPort: env.TEST_SITE_PROXY_PORT ?? "3221",
  };

  if (argv[0] === "--internal-run") {
    options.internalRun = true;
    return options;
  }

  for (let index = 0; index < argv.length; index += 1) {
    index = applyCliOption(options, argv, index);
  }

  return options;
};

const formatFirstMismatch = (
  committedPath: string,
  committed: string,
  generatedPath: string,
  generated: string,
): string => {
  const committedLines = committed.split("\n");
  const generatedLines = generated.split("\n");
  const maxLines = Math.max(committedLines.length, generatedLines.length);

  let firstDiffIndex = 0;
  while (
    firstDiffIndex < maxLines &&
    committedLines[firstDiffIndex] === generatedLines[firstDiffIndex]
  ) {
    firstDiffIndex += 1;
  }

  const start = Math.max(0, firstDiffIndex - 2);
  const end = Math.min(maxLines, firstDiffIndex + 8);
  const output: string[] = [
    `--- ${committedPath}`,
    `+++ ${generatedPath}`,
    `@@ line ${String(firstDiffIndex + 1)} @@`,
  ];

  for (let index = start; index < end; index += 1) {
    const left = committedLines[index];
    const right = generatedLines[index];
    if (left === right) {
      if (left !== undefined) {
        output.push(` ${left}`);
      }
    } else {
      if (left !== undefined) {
        output.push(`-${left}`);
      }
      if (right !== undefined) {
        output.push(`+${right}`);
      }
    }
  }

  return `${output.join("\n")}\n`;
};

const verifyApiSpecMatches = (
  committedPath: string,
  generatedPath: string,
): void => {
  const committed = fs.readFileSync(committedPath, "utf8");
  const generated = fs.readFileSync(generatedPath, "utf8");

  if (committed === generated) {
    return;
  }

  process.stderr.write(
    formatFirstMismatch(committedPath, committed, generatedPath, generated),
  );
  throw new Error(
    "Committed apps/backend/api-spec/api.ts is out of date. Run 'npm run api-spec:refresh' and commit the result.",
  );
};

const runCustomExecCommand = (
  execCommand: string,
  callerPwd: string,
  backendUrl: string,
  targetEnv: NodeJS.ProcessEnv,
): void => {
  process.stdout.write(`Running custom command against ${backendUrl}...\n`);
  const result = spawnSync(execCommand, {
    cwd: callerPwd,
    env: targetEnv,
    shell: true,
    stdio: "inherit",
  });
  if (result.error) {
    throw new Error(
      `[custom exec] Failed to execute command: ${result.error.message}`,
    );
  }
  if (result.status !== 0) {
    const exitCode = result.status ?? 1;
    const error = new Error(
      `[custom exec] Exited with code ${String(exitCode)}.`,
    );
    throw Object.assign(error, { exitCode });
  }
};

const runDefaultSuites = (
  backendUrl: string,
  targetEnv: NodeJS.ProcessEnv,
  runSmoke: boolean,
  monorepoRoot: string | undefined,
): void => {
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
    const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
    process.stdout.write(
      `Running read-only smoke tests against ${backendUrl}...\n`,
    );
    runCommandChecked(npmCmd, ["run", "test:smoke"], {
      cwd: BACKEND_DIR,
      env: targetEnv,
      label: "backend smoke tests",
    });
  }
};

const logKeepBackendInfo = (testWorkDir: string, backendUrl: string): void => {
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
  process.stdout.write("Press Ctrl+C to stop and wipe ephemeral test data.\n");
};

const nonEmptyOr = (
  value: string | undefined,
  fallback: string | undefined,
): string | undefined => {
  return value && value.length > 0 ? value : fallback;
};

const runSuite = (): void => {
  const testWorkDir = process.env.PET_SITTING_TEST_WORK_DIR;
  if (!testWorkDir) {
    throw new Error("Missing PET_SITTING_TEST_WORK_DIR.");
  }

  const monorepoRoot = nonEmptyOr(
    process.env.PET_SITTING_MONOREPO_ROOT,
    resolveMonorepoRoot(BACKEND_DIR),
  );
  const callerPwd =
    nonEmptyOr(process.env.PET_SITTING_CALLER_PWD, BACKEND_DIR) ?? BACKEND_DIR;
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

  const binPath = buildBinPath(BACKEND_DIR, monorepoRoot);
  const backendUrl = `http://127.0.0.1:${String(cloudPort)}`;
  const siteUrl =
    sitePort !== undefined ? `http://127.0.0.1:${String(sitePort)}` : undefined;

  const localToolEnv = buildCleanConvexEnv(process.env, undefined, {
    ...(extraNodePath.length > 0
      ? { NODE_PATH: prependEnvPath(extraNodePath, process.env.NODE_PATH) }
      : {}),
    PATH: prependEnvPath(binPath, process.env.PATH),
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
    runCustomExecCommand(execCommand, callerPwd, backendUrl, targetEnv);
  } else {
    runDefaultSuites(backendUrl, targetEnv, runSmoke, monorepoRoot);
  }

  if (keepBackend) {
    logKeepBackendInfo(testWorkDir, backendUrl);
  }
};

const runOrchestrator = (options: TestLocalBackendOptions): void => {
  const callerPwd = process.cwd();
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
  const testWorkDir = createEphemeralConvexWorkspace(
    BACKEND_DIR,
    rootNodeModules,
    "pet-sitting-test-convex.",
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
        PET_SITTING_CALLER_PWD: callerPwd,
        PET_SITTING_CHECK_API_SPEC: String(options.checkApiSpec),
        PET_SITTING_EXEC_COMMAND: options.execCommand,
        PET_SITTING_EXTRA_NODE_PATH: extraNodePath,
        PET_SITTING_KEEP_BACKEND: String(options.keepBackend),
        PET_SITTING_MONOREPO_ROOT: monorepoRoot ?? "",
        PET_SITTING_NODE_BIN: process.execPath,
        PET_SITTING_RUN_SMOKE: String(options.runSmoke),
        PET_SITTING_SELF_PATH: SELF_PATH,
        PET_SITTING_TEST_WORK_DIR: testWorkDir,
      },
    );

    const devArgs = [
      "dev",
      ...(options.keepBackend ? [] : ["--once"]),
      "--typecheck",
      "enable",
      "--local-cloud-port",
      options.testPort,
      "--local-site-port",
      options.testSiteProxyPort,
      "--tail-logs",
      "disable",
      "--start",
      '"$PET_SITTING_NODE_BIN" "$PET_SITTING_SELF_PATH" --internal-run',
    ];

    process.stdout.write(
      `Starting fresh ephemeral Convex CLI local test backend on http://127.0.0.1:${options.testPort}...\n`,
    );
    runCommandChecked(convexBin, devArgs, {
      cwd: testWorkDir,
      env,
      label: "convex dev",
    });
  } finally {
    fs.rmSync(testWorkDir, { force: true, recursive: true });
  }
};

const main = (): void => {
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

    runOrchestrator(options);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`ERROR: ${message}\n`);
    process.exitCode = formatErrorExitCode(error);
  }
};

if (isExecutedDirectly(import.meta.url)) {
  main();
}
