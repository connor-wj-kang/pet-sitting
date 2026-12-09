import js from "@eslint/js";
import eslintConfigPrettier from "eslint-config-prettier";
import noComments from "eslint-plugin-no-comments";
import perfectionist from "eslint-plugin-perfectionist";
import sonarjs from "eslint-plugin-sonarjs";
import turbo from "eslint-plugin-turbo";
import tseslint from "typescript-eslint";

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
        sonarjs,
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
        complexity: ["error", 15],
        curly: ["error", "all"],
        eqeqeq: ["error", "always"],
        "func-style": ["error", "expression"],
        "max-depth": ["error", 3],
        "max-lines-per-function": [
          "error",
          {
            IIFEs: true,
            max: 90,
            skipBlankLines: true,
            skipComments: true,
          },
        ],
        "max-nested-callbacks": ["error", 3],
        "max-params": ["error", 4],
        "no-comments/disallowComments": [
          "error",
          {
            allow: [...extraCommentExceptions, "@ts-check", "TODO"],
          },
        ],
        "no-console": ["error", { allow: ["warn", "error"] }],
        "no-else-return": "error",
        "no-nested-ternary": "error",
        "no-param-reassign": "error",
        "no-restricted-syntax": ["error", ...restrictedSyntax],
        "no-unneeded-ternary": "error",
        "object-shorthand": "error",
        "prefer-arrow-callback": "error",
        "prefer-const": "error",
        "prefer-template": "error",
        "sonarjs/cognitive-complexity": ["error", 15],
        "sonarjs/no-collapsible-if": "error",
        "sonarjs/no-duplicate-string": ["error", { threshold: 4 }],
        "sonarjs/no-identical-functions": "error",
        "sonarjs/no-redundant-boolean": "error",
        "sonarjs/no-redundant-jump": "error",
        "sonarjs/prefer-immediate-return": "error",
      },
    },
    {
      files: ["**/*.{jsx,tsx}"],
      rules: {
        "max-lines-per-function": [
          "error",
          {
            IIFEs: true,
            max: 140,
            skipBlankLines: true,
            skipComments: true,
          },
        ],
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
      "max-lines-per-function": "off",
      "max-nested-callbacks": "off",
      "sonarjs/cognitive-complexity": "off",
      "sonarjs/no-duplicate-string": "off",
      ...rules,
      "no-restricted-syntax": [
        "error",
        ...restrictedSyntax,
        ...skippedOrFocusedTestSyntax,
      ],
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
      "@typescript-eslint/no-redundant-type-constituents": "error",
      "@typescript-eslint/no-unnecessary-condition": "error",
      "@typescript-eslint/no-unnecessary-type-assertion": "error",
      "@typescript-eslint/only-throw-error": "error",
      "@typescript-eslint/prefer-nullish-coalescing": "error",
      "@typescript-eslint/prefer-optional-chain": "error",
      "@typescript-eslint/restrict-template-expressions": [
        "error",
        {
          allowBoolean: true,
          allowNumber: true,
        },
      ],
      "@typescript-eslint/return-await": ["error", "in-try-catch"],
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

const SKIPPED_OR_FOCUSED_TEST_MESSAGE =
  "Do not skip, mute, or focus tests. Fix the test or underlying code instead.";

export const skippedOrFocusedTestSyntax = [
  {
    message: SKIPPED_OR_FOCUSED_TEST_MESSAGE,
    selector:
      'CallExpression[callee.type="Identifier"][callee.name=/^(?:f|x)(?:describe|it|test)$/]',
  },
  {
    message: SKIPPED_OR_FOCUSED_TEST_MESSAGE,
    selector:
      'CallExpression[callee.type="MemberExpression"][callee.object.name=/^(?:context|describe|it|suite|test)$/][callee.property.name=/^(?:fail|fixme|only|runIf|skip|skipIf|todo)$/]',
  },
  {
    message: SKIPPED_OR_FOCUSED_TEST_MESSAGE,
    selector:
      'CallExpression[callee.type="MemberExpression"][callee.object.name=/^(?:context|describe|it|suite|test)$/][callee.computed=true][callee.property.value=/^(?:fail|fixme|only|runIf|skip|skipIf|todo)$/]',
  },
  {
    message: SKIPPED_OR_FOCUSED_TEST_MESSAGE,
    selector:
      'CallExpression[callee.type="MemberExpression"][callee.object.type="MemberExpression"][callee.object.object.name=/^(?:context|describe|it|suite|test)$/][callee.property.name=/^(?:fail|fixme|only|runIf|skip|skipIf|todo)$/]',
  },
  {
    message: SKIPPED_OR_FOCUSED_TEST_MESSAGE,
    selector:
      'CallExpression[callee.type="MemberExpression"][callee.object.type="MemberExpression"][callee.object.object.name=/^(?:context|describe|it|suite|test)$/][callee.computed=true][callee.property.value=/^(?:fail|fixme|only|runIf|skip|skipIf|todo)$/]',
  },
];

export const turboConfig = turbo.configs["flat/recommended"];
