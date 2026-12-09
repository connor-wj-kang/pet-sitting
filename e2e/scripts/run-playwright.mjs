import { spawnSync } from "node:child_process";

import { assertLocalBackendUrl } from "../lib/url-guard.ts";
import {
  resolvePlaywrightBin,
  resolveWorkspacePaths,
} from "../lib/workspace-paths.ts";

const parseForwardedArgs = () => {
  const raw = process.env.PET_SITTING_E2E_PLAYWRIGHT_ARGS_JSON;

  if (!raw) {
    return [];
  }

  const parsed = JSON.parse(raw);

  if (
    !Array.isArray(parsed) ||
    !parsed.every((item) => typeof item === "string")
  ) {
    throw new Error(
      "PET_SITTING_E2E_PLAYWRIGHT_ARGS_JSON must be a JSON string array.",
    );
  }

  return parsed;
};

const main = () => {
  const rawBackendUrl = process.env.CONVEX_SELF_HOSTED_URL;

  if (!rawBackendUrl) {
    process.stderr.write(
      "Missing CONVEX_SELF_HOSTED_URL. Invoke this script via npm run test:e2e:fullstack or apps/backend/scripts/test-local-backend.ts --exec.\n",
    );
    process.exitCode = 1;
    return;
  }

  let backendOrigin;
  let forwardedArgs;
  let playwrightBin;
  let e2eDir;

  try {
    backendOrigin = assertLocalBackendUrl(rawBackendUrl);
    forwardedArgs = parseForwardedArgs();
    playwrightBin = resolvePlaywrightBin(import.meta.dirname);
    ({ e2eDir } = resolveWorkspacePaths(import.meta.dirname));
  } catch (error) {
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
