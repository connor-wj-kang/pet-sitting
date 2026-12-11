import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname),
    },
  },
  test: {
    allowOnly: false,
    coverage: {
      include: ["lib/cli.ts", "lib/url-guard.ts", "lib/workspace-paths.ts"],
      provider: "v8",
      reporter: ["text", "html", "lcov", "json-summary"],
      thresholds: {
        branches: 90,
        functions: 95,
        lines: 90,
        statements: 90,
      },
    },
    environment: "node",
    include: ["__tests__/**/*.test.ts"],
    setupFiles: ["./vitest.setup.ts"],
    testTimeout: 15_000,
  },
});
