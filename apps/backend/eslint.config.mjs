import convexPlugin from "@convex-dev/eslint-plugin";
import {
  createBaseConfig,
  createTestGuardConfig,
  createTypeAwareConfig,
  doubleTypeAssertionSyntax,
  prettierConfig,
} from "@pet-sitting/eslint-config";
import { defineConfig, globalIgnores } from "eslint/config";

const missingReturnsValidatorSyntax = {
  message:
    "Define an explicit `returns` validator on every registered Convex function so `api-spec/api.ts` generates complete end-to-end types.",
  selector:
    'CallExpression[callee.type="Identifier"][callee.name=/^(?:query|mutation|action|internalQuery|internalMutation|internalAction|testingMutation)$/] > ObjectExpression:not(:has(Property[key.name="returns"]))',
};

const forbiddenFunctionRegistrationSyntax = {
  message:
    "Do not register Convex functions inside domain model, schema, or sub-router modules. Keep them as plain TypeScript helpers and register endpoints in public.ts, admin.ts, ops.ts, or node.ts.",
  selector:
    'CallExpression[callee.type="Identifier"][callee.name=/^(?:query|mutation|action|internalQuery|internalMutation|internalAction|httpAction)$/]',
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
    ignores: ["convex/**/*.test.{ts,js}", "convex/test.setup.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        doubleTypeAssertionSyntax,
        missingReturnsValidatorSyntax,
      ],
    },
  },
  {
    files: [
      "convex/*/model.ts",
      "convex/*/model/**/*.ts",
      "convex/*/schema.ts",
      "convex/*/http.ts",
    ],
    ignores: ["convex/**/*.test.{ts,js}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        doubleTypeAssertionSyntax,
        missingReturnsValidatorSyntax,
        forbiddenFunctionRegistrationSyntax,
      ],
    },
  },
  {
    files: ["convex/**/*.ts"],
    ignores: [
      "convex/lib/functions.ts",
      "convex/testingFunctions.ts",
      "convex/test.setup.ts",
      "convex/**/*.test.{ts,js}",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "./_generated/server",
                "../_generated/server",
                "../**/_generated/server",
              ],
              importNames: ["internalMutation", "mutation"],
              message:
                "Import `mutation` and `internalMutation` from `./lib/functions` (or `../lib/functions`) so Triggers (e.g. @convex-dev/aggregate) stay in sync on database writes.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["convex/**/*.test.{ts,js}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              importNames: ["convexTest"],
              message:
                "Use `createTestConvex()` from `./test.setup` (or `../test.setup`) so mounted Convex components (e.g. @convex-dev/aggregate) are registered automatically.",
              name: "convex-test",
            },
          ],
        },
      ],
    },
  },
  createTestGuardConfig({
    files: [
      "convex/**/*.test.{ts,js}",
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
