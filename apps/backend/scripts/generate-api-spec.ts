import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  canonicalizeFunctionSpec,
  parseGenerateApiSpecArgs,
} from "./lib/api-spec.ts";
import {
  formatErrorExitCode,
  isExecutedDirectly,
  resolveBin,
  resolveMonorepoRoot,
  runCommandChecked,
} from "./lib/workspace.ts";

export type GenerateApiSpecParams = {
  backendDir?: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  includeInternal?: boolean;
  outputFile: string;
  useProd?: boolean;
};

const DEFAULT_BACKEND_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

const USAGE = `Usage: node scripts/generate-api-spec.ts [--output-file <path>] [--prod] [--include-internal]

Fetches the Convex function spec from the configured deployment in the current
working directory, canonicalizes function and object validator key ordering so
output is deterministic across SQLite and PostgreSQL backends, and writes the
TypeScript API spec via convex-helpers ts-api-spec.
`;

export const generateApiSpec = (params: GenerateApiSpecParams): void => {
  const backendDir = params.backendDir ?? DEFAULT_BACKEND_DIR;
  const cwd = params.cwd ?? process.cwd();
  const env = params.env ?? process.env;
  const monorepoRoot = resolveMonorepoRoot(backendDir);
  const convexBin = resolveBin("convex", backendDir, monorepoRoot, env.PATH);
  const convexHelpersBin = resolveBin(
    "convex-helpers",
    backendDir,
    monorepoRoot,
    env.PATH,
  );

  if (!convexBin) {
    throw new Error(
      "Local Convex CLI not found. Run 'npm ci' at the monorepo root first.",
    );
  }

  if (!convexHelpersBin) {
    throw new Error(
      "Local convex-helpers CLI not found. Run 'npm ci' at the monorepo root first.",
    );
  }

  const baseTempDir = env.RUNNER_TEMP ?? env.TMPDIR ?? os.tmpdir();
  const tmpDir = fs.mkdtempSync(
    path.join(baseTempDir, "convex-function-spec-"),
  );
  const tmpSpecJson = path.join(tmpDir, "function-spec.json");

  try {
    const functionSpecArgs = ["function-spec"];
    if (params.useProd) {
      functionSpecArgs.push("--prod");
    }

    const outputFd = fs.openSync(tmpSpecJson, "w");
    let result: ReturnType<typeof spawnSync>;
    try {
      result = spawnSync(convexBin, functionSpecArgs, {
        cwd,
        env,
        shell: process.platform === "win32" && convexBin.endsWith(".cmd"),
        stdio: ["inherit", outputFd, "inherit"],
      });
    } finally {
      fs.closeSync(outputFd);
    }

    if (result.error) {
      throw new Error(
        `[convex function-spec] Failed to execute "${convexBin}": ${result.error.message}`,
      );
    }

    if (result.status !== 0) {
      const exitCode = result.status ?? 1;
      const error = new Error(
        `[convex function-spec] Exited with code ${String(exitCode)}.`,
      );
      throw Object.assign(error, { exitCode });
    }

    const rawSpec: unknown = JSON.parse(fs.readFileSync(tmpSpecJson, "utf8"));
    const canonicalSpec = canonicalizeFunctionSpec(rawSpec);
    fs.writeFileSync(
      tmpSpecJson,
      `${JSON.stringify(canonicalSpec, null, 2)}\n`,
      "utf8",
    );

    const resolvedOutputFile = path.resolve(cwd, params.outputFile);
    fs.mkdirSync(path.dirname(resolvedOutputFile), { recursive: true });

    const tsApiSpecArgs = [
      "ts-api-spec",
      "--input-file",
      tmpSpecJson,
      "--output-file",
      params.outputFile,
    ];
    if (params.includeInternal) {
      tsApiSpecArgs.push("--include-internal");
    }

    runCommandChecked(convexHelpersBin, tsApiSpecArgs, {
      cwd,
      env,
      label: "convex-helpers ts-api-spec",
    });
  } finally {
    fs.rmSync(tmpDir, { force: true, recursive: true });
  }
};

const main = (): void => {
  try {
    const options = parseGenerateApiSpecArgs(process.argv.slice(2));
    if (options.help) {
      process.stdout.write(USAGE);
      return;
    }

    generateApiSpec({
      includeInternal: options.includeInternal,
      outputFile: options.outputFile,
      useProd: options.useProd,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`ERROR: ${message}\n`);
    process.exitCode = formatErrorExitCode(error);
  }
};

if (isExecutedDirectly(import.meta.url)) {
  main();
}
