import type { NextConfig } from "next";

import path from "node:path";

const isVercel = process.env.VERCEL === "1";
const exposeTestingApi = process.env.EXPOSE_TESTING_API === "1";
const monorepoRoot = path.resolve(import.meta.dirname, "../..");

const nextConfig: NextConfig = {
  ...(isVercel || exposeTestingApi ? {} : { output: "standalone" as const }),
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  cacheComponents: true,
  experimental: {
    agentFeedback: true,
    exposeTestingApiInProductionBuild: exposeTestingApi,
  },
  headers: async () => {
    return [
      {
        headers: [{ key: "X-Accel-Buffering", value: "no" }],
        source: "/:path*{/}?",
      },
    ];
  },
  images: {
    remotePatterns: [
      {
        hostname: "images.unsplash.com",
        protocol: "https",
      },
    ],
  },
  logging: {
    browserToTerminal: "warn",
    fetches: {
      fullUrl: true,
    },
  },
  outputFileTracingRoot: monorepoRoot,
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
