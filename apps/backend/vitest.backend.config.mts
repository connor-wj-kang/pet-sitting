import { defineConfig } from "vitest/config";

import { getLocalTestBackendUrl } from "./tests/backend/urlGuard.ts";

process.env.CONVEX_SELF_HOSTED_URL = getLocalTestBackendUrl();

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    allowOnly: false,
    environment: "node",
    fileParallelism: false,
    include: ["tests/backend/**/*.test.ts"],
    maxWorkers: 1,
    name: "convex-backend",
  },
});
