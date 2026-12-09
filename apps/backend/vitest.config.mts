import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    allowOnly: false,
    projects: [
      {
        extends: true,
        test: {
          environment: "edge-runtime",
          include: ["convex/**/*.test.{ts,js}"],
          name: "convex",
          server: {
            deps: {
              inline: ["@convex-dev/aggregate", "convex-test"],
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
