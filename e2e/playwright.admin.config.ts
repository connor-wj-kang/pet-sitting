import { defineConfig, devices } from "@playwright/test";

import { resolveWorkspacePaths } from "./lib/workspace-paths";

const { adminDir } = resolveWorkspacePaths(import.meta.dirname);
const adminPort = process.env.E2E_ADMIN_MOCK_PORT ?? "3102";
const baseURL = `http://127.0.0.1:${adminPort}`;
const useProdServer =
  Boolean(process.env.CI) || process.env.PLAYWRIGHT_USE_PROD_SERVER === "1";

export default defineConfig({
  forbidOnly: true,
  fullyParallel: true,
  outputDir: "test-results/admin",
  projects: [
    {
      name: "chromium-desktop",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "chromium-mobile",
      use: { ...devices["Pixel 7"] },
    },
  ],
  reporter: process.env.CI
    ? [
        ["github"],
        ["html", { open: "never", outputFolder: "playwright-report/admin" }],
      ]
    : [
        ["list"],
        ["html", { open: "never", outputFolder: "playwright-report/admin" }],
      ],
  retries: process.env.CI ? 2 : 0,
  testDir: "./tests/admin",
  use: {
    baseURL,
    screenshot: "only-on-failure",
    trace: "on-first-retry",
  },
  webServer: {
    command: useProdServer
      ? `npx --no-install next start -H 127.0.0.1 -p ${adminPort}`
      : `npx --no-install next dev -H 127.0.0.1 -p ${adminPort}`,
    cwd: adminDir,
    env: {
      EXPOSE_TESTING_API: "1",
      NEXT_PUBLIC_CONVEX_MOCK: "true",
    },
    reuseExistingServer: false,
    timeout: 120_000,
    url: baseURL,
  },
});
