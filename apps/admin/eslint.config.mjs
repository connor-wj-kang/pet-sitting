import {
  asyncOverlayRoleQuerySyntax,
  createBaseConfig,
  createTestGuardConfig,
  createTestingLibraryReactConfig,
  createTypeAwareConfig,
  doubleTypeAssertionSyntax,
  prettierConfig,
  rawColorClassesPattern,
  turboConfig,
} from "@pet-sitting/eslint-config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import betterTailwindcss from "eslint-plugin-better-tailwindcss";
import { defineConfig, globalIgnores } from "eslint/config";
import path from "node:path";

const jsxA11yPlugin = nextVitals.find((config) => config.plugins?.["jsx-a11y"])
  ?.plugins?.["jsx-a11y"];

const jsxA11yRecommendedRules =
  jsxA11yPlugin &&
  "flatConfigs" in jsxA11yPlugin &&
  jsxA11yPlugin.flatConfigs?.recommended?.rules
    ? jsxA11yPlugin.flatConfigs.recommended.rules
    : {};

const baseRestrictedSyntax = [
  {
    message:
      "This project uses @base-ui/react (shadcn/ui base-nova), not Radix UI. Use the `render` prop instead of `asChild` (e.g. `render={<Button />}`).",
    selector: 'JSXAttribute[name.name="asChild"]',
  },
  {
    message:
      "Avoid inline `style` props. Compose shadcn/ui variants and Tailwind utility classes instead.",
    selector: 'JSXAttribute[name.name="style"]',
  },
  doubleTypeAssertionSyntax,
];

const restrictedPublicEnvSyntax = {
  message:
    "Read NEXT_PUBLIC_* environment variables through `@/lib/env` instead of accessing `process.env` directly.",
  selector:
    'MemberExpression[object.type="MemberExpression"][object.object.name="process"][object.property.name="env"][property.name=/^NEXT_PUBLIC_/]',
};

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

const baseRestrictedImportPatterns = [
  {
    group: ["@base-ui/react", "@base-ui/react/*"],
    message:
      "Import UI primitives from `@/components/ui/*` instead of importing `@base-ui/react` directly.",
  },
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

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  ...createBaseConfig({
    includeJsRecommended: false,
    includeTsRecommended: false,
    restrictedSyntax: [...baseRestrictedSyntax, restrictedPublicEnvSyntax],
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
  createTestingLibraryReactConfig({
    files: ["__tests__/**/*.{js,jsx,ts,tsx}"],
  }),
  createTestGuardConfig({
    files: ["__tests__/**"],
    restrictedSyntax: [...baseRestrictedSyntax, ...asyncOverlayRoleQuerySyntax],
  }),
  {
    files: ["**/*.{jsx,tsx}"],
    rules: {
      "import/prefer-default-export": ["error", { target: "single" }],
    },
  },
  prettierConfig,
  globalIgnores([
    ".next/**",
    ".turbo/**",
    "out/**",
    "build/**",
    "coverage/**",
    "next-env.d.ts",
    "components/ui/**",
  ]),
]);

export default eslintConfig;
