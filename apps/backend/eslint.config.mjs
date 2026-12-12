import convexPlugin from "@convex-dev/eslint-plugin";
import {
  createBaseConfig,
  createTestGuardConfig,
  createTypeAwareConfig,
  doubleTypeAssertionSyntax,
  prettierConfig,
  turboConfig,
} from "@pet-sitting/eslint-config";
import { defineConfig, globalIgnores } from "eslint/config";

const forbiddenConvexV8Globals = [
  {
    message:
      'Node.js `Buffer` is unavailable in the default Convex V8 runtime. Use Web APIs (`Uint8Array` / `TextEncoder`) or move to a `"use node"` `node.ts` action.',
    name: "Buffer",
  },
  {
    message:
      "Node.js `global` is unavailable in the default Convex V8 runtime. Use `globalThis` instead.",
    name: "global",
  },
  {
    message:
      "Node.js `setImmediate` is unavailable in the default Convex V8 runtime.",
    name: "setImmediate",
  },
  {
    message:
      "Node.js `clearImmediate` is unavailable in the default Convex V8 runtime.",
    name: "clearImmediate",
  },
  {
    message:
      "Node.js `__dirname` is unavailable in the default Convex V8 runtime.",
    name: "__dirname",
  },
  {
    message:
      "Node.js `__filename` is unavailable in the default Convex V8 runtime.",
    name: "__filename",
  },
];

const forbiddenServerNamespaceImportSyntax = {
  message:
    "Do not namespace-import `_generated/server` (`import * as ...`). Import named helpers explicitly, and import `mutation`/`internalMutation` from `./lib/functions` (or `../lib/functions`).",
  selector:
    "ImportDeclaration[source.value=/_generated\\/server$/] > ImportNamespaceSpecifier",
};

const forbiddenWallClockInModelSyntax = [
  {
    message:
      "Do not read wall-clock time (`Date.now()`) inside domain model modules. Pass `now: number` explicitly from the entrypoint.",
    selector:
      'CallExpression[callee.type="MemberExpression"][callee.object.name="Date"][callee.property.name="now"]',
  },
  {
    message:
      "Do not read wall-clock time (`new Date()`) inside domain model modules. Pass `now: number` explicitly from the entrypoint.",
    selector:
      'NewExpression[callee.type="Identifier"][callee.name="Date"][arguments.length=0]',
  },
];

const forbiddenNonDeterminismInCustomQuerySyntax = [
  {
    message:
      "Do not call `Date.now()` inside `adminQuery` or `superAdminQuery`. Pass an explicit timestamp arg from the caller so Convex query caching remains deterministic.",
    selector:
      'CallExpression[callee.type="Identifier"][callee.name=/^(?:adminQuery|superAdminQuery)$/] CallExpression[callee.type="MemberExpression"][callee.object.name="Date"][callee.property.name="now"]',
  },
  {
    message:
      "Do not call zero-arg `new Date()` inside `adminQuery` or `superAdminQuery`. Pass an explicit timestamp arg from the caller so Convex query caching remains deterministic.",
    selector:
      'CallExpression[callee.type="Identifier"][callee.name=/^(?:adminQuery|superAdminQuery)$/] NewExpression[callee.type="Identifier"][callee.name="Date"][arguments.length=0]',
  },
  {
    message:
      "Do not call `Math.random()` inside `adminQuery` or `superAdminQuery`. Queries must remain deterministic.",
    selector:
      'CallExpression[callee.type="Identifier"][callee.name=/^(?:adminQuery|superAdminQuery)$/] CallExpression[callee.type="MemberExpression"][callee.object.name="Math"][callee.property.name="random"]',
  },
];

const optionalNowArgSyntax = {
  message:
    "Do not declare optional `now` args that silently fall back to `Date.now()`. Either require `now: v.number()` or omit `now` and rely on the ambient clock.",
  selector:
    'CallExpression[callee.type="Identifier"][callee.name=/^(?:query|mutation|action|internalQuery|internalMutation|internalAction|adminQuery|adminMutation|superAdminQuery|superAdminMutation|testingMutation|testingTriggerMutation)$/] > ObjectExpression > Property[key.name="args"] > ObjectExpression > Property[key.name="now"] > CallExpression[callee.type="MemberExpression"][callee.object.name="v"][callee.property.name="optional"]',
};

const missingArgsValidatorSyntax = {
  message:
    "Define an explicit `args` validator object on every custom Convex function.",
  selector:
    'CallExpression[callee.type="Identifier"][callee.name=/^(?:adminQuery|adminMutation|superAdminQuery|superAdminMutation|testingMutation|testingTriggerMutation)$/] > ObjectExpression:not(:has(Property[key.name="args"]))',
};

const nonObjectCustomFunctionSyntax = {
  message:
    "Use the object form `{ args, returns, handler }` for custom Convex functions.",
  selector:
    'CallExpression[callee.type="Identifier"][callee.name=/^(?:adminQuery|adminMutation|superAdminQuery|superAdminMutation|testingMutation|testingTriggerMutation)$/]:not(:has(> ObjectExpression))',
};

const missingReturnsValidatorSyntax = {
  message:
    "Define an explicit `returns` validator on every registered Convex function so `api-spec/api.ts` generates complete end-to-end types.",
  selector:
    'CallExpression[callee.type="Identifier"][callee.name=/^(?:query|mutation|action|internalQuery|internalMutation|internalAction|adminQuery|adminMutation|superAdminQuery|superAdminMutation|testingMutation|testingTriggerMutation)$/] > ObjectExpression:not(:has(Property[key.name="returns"]))',
};

const forbiddenFunctionRegistrationSyntax = {
  message:
    "Do not register Convex functions inside domain model, schema, lib, or HTTP router modules. Keep them as plain TypeScript helpers and register endpoints in public.ts, admin.ts, ops.ts, or node.ts.",
  selector:
    'CallExpression[callee.type="Identifier"][callee.name=/^(?:query|mutation|action|internalQuery|internalMutation|internalAction|adminQuery|adminMutation|superAdminQuery|superAdminMutation|httpAction)$/]',
};

const eslintConfig = defineConfig([
  ...createBaseConfig({
    extraCommentExceptions: ["/ <reference"],
  }),
  ...convexPlugin.configs.recommended,
  createTypeAwareConfig(import.meta.dirname),
  {
    ...turboConfig,
    files: ["vitest*.{ts,mts}"],
  },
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
    files: ["convex/*/admin.ts"],
    rules: {
      "@convex-dev/require-access-control": [
        "error",
        {
          pattern: "^require(?:Admin|SuperAdmin)$",
        },
      ],
    },
  },
  {
    files: ["convex/adminAuth/admin.ts"],
    rules: {
      "@convex-dev/require-access-control": [
        "error",
        {
          pattern: "^(?:require(?:Admin|SuperAdmin)|getOptionalAdmin)$",
        },
      ],
    },
  },
  {
    files: ["convex/**/*.ts"],
    ignores: [
      "convex/*/node.ts",
      "convex/*/node/**/*.ts",
      "convex/**/*.node.test.{ts,js}",
      "convex/**/*.test.{ts,js}",
      "convex/test.setup.ts",
    ],
    rules: {
      "no-restricted-globals": ["error", ...forbiddenConvexV8Globals],
    },
  },
  {
    files: ["convex/**/*.ts"],
    ignores: ["convex/**/*.test.{ts,js}", "convex/test.setup.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        doubleTypeAssertionSyntax,
        forbiddenServerNamespaceImportSyntax,
        ...forbiddenNonDeterminismInCustomQuerySyntax,
        missingArgsValidatorSyntax,
        missingReturnsValidatorSyntax,
        nonObjectCustomFunctionSyntax,
        optionalNowArgSyntax,
      ],
    },
  },
  {
    files: ["convex/*/model.ts", "convex/*/model/**/*.ts"],
    ignores: ["convex/**/*.test.{ts,js}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        doubleTypeAssertionSyntax,
        forbiddenServerNamespaceImportSyntax,
        ...forbiddenNonDeterminismInCustomQuerySyntax,
        missingArgsValidatorSyntax,
        missingReturnsValidatorSyntax,
        nonObjectCustomFunctionSyntax,
        optionalNowArgSyntax,
        forbiddenFunctionRegistrationSyntax,
        ...forbiddenWallClockInModelSyntax,
      ],
    },
  },
  {
    files: [
      "convex/*/schema.ts",
      "convex/*/http.ts",
      "convex/lib/**/*.ts",
      "convex/schema.ts",
      "convex/http.ts",
    ],
    ignores: ["convex/**/*.test.{ts,js}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        doubleTypeAssertionSyntax,
        forbiddenServerNamespaceImportSyntax,
        ...forbiddenNonDeterminismInCustomQuerySyntax,
        missingArgsValidatorSyntax,
        missingReturnsValidatorSyntax,
        nonObjectCustomFunctionSyntax,
        optionalNowArgSyntax,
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
    "api-spec/api.ts",
    "convex/_generated/**",
    ".convex/**",
    ".turbo/**",
    "coverage/**",
  ]),
]);

export default eslintConfig;
