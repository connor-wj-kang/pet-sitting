import { createBaseConfig, prettierConfig } from "@pet-sitting/eslint-config";
import { defineConfig, globalIgnores } from "eslint/config";

const eslintConfig = defineConfig([
  ...createBaseConfig(),
  {
    files: ["**/*.mjs"],
    languageOptions: {
      globals: {
        Buffer: "readonly",
        clearTimeout: "readonly",
        console: "readonly",
        process: "readonly",
        setTimeout: "readonly",
        URL: "readonly",
      },
    },
  },
  prettierConfig,
  globalIgnores([
    "apps/**",
    "e2e/**",
    ".agents/**",
    ".claude/**",
    ".turbo/**",
    "coverage/**",
    "node_modules/**",
  ]),
]);

export default eslintConfig;
