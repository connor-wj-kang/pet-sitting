import {
  createBaseConfig,
  createTestGuardConfig,
  createTypeAwareConfig,
  doubleTypeAssertionSyntax,
  prettierConfig,
} from "@pet-sitting/eslint-config";
import { defineConfig, globalIgnores } from "eslint/config";

const restrictedImportPatterns = [
  {
    group: [
      "convex/_generated/*",
      "@/convex/*",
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

const restrictedPublicEnvSyntax = {
  message:
    "Do not read process.env.NEXT_PUBLIC_* inside E2E tests. Configure runtime URLs and flags in Playwright configs instead.",
  selector:
    'MemberExpression[object.type="MemberExpression"][object.object.name="process"][object.property.name="env"][property.name=/^NEXT_PUBLIC_/]',
};

const eslintConfig = defineConfig([
  ...createBaseConfig(),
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
  {
    files: ["scripts/**/*.mjs"],
    languageOptions: {
      globals: {
        console: "readonly",
        process: "readonly",
        URL: "readonly",
      },
    },
  },
  createTestGuardConfig({
    files: ["__tests__/**/*.test.ts"],
    rules: {
      "no-empty-pattern": "off",
    },
  }),
  createTestGuardConfig({
    files: ["tests/**/*.ts"],
    restrictedSyntax: [doubleTypeAssertionSyntax, restrictedPublicEnvSyntax],
    rules: {
      "no-empty-pattern": "off",
    },
  }),
  {
    files: ["tests/**/*.spec.ts"],
    rules: {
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
