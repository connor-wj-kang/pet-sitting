import {
  createBaseConfig,
  createRestrictedPublicEnvSyntax,
  createTestGuardConfig,
  createTypeAwareConfig,
  doubleTypeAssertionSyntax,
  prettierConfig,
  promoteWarningsToErrors,
  turboConfig,
} from "@pet-sitting/eslint-config";
import playwright from "eslint-plugin-playwright";
import { defineConfig, globalIgnores } from "eslint/config";

const restrictedImportPatterns = [
  {
    group: [
      "convex/_generated/*",
      "@/convex/*",
      "@/api-spec/*",
      "@pet-sitting/backend/convex/*",
    ],
    message:
      "Import the Convex API contract from `@pet-sitting/backend/api-spec` instead of internal generated files.",
  },
  {
    message:
      "Do not import internal app modules into E2E specs. Import the shared Convex API contract from `@pet-sitting/backend/api-spec` instead.",
    regex: "^(?:\\.\\./)+apps(?:/|$)",
  },
];

const restrictedPublicEnvSyntax = createRestrictedPublicEnvSyntax(
  "Do not read process.env.NEXT_PUBLIC_* inside E2E tests. Configure runtime URLs and flags in Playwright configs instead.",
);

const playwrightSpecConfigs = promoteWarningsToErrors([
  {
    ...playwright.configs["flat/recommended"],
    files: ["tests/**/*.spec.ts"],
  },
]);

const eslintConfig = defineConfig([
  ...createBaseConfig(),
  {
    ...turboConfig,
    files: ["vitest*.{ts,mts}"],
  },
  {
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: restrictedImportPatterns,
        },
      ],
    },
  },
  createTypeAwareConfig(import.meta.dirname),
  createTestGuardConfig({
    files: ["__tests__/**/*.test.ts"],
  }),
  createTestGuardConfig({
    files: ["tests/**/*.ts"],
    restrictedSyntax: [doubleTypeAssertionSyntax, ...restrictedPublicEnvSyntax],
  }),
  ...playwrightSpecConfigs,
  {
    files: ["tests/**/fixtures.ts"],
    rules: {
      "no-empty-pattern": "off",
    },
  },
  {
    files: ["tests/**/*.spec.ts"],
    rules: {
      "no-empty-pattern": "error",
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              message:
                "Import `{ expect, test }` (and `instant` for web/admin suites) from `./fixtures` instead of `@playwright/test` so every E2E test inherits automatic error assertions, accessibility helpers, and suite-specific guards.",
              name: "@playwright/test",
            },
          ],
          patterns: restrictedImportPatterns,
        },
      ],
      "playwright/expect-expect": [
        "error",
        {
          assertFunctionNames: ["assertAccessible", "assertPageAccessible"],
        },
      ],
    },
  },
  prettierConfig,
  globalIgnores([
    ".turbo/**",
    "coverage/**",
    "playwright-report/**",
    "test-results/**",
  ]),
]);

export default eslintConfig;
