import {
  asyncOverlayRoleQuerySyntax,
  createBaseConfig,
  createRestrictedPublicEnvSyntax,
  createShadcnUiOverrideConfig,
  createTestGuardConfig,
  createTestingLibraryReactConfig,
  createTypeAwareConfig,
  doubleTypeAssertionSyntax,
  extractJsxA11yRecommendedRules,
  jsRecommendedConfig,
  prettierConfig,
  promoteWarningsToErrors,
  rawColorClassesPattern,
  turboConfig,
} from "@pet-sitting/eslint-config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import betterTailwindcss from "eslint-plugin-better-tailwindcss";
import { defineConfig, globalIgnores } from "eslint/config";
import path from "node:path";

const jsxA11yRecommendedRules = extractJsxA11yRecommendedRules(nextVitals);

const sharedRestrictedSyntax = [
  {
    message:
      "This project uses @base-ui/react (shadcn/ui base-nova), not Radix UI. Use the `render` prop instead of `asChild` (e.g. `render={<Button />}`).",
    selector: 'JSXAttribute[name.name="asChild"]',
  },
  doubleTypeAssertionSyntax,
];

const baseRestrictedSyntax = [
  ...sharedRestrictedSyntax,
  {
    message:
      "Avoid inline `style` props. Compose shadcn/ui variants and Tailwind utility classes instead.",
    selector: 'JSXAttribute[name.name="style"]',
  },
];

const restrictedPublicEnvSyntax = createRestrictedPublicEnvSyntax(
  "Read NEXT_PUBLIC_* environment variables through `@/lib/env` instead of accessing `process.env` directly.",
);

const baseRestrictedImportPaths = [
  {
    importNames: ["create"],
    message:
      "Do not create module-level singleton Zustand stores in Next.js App Router. Use `createStore` from `zustand/vanilla` with a per-request Context Provider (see `stores/app-store.ts` and `components/store-provider.tsx`).",
    name: "zustand",
  },
];

const backendImportMessage =
  "Backend Convex code lives in `@pet-sitting/backend`. Import `api` from `@pet-sitting/backend/api-spec`.";

const sharedRestrictedImportPatterns = [
  {
    group: ["@radix-ui/*"],
    message:
      "This project uses shadcn/ui base-nova built on @base-ui/react, not @radix-ui.",
  },
  {
    group: [
      "convex/_generated/*",
      "@/convex/*",
      "@/api-spec/*",
      "@pet-sitting/backend/convex/*",
      "@pet-sitting/backend/convex/**",
    ],
    message: backendImportMessage,
  },
  {
    message: backendImportMessage,
    regex: "^(?:\\.\\./)+(?:apps/)?backend(?:/|$)",
  },
];

const baseRestrictedImportPatterns = [
  {
    group: ["@base-ui/react", "@base-ui/react/*"],
    message:
      "Import UI primitives from `@/components/ui/*` instead of importing `@base-ui/react` directly.",
  },
  ...sharedRestrictedImportPatterns,
];

const eslintConfig = defineConfig([
  jsRecommendedConfig,
  ...promoteWarningsToErrors(nextVitals),
  ...promoteWarningsToErrors(nextTs),
  ...createBaseConfig({
    includeJsRecommended: false,
    includeTsRecommended: false,
    restrictedSyntax: [...baseRestrictedSyntax, ...restrictedPublicEnvSyntax],
  }),
  turboConfig,
  betterTailwindcss.configs["recommended-error"],
  {
    rules: {
      ...jsxA11yRecommendedRules,
      "better-tailwindcss/no-restricted-classes": [
        "error",
        {
          restrict: [
            {
              message:
                "Use semantic design tokens (e.g. bg-background, text-foreground, text-muted-foreground, bg-primary, bg-destructive, border) instead of raw palette colors.",
              pattern: rawColorClassesPattern,
            },
            {
              message:
                "Avoid arbitrary Tailwind values ([...]). Use standard Tailwind scale classes or semantic tokens in app/globals.css.",
              pattern: "\\[.*\\]",
            },
          ],
        },
      ],
      "jsx-a11y/alt-text": [
        "error",
        {
          elements: ["img"],
          img: ["Image"],
        },
      ],
      "no-restricted-imports": [
        "error",
        {
          paths: baseRestrictedImportPaths,
          patterns: baseRestrictedImportPatterns,
        },
      ],
      "react/function-component-definition": [
        "error",
        {
          namedComponents: "arrow-function",
          unnamedComponents: "arrow-function",
        },
      ],
    },
    settings: {
      "better-tailwindcss": {
        entryPoint: path.resolve(import.meta.dirname, "app/globals.css"),
      },
    },
  },
  createTypeAwareConfig(import.meta.dirname),
  {
    files: ["lib/env.ts"],
    rules: {
      "no-restricted-syntax": ["error", ...baseRestrictedSyntax],
    },
  },
  {
    files: ["lib/convex-mock-fixtures.ts"],
    rules: {
      "@typescript-eslint/no-unsafe-type-assertion": "off",
    },
  },
  createTestingLibraryReactConfig({
    files: [
      "__tests__/**/*.{js,jsx,ts,tsx}",
      "test-utils/**/*.{js,jsx,ts,tsx}",
    ],
  }),
  createTestGuardConfig({
    files: ["__tests__/**", "test-utils/**"],
    restrictedSyntax: [
      ...baseRestrictedSyntax,
      ...restrictedPublicEnvSyntax,
      ...asyncOverlayRoleQuerySyntax,
    ],
  }),
  {
    files: ["**/*.{jsx,tsx}"],
    rules: {
      "import/prefer-default-export": ["error", { target: "single" }],
    },
  },
  ...createShadcnUiOverrideConfig({
    restrictedImportPaths: baseRestrictedImportPaths,
    restrictedImportPatterns: sharedRestrictedImportPatterns,
    restrictedSyntax: [...sharedRestrictedSyntax, ...restrictedPublicEnvSyntax],
  }),
  prettierConfig,
  globalIgnores([
    ".next/**",
    ".turbo/**",
    "out/**",
    "build/**",
    "coverage/**",
    "next-env.d.ts",
    ".uizze/**",
  ]),
]);

export default eslintConfig;
