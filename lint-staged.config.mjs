const config = {
  "*.{css,json,md,wxss,yaml,yml}": ["prettier --write"],
  "*.{js,jsx,ts,tsx,mjs,cjs,mts,cts}": [
    "prettier --write",
    "node scripts/eslint-workspaces.ts",
  ],
  "apps/miniprogram/miniprogram/**": () =>
    "node scripts/validate-miniprogram.ts",
};

export default config;
