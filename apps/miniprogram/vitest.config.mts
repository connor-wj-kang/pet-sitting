import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@miniprogram": path.resolve(import.meta.dirname, "miniprogram"),
      "@miniprogram-legacy": path.resolve(import.meta.dirname, "legacy-v1"),
    },
  },
  test: {
    allowOnly: false,
    coverage: {
      include: [
        "miniprogram/app.ts",
        "miniprogram/utils/**/*.ts",
        "legacy-v1/utils/**/*.ts",
      ],
      provider: "v8",
      reporter: ["text", "html", "lcov", "json-summary"],
      thresholds: {
        branches: 80,
        functions: 90,
        "legacy-v1/utils/format.ts": {
          branches: 85,
          functions: 95,
          lines: 90,
          statements: 90,
        },
        "legacy-v1/utils/moment-card.ts": {
          branches: 70,
          functions: 95,
          lines: 95,
          statements: 95,
        },
        lines: 85,
        "miniprogram/app.ts": {
          branches: 85,
          functions: 95,
          lines: 90,
          statements: 90,
        },
        "miniprogram/utils/api.ts": {
          branches: 85,
          functions: 95,
          lines: 90,
          statements: 90,
        },
        "miniprogram/utils/wx-compat.ts": {
          branches: 90,
          functions: 100,
          lines: 95,
          statements: 95,
        },
        statements: 85,
      },
    },
    environment: "node",
    include: ["__tests__/**/*.test.ts"],
    setupFiles: ["./vitest.setup.ts"],
    testTimeout: 15_000,
  },
});
