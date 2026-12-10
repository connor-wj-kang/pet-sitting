import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@miniprogram": path.resolve(import.meta.dirname, "miniprogram"),
    },
  },
  test: {
    allowOnly: false,
    coverage: {
      include: ["miniprogram/utils/**/*.js"],
      provider: "v8",
      reporter: ["text", "html", "lcov", "json-summary"],
      thresholds: {
        branches: 80,
        functions: 90,
        lines: 85,
        "miniprogram/utils/api.js": {
          branches: 85,
          functions: 95,
          lines: 90,
          statements: 90,
        },
        "miniprogram/utils/format.js": {
          branches: 85,
          functions: 95,
          lines: 90,
          statements: 90,
        },
        statements: 85,
      },
    },
    environment: "node",
    include: ["__tests__/**/*.test.ts"],
    setupFiles: ["./vitest.setup.ts"],
  },
});
