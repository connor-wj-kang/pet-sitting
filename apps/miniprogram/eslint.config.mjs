import {
  createBaseConfig,
  createTestGuardConfig,
  createTypeAwareConfig,
  prettierConfig,
} from "@pet-sitting/eslint-config";
import { defineConfig, globalIgnores } from "eslint/config";

const eslintConfig = defineConfig([
  ...createBaseConfig(),
  {
    files: ["miniprogram/**/*.js"],
    languageOptions: {
      globals: {
        App: "readonly",
        clearInterval: "readonly",
        clearTimeout: "readonly",
        Component: "readonly",
        getApp: "readonly",
        getCurrentPages: "readonly",
        Page: "readonly",
        setInterval: "readonly",
        setTimeout: "readonly",
        wx: "readonly",
      },
    },
  },
  createTypeAwareConfig(import.meta.dirname),
  createTestGuardConfig({
    files: ["__tests__/**/*.test.ts"],
  }),
  prettierConfig,
  globalIgnores([".turbo/**", "coverage/**"]),
]);

export default eslintConfig;
