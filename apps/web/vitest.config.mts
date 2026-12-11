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
        "app/robots.ts",
        "app/sitemap.ts",
        "components/ui/**",
        "lib/utils.ts",
        "**/*.d.ts",
        "**/*.test.{ts,tsx}",
      ],
      include: [
        "app/**/*.{ts,tsx}",
        "components/**/*.{ts,tsx}",
        "lib/**/*.{ts,tsx}",
      ],
      provider: "v8",
      reporter: ["text", "html", "lcov", "json-summary"],
      thresholds: {
        branches: 65,
        functions: 75,
        lines: 80,
        statements: 80,
      },
    },
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    testTimeout: 15_000,
  },
});
