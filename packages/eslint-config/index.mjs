import js from "@eslint/js";
import eslintConfigPrettier from "eslint-config-prettier";
import noComments from "eslint-plugin-no-comments";
import perfectionist from "eslint-plugin-perfectionist";
import testingLibrary from "eslint-plugin-testing-library";
import turbo from "eslint-plugin-turbo";
import tseslint from "typescript-eslint";

export const asyncOverlayRoleQuerySyntax = [
  {
    message:
      "Base UI popups and portals (Select, Menu, Dialog, AlertDialog, Sheet, Tooltip) may open asynchronously via requestAnimationFrame. Use `await ...findByRole(...)` / `await ...findAllByRole(...)` instead of synchronous `getByRole` / `getAllByRole` for overlay roles.",
    selector:
      'CallExpression[callee.type="MemberExpression"][callee.property.name=/^get(?:All)?ByRole$/][arguments.0.type="Literal"][arguments.0.value=/^(?:alertdialog|dialog|listbox|menu|menuitem|menuitemcheckbox|menuitemradio|option|tooltip)$/]',
  },
  {
    message:
      "Base UI popups and portals (Select, Menu, Dialog, AlertDialog, Sheet, Tooltip) may open asynchronously via requestAnimationFrame. Use `await ...findByRole(...)` / `await ...findAllByRole(...)` instead of synchronous `getByRole` / `getAllByRole` for overlay roles.",
    selector:
      'CallExpression[callee.type="Identifier"][callee.name=/^get(?:All)?ByRole$/][arguments.0.type="Literal"][arguments.0.value=/^(?:alertdialog|dialog|listbox|menu|menuitem|menuitemcheckbox|menuitemradio|option|tooltip)$/]',
  },
];

export const createBaseConfig = ({
  extraCommentExceptions = [],
  includeJsRecommended = true,
  includeTsRecommended = true,
  restrictedSyntax = [doubleTypeAssertionSyntax],
} = {}) => {
  return [
    noInlineConfig,
    ...(includeJsRecommended ? [js.configs.recommended] : []),
    ...(includeTsRecommended ? tseslint.configs.recommended : []),
    perfectionistConfig,
    {
      plugins: {
        "no-comments": noComments,
      },
      rules: {
        "@typescript-eslint/ban-ts-comment": [
          "error",
          {
            "ts-check": false,
            "ts-expect-error": true,
            "ts-ignore": true,
            "ts-nocheck": true,
          },
        ],
        "@typescript-eslint/consistent-type-definitions": ["error", "type"],
        "@typescript-eslint/no-explicit-any": "error",
        "@typescript-eslint/no-non-null-assertion": "error",
        eqeqeq: ["error", "always"],
        "func-style": ["error", "expression"],
        "no-comments/disallowComments": [
          "error",
          {
            allow: [
              ...extraCommentExceptions,
              "@ts-check",
              "INVARIANT:",
              "SAFETY:",
              "TODO",
              "WHY:",
              "\\*\\r?\\n",
            ],
          },
        ],
        "no-console": ["error", { allow: ["warn", "error"] }],
        "no-eval": "error",
        "no-new-func": "error",
        "no-restricted-syntax": ["error", ...restrictedSyntax],
        "prefer-arrow-callback": "error",
        "prefer-const": "error",
      },
    },
  ];
};

export const createRestrictedPublicEnvSyntax = (message) => [
  {
    message,
    selector:
      'MemberExpression[computed=false][object.type="MemberExpression"][object.object.name="process"][object.property.name="env"][property.name=/^NEXT_PUBLIC_/]',
  },
  {
    message,
    selector:
      'MemberExpression[computed=true][object.type="MemberExpression"][object.object.name="process"][object.property.name="env"][property.type="Literal"][property.value=/^NEXT_PUBLIC_/]',
  },
  {
    message,
    selector:
      'VariableDeclarator[init.type="MemberExpression"][init.object.name="process"][init.property.name="env"] > ObjectPattern > Property[key.name=/^NEXT_PUBLIC_/]',
  },
  {
    message,
    selector:
      'VariableDeclarator[init.type="MemberExpression"][init.object.name="process"][init.property.name="env"] > ObjectPattern > Property[key.type="Literal"][key.value=/^NEXT_PUBLIC_/]',
  },
];

export const createShadcnUiOverrideConfig = ({
  restrictedImportPaths = [],
  restrictedImportPatterns = [],
  restrictedSyntax = [],
} = {}) => {
  const perfectionistRulesOff = Object.fromEntries(
    Object.keys(perfectionistConfig.rules ?? {}).map((ruleName) => [
      ruleName,
      "off",
    ]),
  );

  return [
    {
      files: ["components/ui/**/*.{ts,tsx}"],
      rules: {
        ...perfectionistRulesOff,
        "@typescript-eslint/consistent-type-imports": "off",
        "@typescript-eslint/no-unsafe-type-assertion": "off",
        "better-tailwindcss/enforce-canonical-classes": "off",
        "better-tailwindcss/enforce-consistent-class-order": "off",
        "better-tailwindcss/enforce-consistent-important-position": "off",
        "better-tailwindcss/enforce-consistent-line-wrapping": "off",
        "better-tailwindcss/enforce-consistent-variable-syntax": "off",
        "better-tailwindcss/enforce-shorthand-classes": "off",
        "better-tailwindcss/no-conflicting-classes": "off",
        "better-tailwindcss/no-deprecated-classes": "off",
        "better-tailwindcss/no-duplicate-classes": "off",
        "better-tailwindcss/no-restricted-classes": "off",
        "better-tailwindcss/no-unknown-classes": "off",
        "better-tailwindcss/no-unnecessary-whitespace": "off",
        "func-style": "off",
        "import/prefer-default-export": "off",
        "no-comments/disallowComments": "off",
        "no-restricted-imports": [
          "error",
          {
            ...(restrictedImportPaths.length > 0
              ? { paths: restrictedImportPaths }
              : {}),
            patterns: restrictedImportPatterns,
          },
        ],
        "no-restricted-syntax": ["error", ...restrictedSyntax],
        "react/function-component-definition": "off",
      },
    },
    {
      files: ["components/ui/input-group.tsx"],
      rules: {
        "jsx-a11y/click-events-have-key-events": "off",
        "jsx-a11y/no-noninteractive-element-interactions": "off",
      },
    },
    {
      files: ["components/ui/label.tsx"],
      rules: {
        "jsx-a11y/label-has-associated-control": "off",
      },
    },
    {
      files: ["components/ui/table.tsx"],
      rules: {
        "jsx-a11y/no-noninteractive-tabindex": "off",
      },
    },
  ];
};

export const createTestGuardConfig = ({
  files,
  restrictedSyntax = [doubleTypeAssertionSyntax],
  rules = {},
}) => {
  return {
    files,
    rules: {
      "@typescript-eslint/no-unsafe-type-assertion": "off",
      ...rules,
      "no-restricted-syntax": [
        "error",
        ...restrictedSyntax,
        ...skippedOrFocusedTestSyntax,
      ],
    },
  };
};

export const createTestingLibraryReactConfig = ({
  files = ["__tests__/**/*.{js,jsx,ts,tsx}", "test-utils/**/*.{js,jsx,ts,tsx}"],
  rules = {},
} = {}) => {
  const reactConfig = testingLibrary.configs["flat/react"];

  return {
    ...reactConfig,
    files,
    rules: {
      ...reactConfig.rules,
      "testing-library/no-debugging-utils": "error",
      "testing-library/prefer-user-event": "error",
      "testing-library/prefer-user-event-setup": "error",
      ...rules,
    },
  };
};

export const createTypeAwareConfig = (
  tsconfigRootDir,
  { files = ["**/*.{ts,tsx,mts,cts}"], project } = {},
) => {
  return {
    files,
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        ...(project !== undefined ? { project } : { projectService: true }),
        tsconfigRootDir,
      },
    },
    rules: {
      "@typescript-eslint/await-thenable": "error",
      "@typescript-eslint/consistent-type-imports": [
        "error",
        {
          disallowTypeAnnotations: true,
          fixStyle: "separate-type-imports",
          prefer: "type-imports",
        },
      ],
      "@typescript-eslint/no-base-to-string": "error",
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-implied-eval": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/no-unnecessary-condition": "error",
      "@typescript-eslint/no-unnecessary-type-assertion": "error",
      "@typescript-eslint/no-unsafe-argument": "error",
      "@typescript-eslint/no-unsafe-assignment": "error",
      "@typescript-eslint/no-unsafe-call": "error",
      "@typescript-eslint/no-unsafe-member-access": "error",
      "@typescript-eslint/no-unsafe-return": "error",
      "@typescript-eslint/no-unsafe-type-assertion": "error",
      "@typescript-eslint/only-throw-error": "error",
      "@typescript-eslint/prefer-promise-reject-errors": "error",
      "@typescript-eslint/return-await": [
        "error",
        "error-handling-correctness-only",
      ],
      "@typescript-eslint/switch-exhaustiveness-check": "error",
    },
  };
};

export const doubleTypeAssertionSyntax = {
  message:
    "Avoid double type assertions (`as unknown as ...`). Narrow types properly or fix the underlying type contract instead.",
  selector:
    "TSAsExpression > TSAsExpression, TSTypeAssertion > TSTypeAssertion, TSAsExpression > TSTypeAssertion, TSTypeAssertion > TSAsExpression",
};

export const extractJsxA11yRecommendedRules = (nextVitalsConfigs) => {
  const jsxA11yPlugin = nextVitalsConfigs.find(
    (config) => config.plugins?.["jsx-a11y"],
  )?.plugins?.["jsx-a11y"];

  const rules =
    jsxA11yPlugin &&
    "flatConfigs" in jsxA11yPlugin &&
    jsxA11yPlugin.flatConfigs?.recommended?.rules
      ? jsxA11yPlugin.flatConfigs.recommended.rules
      : null;

  if (!rules || Object.keys(rules).length === 0) {
    throw new Error(
      "Failed to extract jsx-a11y recommended rules from eslint-config-next. Update ESLint config instead of silently disabling a11y checks.",
    );
  }

  return rules;
};

export const jsRecommendedConfig = js.configs.recommended;

export const noInlineConfig = {
  linterOptions: {
    noInlineConfig: true,
  },
};

export const perfectionistConfig = perfectionist.configs["recommended-natural"];

export const prettierConfig = eslintConfigPrettier;

export const promoteWarningsToErrors = (configs) => {
  return configs.map((config) => {
    if (!config.rules) {
      return config;
    }

    const upgradedRules = Object.fromEntries(
      Object.entries(config.rules).map(([ruleName, setting]) => {
        if (setting === "warn" || setting === 1) {
          return [ruleName, "error"];
        }

        if (
          Array.isArray(setting) &&
          (setting[0] === "warn" || setting[0] === 1)
        ) {
          return [ruleName, ["error", ...setting.slice(1)]];
        }

        return [ruleName, setting];
      }),
    );

    return {
      ...config,
      rules: upgradedRules,
    };
  });
};

export const rawColorClassesPattern =
  "^(?:[a-z0-9-]+:)*(?:bg|text|border|ring|outline|fill|stroke|from|via|to|decoration|accent|caret|divide|placeholder)-(?:(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(?:50|100|200|300|400|500|600|700|800|900|950)|white|black)(?:/\\d+)?$";

export const skippedOrFocusedTestSyntax = [
  {
    message:
      "Do not skip, mute, or focus tests. Fix the test or underlying code instead.",
    selector:
      'CallExpression[callee.type="Identifier"][callee.name=/^(?:f|x)(?:describe|it|test)$/]',
  },
  {
    message:
      "Do not skip, mute, or focus tests. Fix the test or underlying code instead.",
    selector:
      'CallExpression[callee.type="MemberExpression"][callee.object.name=/^(?:context|describe|it|suite|test)$/][callee.property.name=/^(?:fail|fixme|only|runIf|skip|skipIf|todo)$/]',
  },
  {
    message:
      "Do not skip, mute, or focus tests. Fix the test or underlying code instead.",
    selector:
      'CallExpression[callee.type="MemberExpression"][callee.object.name=/^(?:context|describe|it|suite|test)$/][callee.computed=true][callee.property.value=/^(?:fail|fixme|only|runIf|skip|skipIf|todo)$/]',
  },
  {
    message:
      "Do not skip, mute, or focus tests. Fix the test or underlying code instead.",
    selector:
      'CallExpression[callee.type="MemberExpression"][callee.object.type="MemberExpression"][callee.object.object.name=/^(?:context|describe|it|suite|test)$/][callee.property.name=/^(?:fail|fixme|only|runIf|skip|skipIf|todo)$/]',
  },
  {
    message:
      "Do not skip, mute, or focus tests. Fix the test or underlying code instead.",
    selector:
      'CallExpression[callee.type="MemberExpression"][callee.object.type="MemberExpression"][callee.object.object.name=/^(?:context|describe|it|suite|test)$/][callee.computed=true][callee.property.value=/^(?:fail|fixme|only|runIf|skip|skipIf|todo)$/]',
  },
  {
    message:
      "Do not skip, mute, or focus tests. Fix the test or underlying code instead.",
    selector:
      'CallExpression[callee.type="MemberExpression"][callee.object.type="MemberExpression"][callee.object.object.type="MemberExpression"][callee.object.object.object.name=/^(?:context|describe|it|suite|test)$/][callee.property.name=/^(?:fail|fixme|only|runIf|skip|skipIf|todo)$/]',
  },
  {
    message:
      "Do not skip, mute, or focus tests. Fix the test or underlying code instead.",
    selector:
      'CallExpression[callee.type="MemberExpression"][callee.object.type="MemberExpression"][callee.object.object.type="MemberExpression"][callee.object.object.object.name=/^(?:context|describe|it|suite|test)$/][callee.computed=true][callee.property.value=/^(?:fail|fixme|only|runIf|skip|skipIf|todo)$/]',
  },
];

export const turboConfig = turbo.configs["flat/recommended"];
