import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach } from "vitest";

export const useTempDirs = (prefix: string): { makeTempDir: () => string } => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        fs.rmSync(dir, { force: true, recursive: true });
      }
    }
  });

  const makeTempDir = (): string => {
    const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), prefix));
    tempDirs.push(dir);
    return dir;
  };

  return { makeTempDir };
};
