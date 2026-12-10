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
        "func-style": ["error", "expression"],
        "no-comments/disallowComments": [
          "error",
          {
            allow: [...extraCommentExceptions, "@ts-check", "TODO"],
          },
        ],
        "no-console": ["error", { allow: ["warn", "error"] }],
        "no-restricted-syntax": ["error", ...restrictedSyntax],
        "prefer-arrow-callback": "error",
        "prefer-const": "error",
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
  files = ["__tests__/**/*.{js,jsx,ts,tsx}"],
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
  { files = ["**/*.{ts,tsx,mts,cts}"] } = {},
) => {
  return {
    files,
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        projectService: true,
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
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/no-unnecessary-type-assertion": "error",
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

export const noInlineConfig = {
  linterOptions: {
    noInlineConfig: true,
  },
};

export const perfectionistConfig = perfectionist.configs["recommended-natural"];

export const prettierConfig = eslintConfigPrettier;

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
];

export const turboConfig = turbo.configs["flat/recommended"];
