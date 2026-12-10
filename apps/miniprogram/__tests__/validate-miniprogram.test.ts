import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const WORKSPACE_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const REPO_ROOT = path.resolve(WORKSPACE_DIR, "..", "..");
const VALIDATOR_SCRIPT = path.join(
  REPO_ROOT,
  "scripts",
  "validate-miniprogram.mjs",
);
const REAL_MINIPROGRAM_DIR = path.join(WORKSPACE_DIR, "miniprogram");

const tempDirs: string[] = [];

const makeMinimalFixture = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mp-validate-test-"));
  tempDirs.push(dir);

  fs.mkdirSync(path.join(dir, "pages", "home"), { recursive: true });
  fs.mkdirSync(path.join(dir, "components", "badge"), { recursive: true });
  fs.mkdirSync(path.join(dir, "utils"), { recursive: true });

  fs.writeFileSync(path.join(dir, "app.js"), "App({});\n");
  fs.writeFileSync(path.join(dir, "app.wxss"), "");
  fs.writeFileSync(
    path.join(dir, "app.json"),
    JSON.stringify({
      pages: ["pages/home/index"],
      usingComponents: {
        badge: "/components/badge/index",
      },
    }),
  );
  fs.writeFileSync(
    path.join(dir, "project.config.json"),
    JSON.stringify({
      appid: "wx1234567890",
      setting: { enhance: true, es6: true },
    }),
  );
  fs.writeFileSync(
    path.join(dir, "sitemap.json"),
    JSON.stringify({ rules: [] }),
  );
  fs.writeFileSync(
    path.join(dir, "utils", "helper.js"),
    "export const ok = true;\n",
  );
  fs.writeFileSync(
    path.join(dir, "pages", "home", "index.js"),
    'import { ok } from "../../utils/helper.js";\nPage({ data: { ok } });\n',
  );
  fs.writeFileSync(path.join(dir, "pages", "home", "index.json"), "{}");
  fs.writeFileSync(
    path.join(dir, "pages", "home", "index.wxml"),
    '<view><image src="/a.png" /><text>{{ok}}</text></view>',
  );
  fs.writeFileSync(path.join(dir, "pages", "home", "index.wxss"), "");
  fs.writeFileSync(
    path.join(dir, "components", "badge", "index.js"),
    "Component({});\n",
  );
  fs.writeFileSync(
    path.join(dir, "components", "badge", "index.json"),
    '{"component":true}',
  );
  fs.writeFileSync(
    path.join(dir, "components", "badge", "index.wxml"),
    "<view></view>",
  );
  fs.writeFileSync(path.join(dir, "components", "badge", "index.wxss"), "");

  return dir;
};

const runValidator = (targetDir: string) =>
  execFileSync(process.execPath, [VALIDATOR_SCRIPT, targetDir], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

describe("scripts/validate-miniprogram.mjs", () => {
  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();

      if (dir) {
        fs.rmSync(dir, { force: true, recursive: true });
      }
    }
  });

  it("validates the migrated apps/miniprogram/miniprogram project", () => {
    const output = runValidator(REAL_MINIPROGRAM_DIR);
    expect(output).toContain("Mini program checks OK:");
    expect(output).toContain("19 pages");
    expect(output).toContain("21 WXML files");
    expect(output).toContain("25 JS files");
  });

  it("rejects unclosed WXML tags, missing page files, and invalid ESM imports", () => {
    const wxmlDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(wxmlDir, "pages", "home", "index.wxml"),
      "<view><text>broken</view>",
    );
    expect(() => runValidator(wxmlDir)).toThrow();

    const missingPageDir = makeMinimalFixture();
    fs.rmSync(path.join(missingPageDir, "pages", "home", "index.wxss"));
    expect(() => runValidator(missingPageDir)).toThrow();

    const bareImportDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(bareImportDir, "pages", "home", "index.js"),
      'import lodash from "lodash";\nPage({ data: { lodash } });\n',
    );
    expect(() => runValidator(bareImportDir)).toThrow();

    const disabledEs6Dir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(disabledEs6Dir, "project.config.json"),
      JSON.stringify({
        appid: "wx1234567890",
        setting: { enhance: false, es6: true },
      }),
    );
    expect(() => runValidator(disabledEs6Dir)).toThrow();

    const omittedSettingDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(omittedSettingDir, "project.config.json"),
      JSON.stringify({
        appid: "wx1234567890",
        setting: { es6: true },
      }),
    );
    expect(() => runValidator(omittedSettingDir)).toThrow();
  });
});
