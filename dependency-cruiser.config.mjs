const config = {
  forbidden: [
    {
      comment:
        "Circular dependencies are forbidden across all workspaces. Break the cycle by extracting shared pure helpers into a lower layer.",
      from: {
        pathNot: ["^convex/_generated/", "(?:^|/)api-spec/"],
      },
      name: "no-circular",
      severity: "error",
      to: {
        circular: true,
      },
    },
    {
      comment:
        "convex/model/* must not import upward from Convex endpoint modules (convex/*.ts), generated api references, scripts, or test helpers. Allowed internal targets are peer convex/model/* modules, convex/schema.ts, convex/functions.ts, and convex/_generated/{dataModel,server}.",
      from: {
        path: "^convex/model/",
      },
      name: "convex-model-no-upward-imports",
      severity: "error",
      to: {
        path: "^(?:convex|scripts|tests)/",
        pathNot: [
          "^convex/model/",
          "^convex/schema\\.ts$",
          "^convex/functions\\.ts$",
          "^convex/_generated/(?:dataModel|server)(?:\\.d)?\\.(?:ts|js)$",
        ],
      },
    },
    {
      comment:
        "convex/schema.ts and convex/functions.ts are foundation modules and must not depend on convex/model/*, Convex endpoint modules, scripts, or tests.",
      from: {
        path: "^convex/(?:schema|functions)\\.ts$",
      },
      name: "convex-foundation-no-upward-imports",
      severity: "error",
      to: {
        path: "^(?:convex|scripts|tests)/",
        pathNot: ["^convex/_generated/", "^convex/schema\\.ts$"],
      },
    },
    {
      comment:
        "Convex runtime modules must not import build/maintenance scripts.",
      from: {
        path: "^convex/",
      },
      name: "convex-no-importing-scripts",
      severity: "error",
      to: {
        path: "^scripts/",
      },
    },
    {
      comment:
        "Production Convex modules must not import convex/test.setup.ts or convex/testingFunctions.ts.",
      from: {
        path: "^convex/",
        pathNot: [
          "\\.test\\.(?:ts|js)$",
          "^convex/test\\.setup\\.ts$",
          "^convex/testingFunctions\\.ts$",
        ],
      },
      name: "convex-no-prod-importing-testing-modules",
      severity: "error",
      to: {
        path: "^convex/(?:test\\.setup|testingFunctions)\\.ts$",
      },
    },
    {
      comment:
        "lib/* is a leaf layer and must not import upward from app/, components/, hooks/, stores/, scripts/, or tests/.",
      from: {
        path: "^lib/",
      },
      name: "lib-no-upward-imports",
      severity: "error",
      to: {
        path: "^(?:app|components|hooks|scripts|stores|tests)/",
      },
    },
    {
      comment:
        "stores/* must not import upward from app/, components/, or hooks/.",
      from: {
        path: "^stores/",
      },
      name: "stores-no-upward-imports",
      severity: "error",
      to: {
        path: "^(?:app|components|hooks)/",
      },
    },
    {
      comment: "hooks/* must not import upward from app/ or components/.",
      from: {
        path: "^hooks/",
      },
      name: "hooks-no-upward-imports",
      severity: "error",
      to: {
        path: "^(?:app|components)/",
      },
    },
    {
      comment:
        "components/ui/* primitives must not depend on feature components, app routes, or stores.",
      from: {
        path: "^components/ui/",
      },
      name: "components-ui-no-feature-imports",
      severity: "error",
      to: {
        path: "^(?:app|components|stores)/",
        pathNot: "^components/ui/",
      },
    },
    {
      comment: "components/* must not import upward from app/.",
      from: {
        path: "^components/",
      },
      name: "components-no-app-imports",
      severity: "error",
      to: {
        path: "^app/",
      },
    },
    {
      comment:
        "Production modules must not import test files, __tests__/*, test-utils/*, or tests/*.",
      from: {
        pathNot: [
          "(?:^|/)__tests__/",
          "(?:^|/)test-utils/",
          "^tests/",
          "\\.(?:spec|test)\\.(?:ts|tsx|js|jsx|mts|cts)$",
          "^convex/test\\.setup\\.ts$",
          "^(?:vitest|playwright)\\.(?:config|setup)\\.(?:ts|tsx|js|jsx|mts|cts)$",
          "^(?:vitest|playwright)\\.[a-z0-9-]+\\.(?:config|setup)\\.(?:ts|tsx|js|jsx|mts|cts)$",
        ],
      },
      name: "no-production-importing-tests",
      severity: "error",
      to: {
        path: [
          "(?:^|/)__tests__/",
          "(?:^|/)test-utils/",
          "^tests/",
          "\\.(?:spec|test)\\.(?:ts|tsx|js|jsx|mts|cts)$",
          "^convex/test\\.setup\\.ts$",
        ],
      },
    },
    {
      comment:
        "Consumer workspaces must import the Convex API exclusively from @pet-sitting/backend/api-spec, never from backend/convex/*.",
      from: {
        pathNot: "^convex/",
      },
      name: "no-direct-backend-convex-imports",
      severity: "error",
      to: {
        path: "(?:^|/)backend/convex/",
      },
    },
    {
      comment:
        "Workspaces must not import directly across sibling app directories (apps/web, apps/admin, apps/backend/scripts).",
      from: {},
      name: "no-cross-app-relative-imports",
      severity: "error",
      to: {
        path: "^\\.\\./(?:(?:apps/)?(?:admin|backend/scripts|web)|e2e)/",
      },
    },
  ],
  options: {
    doNotFollow: {
      path: [
        "(?:^|/)node_modules/",
        "(?:^|/)\\.next/",
        "^convex/_generated/",
        "(?:^|/)api-spec/",
      ],
    },
    enhancedResolveOptions: {
      conditionNames: ["import", "types", "require", "node", "default"],
      exportsFields: ["exports"],
      mainFields: ["types", "typings", "module", "main"],
    },
    exclude: {
      path: [
        "(?:^|/)\\.convex/",
        "(?:^|/)\\.next/",
        "(?:^|/)\\.turbo/",
        "(?:^|/)\\.uizze/",
        "(?:^|/)build/",
        "(?:^|/)coverage/",
        "(?:^|/)dist/",
        "(?:^|/)node_modules/",
        "(?:^|/)out/",
        "(?:^|/)playwright-report/",
        "(?:^|/)test-results/",
      ],
    },
    tsPreCompilationDeps: true,
  },
};

export default config;
