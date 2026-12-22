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

const makeSkylineAppJson = (
  overrides: Record<string, unknown> = {},
): Record<string, unknown> => ({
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
  usingComponents: {
    badge: "/components/badge/index",
  },
  window: {
    navigationStyle: "custom",
  },
  ...overrides,
});

const makeMinimalFixture = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mp-validate-test-"));
  tempDirs.push(dir);

  fs.mkdirSync(path.join(dir, "assets", "icons"), { recursive: true });
  fs.mkdirSync(path.join(dir, "pages", "home"), { recursive: true });
  fs.mkdirSync(path.join(dir, "components", "badge"), { recursive: true });
  fs.mkdirSync(path.join(dir, "utils"), { recursive: true });

  fs.writeFileSync(
    path.join(dir, "assets", "icons", "paw.svg"),
    '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="#D46939" /></svg>',
  );
  fs.writeFileSync(path.join(dir, "app.ts"), "App({});\n");
  fs.writeFileSync(path.join(dir, "app.wxss"), "");
  fs.writeFileSync(
    path.join(dir, "app.json"),
    JSON.stringify(makeSkylineAppJson()),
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
    '<view class="skyline-page"><scroll-view type="list" scroll-y><image src="/assets/icons/paw.svg" mode="aspectFit" /><text>{{ok}}</text></scroll-view></view>',
  );
  fs.writeFileSync(path.join(dir, "pages", "home", "index.wxss"), "");
  fs.writeFileSync(
    path.join(dir, "components", "badge", "index.ts"),
    "Component({});\n",
  );
  fs.writeFileSync(
    path.join(dir, "components", "badge", "index.json"),
    '{"component":true,"styleIsolation":"isolated"}',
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
    expect(output).toContain("11 pages");
    expect(output).toContain("19 WXML files");
    expect(output).toContain("21 WXSS files");
    expect(output).toContain("29 TS files");
  });

  it("rejects app.json permission desc exceeding 30 characters", () => {
    const badPermDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(badPermDir, "app.json"),
      JSON.stringify(
        makeSkylineAppJson({
          permission: {
            "scope.userLocation": {
              desc: "用于按服务范围匹配附近喂宠/遛宠任务及上门履约签到，成交前隐藏详细门牌",
            },
          },
        }),
      ),
    );
    expect(() => runValidator(badPermDir)).toThrow(/exceeds 30 characters/);

    const okPermDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(okPermDir, "app.json"),
      JSON.stringify(
        makeSkylineAppJson({
          permission: {
            "scope.userLocation": {
              desc: "用于匹配附近喂宠遛宠任务及履约签到，成交前隐藏门牌",
            },
          },
        }),
      ),
    );
    expect(runValidator(okPermDir)).toContain("Mini program checks OK:");
  });

  it("rejects unclosed WXML tags and accepts paired image/textarea tags", () => {
    const wxmlDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(wxmlDir, "pages", "home", "index.wxml"),
      '<view><scroll-view type="list" scroll-y><text>broken</scroll-view></view>',
    );
    expect(() => runValidator(wxmlDir)).toThrow();

    const unclosedVoidDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(unclosedVoidDir, "pages", "home", "index.wxml"),
      '<view><scroll-view type="list" scroll-y><image src="/assets/icons/paw.svg" mode="aspectFit"></scroll-view></view>',
    );
    expect(() => runValidator(unclosedVoidDir)).toThrow();

    const pairedDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(pairedDir, "pages", "home", "index.wxml"),
      '<view><scroll-view type="list" scroll-y><image src="/assets/icons/paw.svg" mode="aspectFit"></image><textarea value="{{ok}}"></textarea></scroll-view></view>',
    );
    expect(runValidator(pairedDir)).toContain("Mini program checks OK:");
  });

  it("rejects WXML wx:for elements missing wx:key and legacy hyphen wx-* syntax", () => {
    const missingKeyDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(missingKeyDir, "pages", "home", "index.wxml"),
      '<view><scroll-view type="list" scroll-y><view wx:for="{{items}}">{{item}}</view></scroll-view></view>',
    );
    expect(() => runValidator(missingKeyDir)).toThrow();

    const hyphenDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(hyphenDir, "pages", "home", "index.wxml"),
      '<view><scroll-view type="list" scroll-y><view wx-if="{{ok}}">hi</view></scroll-view></view>',
    );
    expect(() => runValidator(hyphenDir)).toThrow(/hyphen syntax/);
  });

  it("rejects missing static /assets references and non-aspectFit static SVG images in WXML", () => {
    const missingAssetDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(missingAssetDir, "pages", "home", "index.wxml"),
      '<view><scroll-view type="list" scroll-y><image src="/assets/icons/missing.svg" mode="aspectFit" /></scroll-view></view>',
    );
    expect(() => runValidator(missingAssetDir)).toThrow();

    const badSvgModeDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(badSvgModeDir, "pages", "home", "index.wxml"),
      '<view><scroll-view type="list" scroll-y><image src="/assets/icons/paw.svg" mode="scaleToFill" /></scroll-view></view>',
    );
    expect(() => runValidator(badSvgModeDir)).toThrow(/mode="aspectFit"/);
  });

  it("enforces Skyline app.json and page.json config guardrails", () => {
    const missingRendererDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(missingRendererDir, "app.json"),
      JSON.stringify(makeSkylineAppJson({ renderer: "webview" })),
    );
    expect(() => runValidator(missingRendererDir)).toThrow(
      /"renderer": "skyline"/,
    );

    const badOptionKeyDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(badOptionKeyDir, "app.json"),
      JSON.stringify(
        makeSkylineAppJson({
          rendererOptions: {
            skyline: {
              defaultContentBox: true,
              defaultDisplayBlock: true,
              sdkVersionBegin: "3.1.0",
              sdkVersionEnd: "15.255.255",
              tagNameStyleIsolation: "legacy",
            },
          },
        }),
      ),
    );
    expect(() => runValidator(badOptionKeyDir)).toThrow(
      /tagNameStyleIsolation/,
    );

    const badSdkEndDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(badSdkEndDir, "app.json"),
      JSON.stringify(
        makeSkylineAppJson({
          rendererOptions: {
            skyline: {
              defaultContentBox: true,
              defaultDisplayBlock: true,
              sdkVersionBegin: "3.1.0",
              sdkVersionEnd: "3.9.0",
            },
          },
        }),
      ),
    );
    expect(() => runValidator(badSdkEndDir)).toThrow(/15\.255\.255/);

    const pullDownDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(pullDownDir, "pages", "home", "index.json"),
      JSON.stringify({ enablePullDownRefresh: true }),
    );
    expect(() => runValidator(pullDownDir)).toThrow(/enablePullDownRefresh/);

    const reachBottomDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(reachBottomDir, "pages", "home", "index.json"),
      JSON.stringify({ onReachBottomDistance: 50 }),
    );
    expect(() => runValidator(reachBottomDir)).toThrow(/onReachBottomDistance/);

    const defaultNavDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(defaultNavDir, "pages", "home", "index.json"),
      JSON.stringify({ navigationStyle: "default" }),
    );
    expect(() => runValidator(defaultNavDir)).toThrow(/navigationStyle/);
  });

  it("enforces Skyline WXSS guardrails while allowing dark mode, button::after, and valid flex", () => {
    const validWxssDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(validWxssDir, "app.wxss"),
      [
        "page { --shadow-soft: 0 3px 10px rgba(46, 38, 34, 0.08); }",
        "button { border: 0; background: transparent; }",
        "button::after { border: 0; }",
        ".row { display: flex; flex-direction: row; font-size: 1rem; }",
        "@media (prefers-color-scheme: dark) { page { --shadow-soft: 0 3px 10px rgba(0, 0, 0, 0.36); } }",
      ].join("\n"),
    );
    expect(runValidator(validWxssDir)).toContain("Mini program checks OK:");

    const invalidCases: Array<[string, string]> = [
      [".btn:active { opacity: 0.8; }", "unsupported pseudo"],
      [".sheet { overflow-y: auto; }", "does not scroll in Skyline"],
      [".sheet { -webkit-overflow-scrolling: touch; }", "WebView-only"],
      ["* { box-sizing: border-box; }", "universal selector"],
      [".btn[disabled] { opacity: 0.5; }", "attribute selector"],
      [
        "@media (min-width: 600px) { .a { width: 10px; } }",
        "unsupported @media",
      ],
      [".g { display: grid; }", "display: grid"],
      [
        ".f { display: inline-flex; flex-direction: row; }",
        "display: inline-flex",
      ],
      [".f { display: flex; align-items: center; }", "flex-direction"],
      [".h { position: sticky; top: 0; }", "position: sticky"],
      [
        ".p { padding-left: max(16px, env(safe-area-inset-left)); }",
        "max()/min()/clamp()",
      ],
      [".t { -webkit-line-clamp: 2; }", "-webkit-line-clamp"],
      [".img { filter: brightness(0.9); }", "filter"],
      [".bar { backdrop-filter: blur(12px); }", "backdrop-filter"],
      [".chip { box-shadow: inset 0 0 0 1px #000; }", "box-shadow: inset"],
      [
        ".card { box-shadow: 0 1px 2px rgba(0,0,0,0.1), 0 4px 8px rgba(0,0,0,0.2); }",
        "multi-layer",
      ],
      [".mask { position: fixed; inset: 0; }", "inset"],
      [".row { width: max-content; }", "max-content"],
      [".badge::before { content: 'x'; }", "::before"],
      [".item::after { border: 0; }", "::after"],
      [".a + .b { margin-top: 8px; }", "sibling combinator"],
      [".item:last-of-type { margin: 0; }", "unsupported pseudo"],
      [".txt { font-size: 1.2em; }", '"em" length unit'],
      [".line { border-color: currentColor; }", "currentColor"],
      [".pre { white-space: pre-wrap; }", "white-space: pre-wrap"],
      [".wb { word-break: break-word; }", "word-break: break-word"],
      [".cap { text-transform: uppercase; }", "text-transform"],
      [
        ".foot { border-style: dashed; border-width: 1px 0 0 0; }",
        "4-sided rectangle border",
      ],
    ];

    for (const [css, expectedFragment] of invalidCases) {
      const dir = makeMinimalFixture();
      fs.writeFileSync(path.join(dir, "app.wxss"), `${css}\n`);
      expect(() => runValidator(dir)).toThrow(expectedFragment);
    }
  });

  it("enforces Skyline WXML scroll-view, blocked tag, TS API, SVG asset, and .webp rules", () => {
    const missingScrollTypeDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(missingScrollTypeDir, "pages", "home", "index.wxml"),
      "<view><scroll-view scroll-y><text>hi</text></scroll-view></view>",
    );
    expect(() => runValidator(missingScrollTypeDir)).toThrow(/type="list"/);

    const missingRootScrollDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(missingRootScrollDir, "pages", "home", "index.wxml"),
      "<view><text>no scroll-view</text></view>",
    );
    expect(() => runValidator(missingRootScrollDir)).toThrow(
      /root <scroll-view scroll-y>/,
    );

    const blockedTagDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(blockedTagDir, "pages", "home", "index.wxml"),
      '<view><scroll-view type="list" scroll-y><progress percent="50" /></scroll-view></view>',
    );
    expect(() => runValidator(blockedTagDir)).toThrow(/<progress>/);

    const xrFrameDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(xrFrameDir, "pages", "home", "index.wxml"),
      '<view><scroll-view type="list" scroll-y><xr-frame /></scroll-view></view>',
    );
    expect(() => runValidator(xrFrameDir)).toThrow(/<xr-frame>/);

    const placeholderClassDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(placeholderClassDir, "pages", "home", "index.wxml"),
      '<view><scroll-view type="list" scroll-y><input placeholder-class="muted" /></scroll-view></view>',
    );
    expect(() => runValidator(placeholderClassDir)).toThrow(
      /placeholder-class/,
    );

    const horizontalScrollDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(horizontalScrollDir, "pages", "home", "index.wxml"),
      '<view><scroll-view type="list" scroll-y><scroll-view type="list" scroll-x><view>a</view></scroll-view></scroll-view></view>',
    );
    expect(() => runValidator(horizontalScrollDir)).toThrow(/enable-flex/);

    const nestedNonTextDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(nestedNonTextDir, "pages", "home", "index.wxml"),
      '<view><scroll-view type="list" scroll-y><text><view>bad</view></text></scroll-view></view>',
    );
    expect(() => runValidator(nestedNonTextDir)).toThrow(
      /nested inside <text>/,
    );

    const badTsCases: Array<[string, string]> = [
      ["Page({ onPullDownRefresh() {} });", "onPullDownRefresh"],
      ["Page({ onReachBottom() {} });", "onReachBottom"],
      ["Page({ onPageScroll() {} });", "onPageScroll"],
      [
        "Page({ go() { wx.pageScrollTo({ scrollTop: 0 }); } });",
        "wx.pageScrollTo",
      ],
      [
        "Page({ q() { wx.createSelectorQuery().in(this); } });",
        "this.createSelectorQuery()",
      ],
    ];

    for (const [tsSource, expectedFragment] of badTsCases) {
      const dir = makeMinimalFixture();
      fs.writeFileSync(
        path.join(dir, "pages", "home", "index.ts"),
        `${tsSource}\n`,
      );
      expect(() => runValidator(dir)).toThrow(expectedFragment);
    }

    const badSvgCases: Array<[string, string]> = [
      ["<svg><style>.a{fill:#000}</style></svg>", "<style>"],
      [
        '<svg><rect fill="rgba(0,0,0,0.5)" width="10" height="10" /></svg>',
        "rgba()",
      ],
      [
        '<svg><rect width="100%" height="10" fill="#000" /></svg>',
        "percentage (%)",
      ],
    ];

    for (const [svgSource, expectedFragment] of badSvgCases) {
      const dir = makeMinimalFixture();
      fs.writeFileSync(path.join(dir, "assets", "icons", "paw.svg"), svgSource);
      expect(() => runValidator(dir)).toThrow(expectedFragment);
    }

    const webpDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(webpDir, "assets", "icons", "sample.webp"),
      Buffer.from("RIFFxxxxWEBP"),
    );
    expect(runValidator(webpDir)).toContain("Mini program checks OK:");
  });

  it("rejects border-box <input> styles whose vertical padding collapses content height", () => {
    const missingHeightDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(missingHeightDir, "app.wxss"),
      "input { box-sizing: border-box; }\n.soft-field { width: 100%; padding: 24rpx 28rpx; }\n",
    );
    fs.writeFileSync(
      path.join(missingHeightDir, "pages", "home", "index.wxml"),
      '<view><scroll-view type="list" scroll-y><input class="soft-field" /></scroll-view></view>',
    );
    expect(() => runValidator(missingHeightDir)).toThrow();

    const crushedHeightDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(crushedHeightDir, "app.wxss"),
      "input { box-sizing: border-box; }\n.soft-field { width: 100%; height: 64rpx; padding: 20rpx 28rpx; }\n",
    );
    fs.writeFileSync(
      path.join(crushedHeightDir, "pages", "home", "index.wxml"),
      '<view><scroll-view type="list" scroll-y><input class="soft-field" /></scroll-view></view>',
    );
    expect(() => runValidator(crushedHeightDir)).toThrow();

    const validInputDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(validInputDir, "app.wxss"),
      "input { box-sizing: border-box; }\n.soft-field { width: 100%; height: 88rpx; min-height: 88rpx; padding: 0 28rpx; line-height: 88rpx; }\n.vp-md .soft-field { font-size: 15px; }\n",
    );
    fs.writeFileSync(
      path.join(validInputDir, "pages", "home", "index.wxml"),
      '<view><scroll-view type="list" scroll-y><input class="soft-field" /></scroll-view></view>',
    );
    expect(runValidator(validInputDir)).toContain("Mini program checks OK:");

    const importedValidInputDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(importedValidInputDir, "pages", "shared.wxss"),
      ".shared-input { box-sizing: border-box; height: 44px; min-height: 44px; padding: 0 12px; }\n",
    );
    fs.writeFileSync(
      path.join(importedValidInputDir, "pages", "home", "index.wxss"),
      '@import "../shared.wxss";\n',
    );
    fs.writeFileSync(
      path.join(importedValidInputDir, "pages", "home", "index.wxml"),
      '<view><scroll-view type="list" scroll-y><input class="shared-input" /></scroll-view></view>',
    );
    expect(runValidator(importedValidInputDir)).toContain(
      "Mini program checks OK:",
    );

    const importedCrushedInputDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(importedCrushedInputDir, "pages", "shared.wxss"),
      ".shared-input { box-sizing: border-box; height: 64rpx; padding: 20rpx 12rpx; }\n",
    );
    fs.writeFileSync(
      path.join(importedCrushedInputDir, "pages", "home", "index.wxss"),
      '@import "../shared.wxss";\n',
    );
    fs.writeFileSync(
      path.join(importedCrushedInputDir, "pages", "home", "index.wxml"),
      '<view><scroll-view type="list" scroll-y><input class="shared-input" /></scroll-view></view>',
    );
    expect(() => runValidator(importedCrushedInputDir)).toThrow(
      /content height/,
    );

    const importedOverriddenInputDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(importedOverriddenInputDir, "pages", "shared.wxss"),
      ".shared-input { box-sizing: border-box; height: 64rpx; padding: 20rpx 12rpx; }\n",
    );
    fs.writeFileSync(
      path.join(importedOverriddenInputDir, "pages", "home", "index.wxss"),
      '@import "../shared.wxss";\n.shared-input { height: 88rpx; padding: 0 12rpx; }\n',
    );
    fs.writeFileSync(
      path.join(importedOverriddenInputDir, "pages", "home", "index.wxml"),
      '<view><scroll-view type="list" scroll-y><input class="shared-input" /></scroll-view></view>',
    );
    expect(runValidator(importedOverriddenInputDir)).toContain(
      "Mini program checks OK:",
    );
  });

  it("rejects missing page files, subpackage pages, and page-level usingComponents", () => {
    const missingPageDir = makeMinimalFixture();
    fs.rmSync(path.join(missingPageDir, "pages", "home", "index.wxss"));
    expect(() => runValidator(missingPageDir)).toThrow();

    const badSubpkgDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(badSubpkgDir, "app.json"),
      JSON.stringify(
        makeSkylineAppJson({
          subpackages: [{ pages: ["detail/index"], root: "subpkg" }],
        }),
      ),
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
    expect(() => runValidator(oversizedDir)).toThrow(
      /raw unminified source size.*test:miniprogram:compile/,
    );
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
      JSON.stringify(
        makeSkylineAppJson({
          darkmode: true,
          themeLocation: "theme.json",
          window: {
            backgroundColor: "@bgColor",
            backgroundTextStyle: "@bgTxtStyle",
            navigationStyle: "custom",
          },
        }),
      ),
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
      JSON.stringify(
        makeSkylineAppJson({
          darkmode: true,
          themeLocation: "theme.json",
        }),
      ),
    );
    expect(() => runValidator(missingThemeFileDir)).toThrow(
      /Missing theme config file/,
    );

    const missingVarDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(missingVarDir, "app.json"),
      JSON.stringify(
        makeSkylineAppJson({
          darkmode: true,
          themeLocation: "theme.json",
          window: {
            backgroundColor: "@missingColor",
            navigationStyle: "custom",
          },
        }),
      ),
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
      JSON.stringify(
        makeSkylineAppJson({
          darkmode: true,
          themeLocation: "theme.json",
        }),
      ),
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

  it("enforces button-qualified width and horizontal margin overrides under style v2", () => {
    const bareClassWidthDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(bareClassWidthDir, "app.json"),
      JSON.stringify(makeSkylineAppJson({ style: "v2" })),
    );
    fs.writeFileSync(
      path.join(bareClassWidthDir, "pages", "home", "index.wxml"),
      '<view><scroll-view type="list" scroll-y><button class="s-bo s-auto">导航</button></scroll-view></view>',
    );
    fs.writeFileSync(
      path.join(bareClassWidthDir, "pages", "home", "index.wxss"),
      "button.s-bo { min-height: 44px; margin: 0; } .s-auto { width: auto; flex-shrink: 0; }",
    );
    expect(() => runValidator(bareClassWidthDir)).toThrow(
      /button-qualified width rule/,
    );

    const missingMarginDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(missingMarginDir, "app.json"),
      JSON.stringify(makeSkylineAppJson({ style: "v2" })),
    );
    fs.writeFileSync(
      path.join(missingMarginDir, "pages", "home", "index.wxml"),
      '<view><scroll-view type="list" scroll-y><button class="cta">提交</button></scroll-view></view>',
    );
    fs.writeFileSync(
      path.join(missingMarginDir, "pages", "home", "index.wxss"),
      "button { margin: 0; } button.cta { width: 100%; }",
    );
    expect(() => runValidator(missingMarginDir)).toThrow(
      /horizontal margin reset/,
    );

    const isolatedComponentDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(isolatedComponentDir, "app.json"),
      JSON.stringify(makeSkylineAppJson({ style: "v2" })),
    );
    fs.writeFileSync(
      path.join(isolatedComponentDir, "app.wxss"),
      "button.cta { width: 100%; margin: 0; }",
    );
    fs.writeFileSync(
      path.join(isolatedComponentDir, "components", "badge", "index.wxml"),
      '<view><button class="cta">提交</button></view>',
    );
    expect(() => runValidator(isolatedComponentDir)).toThrow(
      /button-qualified width rule/,
    );

    const validButtonsDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(validButtonsDir, "app.json"),
      JSON.stringify(makeSkylineAppJson({ style: "v2" })),
    );
    fs.writeFileSync(
      path.join(validButtonsDir, "pages", "home", "index.wxml"),
      '<view><scroll-view type="list" scroll-y><button class="cta">提交</button><button size="mini">小按钮</button></scroll-view></view>',
    );
    fs.writeFileSync(
      path.join(validButtonsDir, "pages", "home", "index.wxss"),
      "button.cta { width: 100%; margin: 0; }",
    );
    fs.writeFileSync(
      path.join(validButtonsDir, "components", "badge", "index.wxml"),
      '<view><button class="cta">组件按钮</button></view>',
    );
    fs.writeFileSync(
      path.join(validButtonsDir, "components", "badge", "index.wxss"),
      '@import "../../pages/home/index.wxss";',
    );
    expect(runValidator(validButtonsDir)).toContain("Mini program checks OK:");
  });

  it("enforces numeric crisp hover timing and non-empty hover-class on <view> buttons", () => {
    const missingTimingDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(missingTimingDir, "pages", "home", "index.wxml"),
      '<view><scroll-view type="list" scroll-y><view hover-class="hv">Tap</view></scroll-view></view>',
    );
    expect(() => runValidator(missingTimingDir)).toThrow(/hover-start-time/);

    const stringTimingDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(stringTimingDir, "pages", "home", "index.wxml"),
      '<view><scroll-view type="list" scroll-y><view hover-class="hv" hover-start-time="20" hover-stay-time="70">Tap</view></scroll-view></view>',
    );
    expect(() => runValidator(stringTimingDir)).toThrow(/hover-start-time/);

    const slowStayDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(slowStayDir, "pages", "home", "index.wxml"),
      '<view><scroll-view type="list" scroll-y><view hover-class="hv" hover-start-time="{{20}}" hover-stay-time="{{400}}">Tap</view></scroll-view></view>',
    );
    expect(() => runValidator(slowStayDir)).toThrow(/hover-stay-time/);

    const emptyHoverClassDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(emptyHoverClassDir, "pages", "home", "index.wxml"),
      '<view><scroll-view type="list" scroll-y><view hover-class="{{disabled ? \'\' : \'hv\'}}" hover-start-time="{{20}}" hover-stay-time="{{70}}">Tap</view></scroll-view></view>',
    );
    expect(() => runValidator(emptyHoverClassDir)).toThrow(/empty hover-class/);

    const validHoverDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(validHoverDir, "pages", "home", "index.wxml"),
      '<view><scroll-view type="list" scroll-y><view wx:if="{{count > 0}}" hover-class="{{disabled ? \'none\' : \'hv\'}}" hover-start-time="{{20}}" hover-stay-time="{{70}}">Tap</view><view hover-class="none">Disabled</view></scroll-view></view>',
    );
    expect(runValidator(validHoverDir)).toContain("Mini program checks OK:");
  });

  it("rejects Skyline color transitions from omitted or transparent bases", () => {
    const invalidColorTransitions: Array<[string, string]> = [
      [
        ".row { transition: background-color 0.08s ease-out; }",
        "transitions background color from an omitted or transparent base",
      ],
      [
        ".row { background: transparent; transition: background-color 0.08s ease-out; }",
        "transitions background color from an omitted or transparent base",
      ],
      [
        ".row { transition-property: background-color; }",
        "transitions background color from an omitted or transparent base",
      ],
      [
        ".row { transition: 0.12s ease; }",
        "transitions background color from an omitted or transparent base",
      ],
      [
        ".ring { border: 1.5px solid transparent; transition: border-color 0.2s ease-out; }",
        "transitions border color from an omitted or transparent base",
      ],
    ];

    for (const [css, expectedFragment] of invalidColorTransitions) {
      const dir = makeMinimalFixture();
      fs.writeFileSync(path.join(dir, "app.wxss"), `${css}\n`);
      expect(() => runValidator(dir)).toThrow(expectedFragment);
    }

    const validColorTransitionDir = makeMinimalFixture();
    fs.writeFileSync(
      path.join(validColorTransitionDir, "app.wxss"),
      [
        ".chip { background: var(--bg-well); border: 1px solid transparent; transition: transform 0.12s var(--ease-out), background-color 0.14s var(--ease-out); }",
        ".btn { transition: transform 0.08s ease-out, opacity 0.08s ease-out; }",
        ".field { border: 1px solid #d46939; transition: border-color 0.12s ease-out; }",
        ".none-tr { transition: none; }",
      ].join("\n"),
    );
    expect(runValidator(validColorTransitionDir)).toContain(
      "Mini program checks OK:",
    );
  });
});
