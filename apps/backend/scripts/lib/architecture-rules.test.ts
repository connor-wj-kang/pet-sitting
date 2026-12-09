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
  it("allows valid Convex layering between endpoints, model, foundation, and generated modules", () => {
    const dir = createFixtureProject({
      "convex/_generated/api.js": "export const internal = {};\n",
      "convex/_generated/dataModel.d.ts": "export type Doc = { id: string };\n",
      "convex/_generated/server.js": "export const query = () => {};\n",
      "convex/functions.ts":
        'import { query } from "./_generated/server";\nexport const wrapped = query;\n',
      "convex/leads.ts":
        'import { helperA } from "./model/a";\nexport const list = () => helperA();\n',
      "convex/model/a.ts":
        'import type { Doc } from "../_generated/dataModel";\nimport { wrapped } from "../functions";\nimport schema from "../schema";\nimport { helperB } from "./b";\nexport const helperA = (): Doc => ({ id: `${String(wrapped)}${String(schema)}${helperB()}` });\n',
      "convex/model/b.ts": 'export const helperB = (): string => "ok";\n',
      "convex/schema.ts": "export default {};\n",
      "tsconfig.json": baseTsConfig,
    });

    expect(runDepcruise(dir)).toEqual([]);
  });

  it("blocks circular imports between convex/model/* files", () => {
    const dir = createFixtureProject({
      "convex/model/a.ts":
        'import { b } from "./b";\nexport const a = () => b();\n',
      "convex/model/b.ts":
        'import { a } from "./a";\nexport const b = () => a();\n',
      "tsconfig.json": baseTsConfig,
    });

    expect(runDepcruise(dir)).toContain("no-circular");
  });

  it("blocks convex/model/* importing upward from convex/*.ts endpoints and _generated/api", () => {
    const dir = createFixtureProject({
      "convex/_generated/api.js": "export const api = {};\n",
      "convex/leads.ts": "export const list = () => [];\n",
      "convex/model/a.ts":
        'import { api } from "../_generated/api";\nimport { list } from "../leads";\nexport const bad = () => [api, list];\n',
      "tsconfig.json": baseTsConfig,
    });

    const rules = runDepcruise(dir);
    expect(
      rules.filter((r) => r === "convex-model-no-upward-imports"),
    ).toHaveLength(2);
  });

  it("blocks convex/functions.ts importing from convex/model/*", () => {
    const dir = createFixtureProject({
      "convex/functions.ts":
        'import { helper } from "./model/leads";\nexport const wrapped = () => helper();\n',
      "convex/model/leads.ts": "export const helper = () => 1;\n",
      "tsconfig.json": baseTsConfig,
    });

    expect(runDepcruise(dir)).toContain("convex-foundation-no-upward-imports");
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
