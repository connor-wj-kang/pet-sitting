const config = {
  "*.{css,json,md,yml,yaml}": ["prettier --write"],
  "*.{js,jsx,ts,tsx,mjs,cjs,mts,cts}": [
    "prettier --write",
    "node scripts/eslint-workspaces.ts",
  ],
};

export default config;
