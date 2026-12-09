import convexPlugin from "@convex-dev/eslint-plugin";
import {
  createBaseConfig,
  createTestGuardConfig,
  createTypeAwareConfig,
  doubleTypeAssertionSyntax,
  prettierConfig,
} from "@pet-sitting/eslint-config";
import { defineConfig, globalIgnores } from "eslint/config";

const CONVEX_TEST_FILES = "convex/**/*.test.{ts,js}";

const missingReturnsValidatorSyntax = {
  message:
    "Define an explicit `returns` validator on every registered Convex function so `api-spec/api.ts` generates complete end-to-end types.",
  selector:
    'CallExpression[callee.type="Identifier"][callee.name=/^(?:query|mutation|action|internalQuery|internalMutation|internalAction|testingMutation)$/] > ObjectExpression:not(:has(Property[key.name="returns"]))',
};

const eslintConfig = defineConfig([
  ...createBaseConfig({
    extraCommentExceptions: ["/ <reference"],
  }),
  ...convexPlugin.configs.recommended,
  createTypeAwareConfig(import.meta.dirname),
  {
    files: ["convex/**/*.ts"],
    rules: {
      "@convex-dev/import-wrong-runtime": "error",
      "@convex-dev/no-collect-in-query": "error",
      "@convex-dev/no-filter-in-query": "error",
      "@convex-dev/no-time-or-random-in-queries": "error",
      "@convex-dev/no-top-of-hour-crons": "error",
    },
  },
  {
    files: ["convex/**/*.ts"],
    ignores: [CONVEX_TEST_FILES, "convex/test.setup.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        doubleTypeAssertionSyntax,
        missingReturnsValidatorSyntax,
      ],
    },
  },
  {
    files: ["convex/**/*.ts"],
    ignores: [
      "convex/functions.ts",
      "convex/testingFunctions.ts",
      "convex/test.setup.ts",
      CONVEX_TEST_FILES,
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["./_generated/server", "../**/_generated/server"],
              importNames: ["mutation"],
              message:
                "Import `mutation` from `./functions` (or `../functions`) so Triggers (e.g. @convex-dev/aggregate) stay in sync on database writes.",
            },
          ],
        },
      ],
    },
  },
  {
    files: [CONVEX_TEST_FILES],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              importNames: ["convexTest"],
              message:
                "Use `createTestConvex()` from `./test.setup` so mounted Convex components (e.g. @convex-dev/aggregate) are registered automatically.",
              name: "convex-test",
            },
          ],
        },
      ],
    },
  },
  createTestGuardConfig({
    files: [
      CONVEX_TEST_FILES,
      "scripts/**/*.test.ts",
      "tests/**/*.test.{ts,js}",
    ],
  }),
  prettierConfig,
  globalIgnores([
    "api-spec/**",
    "convex/_generated/**",
    ".convex/**",
    ".turbo/**",
    "coverage/**",
  ]),
]);

export default eslintConfig;
