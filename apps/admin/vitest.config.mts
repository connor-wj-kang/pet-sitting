import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    allowOnly: false,
    coverage: {
      exclude: [
        "app/layout.tsx",
        "components/ui/**",
        "lib/utils.ts",
        "**/*.d.ts",
        "**/*.test.{ts,tsx}",
      ],
      include: [
        "app/**/*.{ts,tsx}",
        "components/**/*.{ts,tsx}",
        "hooks/**/*.{ts,tsx}",
        "lib/**/*.{ts,tsx}",
        "proxy.ts",
        "stores/**/*.{ts,tsx}",
      ],
      provider: "v8",
      reporter: ["text", "html", "lcov", "json-summary"],
      thresholds: {
        branches: 58,
        functions: 68,
        "lib/**/*.ts": {
          branches: 65,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        lines: 72,
        statements: 72,
        "stores/**/*.ts": {
          branches: 90,
          functions: 90,
          lines: 90,
          statements: 90,
        },
      },
    },
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    testTimeout: 15_000,
  },
});
