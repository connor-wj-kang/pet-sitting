import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

import {
  parseTestLocalBackendArgs,
  verifyApiSpecMatches,
} from "../test-local-backend.ts";
import { useTempDirs } from "../test-utils/temp-dir.ts";
import {
  buildCleanConvexEnv,
  buildLocalToolEnv,
  formatErrorExitCode,
  readLocalConvexConfig,
  readLocalDashboardPort,
  resolveBin,
  resolveMonorepoRoot,
  resolveTempRoot,
  runCommandChecked,
  runWithEphemeralConvexBackend,
} from "./workspace.ts";

const { makeTempDir } = useTempDirs("backend-scripts-test-");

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
      /--exec.*argument missing/,
    );
    expect(() => parseTestLocalBackendArgs(["--exec="], {})).toThrow(
      "--exec requires a non-empty command argument.",
    );
    expect(() => parseTestLocalBackendArgs(["--exec", ""], {})).toThrow(
      "--exec requires a non-empty command argument.",
    );
    expect(() => parseTestLocalBackendArgs(["--invalid"], {})).toThrow(
      "Unknown option '--invalid'",
    );
    expect(() => parseTestLocalBackendArgs(["extra"], {})).toThrow(
      /Unexpected argument 'extra'/,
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

  it("builds local tool env with bin PATH and optional NODE_PATH", () => {
    const rootDir = makeTempDir();
    const backendDir = path.join(rootDir, "apps", "backend");
    const rootBinDir = path.join(rootDir, "node_modules", ".bin");
    fs.mkdirSync(backendDir, { recursive: true });
    fs.mkdirSync(rootBinDir, { recursive: true });

    const env = buildLocalToolEnv({
      backendDir,
      baseEnv: {
        CONVEX_SELF_HOSTED_URL: "https://prod.invalid",
        NODE_PATH: "/existing/node",
        PATH: "/usr/bin",
      },
      extraNodePath: "/extra/node_modules",
      monorepoRoot: rootDir,
    });

    expect(env.CONVEX_SELF_HOSTED_URL).toBeUndefined();
    expect(env.PATH).toBe(`${rootBinDir}${path.delimiter}/usr/bin`);
    expect(env.NODE_PATH).toBe(
      `/extra/node_modules${path.delimiter}/existing/node`,
    );
  });

  it("prefers RUNNER_TEMP over TMPDIR in resolveTempRoot", () => {
    expect(
      resolveTempRoot({
        RUNNER_TEMP: "/runner/tmp",
        TMPDIR: "/fallback/tmp",
      }),
    ).toBe("/runner/tmp");
    expect(resolveTempRoot({ TMPDIR: "/fallback/tmp" })).toBe("/fallback/tmp");
  });

  it("reads local Convex config with site or siteProxy ports and dashboard port", () => {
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

    const dashboardPath = path.join(dir, "dashboard.json");
    fs.writeFileSync(dashboardPath, JSON.stringify({ port: 6790 }), "utf8");
    expect(readLocalDashboardPort(dashboardPath)).toBe(6790);
    expect(
      readLocalDashboardPort(path.join(dir, "missing.json")),
    ).toBeUndefined();
  });

  it("writes unified diff via git diff --no-index when API spec drifts", () => {
    const dir = makeTempDir();
    const committedPath = path.join(dir, "committed.ts");
    const generatedPath = path.join(dir, "generated.ts");
    fs.writeFileSync(committedPath, "export const a = 1;\n", "utf8");
    fs.writeFileSync(generatedPath, "export const a = 1;\n", "utf8");

    expect(() =>
      verifyApiSpecMatches(committedPath, generatedPath),
    ).not.toThrow();

    fs.writeFileSync(generatedPath, "export const a = 2;\n", "utf8");
    let stderrOutput = "";
    const writeSpy = vi
      .spyOn(process.stderr, "write")
      .mockImplementation((chunk) => {
        stderrOutput += String(chunk);
        return true;
      });

    try {
      expect(() => verifyApiSpecMatches(committedPath, generatedPath)).toThrow(
        /api-spec\/api\.ts is out of date/,
      );
    } finally {
      writeSpy.mockRestore();
    }

    expect(stderrOutput).toContain("-export const a = 1;");
    expect(stderrOutput).toContain("+export const a = 2;");
  });

  it("runs checked commands with shell option and maps error exit codes", () => {
    expect(() =>
      runCommandChecked("exit 0", [], {
        label: "shell ok",
        shell: true,
        stdio: "ignore",
      }),
    ).not.toThrow();

    let caught: unknown;
    try {
      runCommandChecked(process.execPath, ["-e", "process.exit(7)"], {
        label: "node exit",
        stdio: "ignore",
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(Error);
    expect(formatErrorExitCode(caught)).toBe(7);
    expect(formatErrorExitCode(new Error("plain"))).toBe(1);
    expect(formatErrorExitCode("not-an-object")).toBe(1);
  });

  const createFakeConvexWorkspace = (scriptBody: string) => {
    const rootDir = makeTempDir();
    const runnerTemp = makeTempDir();
    const backendDir = path.join(rootDir, "apps", "backend");
    const rootBinDir = path.join(rootDir, "node_modules", ".bin");
    fs.mkdirSync(path.join(backendDir, "convex"), { recursive: true });
    fs.mkdirSync(rootBinDir, { recursive: true });
    fs.writeFileSync(
      path.join(rootDir, "package.json"),
      JSON.stringify({ name: "root", workspaces: ["apps/*"] }),
      "utf8",
    );
    fs.writeFileSync(
      path.join(backendDir, "package.json"),
      JSON.stringify({ name: "@pet-sitting/backend" }),
      "utf8",
    );
    fs.writeFileSync(path.join(backendDir, "tsconfig.json"), "{}", "utf8");
    const fakeConvex = path.join(rootBinDir, "convex");
    fs.writeFileSync(fakeConvex, `#!${process.execPath}\n${scriptBody}\n`, {
      mode: 0o755,
    });
    return { backendDir, fakeConvex, runnerTemp };
  };

  it("runs and cleans up ephemeral Convex workspace in-process on success and failure", async () => {
    const markerFile = path.join(makeTempDir(), "workdir.txt");
    const okWorkspace = createFakeConvexWorkspace(
      `const fs = require("node:fs"); fs.writeFileSync(${JSON.stringify(markerFile)}, process.cwd());`,
    );

    await runWithEphemeralConvexBackend({
      backendDir: okWorkspace.backendDir,
      baseEnv: { ...process.env, RUNNER_TEMP: okWorkspace.runnerTemp },
      cloudPort: "3292",
      extraEnv: ({ workDir }) => ({ CUSTOM_WORK_DIR: workDir }),
      label: "fake convex ok",
      selfPath: okWorkspace.fakeConvex,
      sitePort: "3293",
      typecheck: "disable",
      workspacePrefix: "in-process-ok.",
    });

    const recordedWorkDir = fs.readFileSync(markerFile, "utf8");
    expect(recordedWorkDir.startsWith(okWorkspace.runnerTemp)).toBe(true);
    expect(fs.existsSync(recordedWorkDir)).toBe(false);

    const failWorkspace = createFakeConvexWorkspace("process.exit(3);");
    let caught: unknown;
    try {
      await runWithEphemeralConvexBackend({
        backendDir: failWorkspace.backendDir,
        baseEnv: { ...process.env, RUNNER_TEMP: failWorkspace.runnerTemp },
        cloudPort: "3294",
        label: "fake convex fail",
        selfPath: failWorkspace.fakeConvex,
        sitePort: "3295",
        typecheck: "enable",
        workspacePrefix: "in-process-fail.",
      });
    } catch (error) {
      caught = error;
    }

    expect(formatErrorExitCode(caught)).toBe(3);
    expect(fs.readdirSync(failWorkspace.runnerTemp)).toEqual([]);
  });

  it("cleans up ephemeral workspace directory when terminated by SIGTERM", async () => {
    const { backendDir, fakeConvex, runnerTemp } = createFakeConvexWorkspace(
      'process.stdout.write("READY:" + process.cwd() + "\\n");\nprocess.on("SIGTERM", () => process.exit(143));\nsetInterval(() => {}, 1000);',
    );

    const workspaceModuleUrl = new URL("./workspace.ts", import.meta.url).href;
    const harnessCode = `
      import { runWithEphemeralConvexBackend, formatErrorExitCode } from ${JSON.stringify(workspaceModuleUrl)};
      try {
        await runWithEphemeralConvexBackend({
          backendDir: ${JSON.stringify(backendDir)},
          cloudPort: "3290",
          label: "fake convex",
          selfPath: ${JSON.stringify(fakeConvex)},
          sitePort: "3291",
          typecheck: "disable",
          workspacePrefix: "sigterm-cleanup-test.",
        });
      } catch (error) {
        process.exitCode = formatErrorExitCode(error);
      }
    `;

    const child = spawn(
      process.execPath,
      ["--input-type=module", "-e", harnessCode],
      {
        env: {
          ...process.env,
          RUNNER_TEMP: runnerTemp,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );

    let createdWorkDir = "";
    const exitCode = await new Promise<null | number>((resolve, reject) => {
      let stdout = "";
      child.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
        const match = /^READY:(.+)$/m.exec(stdout);
        if (match?.[1] && createdWorkDir.length === 0) {
          createdWorkDir = match[1].trim();
          child.kill("SIGTERM");
        }
      });
      child.once("error", reject);
      child.once("close", (code) => {
        resolve(code);
      });
    });

    expect(createdWorkDir.startsWith(runnerTemp)).toBe(true);
    expect(fs.existsSync(createdWorkDir)).toBe(false);
    expect(exitCode).toBe(143);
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
