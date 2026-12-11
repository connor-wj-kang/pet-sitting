import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";

import {
  assertWorkspaceReady,
  formatErrorExitCode,
  parseForwardedPlaywrightArgs,
  parseFullstackArgs,
  parseSuiteArgs,
  resolveUseProdServer,
  runCommandChecked,
} from "@/lib/cli";

const tempDirs: string[] = [];

const createTempDir = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pet-sitting-e2e-cli-"));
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

describe("e2e cli helpers", () => {
  test("parses fullstack CLI flags and forwards trailing playwright arguments", () => {
    expect(parseFullstackArgs([])).toEqual({
      help: false,
      playwrightArgs: [],
      prod: false,
      skipBackendSpecCheck: false,
      skipBuild: false,
    });

    expect(
      parseFullstackArgs([
        "--prod",
        "--skip-build",
        "--skip-backend-spec-check",
        "--grep",
        "lead",
        "--",
        "--help",
        "--prod",
      ]),
    ).toEqual({
      help: false,
      playwrightArgs: ["--grep", "lead", "--help", "--prod"],
      prod: true,
      skipBackendSpecCheck: true,
      skipBuild: true,
    });

    expect(parseFullstackArgs(["-h"]).help).toBe(true);
    expect(parseFullstackArgs(["--help"]).help).toBe(true);
  });

  test("parses suite CLI flags, first valid suite name, and forwarded arguments", () => {
    expect(parseSuiteArgs([])).toEqual({
      help: false,
      playwrightArgs: [],
      prod: false,
      skipBuild: false,
      suite: "",
    });

    expect(
      parseSuiteArgs([
        "web",
        "--prod",
        "--skip-build",
        "admin",
        "--",
        "--help",
        "--prod",
      ]),
    ).toEqual({
      help: false,
      playwrightArgs: ["admin", "--help", "--prod"],
      prod: true,
      skipBuild: true,
      suite: "web",
    });

    expect(parseSuiteArgs(["admin", "-h"])).toEqual({
      help: true,
      playwrightArgs: [],
      prod: false,
      skipBuild: false,
      suite: "admin",
    });
  });

  test("parses forwarded playwright JSON args and rejects invalid payloads", () => {
    expect(parseForwardedPlaywrightArgs(undefined)).toEqual([]);
    expect(parseForwardedPlaywrightArgs("")).toEqual([]);
    expect(
      parseForwardedPlaywrightArgs(JSON.stringify(["--grep", "smoke"])),
    ).toEqual(["--grep", "smoke"]);

    expect(() => parseForwardedPlaywrightArgs("{}")).toThrow(
      /JSON string array/,
    );
    expect(() => parseForwardedPlaywrightArgs("[1, 2]")).toThrow(
      /JSON string array/,
    );
  });

  test("validates workspace directories, node_modules, and required files", () => {
    const root = createTempDir();
    const appDir = path.join(root, "apps", "web");

    expect(() =>
      assertWorkspaceReady("@pet-sitting/web", appDir, root, ["package.json"]),
    ).toThrow(/Missing workspace/);

    fs.mkdirSync(appDir, { recursive: true });
    expect(() =>
      assertWorkspaceReady("@pet-sitting/web", appDir, root, ["package.json"]),
    ).toThrow(/Dependencies not installed/);

    fs.mkdirSync(path.join(root, "node_modules"), { recursive: true });
    expect(() =>
      assertWorkspaceReady("@pet-sitting/web", appDir, root, ["package.json"]),
    ).toThrow(/was not found/);

    fs.writeFileSync(path.join(appDir, "package.json"), "{}", "utf8");
    expect(() =>
      assertWorkspaceReady("@pet-sitting/web", appDir, root, ["package.json"]),
    ).not.toThrow();

    fs.rmSync(path.join(root, "node_modules"), {
      force: true,
      recursive: true,
    });
    fs.mkdirSync(path.join(appDir, "node_modules"), { recursive: true });
    expect(() =>
      assertWorkspaceReady("@pet-sitting/web", appDir, root, ["package.json"]),
    ).not.toThrow();
  });

  test("respects explicit PLAYWRIGHT_USE_PROD_SERVER even when CI is set", () => {
    expect(resolveUseProdServer({})).toBe(false);
    expect(resolveUseProdServer({ CI: "true" })).toBe(true);
    expect(
      resolveUseProdServer({ CI: "true", PLAYWRIGHT_USE_PROD_SERVER: "0" }),
    ).toBe(false);
    expect(resolveUseProdServer({ PLAYWRIGHT_USE_PROD_SERVER: "1" })).toBe(
      true,
    );
  });

  test("extracts integer exit codes and defaults to 1 otherwise", () => {
    expect(
      formatErrorExitCode(Object.assign(new Error("fail"), { exitCode: 7 })),
    ).toBe(7);
    expect(formatErrorExitCode(new Error("plain"))).toBe(1);
    expect(
      formatErrorExitCode(Object.assign(new Error("float"), { exitCode: 1.5 })),
    ).toBe(1);
    expect(formatErrorExitCode("boom")).toBe(1);
    expect(formatErrorExitCode(null)).toBe(1);
  });

  test("runs child commands and surfaces spawn errors and non-zero exit codes", () => {
    expect(() =>
      runCommandChecked(process.execPath, ["-e", "process.exit(0)"], {
        label: "ok",
        stdio: "pipe",
      }),
    ).not.toThrow();

    let captured: unknown;
    try {
      runCommandChecked(process.execPath, ["-e", "process.exit(9)"], {
        label: "fail-9",
        stdio: "pipe",
      });
    } catch (error: unknown) {
      captured = error;
    }

    expect(captured).toBeInstanceOf(Error);
    expect(formatErrorExitCode(captured)).toBe(9);

    expect(() =>
      runCommandChecked(
        path.join(createTempDir(), "definitely-missing-binary"),
        [],
        {
          label: "missing-bin",
          stdio: "pipe",
        },
      ),
    ).toThrow(/Failed to execute/);
  });
});
