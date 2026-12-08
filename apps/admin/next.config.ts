import type { NextConfig } from "next";

import path from "node:path";

const exposeTestingApi = process.env.EXPOSE_TESTING_API === "1";
const monorepoRoot = path.resolve(import.meta.dirname, "../..");

const nextConfig: NextConfig = {
  cacheComponents: true,
  experimental: {
    exposeTestingApiInProductionBuild: exposeTestingApi,
  },
  logging: {
    browserToTerminal: "warn",
    fetches: {
      fullUrl: true,
    },
  },
  partialPrefetching: true,
  reactCompiler: true,
  turbopack: {
    root: monorepoRoot,
    rules: {
      "*.css": {
        as: "*.css",
        loaders: ["@tailwindcss/turbopack"],
      },
    },
  },
  typedRoutes: true,
};

export default nextConfig;
