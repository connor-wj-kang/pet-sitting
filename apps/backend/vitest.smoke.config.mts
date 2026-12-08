import { existsSync } from "node:fs";
import { defineConfig } from "vitest/config";

if (
  !process.env.CONVEX_SELF_HOSTED_URL &&
  !process.env.CONVEX_URL &&
  existsSync(".env.local")
) {
  process.loadEnvFile(".env.local");
}

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    allowOnly: false,
    environment: "node",
    include: ["tests/smoke/**/*.test.ts"],
    name: "convex-smoke",
  },
});
