import {
  createBaseConfig,
  createTestGuardConfig,
  createTypeAwareConfig,
  prettierConfig,
} from "@pet-sitting/eslint-config";
import { defineConfig, globalIgnores } from "eslint/config";

const eslintConfig = defineConfig([
  ...createBaseConfig(),
  createTypeAwareConfig(import.meta.dirname),
  createTestGuardConfig({
    files: ["__tests__/**/*.test.ts"],
  }),
  prettierConfig,
  globalIgnores([".turbo/**", "coverage/**"]),
]);

export default eslintConfig;
