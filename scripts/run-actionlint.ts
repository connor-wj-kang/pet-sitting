import { Buffer } from "node:buffer";
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

import { MONOREPO_ROOT } from "./eslint-workspaces.ts";

type ArchiveSpec = {
  archiveName: string;
  sha256: string;
};

const ACTIONLINT_VERSION = "1.7.12";

const ARCHIVE_SPEC_BY_TARGET: Readonly<Record<string, ArchiveSpec>> = {
  "darwin:arm64": {
    archiveName: `actionlint_${ACTIONLINT_VERSION}_darwin_arm64.tar.gz`,
    sha256: "aba9ced2dee8d27fecca3dc7feb1a7f9a52caefa1eb46f3271ea66b6e0e6953f",
  },
  "darwin:x64": {
    archiveName: `actionlint_${ACTIONLINT_VERSION}_darwin_amd64.tar.gz`,
    sha256: "5b44c3bc2255115c9b69e30efc0fecdf498fdb63c5d58e17084fd5f16324c644",
  },
  "linux:arm64": {
    archiveName: `actionlint_${ACTIONLINT_VERSION}_linux_arm64.tar.gz`,
    sha256: "325e971b6ba9bfa504672e29be93c24981eeb1c07576d730e9f7c8805afff0c6",
  },
  "linux:x64": {
    archiveName: `actionlint_${ACTIONLINT_VERSION}_linux_amd64.tar.gz`,
    sha256: "8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8",
  },
  "win32:arm64": {
    archiveName: `actionlint_${ACTIONLINT_VERSION}_windows_arm64.zip`,
    sha256: "cadcf7ea4efe3a68728893813643cebe1185e5b1d4be5b96245f65c9a4d5ea41",
  },
  "win32:x64": {
    archiveName: `actionlint_${ACTIONLINT_VERSION}_windows_amd64.zip`,
    sha256: "6e7241b51e6817ea6a047693d8e6fed13b31819c9a0dd6c5a726e1592d22f6e9",
  },
};

const getExecutableName = (): string => {
  return process.platform === "win32" ? "actionlint.exe" : "actionlint";
};

const getArchiveSpec = (): ArchiveSpec => {
  const key = `${process.platform}:${process.arch}`;
  const spec = ARCHIVE_SPEC_BY_TARGET[key];

  if (!spec) {
    throw new Error(
      `Unsupported platform/architecture "${key}" for pinned actionlint v${ACTIONLINT_VERSION}. Install actionlint manually and set ACTIONLINT_BIN.`,
    );
  }

  return spec;
};

const extractBinary = (archivePath: string, extractDir: string): void => {
  if (archivePath.endsWith(".zip")) {
    execFileSync(
      "powershell",
      [
        "-NoProfile",
        "-Command",
        `Expand-Archive -Path '${archivePath}' -DestinationPath '${extractDir}' -Force`,
      ],
      { stdio: "inherit" },
    );
    return;
  }

  execFileSync("tar", ["-xzf", archivePath, "-C", extractDir], {
    stdio: "inherit",
  });
};

const ensureActionlintBinary = async (): Promise<string> => {
  const envOverride = process.env.ACTIONLINT_BIN?.trim();

  if (envOverride) {
    return envOverride;
  }

  const executableName = getExecutableName();
  const cacheDir = path.join(
    MONOREPO_ROOT,
    "node_modules",
    ".cache",
    "actionlint",
    ACTIONLINT_VERSION,
  );
  const cachedBinary = path.join(cacheDir, executableName);

  if (fs.existsSync(cachedBinary)) {
    return cachedBinary;
  }

  const { archiveName, sha256 } = getArchiveSpec();
  const downloadUrl = `https://github.com/rhysd/actionlint/releases/download/v${ACTIONLINT_VERSION}/${archiveName}`;
  const response = await globalThis.fetch(downloadUrl);

  if (!response.ok) {
    throw new Error(
      `Failed to download actionlint v${ACTIONLINT_VERSION} from ${downloadUrl} (HTTP ${String(response.status)}).`,
    );
  }

  const archiveBytes = Buffer.from(await response.arrayBuffer());
  const actualSha256 = crypto
    .createHash("sha256")
    .update(archiveBytes)
    .digest("hex");

  if (actualSha256 !== sha256) {
    throw new Error(
      `Checksum mismatch for ${archiveName}: expected ${sha256}, got ${actualSha256}.`,
    );
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "actionlint-install-"));

  try {
    const archivePath = path.join(tempDir, archiveName);
    const extractDir = path.join(tempDir, "extract");
    fs.mkdirSync(extractDir, { recursive: true });
    fs.writeFileSync(archivePath, archiveBytes);

    extractBinary(archivePath, extractDir);

    const extractedBinary = path.join(extractDir, executableName);

    if (!fs.existsSync(extractedBinary)) {
      throw new Error(
        `Extracted archive ${archiveName} did not contain ${executableName}.`,
      );
    }

    fs.mkdirSync(cacheDir, { recursive: true });
    fs.copyFileSync(extractedBinary, cachedBinary);

    if (process.platform !== "win32") {
      fs.chmodSync(cachedBinary, 0o755);
    }

    return cachedBinary;
  } finally {
    fs.rmSync(tempDir, { force: true, recursive: true });
  }
};

const main = async (): Promise<void> => {
  const binaryPath = await ensureActionlintBinary();
  const args = process.argv.slice(2);
  const result = spawnSync(binaryPath, args, {
    cwd: MONOREPO_ROOT,
    stdio: "inherit",
  });

  if (result.error) {
    throw result.error;
  }

  process.exitCode = result.status ?? 1;
};

await main();
