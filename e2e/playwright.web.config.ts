import { defineConfig, devices } from "@playwright/test";

import { resolveWorkspacePaths } from "./lib/workspace-paths";

const { webDir } = resolveWorkspacePaths(import.meta.dirname);
const webPort = process.env.E2E_WEB_MOCK_PORT ?? "3101";
const baseURL = `http://127.0.0.1:${webPort}`;
const useProdServer =
  Boolean(process.env.CI) || process.env.PLAYWRIGHT_USE_PROD_SERVER === "1";

export default defineConfig({
  forbidOnly: true,
  fullyParallel: true,
  outputDir: "test-results/web",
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
        ["html", { open: "never", outputFolder: "playwright-report/web" }],
      ]
    : [
        ["list"],
        ["html", { open: "never", outputFolder: "playwright-report/web" }],
      ],
  retries: process.env.CI ? 2 : 0,
  testDir: "./tests/web",
  use: {
    baseURL,
    screenshot: "only-on-failure",
    trace: "on-first-retry",
  },
  webServer: {
    command: useProdServer
      ? `npx --no-install next start -H 127.0.0.1 -p ${webPort}`
      : `npx --no-install next dev -H 127.0.0.1 -p ${webPort}`,
    cwd: webDir,
    env: {
      EXPOSE_TESTING_API: "1",
      NEXT_PUBLIC_CONVEX_URL: "http://127.0.0.1:3210",
    },
    reuseExistingServer: false,
    timeout: 120_000,
    url: baseURL,
  },
});
