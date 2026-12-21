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
        "convex/lib/* is a cross-cutting foundation layer and must not import from domain folders, root entrypoints, scripts, or tests.",
      from: {
        path: "^convex/lib/",
        pathNot: "\\.test\\.(?:ts|js)$",
      },
      name: "convex-lib-no-upward-imports",
      severity: "error",
      to: {
        path: "^(?:convex|scripts|tests)/",
        pathNot: [
          "^convex/lib/",
          "^convex/_generated/(?:api|dataModel|server)(?:\\.d)?\\.(?:ts|js)$",
        ],
      },
    },
    {
      comment:
        "Domain schema files (convex/<domain>/schema.ts) are pure schema definitions and must not import models, endpoints, generated modules, scripts, or tests.",
      from: {
        path: "^convex/[^/]+/schema\\.ts$",
      },
      name: "convex-domain-schema-no-upward-imports",
      severity: "error",
      to: {
        path: "^(?:convex|scripts|tests)/",
        pathNot: ["^convex/lib/validators\\.ts$"],
      },
    },
    {
      comment:
        "convex/schema.ts only composes domain schema definitions (convex/<domain>/schema.ts).",
      from: {
        path: "^convex/schema\\.ts$",
      },
      name: "convex-root-schema-only-imports-domain-schemas",
      severity: "error",
      to: {
        path: "^(?:convex|scripts|tests)/",
        pathNot: ["^convex/[^/]+/schema\\.ts$"],
      },
    },
    {
      comment:
        "Domain model modules (convex/<domain>/model.ts or model/*) must not import upward from Convex RPC/HTTP endpoints, generated api references, scripts, or tests.",
      from: {
        path: "^convex/[^/]+/model(?:\\.ts|/)",
        pathNot: "\\.test\\.(?:ts|js)$",
      },
      name: "convex-domain-model-no-upward-imports",
      severity: "error",
      to: {
        path: "^(?:convex|scripts|tests)/",
        pathNot: [
          "^convex/[^/]+/model(?:\\.ts|/)",
          "^convex/[^/]+/schema\\.ts$",
          "^convex/schema\\.ts$",
          "^convex/lib/",
          "^convex/_generated/(?:dataModel|server)(?:\\.d)?\\.(?:ts|js)$",
        ],
      },
    },
    {
      comment:
        "Domain HTTP routers (convex/<domain>/http.ts) run in ActionCtx and must delegate via internal.* instead of importing domain models or RPC endpoints directly.",
      from: {
        path: "^convex/[^/]+/http\\.ts$",
      },
      name: "convex-domain-http-no-model-imports",
      severity: "error",
      to: {
        path: "^(?:convex|scripts|tests)/",
        pathNot: [
          "^convex/lib/",
          "^convex/[^/]+/schema\\.ts$",
          "^convex/_generated/(?:api|dataModel|server)(?:\\.d)?\\.(?:ts|js)$",
        ],
      },
    },
    {
      comment:
        "Domain RPC, internal, and Node action modules must not import HTTP routers.",
      from: {
        path: "^convex/[^/]+/(?:public|admin|ops|node)\\.ts$",
      },
      name: "convex-endpoints-no-http-imports",
      severity: "error",
      to: {
        path: "^convex/(?:http\\.ts|[^/]+/http\\.ts)$",
      },
    },
    {
      comment:
        'Node.js helper modules (convex/<domain>/node/*) may only be imported by "use node" action entrypoints (convex/<domain>/node.ts), sibling node helpers, or *.node.test.* tests.',
      from: {
        path: "^convex/",
        pathNot: [
          "^convex/[^/]+/node(?:\\.ts|/)",
          "\\.node\\.test\\.(?:ts|js)$",
        ],
      },
      name: "convex-no-v8-importing-node-helpers",
      severity: "error",
      to: {
        path: "^convex/[^/]+/node/",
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
        "MiniProgram miniprogram/utils/* is a leaf layer and must not import upward from app.ts, components/, or pages/.",
      from: {
        path: "^miniprogram/utils/",
      },
      name: "miniprogram-utils-no-upward-imports",
      severity: "error",
      to: {
        path: "^miniprogram/(?:app\\.(?:ts|js)|components/|pages/)",
      },
    },
    {
      comment:
        "MiniProgram miniprogram/components/* must not import upward from app.ts or pages/.",
      from: {
        path: "^miniprogram/components/",
      },
      name: "miniprogram-components-no-pages-imports",
      severity: "error",
      to: {
        path: "^miniprogram/(?:app\\.(?:ts|js)|pages/)",
      },
    },
    {
      comment:
        "Active MiniProgram runtime code under miniprogram/ must never import archived legacy-v1/ modules.",
      from: {
        path: "^miniprogram/",
      },
      name: "miniprogram-no-legacy-imports",
      severity: "error",
      to: {
        path: "^legacy-v1/",
      },
    },
    {
      comment:
        "Archived legacy-v1/utils/* is a leaf layer and must not import upward from app.ts, components/, or pages/.",
      from: {
        path: "^legacy-v1/utils/",
      },
      name: "miniprogram-legacy-utils-no-upward-imports",
      severity: "error",
      to: {
        path: "^(?:legacy-v1|miniprogram)/(?:app\\.(?:ts|js)|components/|pages/)",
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
        "Workspaces must not import directly across sibling app directories (apps/web, apps/admin, apps/miniprogram, apps/backend/scripts).",
      from: {},
      name: "no-cross-app-relative-imports",
      severity: "error",
      to: {
        path: "^\\.\\./(?:(?:apps/)?(?:admin|backend/scripts|miniprogram|web)|e2e)/",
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
