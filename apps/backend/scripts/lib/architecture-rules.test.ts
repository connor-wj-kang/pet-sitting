import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { resolveBin, resolveMonorepoRoot } from "./workspace.ts";

type DepcruiseJsonOutput = {
  summary: {
    violations: Array<{
      from: string;
      rule: {
        name: string;
        severity: string;
      };
      to: string;
    }>;
  };
};

const resolveRequired = (value: string | undefined, label: string): string => {
  if (!value) {
    throw new Error(`Unable to resolve ${label}.`);
  }

  return value;
};

const tempDirs: string[] = [];
const monorepoRoot = resolveRequired(
  resolveMonorepoRoot(import.meta.dirname),
  "monorepo root",
);
const configPath = path.join(monorepoRoot, "dependency-cruiser.config.mjs");
const depcruiseBin = resolveRequired(
  resolveBin("depcruise", monorepoRoot, monorepoRoot, ""),
  "depcruise binary",
);

const createFixtureProject = (files: Record<string, string>): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "depcruise-rules-test-"));
  tempDirs.push(dir);

  for (const [relativePath, content] of Object.entries(files)) {
    const absolutePath = path.join(dir, relativePath);
    fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
    fs.writeFileSync(absolutePath, content, "utf8");
  }

  return dir;
};

const runDepcruiseJson = (projectDir: string): string => {
  try {
    return execFileSync(
      depcruiseBin,
      [
        "--config",
        configPath,
        "--ts-config",
        "tsconfig.json",
        "--output-type",
        "json",
        ".",
      ],
      {
        cwd: projectDir,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "stdout" in error &&
      typeof error.stdout === "string"
    ) {
      return error.stdout;
    }

    throw error;
  }
};

const runDepcruise = (projectDir: string): string[] => {
  const parsed = JSON.parse(
    runDepcruiseJson(projectDir),
  ) as DepcruiseJsonOutput;
  return parsed.summary.violations.map((violation) => violation.rule.name);
};

const baseTsConfig = JSON.stringify({
  compilerOptions: {
    module: "ESNext",
    moduleResolution: "Bundler",
    paths: {
      "@/*": ["./*"],
    },
    strict: true,
    target: "ESNext",
  },
  include: ["**/*.ts", "**/*.tsx"],
});

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { force: true, recursive: true });
    }
  }
});

describe("dependency-cruiser architecture rules", () => {
  it("allows valid vertical-domain Convex layering across lib, schemas, models, RPC, ops, and HTTP routers", () => {
    const dir = createFixtureProject({
      "convex/_generated/api.js":
        "export const components = {}; export const internal = {};\n",
      "convex/_generated/dataModel.d.ts": "export type Doc = { id: string };\n",
      "convex/_generated/server.js":
        "export const mutation = () => {}; export const query = () => {};\n",
      "convex/bookings/http.ts":
        'import { internal } from "../_generated/api";\nimport { createDomainRouter } from "../lib/http";\nimport { bookingsTable } from "./schema";\nexport const bookingsHttp = () => [internal, createDomainRouter(), bookingsTable];\n',
      "convex/bookings/model.ts":
        'import type { Doc } from "../_generated/dataModel";\nimport { createAppError } from "../lib/errors";\nimport { helper as leadHelper } from "../leads/model";\nimport schema from "../schema";\nexport const createBooking = (): Doc => ({ id: `${String(createAppError)}${leadHelper()}${String(schema)}` });\n',
      "convex/bookings/ops.ts":
        'import { createBooking } from "./model";\nexport const run = () => createBooking();\n',
      "convex/bookings/schema.ts": "export const bookingsTable = {};\n",
      "convex/http.ts":
        'import { bookingsHttp } from "./bookings/http";\nimport { createApiRouter } from "./lib/http";\nexport default [createApiRouter(), bookingsHttp()];\n',
      "convex/leads/model.ts":
        'import { createAppError } from "../lib/errors";\nimport { leadsTable } from "./schema";\nexport const helper = (): string => `${String(createAppError)}${String(leadsTable)}`;\n',
      "convex/leads/public.ts":
        'import { mutation } from "../lib/functions";\nimport { helper } from "./model";\nexport const create = () => [mutation, helper()];\n',
      "convex/leads/schema.ts": "export const leadsTable = {};\n",
      "convex/lib/errors.ts": "export const createAppError = () => null;\n",
      "convex/lib/functions.ts":
        'import { mutation as rawMutation } from "../_generated/server";\nimport { triggers } from "./triggers";\nexport const mutation = () => [rawMutation, triggers];\n',
      "convex/lib/http.ts":
        'import { createAppError } from "./errors";\nexport const createApiRouter = () => createAppError;\nexport const createDomainRouter = () => createAppError;\n',
      "convex/lib/triggers.ts":
        'import { components } from "../_generated/api";\nexport const triggers = components;\n',
      "convex/schema.ts":
        'import { bookingsTable } from "./bookings/schema";\nimport { leadsTable } from "./leads/schema";\nexport default { bookings: bookingsTable, leads: leadsTable };\n',
      "tsconfig.json": baseTsConfig,
    });

    expect(runDepcruise(dir)).toEqual([]);
  });

  it("blocks circular imports between domain model files", () => {
    const dir = createFixtureProject({
      "convex/bookings/model.ts":
        'import { lead } from "../leads/model";\nexport const booking = () => lead();\n',
      "convex/leads/model.ts":
        'import { booking } from "../bookings/model";\nexport const lead = () => booking();\n',
      "tsconfig.json": baseTsConfig,
    });

    expect(runDepcruise(dir)).toContain("no-circular");
  });

  it("blocks domain model modules importing upward from endpoints, HTTP routers, and _generated/api", () => {
    const dir = createFixtureProject({
      "convex/_generated/api.js": "export const api = {};\n",
      "convex/leads/admin.ts": "export const list = () => [];\n",
      "convex/leads/http.ts": "export const leadsHttp = () => null;\n",
      "convex/leads/model.ts":
        'import { api } from "../_generated/api";\nimport { list } from "./admin";\nimport { leadsHttp } from "./http";\nexport const bad = () => [api, list, leadsHttp];\n',
      "tsconfig.json": baseTsConfig,
    });

    const rules = runDepcruise(dir);
    expect(
      rules.filter((r) => r === "convex-domain-model-no-upward-imports"),
    ).toHaveLength(3);
  });

  it("blocks convex/lib/* importing from domain folders and blocks domain schemas importing upward", () => {
    const dir = createFixtureProject({
      "convex/leads/model.ts": "export const helper = () => 1;\n",
      "convex/leads/schema.ts":
        'import { helper } from "./model";\nexport const leadsTable = helper;\n',
      "convex/lib/functions.ts":
        'import { helper } from "../leads/model";\nexport const wrapped = () => helper();\n',
      "convex/schema.ts":
        'import { helper } from "./leads/model";\nexport default helper;\n',
      "tsconfig.json": baseTsConfig,
    });

    const rules = runDepcruise(dir);
    expect(rules).toContain("convex-lib-no-upward-imports");
    expect(rules).toContain("convex-domain-schema-no-upward-imports");
    expect(rules).toContain("convex-root-schema-only-imports-domain-schemas");
  });

  it("blocks domain HTTP routers from importing models and RPC endpoints from importing HTTP routers", () => {
    const dir = createFixtureProject({
      "convex/bookings/http.ts":
        'import { createBooking } from "./model";\nexport const bookingsHttp = () => createBooking();\n',
      "convex/bookings/model.ts": "export const createBooking = () => 1;\n",
      "convex/bookings/public.ts":
        'import { bookingsHttp } from "./http";\nexport const create = () => bookingsHttp();\n',
      "tsconfig.json": baseTsConfig,
    });

    const rules = runDepcruise(dir);
    expect(rules).toContain("convex-domain-http-no-model-imports");
    expect(rules).toContain("convex-endpoints-no-http-imports");
  });

  it("blocks V8 Convex modules from importing Node.js helper subdirectories while allowing node.ts and *.node.test.ts", () => {
    const dir = createFixtureProject({
      "convex/payments/model.ts":
        'import { sign } from "./node/crypto.node";\nexport const bad = () => sign();\n',
      "convex/payments/node.ts":
        'import { sign } from "./node/crypto.node";\nexport const ok = () => sign();\n',
      "convex/payments/node/client.node.ts":
        'import { sign } from "./crypto.node";\nexport const req = () => sign();\n',
      "convex/payments/node/crypto.node.ts": "export const sign = () => 1;\n",
      "convex/payments/ops.ts":
        'import { req } from "./node/client.node";\nexport const badOps = () => req();\n',
      "convex/payments/payments.node.test.ts":
        'import { sign } from "./node/crypto.node";\nexport const okTest = () => sign();\n',
      "tsconfig.json": baseTsConfig,
    });

    const rules = runDepcruise(dir);
    expect(
      rules.filter((r) => r === "convex-no-v8-importing-node-helpers"),
    ).toHaveLength(2);
  });

  it("blocks upward imports across web/admin layers including @/* aliases and type-only cycles", () => {
    const dir = createFixtureProject({
      "app/page.tsx": "export const Page = () => null;\n",
      "components/lead-form.tsx":
        'import { Page } from "@/app/page";\nexport const LeadForm = () => Page;\n',
      "components/ui/button.tsx":
        'import { LeadForm } from "@/components/lead-form";\nexport const Button = () => LeadForm;\n',
      "hooks/use-mobile.ts":
        'import { Button } from "@/components/ui/button";\nexport const useMobile = () => Button;\n',
      "lib/a.ts":
        'import type { B } from "@/lib/b";\nimport { LeadForm } from "@/components/lead-form";\nexport type A = { b?: B; form: typeof LeadForm };\n',
      "lib/b.ts":
        'import type { A } from "@/lib/a";\nexport type B = { a?: A };\n',
      "stores/app-store.ts":
        'import { useMobile } from "@/hooks/use-mobile";\nexport const store = () => useMobile;\n',
      "tsconfig.json": baseTsConfig,
    });

    const rules = runDepcruise(dir);
    expect(rules).toContain("no-circular");
    expect(rules).toContain("lib-no-upward-imports");
    expect(rules).toContain("stores-no-upward-imports");
    expect(rules).toContain("hooks-no-upward-imports");
    expect(rules).toContain("components-ui-no-feature-imports");
    expect(rules).toContain("components-no-app-imports");
  });
});
