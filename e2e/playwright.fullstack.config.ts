import { defineConfig, devices } from "@playwright/test";

import { getLocalBackendUrl } from "./lib/url-guard";
import { resolveWorkspacePaths } from "./lib/workspace-paths";

const convexUrl = getLocalBackendUrl();
const { adminDir, webDir } = resolveWorkspacePaths(import.meta.dirname);
const webPort = process.env.E2E_WEB_PORT ?? "3001";
const adminPort = process.env.E2E_ADMIN_PORT ?? "3002";
const webBaseUrl = `http://127.0.0.1:${webPort}`;
const adminBaseUrl = `http://127.0.0.1:${adminPort}`;
const useProdServer =
  Boolean(process.env.CI) || process.env.PLAYWRIGHT_USE_PROD_SERVER === "1";

export default defineConfig({
  expect: {
    timeout: 15_000,
  },
  forbidOnly: true,
  fullyParallel: false,
  outputDir: "test-results/fullstack",
  projects: [
    {
      name: "chromium-desktop",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  reporter: process.env.CI
    ? [
        ["github"],
        [
          "html",
          { open: "never", outputFolder: "playwright-report/fullstack" },
        ],
      ]
    : [
        ["list"],
        [
          "html",
          { open: "never", outputFolder: "playwright-report/fullstack" },
        ],
      ],
  retries: process.env.CI ? 1 : 0,
  testDir: "./tests/fullstack",
  timeout: 60_000,
  use: {
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    video: "retain-on-failure",
  },
  webServer: [
    {
      command: useProdServer
        ? `npx --no-install next start -H 127.0.0.1 -p ${webPort}`
        : `npx --no-install next dev -H 127.0.0.1 -p ${webPort}`,
      cwd: webDir,
      env: {
        EXPOSE_TESTING_API: "1",
        NEXT_PUBLIC_CONVEX_URL: convexUrl,
        NEXT_PUBLIC_SITE_URL: webBaseUrl,
      },
      reuseExistingServer: false,
      timeout: 120_000,
      url: webBaseUrl,
    },
    {
      command: useProdServer
        ? `npx --no-install next start -H 127.0.0.1 -p ${adminPort}`
        : `npx --no-install next dev -H 127.0.0.1 -p ${adminPort}`,
      cwd: adminDir,
      env: {
        EXPOSE_TESTING_API: "1",
        NEXT_PUBLIC_CONVEX_MOCK: "false",
        NEXT_PUBLIC_CONVEX_URL: convexUrl,
      },
      reuseExistingServer: false,
      timeout: 120_000,
      url: adminBaseUrl,
    },
  ],
  workers: 1,
});
