import { spawnSync } from "node:child_process";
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
const UPLOAD_SCRIPT = path.join(REPO_ROOT, "scripts", "upload-miniprogram.ts");
const PREVIEW_SCRIPT = path.join(
  REPO_ROOT,
  "scripts",
  "preview-miniprogram.ts",
);

const tempDirs: string[] = [];

const makeTempDir = (prefix: string): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

const makeMinimalProject = (): string => {
  const dir = makeTempDir("mp-release-proj-");

  fs.mkdirSync(path.join(dir, "pages", "home"), { recursive: true });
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
  fs.writeFileSync(path.join(dir, "pages", "home", "index.ts"), "Page({});\n");
  fs.writeFileSync(path.join(dir, "pages", "home", "index.json"), "{}");
  fs.writeFileSync(
    path.join(dir, "pages", "home", "index.wxml"),
    '<view><scroll-view type="list" scroll-y>ok</scroll-view></view>',
  );
  fs.writeFileSync(path.join(dir, "pages", "home", "index.wxss"), "");

  return dir;
};

const makeFakeReleaseCiDir = ({
  appSizeBytes = 920 * 1024,
  recordFile,
}: {
  appSizeBytes?: number;
  recordFile: string;
}): string => {
  const ciDir = makeTempDir("mp-release-ci-");
  const pkgRoot = path.join(ciDir, "node_modules", "miniprogram-ci");
  const configDir = path.join(pkgRoot, "dist", "config");
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(
    path.join(ciDir, "package.json"),
    JSON.stringify({ name: "fake-release-ci", private: true }),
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
    "module.exports = { DefaultProjectAttr: {} };\n",
  );

  const stubSource = `
const fs = require("node:fs");
const RECORD_FILE = ${JSON.stringify(recordFile)};
const APP_SIZE = ${JSON.stringify(appSizeBytes)};

const writeRecord = (entry) => {
  const prev = fs.existsSync(RECORD_FILE)
    ? JSON.parse(fs.readFileSync(RECORD_FILE, "utf8"))
    : [];
  prev.push(entry);
  fs.writeFileSync(RECORD_FILE, JSON.stringify(prev, null, 2));
};

class Project {
  constructor(opts) {
    this.opts = opts;
    writeRecord({
      action: "Project",
      appid: opts.appid,
      ignores: opts.ignores,
      keyExists: fs.existsSync(opts.privateKeyPath),
      privateKeyPath: opts.privateKeyPath,
    });
  }
}

module.exports = {
  Project,
  proxy: (url) => {
    writeRecord({
      action: "proxy",
      url,
    });
  },
  analyseCode: async () => ({ files: [], modules: [] }),
  checkCodeQuality: async () => [],
  getCompiledResult: async () => ({}),
  upload: async (opts) => {
    writeRecord({
      action: "upload",
      desc: opts.desc,
      robot: opts.robot,
      setting: opts.setting,
      threads: opts.threads,
      version: opts.version,
    });
    return {
      subPackageInfo: [
        { name: "__FULL__", size: APP_SIZE },
        { name: "__APP__", size: APP_SIZE },
      ],
    };
  },
  getDevSourceMap: async (opts) => {
    writeRecord({
      action: "getDevSourceMap",
      robot: opts.robot,
      sourceMapSavePath: opts.sourceMapSavePath,
    });
    fs.writeFileSync(opts.sourceMapSavePath, Buffer.from("PK\\x03\\x04fakezip"));
    return {};
  },
  preview: async (opts) => {
    writeRecord({
      action: "preview",
      desc: opts.desc,
      pagePath: opts.pagePath,
      qrcodeFormat: opts.qrcodeFormat,
      qrcodeOutputDest: opts.qrcodeOutputDest,
      robot: opts.robot,
      scene: opts.scene,
      searchQuery: opts.searchQuery,
      setting: opts.setting,
      threads: opts.threads,
      version: opts.version,
    });
    if (opts.qrcodeFormat !== "terminal" && opts.qrcodeOutputDest) {
      fs.writeFileSync(opts.qrcodeOutputDest, Buffer.from("fake-qr-image"));
    }
    return {
      subPackageInfo: [
        { name: "__FULL__", size: APP_SIZE },
        { name: "__APP__", size: APP_SIZE },
      ],
    };
  },
};
`;

  fs.writeFileSync(path.join(pkgRoot, "index.cjs"), stubSource);
  return ciDir;
};

describe("scripts/upload-miniprogram.ts and scripts/preview-miniprogram.ts", () => {
  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();

      if (dir) {
        fs.rmSync(dir, { force: true, recursive: true });
      }
    }
  });

  it("uploads with useProjectConfig, archives SourceMap, writes step summary, and cleans up temp key", () => {
    const projectDir = makeMinimalProject();
    const outDir = makeTempDir("mp-upload-out-");
    const recordFile = path.join(outDir, "record.json");
    const sourceMapPath = path.join(outDir, "artifacts", "sm-1.0.0.zip");
    const summaryPath = path.join(outDir, "summary.md");
    const ciDir = makeFakeReleaseCiDir({ recordFile });

    const result = spawnSync(process.execPath, [UPLOAD_SCRIPT], {
      encoding: "utf8",
      env: {
        ...process.env,
        GITHUB_STEP_SUMMARY: summaryPath,
        MINIPROGRAM_CI_DIR: ciDir,
        MINIPROGRAM_DESC: "release 1.0.0",
        MINIPROGRAM_PROJECT_PATH: projectDir,
        MINIPROGRAM_ROBOT: "1",
        MINIPROGRAM_SOURCEMAP_OUT: sourceMapPath,
        MINIPROGRAM_THREADS: "2",
        MINIPROGRAM_VERSION: "1.0.0",
        WECHAT_MINIPROGRAM_PRIVATE_KEY: "-----BEGIN KEY-----\\nabc\\n-----END",
      },
    });

    expect(result.status).toBe(0);
    expect(fs.existsSync(sourceMapPath)).toBe(true);

    const records = JSON.parse(fs.readFileSync(recordFile, "utf8")) as Array<
      Record<string, unknown>
    >;
    const projectRecord = records.find((r) => r.action === "Project");
    const uploadRecord = records.find((r) => r.action === "upload");
    const smRecord = records.find((r) => r.action === "getDevSourceMap");

    expect(projectRecord?.keyExists).toBe(true);
    expect(projectRecord?.ignores).toContain("project.private.config.json");
    expect(fs.existsSync(String(projectRecord?.privateKeyPath))).toBe(false);
    expect(records.find((r) => r.action === "proxy")).toBeUndefined();
    expect(uploadRecord?.setting).toEqual({ useProjectConfig: true });
    expect(uploadRecord?.threads).toBe(2);
    expect(smRecord?.sourceMapSavePath).toBe(sourceMapPath);

    const summary = fs.readFileSync(summaryPath, "utf8");
    expect(summary).toContain("## MiniProgram Release Upload");
    expect(summary).toContain("`sm-1.0.0.zip`");
    expect(summary).toContain("| `__APP__` | 920.0 KB | OK (< 1.5 MB) |");
  });

  it("rejects upload when __APP__ exceeds budget or env inputs are invalid", () => {
    const projectDir = makeMinimalProject();
    const outDir = makeTempDir("mp-upload-fail-");
    const recordFile = path.join(outDir, "record.json");
    const ciDir = makeFakeReleaseCiDir({
      appSizeBytes: 2100 * 1024,
      recordFile,
    });

    const overBudget = spawnSync(process.execPath, [UPLOAD_SCRIPT], {
      encoding: "utf8",
      env: {
        ...process.env,
        MINIPROGRAM_CI_DIR: ciDir,
        MINIPROGRAM_PROJECT_PATH: projectDir,
        WECHAT_MINIPROGRAM_PRIVATE_KEY: "dummy-key",
      },
    });
    expect(overBudget.status).toBe(1);
    expect(overBudget.stderr).toContain("exceeds budget");

    const badRobot = spawnSync(process.execPath, [UPLOAD_SCRIPT], {
      encoding: "utf8",
      env: {
        ...process.env,
        MINIPROGRAM_CI_DIR: ciDir,
        MINIPROGRAM_PROJECT_PATH: projectDir,
        MINIPROGRAM_ROBOT: "99",
        WECHAT_MINIPROGRAM_PRIVATE_KEY: "dummy-key",
      },
    });
    expect(badRobot.status).toBe(1);
    expect(badRobot.stderr).toContain("MINIPROGRAM_ROBOT");
  });

  it("generates preview QR artifact with landing page/query and validates inputs", () => {
    const projectDir = makeMinimalProject();
    const outDir = makeTempDir("mp-preview-out-");
    const recordFile = path.join(outDir, "record.json");
    const qrPath = path.join(outDir, "qr", "preview.jpg");
    const summaryPath = path.join(outDir, "summary.md");
    const ciDir = makeFakeReleaseCiDir({ recordFile });

    const result = spawnSync(process.execPath, [PREVIEW_SCRIPT], {
      encoding: "utf8",
      env: {
        ...process.env,
        GITHUB_STEP_SUMMARY: summaryPath,
        MINIPROGRAM_CI_DIR: ciDir,
        MINIPROGRAM_DESC: "pr preview",
        MINIPROGRAM_PAGE_PATH: "/pages/home/index",
        MINIPROGRAM_PREVIEW_ROBOT: "3",
        MINIPROGRAM_PROJECT_PATH: projectDir,
        MINIPROGRAM_QR_FORMAT: "image",
        MINIPROGRAM_QR_OUT: qrPath,
        MINIPROGRAM_SCENE: "1011",
        MINIPROGRAM_SEARCH_QUERY: "role=owner",
        MINIPROGRAM_THREADS: "1",
        MINIPROGRAM_VERSION: "preview-1",
        WECHAT_MINIPROGRAM_PRIVATE_KEY: "dummy-key",
      },
    });

    expect(result.status).toBe(0);
    expect(fs.existsSync(qrPath)).toBe(true);

    const records = JSON.parse(fs.readFileSync(recordFile, "utf8")) as Array<
      Record<string, unknown>
    >;
    const previewRecord = records.find((r) => r.action === "preview");
    expect(previewRecord).toMatchObject({
      pagePath: "pages/home/index",
      qrcodeFormat: "image",
      qrcodeOutputDest: qrPath,
      robot: 3,
      scene: 1011,
      searchQuery: "role=owner",
      setting: { useProjectConfig: true },
    });

    const summary = fs.readFileSync(summaryPath, "utf8");
    expect(summary).toContain("## MiniProgram Preview QR");
    expect(summary).toContain("| Landing Page | `pages/home/index` |");
    expect(summary).toContain("| Search Query | `role=owner` |");

    const badScene = spawnSync(process.execPath, [PREVIEW_SCRIPT], {
      encoding: "utf8",
      env: {
        ...process.env,
        MINIPROGRAM_CI_DIR: ciDir,
        MINIPROGRAM_PROJECT_PATH: projectDir,
        MINIPROGRAM_SCENE: "42",
        WECHAT_MINIPROGRAM_PRIVATE_KEY: "dummy-key",
      },
    });
    expect(badScene.status).toBe(1);
    expect(badScene.stderr).toContain("MINIPROGRAM_SCENE");
  });

  it("defaults preview QR landing page to pages/v2/schedule/index when MINIPROGRAM_PAGE_PATH is omitted or blank", () => {
    const projectDir = makeMinimalProject();
    const outDir = makeTempDir("mp-preview-default-page-");
    const recordFile = path.join(outDir, "record.json");
    const qrPath = path.join(outDir, "qr", "preview.jpg");
    const summaryPath = path.join(outDir, "summary.md");
    const ciDir = makeFakeReleaseCiDir({ recordFile });

    const result = spawnSync(process.execPath, [PREVIEW_SCRIPT], {
      encoding: "utf8",
      env: {
        ...process.env,
        GITHUB_STEP_SUMMARY: summaryPath,
        MINIPROGRAM_CI_DIR: ciDir,
        MINIPROGRAM_PAGE_PATH: "   ",
        MINIPROGRAM_PROJECT_PATH: projectDir,
        MINIPROGRAM_QR_OUT: qrPath,
        WECHAT_MINIPROGRAM_PRIVATE_KEY: "dummy-key",
      },
    });

    expect(result.status).toBe(0);

    const records = JSON.parse(fs.readFileSync(recordFile, "utf8")) as Array<
      Record<string, unknown>
    >;
    const previewRecord = records.find((r) => r.action === "preview");
    expect(previewRecord).toMatchObject({
      pagePath: "pages/v2/schedule/index",
    });

    const summary = fs.readFileSync(summaryPath, "utf8");
    expect(summary).toContain("| Landing Page | `pages/v2/schedule/index` |");
  });

  it("configures ci.proxy before upload and preview when MINIPROGRAM_PROXY is set and rejects invalid proxy URLs", () => {
    const projectDir = makeMinimalProject();
    const outDir = makeTempDir("mp-proxy-out-");
    const uploadRecordFile = path.join(outDir, "upload-record.json");
    const uploadCiDir = makeFakeReleaseCiDir({ recordFile: uploadRecordFile });

    const uploadWithProxy = spawnSync(process.execPath, [UPLOAD_SCRIPT], {
      encoding: "utf8",
      env: {
        ...process.env,
        MINIPROGRAM_CI_DIR: uploadCiDir,
        MINIPROGRAM_PROJECT_PATH: projectDir,
        MINIPROGRAM_PROXY: "http://127.0.0.1:18888",
        WECHAT_MINIPROGRAM_PRIVATE_KEY: "dummy-key",
      },
    });
    expect(uploadWithProxy.status).toBe(0);

    const uploadRecords = JSON.parse(
      fs.readFileSync(uploadRecordFile, "utf8"),
    ) as Array<Record<string, unknown>>;
    expect(uploadRecords[0]).toEqual({
      action: "proxy",
      url: "http://127.0.0.1:18888",
    });
    expect(uploadRecords.findIndex((r) => r.action === "proxy")).toBeLessThan(
      uploadRecords.findIndex((r) => r.action === "Project"),
    );

    const previewRecordFile = path.join(outDir, "preview-record.json");
    const previewCiDir = makeFakeReleaseCiDir({
      recordFile: previewRecordFile,
    });
    const qrPath = path.join(outDir, "preview.jpg");

    const previewWithProxy = spawnSync(process.execPath, [PREVIEW_SCRIPT], {
      encoding: "utf8",
      env: {
        ...process.env,
        MINIPROGRAM_CI_DIR: previewCiDir,
        MINIPROGRAM_PROJECT_PATH: projectDir,
        MINIPROGRAM_PROXY: "http://127.0.0.1:18888",
        MINIPROGRAM_QR_OUT: qrPath,
        WECHAT_MINIPROGRAM_PRIVATE_KEY: "dummy-key",
      },
    });
    expect(previewWithProxy.status).toBe(0);

    const previewRecords = JSON.parse(
      fs.readFileSync(previewRecordFile, "utf8"),
    ) as Array<Record<string, unknown>>;
    expect(previewRecords[0]).toEqual({
      action: "proxy",
      url: "http://127.0.0.1:18888",
    });

    const badProtocol = spawnSync(process.execPath, [UPLOAD_SCRIPT], {
      encoding: "utf8",
      env: {
        ...process.env,
        MINIPROGRAM_CI_DIR: uploadCiDir,
        MINIPROGRAM_PROJECT_PATH: projectDir,
        MINIPROGRAM_PROXY: "socks5://127.0.0.1:1080",
        WECHAT_MINIPROGRAM_PRIVATE_KEY: "dummy-key",
      },
    });
    expect(badProtocol.status).toBe(1);
    expect(badProtocol.stderr).toContain("MINIPROGRAM_PROXY");

    const malformedUrl = spawnSync(process.execPath, [PREVIEW_SCRIPT], {
      encoding: "utf8",
      env: {
        ...process.env,
        MINIPROGRAM_CI_DIR: previewCiDir,
        MINIPROGRAM_PROJECT_PATH: projectDir,
        MINIPROGRAM_PROXY: "not-a-valid-url",
        MINIPROGRAM_QR_OUT: qrPath,
        WECHAT_MINIPROGRAM_PRIVATE_KEY: "dummy-key",
      },
    });
    expect(malformedUrl.status).toBe(1);
    expect(malformedUrl.stderr).toContain("MINIPROGRAM_PROXY");
  });
});
