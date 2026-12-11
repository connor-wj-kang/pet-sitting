import fs from "node:fs";
import path from "node:path";

import {
  assertWorkspaceReady,
  formatErrorExitCode,
  parseFullstackArgs,
  runCommandChecked,
} from "../lib/cli.ts";
import { resolveWorkspacePaths } from "../lib/workspace-paths.ts";

const usage = `Usage: node scripts/run-fullstack-e2e.ts [options] [-- <playwright args...>]

Runs real full-stack Playwright E2E tests against:
  - an isolated ephemeral @pet-sitting/backend (IS_TEST=true, ports 3220/3221)
  - @pet-sitting/web (port 3001)
  - @pet-sitting/admin (port 3003, NEXT_PUBLIC_CONVEX_MOCK=false)

Options:
  --prod                     Build web + admin for production and serve via next start
  --skip-build               With --prod, reuse existing .next builds instead of rebuilding
  --skip-backend-spec-check  Skip --check-api-spec inside apps/backend
  -h, --help                 Show this help message

Environment variables:
  BACKEND_WORKSPACE_DIR  Path to apps/backend (default: <monorepo>/apps/backend)
  WEB_WORKSPACE_DIR      Path to apps/web (default: <monorepo>/apps/web)
  ADMIN_WORKSPACE_DIR    Path to apps/admin (default: <monorepo>/apps/admin)
  E2E_BACKEND_PORT       Ephemeral Convex cloud port (default: 3220)
  E2E_BACKEND_SITE_PORT  Ephemeral Convex site port (default: 3221)
  E2E_WEB_PORT           apps/web HTTP port (default: 3001)
  E2E_ADMIN_PORT         apps/admin HTTP port (default: 3003)
`;

const main = (): void => {
  const options = parseFullstackArgs(process.argv.slice(2));

  if (options.help) {
    process.stdout.write(usage);
    return;
  }

  const { adminDir, backendDir, e2eDir, monorepoRoot, webDir } =
    resolveWorkspacePaths(import.meta.dirname);

  const backendPort = process.env.E2E_BACKEND_PORT ?? "3220";
  const backendSitePort = process.env.E2E_BACKEND_SITE_PORT ?? "3221";
  const webPort = process.env.E2E_WEB_PORT ?? "3001";
  const adminPort = process.env.E2E_ADMIN_PORT ?? "3003";
  const backendUrl = `http://127.0.0.1:${backendPort}`;
  const webUrl = `http://127.0.0.1:${webPort}`;

  const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
  const backendScriptPath = path.join(
    backendDir,
    "scripts",
    "test-local-backend.ts",
  );

  try {
    assertWorkspaceReady("@pet-sitting/backend", backendDir, monorepoRoot, [
      "scripts/test-local-backend.ts",
      "api-spec/api.ts",
    ]);
    assertWorkspaceReady("@pet-sitting/web", webDir, monorepoRoot, [
      "package.json",
    ]);
    assertWorkspaceReady("@pet-sitting/admin", adminDir, monorepoRoot, [
      "package.json",
    ]);

    if (options.prod && !options.skipBuild) {
      process.stdout.write(
        `[build] Building @pet-sitting/web against ${backendUrl}...\n`,
      );
      runCommandChecked(npmCmd, ["run", "build"], {
        cwd: webDir,
        env: {
          ...process.env,
          EXPOSE_TESTING_API: "1",
          NEXT_PUBLIC_CONVEX_URL: backendUrl,
          NEXT_PUBLIC_SITE_URL: webUrl,
        },
        label: "@pet-sitting/web build",
      });

      process.stdout.write(
        `[build] Building @pet-sitting/admin against ${backendUrl} (NEXT_PUBLIC_CONVEX_MOCK=false)...\n`,
      );
      runCommandChecked(npmCmd, ["run", "build"], {
        cwd: adminDir,
        env: {
          ...process.env,
          EXPOSE_TESTING_API: "1",
          NEXT_PUBLIC_CONVEX_MOCK: "false",
          NEXT_PUBLIC_CONVEX_URL: backendUrl,
        },
        label: "@pet-sitting/admin build",
      });
    }

    if (options.prod && options.skipBuild) {
      for (const [label, dir] of [
        ["@pet-sitting/web", webDir],
        ["@pet-sitting/admin", adminDir],
      ] as const) {
        const nextBuildDir = path.join(dir, ".next");

        if (!fs.existsSync(nextBuildDir)) {
          throw new Error(
            `[preflight] --skip-build was passed, but "${nextBuildDir}" for ${label} does not exist.`,
          );
        }
      }
    }

    const backendArgs = [backendScriptPath];

    if (!options.skipBackendSpecCheck) {
      backendArgs.push("--check-api-spec");
    }

    backendArgs.push("--exec", "node scripts/run-playwright.ts");

    runCommandChecked(process.execPath, backendArgs, {
      cwd: e2eDir,
      env: {
        ...process.env,
        ADMIN_WORKSPACE_DIR: adminDir,
        BACKEND_WORKSPACE_DIR: backendDir,
        E2E_ADMIN_PORT: adminPort,
        E2E_BACKEND_PORT: backendPort,
        E2E_BACKEND_SITE_PORT: backendSitePort,
        E2E_WEB_PORT: webPort,
        PET_SITTING_E2E_PLAYWRIGHT_ARGS_JSON: JSON.stringify(
          options.playwrightArgs,
        ),
        PLAYWRIGHT_USE_PROD_SERVER: options.prod ? "1" : "0",
        TEST_PORT: backendPort,
        TEST_SITE_PROXY_PORT: backendSitePort,
        WEB_WORKSPACE_DIR: webDir,
      },
      label: "fullstack e2e",
    });
  } catch (error: unknown) {
    process.stderr.write(
      `\n${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.stderr.write(
      `Inspect Playwright failure artifacts in "${path.join(e2eDir, "test-results", "fullstack")}" or open "${path.join(e2eDir, "playwright-report", "fullstack")}".\n`,
    );
    process.exitCode = formatErrorExitCode(error);
  }
};

main();
