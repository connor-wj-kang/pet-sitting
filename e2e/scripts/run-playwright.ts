import { spawnSync } from "node:child_process";

import { parseForwardedPlaywrightArgs } from "../lib/cli.ts";
import { assertLocalBackendUrl } from "../lib/url-guard.ts";
import {
  resolvePlaywrightBin,
  resolveWorkspacePaths,
} from "../lib/workspace-paths.ts";

const main = (): void => {
  const rawBackendUrl = process.env.CONVEX_SELF_HOSTED_URL;

  if (!rawBackendUrl) {
    process.stderr.write(
      "Missing CONVEX_SELF_HOSTED_URL. Invoke this script via npm run test:e2e:fullstack or apps/backend/scripts/test-local-backend.ts --exec.\n",
    );
    process.exitCode = 1;
    return;
  }

  let backendOrigin: string;
  let forwardedArgs: string[];
  let playwrightBin: string;
  let e2eDir: string;

  try {
    backendOrigin = assertLocalBackendUrl(rawBackendUrl);
    forwardedArgs = parseForwardedPlaywrightArgs(
      process.env.PET_SITTING_E2E_PLAYWRIGHT_ARGS_JSON,
    );
    playwrightBin = resolvePlaywrightBin(import.meta.dirname);
    ({ e2eDir } = resolveWorkspacePaths(import.meta.dirname));
  } catch (error: unknown) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
    return;
  }

  const result = spawnSync(
    playwrightBin,
    ["test", "--config", "playwright.fullstack.config.ts", ...forwardedArgs],
    {
      cwd: e2eDir,
      env: {
        ...process.env,
        CONVEX_SELF_HOSTED_URL: backendOrigin,
      },
      stdio: "inherit",
    },
  );

  if (result.error) {
    process.stderr.write(
      `Failed to launch Playwright: ${result.error.message}\n`,
    );
    process.exitCode = 1;
    return;
  }

  process.exitCode = result.status ?? 1;
};

main();
