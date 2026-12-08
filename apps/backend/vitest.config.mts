import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    allowOnly: false,
    environment: "edge-runtime",
    include: ["convex/**/*.test.{ts,js}"],
    server: {
      deps: {
        inline: ["@convex-dev/aggregate", "convex-test"],
      },
    },
  },
});
