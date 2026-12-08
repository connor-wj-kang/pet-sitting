import fs from "node:fs";
import path from "node:path";

type WorkspacePaths = {
  adminDir: string;
  backendDir: string;
  e2eDir: string;
  monorepoRoot: string;
  webDir: string;
};

const hasWorkspacesManifest = (dir: string): boolean => {
  const manifestPath = path.join(dir, "package.json");

  if (!fs.existsSync(manifestPath)) {
    return false;
  }

  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

    return (
      typeof parsed === "object" &&
      parsed !== null &&
      "workspaces" in parsed &&
      Array.isArray(parsed.workspaces)
    );
  } catch {
    return false;
  }
};

export const resolveMonorepoRoot = (startDir = import.meta.dirname): string => {
  let current = path.resolve(startDir);

  while (true) {
    if (hasWorkspacesManifest(current)) {
      return current;
    }

    const parent = path.dirname(current);

    if (parent === current) {
      throw new Error(
        `Unable to locate monorepo root containing package.json workspaces from "${startDir}".`,
      );
    }

    current = parent;
  }
};

export const resolveWorkspaceBin = (
  binName: string,
  searchDirs: readonly string[],
  platform: NodeJS.Platform = process.platform,
): string => {
  const executable = platform === "win32" ? `${binName}.cmd` : binName;
  const candidates = searchDirs.map((dir) =>
    path.join(dir, "node_modules", ".bin", executable),
  );

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    `Binary "${binName}" not found in any of: ${candidates.join(", ")}. Run "npm ci" at the monorepo root first.`,
  );
};

export const resolveWorkspacePaths = (
  startDir = import.meta.dirname,
  env: NodeJS.ProcessEnv = process.env,
): WorkspacePaths => {
  const monorepoRoot = resolveMonorepoRoot(startDir);

  return {
    adminDir: env.ADMIN_WORKSPACE_DIR
      ? path.resolve(monorepoRoot, env.ADMIN_WORKSPACE_DIR)
      : path.join(monorepoRoot, "apps", "admin"),
    backendDir: env.BACKEND_WORKSPACE_DIR
      ? path.resolve(monorepoRoot, env.BACKEND_WORKSPACE_DIR)
      : path.join(monorepoRoot, "apps", "backend"),
    e2eDir: path.join(monorepoRoot, "e2e"),
    monorepoRoot,
    webDir: env.WEB_WORKSPACE_DIR
      ? path.resolve(monorepoRoot, env.WEB_WORKSPACE_DIR)
      : path.join(monorepoRoot, "apps", "web"),
  };
};

export const resolvePlaywrightBin = (
  startDir = import.meta.dirname,
  platform: NodeJS.Platform = process.platform,
): string => {
  const { e2eDir, monorepoRoot } = resolveWorkspacePaths(startDir);

  return resolveWorkspaceBin("playwright", [e2eDir, monorepoRoot], platform);
};
