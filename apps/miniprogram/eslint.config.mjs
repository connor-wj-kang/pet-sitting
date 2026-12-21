import {
  createBaseConfig,
  createTestGuardConfig,
  createTypeAwareConfig,
  doubleTypeAssertionSyntax,
  prettierConfig,
  turboConfig,
} from "@pet-sitting/eslint-config";
import { defineConfig, globalIgnores } from "eslint/config";

const miniprogramBaseRestrictedSyntax = [
  doubleTypeAssertionSyntax,
  {
    message:
      "Dynamic require() calls break WeChat static dependency analysis and code protection. Use static relative ES imports with explicit `.js` specifiers.",
    selector:
      'CallExpression[callee.type="Identifier"][callee.name="require"][arguments.0.type!="Literal"]',
  },
  {
    message:
      "Aliasing `require` breaks WeChat static dependency analysis and code protection. Use static relative ES imports instead.",
    selector:
      'VariableDeclarator[init.type="Identifier"][init.name="require"], AssignmentExpression[right.type="Identifier"][right.name="require"]',
  },
];

const deprecatedWxApiSyntax = {
  message:
    "Avoid deprecated WeChat APIs (`wx.getSystemInfo*`, `wx.chooseImage`, `wx.getUserInfo`, `wx.getUserProfile`). Use modern replacements or shared wrappers in `miniprogram/utils/wx-compat.ts`.",
  selector:
    'MemberExpression[object.type="Identifier"][object.name="wx"][property.name=/^(?:chooseImage|getSystemInfo|getSystemInfoSync|getUserInfo|getUserProfile)$/]',
};

const miniprogramRestrictedGlobals = [
  {
    message:
      "Node.js `Buffer` is unavailable in the WeChat MiniProgram runtime.",
    name: "Buffer",
  },
  {
    message:
      "Browser `document` is unavailable in the WeChat MiniProgram runtime.",
    name: "document",
  },
  {
    message:
      "Node.js `global` is unavailable in the WeChat MiniProgram runtime.",
    name: "global",
  },
  {
    message:
      "Node.js `process` is unavailable in the WeChat MiniProgram runtime.",
    name: "process",
  },
  {
    message: "Browser `self` is unavailable in the WeChat MiniProgram runtime.",
    name: "self",
  },
  {
    message:
      "Browser `window` is unavailable in the WeChat MiniProgram runtime.",
    name: "window",
  },
];

const miniprogramRestrictedImportPatterns = [
  {
    message:
      "Non-relative imports are not allowed inside `miniprogram/` without npm packing. Use relative `.js` imports instead.",
    regex: "^(?!\\./|\\.\\./)",
  },
  {
    message:
      "Relative imports inside `miniprogram/` must use explicit `.js` specifiers (not `.ts` or extensionless paths) for WeChat native TypeScript compilation.",
    regex: "^\\.{1,2}/(?!.*\\.js$)",
  },
];

const eslintConfig = defineConfig([
  ...createBaseConfig(),
  {
    ...turboConfig,
    files: ["miniprogram/**/*.ts", "legacy-v1/**/*.ts", "vitest*.{ts,mts}"],
  },
  createTypeAwareConfig(import.meta.dirname, {
    files: ["miniprogram/**/*.ts"],
    project: "./tsconfig.miniprogram.json",
  }),
  createTypeAwareConfig(import.meta.dirname, {
    files: [
      "__tests__/**/*.ts",
      "legacy-v1/**/*.ts",
      "vitest.config.mts",
      "vitest.setup.ts",
    ],
  }),
  {
    files: ["miniprogram/**/*.ts", "legacy-v1/**/*.ts"],
    rules: {
      "no-restricted-globals": ["error", ...miniprogramRestrictedGlobals],
      "no-restricted-imports": [
        "error",
        {
          patterns: miniprogramRestrictedImportPatterns,
        },
      ],
      "no-restricted-syntax": [
        "error",
        ...miniprogramBaseRestrictedSyntax,
        deprecatedWxApiSyntax,
      ],
    },
  },
  {
    files: ["miniprogram/utils/wx-compat.ts"],
    rules: {
      "no-restricted-syntax": ["error", ...miniprogramBaseRestrictedSyntax],
    },
  },
  createTestGuardConfig({
    files: ["__tests__/**/*.test.ts"],
  }),
  prettierConfig,
  globalIgnores([".turbo/**", "coverage/**"]),
]);

export default eslintConfig;
