import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";

import {
  resolveMonorepoRoot,
  resolvePlaywrightBin,
  resolveWorkspaceBin,
  resolveWorkspacePaths,
} from "@/lib/workspace-paths";

const tempDirs: string[] = [];

const createTempMonorepo = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pet-sitting-e2e-paths-"));
  tempDirs.push(dir);
  fs.writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({ name: "pet-sitting", workspaces: ["apps/*", "e2e"] }),
    "utf8",
  );
  fs.mkdirSync(path.join(dir, "apps", "backend"), { recursive: true });
  fs.mkdirSync(path.join(dir, "apps", "web"), { recursive: true });
  fs.mkdirSync(path.join(dir, "apps", "admin"), { recursive: true });
  fs.mkdirSync(path.join(dir, "e2e", "lib"), { recursive: true });
  return dir;
};

const writeFakeBin = (baseDir: string, name: string): string => {
  const binPath = path.join(baseDir, "node_modules", ".bin", name);
  fs.mkdirSync(path.dirname(binPath), { recursive: true });
  fs.writeFileSync(binPath, "#!/bin/sh\n", "utf8");
  return binPath;
};

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();

    if (dir) {
      fs.rmSync(dir, { force: true, recursive: true });
    }
  }
});

describe("workspace-paths", () => {
  test("resolves monorepo root and default workspace paths from nested e2e directories", () => {
    const root = createTempMonorepo();
    const nestedDir = path.join(root, "e2e", "lib");

    expect(resolveMonorepoRoot(nestedDir)).toBe(root);
    expect(resolveWorkspacePaths(nestedDir, {})).toEqual({
      adminDir: path.join(root, "apps", "admin"),
      backendDir: path.join(root, "apps", "backend"),
      e2eDir: path.join(root, "e2e"),
      monorepoRoot: root,
      webDir: path.join(root, "apps", "web"),
    });
  });

  test("honors explicit workspace path overrides", () => {
    const root = createTempMonorepo();
    const paths = resolveWorkspacePaths(path.join(root, "e2e"), {
      ADMIN_WORKSPACE_DIR: "custom/admin",
      BACKEND_WORKSPACE_DIR: "custom/backend",
      WEB_WORKSPACE_DIR: "custom/web",
    });

    expect(paths.adminDir).toBe(path.join(root, "custom", "admin"));
    expect(paths.backendDir).toBe(path.join(root, "custom", "backend"));
    expect(paths.webDir).toBe(path.join(root, "custom", "web"));
  });

  test("resolves hoisted root playwright binary and prefers workspace-local binary when present", () => {
    const root = createTempMonorepo();
    const e2eDir = path.join(root, "e2e");
    const hoistedBin = writeFakeBin(root, "playwright");

    expect(resolvePlaywrightBin(path.join(e2eDir, "lib"), "linux")).toBe(
      hoistedBin,
    );

    const localBin = writeFakeBin(e2eDir, "playwright");

    expect(resolvePlaywrightBin(path.join(e2eDir, "lib"), "linux")).toBe(
      localBin,
    );
  });

  test("throws an actionable error when a binary is missing", () => {
    const root = createTempMonorepo();

    expect(() =>
      resolveWorkspaceBin(
        "playwright",
        [path.join(root, "e2e"), root],
        "linux",
      ),
    ).toThrow(/npm ci/i);
  });
});
