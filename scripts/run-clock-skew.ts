import { spawnSync } from "node:child_process";
import process from "node:process";

import { getHoistedBinPath, MONOREPO_ROOT } from "./eslint-workspaces.ts";

const DEFAULT_CLOCK_SKEW_ISO = "2035-11-20T15:59:59.000Z";

const turboBin = getHoistedBinPath("turbo");
const extraArgs = process.argv.slice(2);
const result = spawnSync(turboBin, ["run", "test", ...extraArgs], {
  cwd: MONOREPO_ROOT,
  env: {
    ...process.env,
    VITEST_SYSTEM_TIME_ISO:
      process.env.VITEST_SYSTEM_TIME_ISO ?? DEFAULT_CLOCK_SKEW_ISO,
  },
  stdio: "inherit",
});

if (result.error) {
  throw result.error;
}

process.exitCode = result.status ?? 1;
