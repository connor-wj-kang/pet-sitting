import { execFileSync, spawnSync } from "node:child_process";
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
const COMPILE_CHECK_SCRIPT = path.join(
  REPO_ROOT,
  "scripts",
  "check-miniprogram-compile.ts",
);

const tempDirs: string[] = [];

const makeTempDir = (prefix: string): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

const makeMinimalProject = (): string => {
  const dir = makeTempDir("mp-compile-proj-");

  fs.mkdirSync(path.join(dir, "pages", "home"), { recursive: true });
  fs.mkdirSync(path.join(dir, "utils"), { recursive: true });

  fs.writeFileSync(path.join(dir, "app.ts"), "App({});\n");
  fs.writeFileSync(path.join(dir, "app.wxss"), "");
  fs.writeFileSync(
    path.join(dir, "app.json"),
    JSON.stringify({
      componentFramework: "glass-easel",
      lazyCodeLoading: "requiredComponents",
      pages: ["pages/home/index"],
      renderer: "skyline",
      rendererOptions: {
        skyline: {
          defaultContentBox: true,
          defaultDisplayBlock: true,
          disableABTest: true,
          sdkVersionBegin: "3.1.0",
          sdkVersionEnd: "15.255.255",
        },
      },
      window: {
        navigationStyle: "custom",
      },
    }),
  );
  fs.writeFileSync(
    path.join(dir, "project.config.json"),
    JSON.stringify({
      appid: "wx1234567890",
      compileType: "miniprogram",
      setting: {
        enhance: true,
        es6: true,
        ignoreUploadUnusedFiles: true,
        minified: true,
        minifyWXML: true,
        minifyWXSS: true,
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
    "export const ok = true;\n",
  );
  fs.writeFileSync(
    path.join(dir, "pages", "home", "index.ts"),
    'import { ok } from "../../utils/helper.js";\nPage({ data: { ok } });\n',
  );
  fs.writeFileSync(path.join(dir, "pages", "home", "index.json"), "{}");
  fs.writeFileSync(
    path.join(dir, "pages", "home", "index.wxml"),
    '<view><scroll-view type="list" scroll-y>{{ok}}</scroll-view></view>',
  );
  fs.writeFileSync(path.join(dir, "pages", "home", "index.wxss"), "");

  return dir;
};

const makeFakeMiniprogramCiDir = (options: {
  analysisEmpty?: boolean;
  compiledOverrides?: Record<string, string>;
  compileError?: string;
  qualityOverrides?: Array<{ name: string; success: boolean; text: string }>;
}): string => {
  const ciDir = makeTempDir("mp-fake-ci-");
  const pkgRoot = path.join(ciDir, "node_modules", "miniprogram-ci");
  const configDir = path.join(pkgRoot, "dist", "config");
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(
    path.join(ciDir, "package.json"),
    JSON.stringify({ name: "fake-ci-prefix", private: true }),
  );
  fs.writeFileSync(
    path.join(pkgRoot, "package.json"),
    JSON.stringify({
      main: "index.cjs",
      name: "miniprogram-ci",
      version: "2.1.31",
    }),
  );
  fs.writeFileSync(
    path.join(configDir, "config.js"),
    "module.exports = { DefaultProjectAttr: { appid: 'wx1234567890' } };\n",
  );

  const defaultCompiled: Record<string, string> = {
    "app.js": "App({});",
    "app.json": JSON.stringify({
      lazyCodeLoading: "requiredComponents",
      pages: ["pages/home/index"],
    }),
    "app.wxss": "",
    "pages/home/index.js": "Page({});",
    "pages/home/index.json": "{}",
    "pages/home/index.wxml": "<view>{{ok}}</view>",
    "pages/home/index.wxss": "",
    "project.config.json": JSON.stringify({ appid: "wx1234567890" }),
    "sitemap.json": JSON.stringify({ rules: [] }),
    "utils/helper.js": "exports.ok = true;",
  };
  const compiledMap = options.compiledOverrides ?? defaultCompiled;
  const qualityList = options.qualityOverrides ?? [
    { name: "PACKAGE_SIZE_LIMIT", success: true, text: "OK" },
    { name: "JS_COMPRESS_OPEN", success: true, text: "OK" },
    { name: "WXML_COMPRESS_OPEN", success: true, text: "OK" },
    { name: "WXSS_COMPRESS_OPEN", success: true, text: "OK" },
    { name: "LAZYCODE_LOADING_OPEN", success: true, text: "OK" },
    {
      name: "IMAGE_AND_AUDIO_LIMIT",
      success: false,
      text: "Picture and audio resources size exceeds 200 K",
    },
    { name: "CONTAINS_UNUSED_CODES", success: true, text: "OK" },
  ];

  const stubSource = `
const fs = require("node:fs");
const path = require("node:path");
const COMPILED = ${JSON.stringify(compiledMap)};
const QUALITY = ${JSON.stringify(qualityList)};
const COMPILE_ERROR = ${JSON.stringify(options.compileError ?? null)};
const ANALYSIS_EMPTY = ${JSON.stringify(Boolean(options.analysisEmpty))};

class Project {
  constructor(opts) {
    this.opts = opts;
    this.projectPath = opts.projectPath;
  }
}

module.exports = {
  Project,
  proxy: () => {},
  upload: async () => ({}),
  preview: async () => ({}),
  getDevSourceMap: async () => ({}),
  getCompiledResult: async (opts) => {
    if (COMPILE_ERROR) {
      throw new Error(COMPILE_ERROR);
    }
    fs.mkdirSync(path.join(process.cwd(), "deadbeef0123456789abcdef01234567"), {
      recursive: true,
    });
    if (typeof opts.project.opts.attr === "function") {
      await opts.project.opts.attr();
    }
    return COMPILED;
  },
  analyseCode: async (project) => {
    const configPath = path.join(project.projectPath, "project.config.json");
    const cfg = JSON.parse(fs.readFileSync(configPath, "utf8"));
    if (!cfg.setting || cfg.setting.minified !== true) {
      throw new Error("Expected real source project.config.json in materialized directory");
    }
    if (ANALYSIS_EMPTY) {
      return { files: [], modules: [] };
    }
    return {
      files: Object.keys(COMPILED).map((filePath) => ({ path: filePath, size: 10 })),
      modules: [{ id: "app.js" }],
    };
  },
  checkCodeQuality: async () => QUALITY,
};
`;

  fs.writeFileSync(path.join(pkgRoot, "index.cjs"), stubSource);
  return ciDir;
};

describe("scripts/check-miniprogram-compile.ts", () => {
  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();

      if (dir) {
        fs.rmSync(dir, { force: true, recursive: true });
      }
    }
  });

  it("passes offline compile, dependency analysis, and hard quality checks while reporting advisories and step summary", () => {
    const projectDir = makeMinimalProject();
    const ciDir = makeFakeMiniprogramCiDir({});
    const summaryDir = makeTempDir("mp-summary-");
    const summaryPath = path.join(summaryDir, "summary.md");

    const callerCwd = makeTempDir("mp-caller-cwd-");

    const stdout = execFileSync(
      process.execPath,
      [COMPILE_CHECK_SCRIPT, projectDir, "--json", "--threads", "1"],
      {
        cwd: callerCwd,
        encoding: "utf8",
        env: {
          ...process.env,
          GITHUB_STEP_SUMMARY: summaryPath,
          MINIPROGRAM_CI_DIR: ciDir,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );

    expect(fs.readdirSync(callerCwd)).toEqual([]);

    const report = JSON.parse(stdout) as {
      advisories: string[];
      analysisFileCount: number;
      analysisModuleCount: number;
      appid: string;
      compiledFileCount: number;
      errors: string[];
    };

    expect(report.appid).toBe("wx1234567890");
    expect(report.compiledFileCount).toBe(10);
    expect(report.analysisFileCount).toBe(10);
    expect(report.analysisModuleCount).toBe(1);
    expect(report.errors).toEqual([]);
    expect(report.advisories).toEqual([
      "IMAGE_AND_AUDIO_LIMIT: Picture and audio resources size exceeds 200 K",
    ]);

    const summary = fs.readFileSync(summaryPath, "utf8");
    expect(summary).toContain("## MiniProgram Offline Compile & Quality Check");
    expect(summary).toContain("| `IMAGE_AND_AUDIO_LIMIT` | WARN |");
    expect(summary).toContain("| `PACKAGE_SIZE_LIMIT` | PASS |");
  });

  it("fails when --strict-media-limit is enabled and IMAGE_AND_AUDIO_LIMIT fails", () => {
    const projectDir = makeMinimalProject();
    const ciDir = makeFakeMiniprogramCiDir({});

    const result = spawnSync(
      process.execPath,
      [COMPILE_CHECK_SCRIPT, projectDir, "--strict-media-limit"],
      {
        encoding: "utf8",
        env: { ...process.env, MINIPROGRAM_CI_DIR: ciDir },
      },
    );

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("IMAGE_AND_AUDIO_LIMIT");
  });

  it("fails when an unreachable TypeScript module is omitted from compiled output", () => {
    const projectDir = makeMinimalProject();
    fs.writeFileSync(
      path.join(projectDir, "utils", "orphan.ts"),
      "export const dead = true;\n",
    );
    const ciDir = makeFakeMiniprogramCiDir({});

    const result = spawnSync(
      process.execPath,
      [COMPILE_CHECK_SCRIPT, projectDir],
      {
        encoding: "utf8",
        env: { ...process.env, MINIPROGRAM_CI_DIR: ciDir },
      },
    );

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Unreachable TypeScript modules");
    expect(result.stderr).toContain("utils/orphan.ts");
  });

  it("allows undeclared dormant legacy pages on disk while failing when an active module fails to compile", () => {
    const projectDir = makeMinimalProject();
    fs.mkdirSync(path.join(projectDir, "pages", "legacy"), { recursive: true });
    fs.writeFileSync(
      path.join(projectDir, "utils", "legacy-only.ts"),
      "export const legacyFlag = true;\n",
    );
    fs.writeFileSync(
      path.join(projectDir, "pages", "legacy", "index.ts"),
      'import { legacyFlag } from "../../utils/legacy-only.js";\nPage({ data: { legacyFlag } });\n',
    );
    fs.writeFileSync(
      path.join(projectDir, "pages", "legacy", "index.json"),
      "{}",
    );
    fs.writeFileSync(
      path.join(projectDir, "pages", "legacy", "index.wxml"),
      '<view><scroll-view type="list" scroll-y>{{legacyFlag}}</scroll-view></view>',
    );
    fs.writeFileSync(
      path.join(projectDir, "pages", "legacy", "index.wxss"),
      "",
    );

    const dormantOkCiDir = makeFakeMiniprogramCiDir({});
    const dormantResult = spawnSync(
      process.execPath,
      [COMPILE_CHECK_SCRIPT, projectDir],
      {
        encoding: "utf8",
        env: { ...process.env, MINIPROGRAM_CI_DIR: dormantOkCiDir },
      },
    );
    expect(dormantResult.status).toBe(0);
    expect(dormantResult.stdout).toContain("MiniProgram offline compile OK:");

    const missingActiveCiDir = makeFakeMiniprogramCiDir({
      compiledOverrides: {
        "app.js": "App({});",
        "app.json": JSON.stringify({
          lazyCodeLoading: "requiredComponents",
          pages: ["pages/home/index"],
        }),
        "app.wxss": "",
        "pages/home/index.js": "Page({});",
        "pages/home/index.json": "{}",
        "pages/home/index.wxml": "<view>{{ok}}</view>",
        "pages/home/index.wxss": "",
        "project.config.json": JSON.stringify({ appid: "wx1234567890" }),
        "sitemap.json": JSON.stringify({ rules: [] }),
      },
    });
    const missingActiveResult = spawnSync(
      process.execPath,
      [COMPILE_CHECK_SCRIPT, projectDir],
      {
        encoding: "utf8",
        env: { ...process.env, MINIPROGRAM_CI_DIR: missingActiveCiDir },
      },
    );
    expect(missingActiveResult.status).toBe(1);
    expect(missingActiveResult.stderr).toContain(
      "Unreachable TypeScript modules",
    );
    expect(missingActiveResult.stderr).toContain("utils/helper.ts");
  });

  it("fails on hard WeChat Code Quality errors, empty analysis graphs, or compiler errors", () => {
    const projectDir = makeMinimalProject();

    const hardFailCiDir = makeFakeMiniprogramCiDir({
      qualityOverrides: [
        {
          name: "PACKAGE_SIZE_LIMIT",
          success: false,
          text: "Main package size exceeds 1.5 M",
        },
      ],
    });
    const hardFail = spawnSync(
      process.execPath,
      [COMPILE_CHECK_SCRIPT, projectDir],
      {
        encoding: "utf8",
        env: { ...process.env, MINIPROGRAM_CI_DIR: hardFailCiDir },
      },
    );
    expect(hardFail.status).toBe(1);
    expect(hardFail.stderr).toContain("PACKAGE_SIZE_LIMIT");

    const emptyGraphCiDir = makeFakeMiniprogramCiDir({ analysisEmpty: true });
    const emptyGraph = spawnSync(
      process.execPath,
      [COMPILE_CHECK_SCRIPT, projectDir],
      {
        encoding: "utf8",
        env: { ...process.env, MINIPROGRAM_CI_DIR: emptyGraphCiDir },
      },
    );
    expect(emptyGraph.status).toBe(1);
    expect(emptyGraph.stderr).toContain("empty dependency graph");

    const compileErrorCiDir = makeFakeMiniprogramCiDir({
      compileError: "summer-wxss: Unclosed block",
    });
    const compileFail = spawnSync(
      process.execPath,
      [COMPILE_CHECK_SCRIPT, projectDir],
      {
        encoding: "utf8",
        env: { ...process.env, MINIPROGRAM_CI_DIR: compileErrorCiDir },
      },
    );
    expect(compileFail.status).toBe(1);
    expect(compileFail.stderr).toContain("summer-wxss: Unclosed block");
  });
});
