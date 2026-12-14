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
  "validate-miniprogram.ts",
);
const REAL_MINIPROGRAM_DIR = path.join(WORKSPACE_DIR, "miniprogram");

const tempDirs: string[] = [];

const makeMinimalFixture = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mp-validate-test-"));
  tempDirs.push(dir);

  fs.mkdirSync(path.join(dir, "assets", "icons"), { recursive: true });
  fs.mkdirSync(path.join(dir, "pages", "home"), { recursive: true });
  fs.mkdirSync(path.join(dir, "components", "badge"), { recursive: true });
  fs.mkdirSync(path.join(dir, "utils"), { recursive: true });

  fs.writeFileSync(path.join(dir, "assets", "icons", "paw.svg"), "<svg></svg>");
  fs.writeFileSync(path.join(dir, "app.ts"), "App({});\n");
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
      setting: {
        enhance: true,
        es6: true,
        ignoreUploadUnusedFiles: true,
        useCompilerPlugins: ["typescript"],
      },
    }),
  );
  fs.writeFileSync(
    path.join(dir, "sitemap.json"),
    JSON.stringify({ rules: [] }),
  );
  fs.writeFileSync(
    path.join(dir, "utils", "helper.ts"),
    "export const ok: boolean = true;\n",
  );
  fs.writeFileSync(
    path.join(dir, "pages", "home", "index.ts"),
    'import { ok } from "../../utils/helper.js";\nPage({ data: { ok } });\n',
  );
  fs.writeFileSync(path.join(dir, "pages", "home", "index.json"), "{}");
  fs.writeFileSync(
    path.join(dir, "pages", "home", "index.wxml"),
    '<view><image src="/assets/icons/paw.svg" /><text>{{ok}}</text></view>',
  );
  fs.writeFileSync(path.join(dir, "pages", "home", "index.wxss"), "");
  fs.writeFileSync(
    path.join(dir, "components", "badge", "index.ts"),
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

describe("scripts/validate-miniprogram.ts", () => {
  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();

      if (dir) {
        fs.rmSync(dir, { force: true, recursive: true });
      }
    }
  });

  it("validates the migrated apps/miniprogram/miniprogram TypeScript project", () => {
    const output = runValidator(REAL_MINIPROGRAM_DIR);
    expect(output).toContain("Mini program checks OK:");
    expect(output).toContain("21 pages");
    expect(output).toContain("24 WXML files");
    expect(output).toContain("25 WXSS files");
    expect(output).toContain("33 TS files");
  });

  it("rejects unclosed WXML tags and accepts paired image/textarea tags", () => {
    const wxmlDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(wxmlDir, "pages", "home", "index.wxml"),
      "<view><text>broken</view>",
    );
    expect(() => runValidator(wxmlDir)).toThrow();

    const unclosedVoidDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(unclosedVoidDir, "pages", "home", "index.wxml"),
      '<view><image src="/assets/icons/paw.svg"></view>',
    );
    expect(() => runValidator(unclosedVoidDir)).toThrow();

    const pairedDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(pairedDir, "pages", "home", "index.wxml"),
      '<view><image src="/assets/icons/paw.svg"></image><textarea value="{{ok}}"></textarea></view>',
    );
    expect(runValidator(pairedDir)).toContain("Mini program checks OK:");
  });

  it("rejects WXML wx:for elements missing wx:key", () => {
    const dir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(dir, "pages", "home", "index.wxml"),
      '<view wx:for="{{items}}">{{item}}</view>',
    );
    expect(() => runValidator(dir)).toThrow();
  });

  it("rejects missing static /assets references in WXML", () => {
    const dir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(dir, "pages", "home", "index.wxml"),
      '<view><image src="/assets/icons/missing.svg" /></view>',
    );
    expect(() => runValidator(dir)).toThrow();
  });

  it("rejects WXSS :active pseudo-classes and overflow scrolling without iOS momentum touch", () => {
    const activeDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(activeDir, "app.wxss"),
      ".btn:active { opacity: 0.8; }\n",
    );
    expect(() => runValidator(activeDir)).toThrow();

    const scrollDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(scrollDir, "app.wxss"),
      ".sheet { overflow-y: auto; }\n",
    );
    expect(() => runValidator(scrollDir)).toThrow();

    const validScrollDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(validScrollDir, "app.wxss"),
      ".sheet { overflow-y: auto; -webkit-overflow-scrolling: touch; }\n",
    );
    expect(runValidator(validScrollDir)).toContain("Mini program checks OK:");
  });

  it("rejects border-box <input> styles whose vertical padding collapses content height", () => {
    const missingHeightDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(missingHeightDir, "app.wxss"),
      "input { box-sizing: border-box; }\n.soft-field { width: 100%; padding: 24rpx 28rpx; }\n",
    );
    fs.writeFileSync(
      path.join(missingHeightDir, "pages", "home", "index.wxml"),
      '<view><input class="soft-field" /></view>',
    );
    expect(() => runValidator(missingHeightDir)).toThrow();

    const crushedHeightDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(crushedHeightDir, "app.wxss"),
      "input { box-sizing: border-box; }\n.soft-field { width: 100%; height: 64rpx; padding: 20rpx 28rpx; }\n",
    );
    fs.writeFileSync(
      path.join(crushedHeightDir, "pages", "home", "index.wxml"),
      '<view><input class="soft-field" /></view>',
    );
    expect(() => runValidator(crushedHeightDir)).toThrow();

    const validInputDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(validInputDir, "app.wxss"),
      "input { box-sizing: border-box; }\n.soft-field { width: 100%; height: 88rpx; min-height: 88rpx; padding: 0 28rpx; line-height: 88rpx; }\n",
    );
    fs.writeFileSync(
      path.join(validInputDir, "pages", "home", "index.wxml"),
      '<view><input class="soft-field" /></view>',
    );
    expect(runValidator(validInputDir)).toContain("Mini program checks OK:");
  });

  it("rejects missing page files, subpackage pages, and page-level usingComponents", () => {
    const missingPageDir = makeMinimalFixture();
    fs.rmSync(path.join(missingPageDir, "pages", "home", "index.wxss"));
    expect(() => runValidator(missingPageDir)).toThrow();

    const badSubpkgDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(badSubpkgDir, "app.json"),
      JSON.stringify({
        pages: ["pages/home/index"],
        subpackages: [{ pages: ["detail/index"], root: "subpkg" }],
      }),
    );
    expect(() => runValidator(badSubpkgDir)).toThrow();

    const badPageCompDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(badPageCompDir, "pages", "home", "index.json"),
      JSON.stringify({
        usingComponents: { missing: "../../components/nope/index" },
      }),
    );
    expect(() => runValidator(badPageCompDir)).toThrow();
  });

  it("rejects non-relative imports without npm packing", () => {
    const bareImportDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(bareImportDir, "pages", "home", "index.ts"),
      'import lodash from "lodash";\nPage({ data: { lodash } });\n',
    );
    expect(() => runValidator(bareImportDir)).toThrow();
  });

  it("rejects .ts and extensionless relative import specifiers", () => {
    const tsExtensionImportDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(tsExtensionImportDir, "pages", "home", "index.ts"),
      'import { ok } from "../../utils/helper.ts";\nPage({ data: { ok } });\n',
    );
    expect(() => runValidator(tsExtensionImportDir)).toThrow();

    const extensionlessImportDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(extensionlessImportDir, "pages", "home", "index.ts"),
      'import { ok } from "../../utils/helper";\nPage({ data: { ok } });\n',
    );
    expect(() => runValidator(extensionlessImportDir)).toThrow();
  });

  it("rejects stray .js, .d.ts, non-whitelisted extensions, non-UTF-8 files, and oversized bundles", () => {
    const strayJsDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(strayJsDir, "utils", "stale.js"),
      "export const stale = true;\n",
    );
    expect(() => runValidator(strayJsDir)).toThrow();

    const strayDtsDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(strayDtsDir, "utils", "extra.d.ts"),
      "export type Extra = string;\n",
    );
    expect(() => runValidator(strayDtsDir)).toThrow();

    const badExtDir = makeMinimalFixture();
    fs.writeFileSync(path.join(badExtDir, "README.md"), "# disallowed\n");
    expect(() => runValidator(badExtDir)).toThrow();

    const badUtf8Dir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(badUtf8Dir, "pages", "home", "index.wxml"),
      Buffer.from([0x3c, 0x76, 0x69, 0x65, 0x77, 0x3e, 0xff, 0xfe]),
    );
    expect(() => runValidator(badUtf8Dir)).toThrow();

    const oversizedDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(oversizedDir, "assets", "huge.png"),
      Buffer.alloc(1600 * 1024, 0),
    );
    expect(() => runValidator(oversizedDir)).toThrow();
  });

  it("rejects disabled or omitted es6/enhance, TypeScript plugin, and ignoreUploadUnusedFiles settings", () => {
    const disabledEs6Dir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(disabledEs6Dir, "project.config.json"),
      JSON.stringify({
        appid: "wx1234567890",
        setting: {
          enhance: false,
          es6: true,
          ignoreUploadUnusedFiles: true,
          useCompilerPlugins: ["typescript"],
        },
      }),
    );
    expect(() => runValidator(disabledEs6Dir)).toThrow();

    const omittedSettingDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(omittedSettingDir, "project.config.json"),
      JSON.stringify({
        appid: "wx1234567890",
        setting: {
          es6: true,
          ignoreUploadUnusedFiles: true,
          useCompilerPlugins: ["typescript"],
        },
      }),
    );
    expect(() => runValidator(omittedSettingDir)).toThrow();

    const disabledTsPluginDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(disabledTsPluginDir, "project.config.json"),
      JSON.stringify({
        appid: "wx1234567890",
        setting: {
          enhance: true,
          es6: true,
          ignoreUploadUnusedFiles: true,
          useCompilerPlugins: false,
        },
      }),
    );
    expect(() => runValidator(disabledTsPluginDir)).toThrow();

    const missingUnusedFlagDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(missingUnusedFlagDir, "project.config.json"),
      JSON.stringify({
        appid: "wx1234567890",
        setting: {
          enhance: true,
          es6: true,
          useCompilerPlugins: ["typescript"],
        },
      }),
    );
    expect(() => runValidator(missingUnusedFlagDir)).toThrow();
  });

  it("validates darkmode themeLocation config and @theme variable references", () => {
    const validDarkDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(validDarkDir, "app.json"),
      JSON.stringify({
        darkmode: true,
        pages: ["pages/home/index"],
        themeLocation: "theme.json",
        usingComponents: { badge: "/components/badge/index" },
        window: {
          backgroundColor: "@bgColor",
          backgroundTextStyle: "@bgTxtStyle",
        },
      }),
    );
    fs.writeFileSync(
      path.join(validDarkDir, "theme.json"),
      JSON.stringify({
        dark: { bgColor: "#14110F", bgTxtStyle: "light" },
        light: { bgColor: "#FAF6F0", bgTxtStyle: "dark" },
      }),
    );
    fs.writeFileSync(
      path.join(validDarkDir, "pages", "home", "index.json"),
      JSON.stringify({ backgroundColor: "@bgColor" }),
    );
    expect(runValidator(validDarkDir)).toContain("Mini program checks OK:");

    const missingThemeFileDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(missingThemeFileDir, "app.json"),
      JSON.stringify({
        darkmode: true,
        pages: ["pages/home/index"],
        themeLocation: "theme.json",
      }),
    );
    expect(() => runValidator(missingThemeFileDir)).toThrow(
      /Missing theme config file/,
    );

    const missingVarDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(missingVarDir, "app.json"),
      JSON.stringify({
        darkmode: true,
        pages: ["pages/home/index"],
        themeLocation: "theme.json",
        window: { backgroundColor: "@missingColor" },
      }),
    );
    fs.writeFileSync(
      path.join(missingVarDir, "theme.json"),
      JSON.stringify({
        dark: { bgColor: "#14110F" },
        light: { bgColor: "#FAF6F0" },
      }),
    );
    expect(() => runValidator(missingVarDir)).toThrow(/@missingColor/);

    const missingPageVarDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(missingPageVarDir, "app.json"),
      JSON.stringify({
        darkmode: true,
        pages: ["pages/home/index"],
        themeLocation: "theme.json",
      }),
    );
    fs.writeFileSync(
      path.join(missingPageVarDir, "theme.json"),
      JSON.stringify({
        dark: { bgColor: "#14110F" },
        light: { bgColor: "#FAF6F0" },
      }),
    );
    fs.writeFileSync(
      path.join(missingPageVarDir, "pages", "home", "index.json"),
      JSON.stringify({ backgroundColor: "@pageMissing" }),
    );
    expect(() => runValidator(missingPageVarDir)).toThrow(/@pageMissing/);
  });
});
