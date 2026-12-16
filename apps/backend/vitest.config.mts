import type { Plugin } from "vite";

import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "vitest/config";

const WASM_PREFIX = "\0convex-wasm:";

const wasmModulePlugin = (): Plugin => ({
  enforce: "pre",
  load: (id) => {
    if (!id.startsWith(WASM_PREFIX)) {
      return null;
    }

    const filePath = id.slice(WASM_PREFIX.length);
    const base64 = fs.readFileSync(filePath).toString("base64");

    return [
      `const binary = atob(${JSON.stringify(base64)});`,
      "const bytes = new Uint8Array(binary.length);",
      "for (let index = 0; index < binary.length; index += 1) {",
      "  bytes[index] = binary.charCodeAt(index);",
      "}",
      "export default new WebAssembly.Module(bytes);",
    ].join("\n");
  },
  name: "convex-wasm-module",
  resolveId: (source, importer) => {
    if (!source.endsWith(".wasm")) {
      return null;
    }

    const cleanImporter = importer?.split("?")[0];
    const resolved = cleanImporter
      ? path.resolve(path.dirname(cleanImporter), source)
      : path.resolve(source);

    if (!fs.existsSync(resolved)) {
      return null;
    }

    return `${WASM_PREFIX}${resolved}`;
  },
});

export default defineConfig({
  plugins: [wasmModulePlugin()],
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
        "convex/*/model/**/*.ts": {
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
          env: {
            CONVEX_CLOUD_URL: "http://127.0.0.1:3210",
          },
          environment: "edge-runtime",
          exclude: ["convex/**/*.node.test.{ts,js}"],
          include: ["convex/**/*.test.{ts,js}"],
          name: "convex",
          server: {
            deps: {
              inline: [
                "@convex-dev/aggregate",
                "@convex-dev/auth",
                "@convex-dev/batch-worker",
                "@convex-dev/rate-limiter",
                "@convex-dev/sharded-counter",
                "@convex-dev/workflow",
                "@convex-dev/workpool",
                "convex-test",
                "password-hash-wasm",
              ],
            },
          },
          setupFiles: ["./vitest.setup.ts"],
        },
      },
      {
        extends: true,
        test: {
          environment: "node",
          include: ["convex/**/*.node.test.{ts,js}"],
          name: "convex-node",
          setupFiles: ["./vitest.setup.ts"],
        },
      },
      {
        extends: true,
        test: {
          environment: "node",
          include: ["scripts/**/*.test.ts"],
          name: "scripts",
          setupFiles: ["./vitest.setup.ts"],
        },
      },
    ],
    testTimeout: 15_000,
  },
});
