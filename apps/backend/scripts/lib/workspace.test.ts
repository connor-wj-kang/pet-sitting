import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { parseTestLocalBackendArgs } from "../test-local-backend.ts";
import {
  buildCleanConvexEnv,
  readLocalConvexConfig,
  resolveBin,
  resolveMonorepoRoot,
} from "./workspace.ts";

const tempDirs: string[] = [];

const makeTempDir = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "backend-scripts-test-"));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { force: true, recursive: true });
    }
  }
});

describe("parseTestLocalBackendArgs", () => {
  it("parses defaults, env overrides, and CLI flags", () => {
    expect(parseTestLocalBackendArgs([], {})).toEqual({
      checkApiSpec: false,
      execCommand: "",
      help: false,
      internalRun: false,
      keepBackend: false,
      runSmoke: true,
      testPort: "3220",
      testSiteProxyPort: "3221",
    });

    expect(
      parseTestLocalBackendArgs(
        ["--keep", "--no-smoke", "--check-api-spec", "--exec", "echo ok"],
        { TEST_PORT: "4220", TEST_SITE_PROXY_PORT: "4221" },
      ),
    ).toEqual({
      checkApiSpec: true,
      execCommand: "echo ok",
      help: false,
      internalRun: false,
      keepBackend: true,
      runSmoke: false,
      testPort: "4220",
      testSiteProxyPort: "4221",
    });

    expect(
      parseTestLocalBackendArgs(["--exec=node test.mjs"], {}),
    ).toMatchObject({
      execCommand: "node test.mjs",
    });

    expect(parseTestLocalBackendArgs(["--internal-run"], {})).toMatchObject({
      internalRun: true,
    });
  });

  it("rejects empty --exec or unknown flags", () => {
    expect(() => parseTestLocalBackendArgs(["--exec"], {})).toThrow(
      "--exec requires a non-empty command argument.",
    );
    expect(() => parseTestLocalBackendArgs(["--exec="], {})).toThrow(
      "--exec requires a non-empty command argument.",
    );
    expect(() => parseTestLocalBackendArgs(["--invalid"], {})).toThrow(
      "Unknown option: --invalid",
    );
  });
});

describe("workspace helpers", () => {
  it("resolves monorepo root and local binaries", () => {
    const rootDir = makeTempDir();
    const backendDir = path.join(rootDir, "apps", "backend");
    const rootBinDir = path.join(rootDir, "node_modules", ".bin");
    fs.mkdirSync(backendDir, { recursive: true });
    fs.mkdirSync(rootBinDir, { recursive: true });
    fs.writeFileSync(
      path.join(rootDir, "package.json"),
      JSON.stringify({ name: "root", workspaces: ["apps/*"] }),
      "utf8",
    );
    const binName = process.platform === "win32" ? "convex.cmd" : "convex";
    const fakeBin = path.join(rootBinDir, binName);
    fs.writeFileSync(fakeBin, "#!/bin/sh\nexit 0\n", { mode: 0o755 });

    const detectedRoot = resolveMonorepoRoot(backendDir);
    expect(detectedRoot).toBe(rootDir);
    expect(resolveBin("convex", backendDir, detectedRoot, "")).toBe(fakeBin);
  });

  it("continues walking past malformed package.json files without looping forever", () => {
    const rootDir = makeTempDir();
    const backendDir = path.join(rootDir, "apps", "backend");
    fs.mkdirSync(backendDir, { recursive: true });
    fs.writeFileSync(
      path.join(backendDir, "package.json"),
      "{not-valid-json",
      "utf8",
    );
    fs.writeFileSync(
      path.join(rootDir, "package.json"),
      JSON.stringify({ name: "root", workspaces: ["apps/*"] }),
      "utf8",
    );

    expect(resolveMonorepoRoot(backendDir)).toBe(rootDir);
  });

  it("strips configured Convex env vars and applies overrides", () => {
    const cleaned = buildCleanConvexEnv(
      {
        CONVEX_DEPLOY_KEY: "secret",
        CONVEX_SELF_HOSTED_ADMIN_KEY: "admin",
        CONVEX_SELF_HOSTED_URL: "https://prod.invalid",
        KEEP_ME: "yes",
      },
      undefined,
      {
        CONVEX_AGENT_MODE: "anonymous",
        KEEP_ME: undefined,
      },
    );

    expect(cleaned).toEqual({
      CONVEX_AGENT_MODE: "anonymous",
    });
  });

  it("reads local Convex config with site or siteProxy ports", () => {
    const dir = makeTempDir();
    const configPath = path.join(dir, "config.json");
    fs.writeFileSync(
      configPath,
      JSON.stringify({
        adminKey: "local-admin-key",
        ports: { cloud: 3220, siteProxy: 3221 },
      }),
      "utf8",
    );

    expect(readLocalConvexConfig(configPath)).toEqual({
      adminKey: "local-admin-key",
      cloudPort: 3220,
      sitePort: 3221,
    });
  });

  it("keeps backend tsconfig files aligned with strict root tsconfig.base.json flags", () => {
    const backendDir = path.resolve(import.meta.dirname, "../..");
    const monorepoRoot = path.resolve(backendDir, "../..");
    const baseConfig = JSON.parse(
      fs.readFileSync(path.join(monorepoRoot, "tsconfig.base.json"), "utf8"),
    ) as { compilerOptions: Record<string, unknown> };

    for (const relativeConfig of ["tsconfig.json", "convex/tsconfig.json"]) {
      const targetConfig = JSON.parse(
        fs.readFileSync(path.join(backendDir, relativeConfig), "utf8"),
      ) as { compilerOptions: Record<string, unknown> };

      for (const [key, expected] of Object.entries(
        baseConfig.compilerOptions,
      )) {
        expect(
          targetConfig.compilerOptions[key],
          `${relativeConfig} compilerOptions.${key}`,
        ).toBe(expected);
      }
    }
  });
});
