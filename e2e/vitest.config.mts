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
    environment: "node",
    include: ["__tests__/**/*.test.ts"],
  },
});
