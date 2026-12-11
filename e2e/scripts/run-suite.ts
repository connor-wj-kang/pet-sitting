import fs from "node:fs";
import path from "node:path";

import {
  assertWorkspaceReady,
  formatErrorExitCode,
  parseSuiteArgs,
  runCommandChecked,
} from "../lib/cli.ts";
import {
  resolvePlaywrightBin,
  resolveWorkspacePaths,
} from "../lib/workspace-paths.ts";

type SuiteConfig = {
  appDir: string;
  buildEnv: Record<string, string>;
  configFile: string;
  label: string;
  reportDir: string;
  resultsDir: string;
};

const usage = `Usage: node scripts/run-suite.ts <web|admin> [options] [-- <playwright args...>]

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

const main = (): void => {
  const options = parseSuiteArgs(process.argv.slice(2));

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

  const { adminDir, e2eDir, monorepoRoot, webDir } = resolveWorkspacePaths(
    import.meta.dirname,
  );
  const suiteConfig: SuiteConfig =
    options.suite === "web"
      ? {
          appDir: webDir,
          buildEnv: {
            EXPOSE_TESTING_API: "1",
            NEXT_PUBLIC_CONVEX_URL: "http://127.0.0.1:3210",
          },
          configFile: "playwright.web.config.ts",
          label: "@pet-sitting/web",
          reportDir: path.join(e2eDir, "playwright-report", "web"),
          resultsDir: path.join(e2eDir, "test-results", "web"),
        }
      : {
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

  const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";

  try {
    assertWorkspaceReady(suiteConfig.label, suiteConfig.appDir, monorepoRoot, [
      "package.json",
    ]);

    if (options.prod && !options.skipBuild) {
      process.stdout.write(
        `[build] Building ${suiteConfig.label} for ${options.suite} E2E...\n`,
      );
      runCommandChecked(npmCmd, ["run", "build"], {
        cwd: suiteConfig.appDir,
        env: {
          ...process.env,
          ...suiteConfig.buildEnv,
        },
        label: `${suiteConfig.label} build`,
      });
    }

    if (options.prod && options.skipBuild) {
      const nextBuildDir = path.join(suiteConfig.appDir, ".next");

      if (!fs.existsSync(nextBuildDir)) {
        throw new Error(
          `[preflight] --skip-build was passed, but "${nextBuildDir}" does not exist.`,
        );
      }
    }

    const playwrightBin = resolvePlaywrightBin(import.meta.dirname);

    runCommandChecked(
      playwrightBin,
      ["test", "--config", suiteConfig.configFile, ...options.playwrightArgs],
      {
        cwd: e2eDir,
        env: {
          ...process.env,
          ...suiteConfig.buildEnv,
          PLAYWRIGHT_USE_PROD_SERVER: options.prod ? "1" : "0",
        },
        label: `${options.suite} e2e`,
      },
    );
  } catch (error: unknown) {
    process.stderr.write(
      `\n${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.stderr.write(
      `Inspect Playwright failure artifacts in "${suiteConfig.resultsDir}" or open "${suiteConfig.reportDir}".\n`,
    );
    process.exitCode = formatErrorExitCode(error);
  }
};

main();
