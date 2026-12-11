const config = {
  "*.{css,json,md,wxss,yaml,yml}": ["prettier --write"],
  "*.{js,jsx,ts,tsx,mjs,cjs,mts,cts}": [
    "node scripts/eslint-workspaces.ts",
    "prettier --write",
  ],
  ".github/workflows/*.{yml,yaml}": () => "node scripts/run-actionlint.ts",
  "apps/backend/deploy/**/*.sh": () => "node scripts/run-shellcheck.ts",
  "apps/miniprogram/miniprogram/**": () =>
    "node scripts/validate-miniprogram.ts",
};

export default config;
