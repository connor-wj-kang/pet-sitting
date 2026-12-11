import {
  createBaseConfig,
  createTypeAwareConfig,
  prettierConfig,
} from "@pet-sitting/eslint-config";
import { defineConfig, globalIgnores } from "eslint/config";

const eslintConfig = defineConfig([
  ...createBaseConfig(),
  createTypeAwareConfig(import.meta.dirname),
  {
    files: ["**/*.mjs"],
    languageOptions: {
      globals: {
        console: "readonly",
        process: "readonly",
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
