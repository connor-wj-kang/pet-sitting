import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import {
  resolvePlaywrightBin,
  resolveWorkspacePaths,
} from "../lib/workspace-paths.ts";

const usage = `Usage: node scripts/run-suite.mjs <web|admin> [options] [-- <playwright args...>]

Runs a backendless UI Playwright E2E suite for a single app workspace:
  - web   (apps/web on port 3101, backendless marketing UI, a11y, and instant() PPR)
  - admin (apps/admin on port 3102, backendless admin UI with NEXT_PUBLIC_CONVEX_MOCK=true static fixtures)

Options:
  --prod        Build the target app with testing flags and serve via next start
  --skip-build  With --prod, reuse an existing .next build (used by CI jobs)
  -h, --help    Show this help message

Environment variables:
  E2E_WEB_MOCK_PORT    apps/web mock E2E port (default: 3101)
  E2E_ADMIN_MOCK_PORT  apps/admin mock E2E port (default: 3102)
`;

const parseArgs = (argv) => {
  const options = {
    help: false,
    playwrightArgs: [],
    prod: false,
    skipBuild: false,
    suite: "",
  };

  let forwarding = false;

  for (const arg of argv) {
    if (forwarding) {
      options.playwrightArgs.push(arg);
      continue;
    }

    if (arg === "--") {
      forwarding = true;
    } else if (arg === "-h" || arg === "--help") {
      options.help = true;
    } else if (arg === "--prod") {
      options.prod = true;
    } else if (arg === "--skip-build") {
      options.skipBuild = true;
    } else if (!options.suite && (arg === "web" || arg === "admin")) {
      options.suite = arg;
    } else {
      options.playwrightArgs.push(arg);
    }
  }

  return options;
};

const runChecked = (command, args, options) => {
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    env: options.env,
    stdio: "inherit",
  });

  if (result.error) {
    throw new Error(
      `[${options.label}] Failed to execute "${command}": ${result.error.message}`,
    );
  }

  if (result.status !== 0) {
    const code = result.status ?? 1;
    const error = new Error(
      `[${options.label}] Exited with code ${String(code)}.`,
    );
    error.exitCode = code;
    throw error;
  }
};

const resolveSuiteConfig = (suite, { adminDir, e2eDir, webDir }) => {
  if (suite === "web") {
    return {
      appDir: webDir,
      buildEnv: {
        EXPOSE_TESTING_API: "1",
        NEXT_PUBLIC_CONVEX_URL: "http://127.0.0.1:3210",
      },
      configFile: "playwright.web.config.ts",
      label: "@pet-sitting/web",
      reportDir: path.join(e2eDir, "playwright-report", "web"),
      resultsDir: path.join(e2eDir, "test-results", "web"),
    };
  }

  return {
    appDir: adminDir,
    buildEnv: {
      EXPOSE_TESTING_API: "1",
      NEXT_PUBLIC_CONVEX_MOCK: "true",
    },
    configFile: "playwright.admin.config.ts",
    label: "@pet-sitting/admin",
    reportDir: path.join(e2eDir, "playwright-report", "admin"),
    resultsDir: path.join(e2eDir, "test-results", "admin"),
  };
};

const ensureSuiteReady = (suiteConfig, monorepoRoot, options) => {
  const hasDependencies =
    fs.existsSync(path.join(monorepoRoot, "node_modules")) ||
    fs.existsSync(path.join(suiteConfig.appDir, "node_modules"));

  if (!hasDependencies) {
    throw new Error(
      `[preflight] Dependencies not installed. Run "npm ci" at "${monorepoRoot}".`,
    );
  }

  const manifestPath = path.join(suiteConfig.appDir, "package.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(
      `[preflight] Expected workspace manifest at "${manifestPath}".`,
    );
  }

  if (options.prod && options.skipBuild) {
    const nextBuildDir = path.join(suiteConfig.appDir, ".next");
    if (!fs.existsSync(nextBuildDir)) {
      throw new Error(
        `[preflight] --skip-build was passed, but "${nextBuildDir}" does not exist.`,
      );
    }
  }
};

const extractExitCode = (error) => {
  return typeof error === "object" &&
    error !== null &&
    "exitCode" in error &&
    typeof error.exitCode === "number"
    ? error.exitCode
    : 1;
};

const main = () => {
  const options = parseArgs(process.argv.slice(2));

  if (options.help) {
    process.stdout.write(usage);
    return;
  }

  if (options.suite !== "web" && options.suite !== "admin") {
    process.stderr.write(
      `Missing or invalid suite name. Expected "web" or "admin".\n\n${usage}`,
    );
    process.exitCode = 1;
    return;
  }

  const paths = resolveWorkspacePaths(import.meta.dirname);
  const suiteConfig = resolveSuiteConfig(options.suite, paths);
  const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";

  try {
    ensureSuiteReady(suiteConfig, paths.monorepoRoot, options);

    if (options.prod && !options.skipBuild) {
      process.stdout.write(
        `[build] Building ${suiteConfig.label} for ${options.suite} E2E...\n`,
      );
      runChecked(npmCmd, ["run", "build"], {
        cwd: suiteConfig.appDir,
        env: {
          ...process.env,
          ...suiteConfig.buildEnv,
        },
        label: `${suiteConfig.label} build`,
      });
    }

    const playwrightBin = resolvePlaywrightBin(import.meta.dirname);

    runChecked(
      playwrightBin,
      ["test", "--config", suiteConfig.configFile, ...options.playwrightArgs],
      {
        cwd: paths.e2eDir,
        env: {
          ...process.env,
          ...suiteConfig.buildEnv,
          PLAYWRIGHT_USE_PROD_SERVER: options.prod ? "1" : "0",
        },
        label: `${options.suite} e2e`,
      },
    );
  } catch (error) {
    process.stderr.write(
      `\n${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.stderr.write(
      `Inspect Playwright failure artifacts in "${suiteConfig.resultsDir}" or open "${suiteConfig.reportDir}".\n`,
    );
    process.exitCode = extractExitCode(error);
  }
};

main();
