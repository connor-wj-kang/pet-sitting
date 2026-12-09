import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    allowOnly: false,
    coverage: {
      exclude: [
        "convex/_generated/**",
        "convex/convex.config.ts",
        "convex/test.setup.ts",
        "**/*.test.{ts,js}",
      ],
      include: ["convex/**/*.ts", "scripts/lib/**/*.ts"],
      provider: "v8",
      reporter: ["text", "html", "lcov", "json-summary"],
      thresholds: {
        branches: 60,
        "convex/**/*.ts": {
          branches: 85,
          functions: 95,
          lines: 90,
          statements: 90,
        },
        "convex/*/model.ts": {
          branches: 90,
          functions: 95,
          lines: 95,
          statements: 95,
        },
        "convex/lib/**/*.ts": {
          branches: 90,
          functions: 95,
          lines: 95,
          statements: 95,
        },
        functions: 80,
        lines: 75,
        statements: 75,
      },
    },
    projects: [
      {
        extends: true,
        test: {
          environment: "edge-runtime",
          include: ["convex/**/*.test.{ts,js}"],
          name: "convex",
          server: {
            deps: {
              inline: [
                "@convex-dev/aggregate",
                "@convex-dev/rate-limiter",
                "convex-test",
              ],
            },
          },
        },
      },
      {
        extends: true,
        test: {
          environment: "node",
          include: ["scripts/**/*.test.ts"],
          name: "scripts",
        },
      },
    ],
  },
});
