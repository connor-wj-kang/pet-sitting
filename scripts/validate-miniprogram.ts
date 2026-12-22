import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { TextDecoder } from "node:util";

export type MiniprogramValidationSummary = {
  pageCount: number;
  totalBytes: number;
  tsCount: number;
  wxmlCount: number;
  wxssCount: number;
};

type ParsedWxss = {
  medias: string[];
  rules: ParsedWxssRule[];
};

type ParsedWxssRule = {
  body: string;
  inMedia: boolean;
  selector: string;
};

const DEFAULT_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "apps",
  "miniprogram",
  "miniprogram",
);

const REQUIRED_ROOT_FILES = [
  "app.ts",
  "app.json",
  "app.wxss",
  "project.config.json",
  "sitemap.json",
] as const;

const ENTRY_EXTENSIONS = [".ts", ".json", ".wxml", ".wxss"] as const;
const TEXT_EXTENSIONS = new Set([".json", ".ts", ".wxml", ".wxs", ".wxss"]);
const ALLOWED_EXTENSIONS = new Set([
  ".aac",
  ".br",
  ".cer",
  ".cert",
  ".gif",
  ".jpeg",
  ".jpg",
  ".json",
  ".m4a",
  ".mp3",
  ".mp4",
  ".ogg",
  ".png",
  ".silk",
  ".svg",
  ".ts",
  ".wasm",
  ".wav",
  ".webp",
  ".wxml",
  ".wxs",
  ".wxss",
]);
const ALLOWED_SKYLINE_RENDERER_OPTION_KEYS = new Set([
  "androidVersionBegin",
  "androidVersionEnd",
  "defaultContentBox",
  "defaultDisplayBlock",
  "disableABTest",
  "iosVersionBegin",
  "iosVersionEnd",
  "sdkVersionBegin",
  "sdkVersionEnd",
]);
const SKYLINE_BLOCKED_TAGS = new Set([
  "editor",
  "keyboard-accessory",
  "match-media",
  "movable-area",
  "movable-view",
  "navigation-bar",
  "progress",
  "web-view",
  "xr-frame",
]);
const PACKAGE_SIZE_EXCLUDED_FILES = new Set([
  "project.config.json",
  "project.private.config.json",
]);
const MAX_MAIN_PACKAGE_BYTES = 1536 * 1024;
const IMPORT_PATTERN =
  /\b(?:import|export)\s+(?:[^"'`]*?\s+from\s+)?["']([^"']+)["']/g;
const STATIC_ASSET_SRC_PATTERN = /\bsrc\s*=\s*["'](\/assets\/[^"']+)["']/g;
const DARK_MODE_MEDIA_PATTERN =
  /^@media\s*\(\s*prefers-color-scheme\s*:\s*(?:dark|light)\s*\)$/i;
const FORBIDDEN_PSEUDO_PATTERN =
  /:(?:hover|active|focus|first-of-type|last-of-type|nth-of-type|selection|placeholder)\b|:(?:is|where)\s*\(/i;
const EM_UNIT_PATTERN =
  /(?:^|[\s:(,+-])(?:\d+(?:\.\d+)?|\.\d+)em(?![a-zA-Z_-])/i;
const WECHAT_DEFAULT_INPUT_HEIGHT_RPX = 44.8;
const MIN_INPUT_CONTENT_HEIGHT_RPX = 40;
const MAX_VIEW_HOVER_START_MS = 30;
const MAX_VIEW_HOVER_STAY_MS = 100;
const NUMERIC_MUSTACHE_PATTERN = /^\{\{\s*(\d+)\s*\}\}$/;
const EMPTY_HOVER_CLASS_CONDITIONAL_PATTERN =
  /^\{\{[\s\S]*?(?:\?|:)\s*(?:''|"")[\s\S]*?\}\}$/;
const TRANSITION_DURATION_PATTERN = /^\d*\.?\d+(?:m?s)$/i;
const TRANSITION_TIMING_KEYWORDS = new Set([
  "ease",
  "ease-in",
  "ease-in-out",
  "ease-out",
  "linear",
  "step-end",
  "step-start",
]);
const UTF8_DECODER = new TextDecoder("utf-8", { fatal: true });

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

const readUtf8File = (filePath: string): string => {
  const bytes = fs.readFileSync(filePath);

  try {
    return UTF8_DECODER.decode(bytes);
  } catch (error: unknown) {
    throw new Error(
      `${filePath}: file must be valid UTF-8 (required by iOS WeChat client)`,
      { cause: error },
    );
  }
};

const readJsonFile = (filePath: string): Record<string, unknown> => {
  let parsed: unknown;

  try {
    parsed = JSON.parse(readUtf8File(filePath));
  } catch (error: unknown) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid JSON in ${filePath}: ${reason}`, { cause: error });
  }

  if (!isRecord(parsed)) {
    throw new Error(`Expected JSON object in ${filePath}`);
  }

  return parsed;
};

const collectFiles = (directory: string, files: string[] = []): string[] => {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);

    if (entry.isDirectory()) {
      collectFiles(fullPath, files);
    } else {
      files.push(fullPath);
    }
  }

  return files;
};

const assertInsideRoot = (
  resolvedRoot: string,
  targetPath: string,
  context: string,
): void => {
  const relativeToRoot = path.relative(resolvedRoot, targetPath);

  if (relativeToRoot.startsWith("..") || path.isAbsolute(relativeToRoot)) {
    throw new Error(`${context} escapes miniprogram root`);
  }
};

const validateSkylineRendererOptions = (
  rawRendererOptions: unknown,
  context: string,
  requireDefaults: boolean,
): void => {
  if (rawRendererOptions === undefined && !requireDefaults) {
    return;
  }

  if (!isRecord(rawRendererOptions)) {
    throw new Error(`${context}: rendererOptions must be a JSON object`);
  }

  const rawSkyline = rawRendererOptions.skyline;

  if (rawSkyline === undefined && !requireDefaults) {
    return;
  }

  if (!isRecord(rawSkyline)) {
    throw new Error(
      `${context}: rendererOptions.skyline must be declared as a JSON object`,
    );
  }

  for (const key of Object.keys(rawSkyline)) {
    if (!ALLOWED_SKYLINE_RENDERER_OPTION_KEYS.has(key)) {
      throw new Error(
        `${context}: unsupported rendererOptions.skyline key "${key}" (disallowed by miniprogram-ci@2.1.31 schema)`,
      );
    }
  }

  if (!requireDefaults) {
    return;
  }

  if (rawSkyline.defaultDisplayBlock !== true) {
    throw new Error(
      `${context}: rendererOptions.skyline.defaultDisplayBlock must be true for Skyline/WebView layout parity`,
    );
  }

  if (rawSkyline.defaultContentBox !== true) {
    throw new Error(
      `${context}: rendererOptions.skyline.defaultContentBox must be true for Skyline/WebView box-sizing parity`,
    );
  }

  if (
    typeof rawSkyline.sdkVersionBegin !== "string" ||
    rawSkyline.sdkVersionBegin.trim().length === 0
  ) {
    throw new Error(
      `${context}: rendererOptions.skyline.sdkVersionBegin must declare a non-empty base library version string`,
    );
  }

  if (rawSkyline.sdkVersionEnd !== "15.255.255") {
    throw new Error(
      `${context}: rendererOptions.skyline.sdkVersionEnd must be "15.255.255"`,
    );
  }
};

const validateSkylineAppConfig = (app: Record<string, unknown>): void => {
  if (app.renderer !== "skyline") {
    throw new Error('app.json must set "renderer": "skyline"');
  }

  if (app.componentFramework !== "glass-easel") {
    throw new Error(
      'app.json must set "componentFramework": "glass-easel" for Skyline',
    );
  }

  if (app.lazyCodeLoading !== "requiredComponents") {
    throw new Error(
      'app.json must set "lazyCodeLoading": "requiredComponents" for Skyline',
    );
  }

  if (!isRecord(app.window) || app.window.navigationStyle !== "custom") {
    throw new Error(
      'app.json window must set "navigationStyle": "custom" for Skyline',
    );
  }

  validateSkylineRendererOptions(app.rendererOptions, "app.json", true);
};

const MAX_PERMISSION_DESC_LENGTH = 30;

const validatePermissionConfig = (app: Record<string, unknown>): void => {
  if (app.permission === undefined) {
    return;
  }

  if (!isRecord(app.permission)) {
    throw new Error("app.json permission must be an object");
  }

  for (const [scope, entry] of Object.entries(app.permission)) {
    if (!isRecord(entry) || typeof entry.desc !== "string") {
      throw new Error(
        `app.json permission["${scope}"].desc must be a non-empty string`,
      );
    }

    const trimmed = entry.desc.trim();

    if (trimmed.length === 0) {
      throw new Error(
        `app.json permission["${scope}"].desc must be a non-empty string`,
      );
    }

    const charCount = Array.from(trimmed).length;

    if (charCount > MAX_PERMISSION_DESC_LENGTH) {
      throw new Error(
        `app.json permission["${scope}"].desc exceeds ${String(MAX_PERMISSION_DESC_LENGTH)} characters (got ${String(charCount)}, WeChat errcode 80058)`,
      );
    }
  }
};

const validateSkylinePageConfig = (
  pageConfig: Record<string, unknown>,
  context: string,
): "skyline" | "webview" => {
  if (
    pageConfig.renderer !== undefined &&
    pageConfig.renderer !== "skyline" &&
    pageConfig.renderer !== "webview"
  ) {
    throw new Error(
      `${context}: renderer must be "skyline" or "webview" when specified`,
    );
  }

  validateSkylineRendererOptions(pageConfig.rendererOptions, context, false);

  const effectiveRenderer: "skyline" | "webview" =
    pageConfig.renderer === "webview" ? "webview" : "skyline";

  if (effectiveRenderer === "skyline") {
    if (pageConfig.enablePullDownRefresh === true) {
      throw new Error(
        `${context}: "enablePullDownRefresh": true is unsupported on Skyline pages; use <scroll-view refresher-enabled> instead`,
      );
    }

    if (pageConfig.onReachBottomDistance !== undefined) {
      throw new Error(
        `${context}: "onReachBottomDistance" is unsupported on Skyline pages; use <scroll-view lower-threshold bind:scrolltolower> instead`,
      );
    }

    if (
      pageConfig.navigationStyle !== undefined &&
      pageConfig.navigationStyle !== "custom"
    ) {
      const displayValue =
        typeof pageConfig.navigationStyle === "string"
          ? `"${pageConfig.navigationStyle}"`
          : JSON.stringify(pageConfig.navigationStyle);
      throw new Error(
        `${context}: "navigationStyle": ${displayValue} is forbidden on Skyline pages (must be "custom")`,
      );
    }
  }

  return effectiveRenderer;
};

const validateThemeConfig = (
  resolvedRoot: string,
  app: Record<string, unknown>,
): null | { dark: Record<string, string>; light: Record<string, string> } => {
  if (app.darkmode !== true) {
    return null;
  }

  const rawLocation = app.themeLocation ?? "theme.json";

  if (typeof rawLocation !== "string" || !rawLocation.trim()) {
    throw new Error(
      'app.json with "darkmode": true must declare a non-empty string themeLocation',
    );
  }

  const themePath = path.resolve(resolvedRoot, rawLocation.replace(/^\/+/, ""));
  assertInsideRoot(
    resolvedRoot,
    themePath,
    `app.json: themeLocation ("${rawLocation}")`,
  );

  if (!fs.existsSync(themePath) || !fs.statSync(themePath).isFile()) {
    throw new Error(
      `Missing theme config file referenced by app.json themeLocation: ${rawLocation}`,
    );
  }

  const themeConfig = readJsonFile(themePath);
  const parseThemeEntries = (
    mode: "dark" | "light",
  ): Record<string, string> => {
    const rawMode = themeConfig[mode];

    if (!isRecord(rawMode)) {
      throw new Error(
        `${rawLocation}: must declare a "${mode}" object for WeChat darkmode`,
      );
    }

    const entries: Record<string, string> = {};

    for (const [key, value] of Object.entries(rawMode)) {
      if (typeof value !== "string" || !value.trim()) {
        throw new Error(
          `${rawLocation}: ${mode}.${key} must be a non-empty string`,
        );
      }

      entries[key] = value;
    }

    return entries;
  };

  return {
    dark: parseThemeEntries("dark"),
    light: parseThemeEntries("light"),
  };
};

const validateThemeReferences = (
  themeTokens: null | {
    dark: Record<string, string>;
    light: Record<string, string>;
  },
  configObj: unknown,
  context: string,
): void => {
  if (!themeTokens || !isRecord(configObj)) {
    return;
  }

  for (const [key, value] of Object.entries(configObj)) {
    if (typeof value !== "string" || !value.startsWith("@")) {
      continue;
    }

    const varName = value.slice(1);

    if (
      !Object.prototype.hasOwnProperty.call(themeTokens.light, varName) ||
      !Object.prototype.hasOwnProperty.call(themeTokens.dark, varName)
    ) {
      throw new Error(
        `${context}: "${key}" references theme variable "${value}" missing from light or dark in theme config`,
      );
    }
  }
};

const validateUsingComponents = (
  resolvedRoot: string,
  ownerFilePath: string,
  usingComponents: unknown,
): void => {
  if (!isRecord(usingComponents)) {
    return;
  }

  const ownerDir = path.dirname(ownerFilePath);

  for (const [componentName, rawComponentPath] of Object.entries(
    usingComponents,
  )) {
    if (typeof rawComponentPath !== "string" || !rawComponentPath.trim()) {
      throw new Error(
        `${ownerFilePath}: usingComponents["${componentName}"] must be a non-empty string`,
      );
    }

    const baseTarget = rawComponentPath.startsWith("/")
      ? path.resolve(resolvedRoot, rawComponentPath.replace(/^\/+/, ""))
      : path.resolve(ownerDir, rawComponentPath);

    assertInsideRoot(
      resolvedRoot,
      baseTarget,
      `${ownerFilePath}: usingComponents["${componentName}"] ("${rawComponentPath}")`,
    );

    for (const extension of ENTRY_EXTENSIONS) {
      const fullPath = `${baseTarget}${extension}`;

      if (!fs.existsSync(fullPath)) {
        const relativeMissing = path.relative(resolvedRoot, fullPath);
        throw new Error(
          `Missing component "${componentName}" file referenced in ${path.relative(resolvedRoot, ownerFilePath)}: ${relativeMissing}`,
        );
      }
    }
  }
};

const collectDeclaredPages = (app: Record<string, unknown>): string[] => {
  if (
    !Array.isArray(app.pages) ||
    app.pages.length === 0 ||
    !app.pages.every((page): page is string => typeof page === "string")
  ) {
    throw new Error("app.json must declare at least one page");
  }

  const pages = [...app.pages];
  const rawSubpackages = app.subpackages ?? app.subPackages;

  if (rawSubpackages !== undefined) {
    if (!Array.isArray(rawSubpackages)) {
      throw new Error("app.json subpackages must be an array");
    }

    for (const pkg of rawSubpackages) {
      if (
        !isRecord(pkg) ||
        typeof pkg.root !== "string" ||
        !pkg.root.trim() ||
        !Array.isArray(pkg.pages) ||
        !pkg.pages.every((page): page is string => typeof page === "string")
      ) {
        throw new Error(
          "Each app.json subpackage entry must declare a non-empty string root and string[] pages",
        );
      }

      const normalizedRoot = pkg.root.replace(/^\/+|\/+$/g, "");

      for (const page of pkg.pages) {
        pages.push(`${normalizedRoot}/${page.replace(/^\/+/, "")}`);
      }
    }
  }

  return pages;
};

const validateWxmlFile = (
  resolvedRoot: string,
  filePath: string,
  isSkylinePage: boolean,
): void => {
  const withoutComments = readUtf8File(filePath).replace(
    /<!--[\s\S]*?-->/g,
    "",
  );
  const source = withoutComments.replace(/{{[\s\S]*?}}/g, "EXPR");
  const stack: string[] = [];
  const tagPattern = /<\/?([a-zA-Z][\w-]*)(\s[^<>]*?)?(\/?)>/g;
  let hasScrollViewY = false;

  for (const match of source.matchAll(tagPattern)) {
    const closing = match[0].startsWith("</");
    const name = match[1];
    const attrs = match[2] ?? "";

    if (name === undefined) {
      continue;
    }

    const selfClosing = match[3] === "/";

    if (closing) {
      const top = stack.pop();

      if (top !== name) {
        throw new Error(
          `${filePath}: expected </${String(top)}> but found </${name}>`,
        );
      }
    } else {
      if (/\bwx-(?:if|elif|else|for)\s*=/.test(attrs)) {
        throw new Error(
          `${filePath}: <${name}> uses removed hyphen syntax (wx-if/wx-for); use glass-easel colon syntax (wx:if/wx:for)`,
        );
      }

      if (/\bwx:for\s*=/.test(attrs) && !/\bwx:key\s*=/.test(attrs)) {
        throw new Error(
          `${filePath}: <${name}> with wx:for must declare wx:key`,
        );
      }

      if (/\bplaceholder-class\s*=/.test(attrs)) {
        throw new Error(
          `${filePath}: <${name}> uses WebView-only placeholder-class; use placeholder-style="{{skyline.placeholderStyle}}" instead`,
        );
      }

      if (stack.includes("text") && name !== "text") {
        throw new Error(
          `${filePath}: <${name}> nested inside <text> is silently dropped on WebView fallback; only <text> children are allowed inside <text>`,
        );
      }

      if (isSkylinePage && SKYLINE_BLOCKED_TAGS.has(name)) {
        throw new Error(
          `${filePath}: <${name}> is unsupported on Skyline pages`,
        );
      }

      if (name === "scroll-view") {
        if (!/\btype\s*=\s*["'](?:list|custom|nested)["']/.test(attrs)) {
          throw new Error(
            `${filePath}: <scroll-view> must declare type="list", type="custom", or type="nested" for Skyline`,
          );
        }

        if (
          /\bscroll-x(?:\s*=|\s|$)/.test(attrs) &&
          !/\benable-flex(?:\s*=|\s|$)/.test(attrs)
        ) {
          throw new Error(
            `${filePath}: horizontal <scroll-view scroll-x> must declare enable-flex for Skyline/WebView parity`,
          );
        }

        if (/\bscroll-y(?:\s*=|\s|$)/.test(attrs)) {
          hasScrollViewY = true;
        }
      }

      if (!selfClosing) {
        stack.push(name);
      }
    }
  }

  if (stack.length > 0) {
    throw new Error(`${filePath}: unclosed tags ${stack.join(", ")}`);
  }

  if (isSkylinePage && !hasScrollViewY) {
    throw new Error(
      `${filePath}: Skyline page must declare a root <scroll-view scroll-y> (page-level scrolling is disabled in Skyline)`,
    );
  }

  for (const match of withoutComments.matchAll(/<image\b([^<>]*?)\/?\s*>/g)) {
    const attrs = match[1] ?? "";
    const srcMatch = /\bsrc\s*=\s*["']([^"']+)["']/.exec(attrs);
    const srcValue = srcMatch?.[1];

    if (
      srcValue !== undefined &&
      !srcValue.includes("{{") &&
      /\.svg$/i.test(srcValue) &&
      !/\bmode\s*=\s*["']aspectFit["']/.test(attrs)
    ) {
      throw new Error(
        `${filePath}: static SVG <image src="${srcValue}"> must declare mode="aspectFit" for Skyline/WebView parity`,
      );
    }
  }

  for (const match of withoutComments.matchAll(STATIC_ASSET_SRC_PATTERN)) {
    const assetSrc = match[1];

    if (assetSrc === undefined || assetSrc.includes("{{")) {
      continue;
    }

    const assetPath = path.resolve(resolvedRoot, assetSrc.replace(/^\/+/, ""));
    assertInsideRoot(resolvedRoot, assetPath, `${filePath}: src="${assetSrc}"`);

    if (!fs.existsSync(assetPath) || !fs.statSync(assetPath).isFile()) {
      throw new Error(
        `${filePath}: referenced static asset "${assetSrc}" does not exist`,
      );
    }
  }
};

const parseWxss = (wxssSource: string): ParsedWxss => {
  const clean = wxssSource.replace(/\/\*[\s\S]*?\*\//g, "");
  const medias: string[] = [];
  const rules: ParsedWxssRule[] = [];
  let cursor = 0;

  const parseScope = (inKeyframes: boolean, inMedia: boolean): void => {
    while (cursor < clean.length) {
      while (cursor < clean.length && /\s/.test(clean[cursor] ?? "")) {
        cursor += 1;
      }

      if (cursor >= clean.length) {
        return;
      }

      if (clean[cursor] === "}") {
        cursor += 1;
        return;
      }

      const headerStart = cursor;

      while (
        cursor < clean.length &&
        clean[cursor] !== "{" &&
        clean[cursor] !== "}" &&
        clean[cursor] !== ";"
      ) {
        cursor += 1;
      }

      if (clean[cursor] === ";") {
        cursor += 1;
        continue;
      }

      if (clean[cursor] === "}") {
        cursor += 1;
        return;
      }

      if (cursor >= clean.length) {
        return;
      }

      const header = clean.slice(headerStart, cursor).trim();
      cursor += 1;

      if (/^@media\b/i.test(header)) {
        medias.push(header);
        parseScope(false, true);
      } else if (/^@(?:-webkit-)?keyframes\b/i.test(header)) {
        parseScope(true, inMedia);
      } else if (header.startsWith("@")) {
        parseScope(false, inMedia);
      } else {
        const bodyStart = cursor;
        let depth = 1;

        while (cursor < clean.length && depth > 0) {
          const ch = clean[cursor];

          if (ch === "{") {
            depth += 1;
          } else if (ch === "}") {
            depth -= 1;
          }

          cursor += 1;
        }

        const body = clean.slice(bodyStart, Math.max(bodyStart, cursor - 1));

        if (!inKeyframes) {
          rules.push({ body, inMedia, selector: header });
        }
      }
    }
  };

  parseScope(false, false);

  return { medias, rules };
};

const parseDeclarations = (rawBody: string): Array<[string, string]> => {
  const declarations: Array<[string, string]> = [];

  for (const part of rawBody.split(";")) {
    const colonIndex = part.indexOf(":");

    if (colonIndex <= 0) {
      continue;
    }

    const property = part.slice(0, colonIndex).trim().toLowerCase();
    const value = part
      .slice(colonIndex + 1)
      .replace(/!important\s*$/i, "")
      .trim();

    if (property && value) {
      declarations.push([property, value]);
    }
  }

  return declarations;
};

const splitTopLevelCommas = (value: string): string[] => {
  const segments: string[] = [];
  let depth = 0;
  let start = 0;

  for (let index = 0; index < value.length; index += 1) {
    const ch = value[index];

    if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      depth = Math.max(0, depth - 1);
    } else if (ch === "," && depth === 0) {
      segments.push(value.slice(start, index).trim());
      start = index + 1;
    }
  }

  segments.push(value.slice(start).trim());

  return segments.filter(Boolean);
};

const hasTopLevelComma = (value: string): boolean => {
  return splitTopLevelCommas(value).length > 1;
};

const stripParenthesized = (value: string): string => {
  let result = value;
  let previous = "";

  while (result !== previous) {
    previous = result;
    result = result.replace(/[a-z-]*\([^()]*\)/gi, " ");
  }

  return result;
};

const extractTransitionProperties = (
  declarations: ReadonlyArray<[string, string]>,
): string[] => {
  const properties: string[] = [];

  for (const [property, value] of declarations) {
    if (property === "transition-property") {
      for (const segment of splitTopLevelCommas(value)) {
        const normalized = segment.toLowerCase();

        if (normalized && normalized !== "none") {
          properties.push(normalized);
        }
      }

      continue;
    }

    if (property !== "transition") {
      continue;
    }

    for (const segment of splitTopLevelCommas(value)) {
      const tokens = stripParenthesized(segment)
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      const propToken = tokens.find((token) => {
        const lower = token.toLowerCase();

        return (
          !TRANSITION_TIMING_KEYWORDS.has(lower) &&
          !TRANSITION_DURATION_PATTERN.test(lower)
        );
      });
      const normalized = propToken?.toLowerCase();

      if (normalized === "none") {
        continue;
      }

      properties.push(normalized ?? "all");
    }
  }

  return properties;
};

const parseLengthToRpx = (rawValue: string): null | number => {
  const value = rawValue.trim().toLowerCase();

  if (value === "0") {
    return 0;
  }

  const match = /^(\d+(?:\.\d+)?)(rpx|px|rem)$/.exec(value);

  if (!match) {
    return null;
  }

  const amount = Number(match[1]);
  const unit = match[2];

  if (!Number.isFinite(amount)) {
    return null;
  }

  if (unit === "rpx") {
    return amount;
  }

  if (unit === "px") {
    return amount * 2;
  }

  return amount * 32;
};

const collectWxssFileRules = (
  resolvedRoot: string,
  wxssPath: string,
  visited: Set<string> = new Set(),
): ParsedWxssRule[] => {
  if (!fs.existsSync(wxssPath) || visited.has(wxssPath)) {
    return [];
  }

  visited.add(wxssPath);
  const source = readUtf8File(wxssPath);
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: ParsedWxssRule[] = [];

  for (const match of withoutComments.matchAll(
    /@import\s+["']([^"']+)["']\s*;/g,
  )) {
    const rawImport = match[1];

    if (!rawImport) {
      continue;
    }

    const importTarget = rawImport.startsWith("/")
      ? path.resolve(resolvedRoot, rawImport.replace(/^\/+/, ""))
      : path.resolve(path.dirname(wxssPath), rawImport);
    assertInsideRoot(
      resolvedRoot,
      importTarget,
      `${wxssPath}: @import "${rawImport}"`,
    );
    rules.push(...collectWxssFileRules(resolvedRoot, importTarget, visited));
  }

  for (const rule of parseWxss(source).rules) {
    if (!rule.inMedia) {
      rules.push(rule);
    }
  }

  return rules;
};

const indexSimpleWxssRules = (
  parsedRules: ReadonlyArray<ParsedWxssRule>,
): Map<string, Map<string, string>> => {
  const rules = new Map<string, Map<string, string>>();

  for (const rule of parsedRules) {
    if (rule.inMedia) {
      continue;
    }

    const declarations = parseDeclarations(rule.body);

    if (declarations.length === 0) {
      continue;
    }

    for (const rawSelector of rule.selector.split(",")) {
      const selector = rawSelector.trim();
      const key =
        selector === "input"
          ? "__input__"
          : /^\.([a-zA-Z_-][\w-]*)$/.exec(selector)?.[1];

      if (!key) {
        continue;
      }

      const target = rules.get(key) ?? new Map<string, string>();

      for (const [property, value] of declarations) {
        target.set(property, value);
      }

      rules.set(key, target);
    }
  }

  return rules;
};

const parseVerticalPaddingRpx = (declarations: Map<string, string>): number => {
  let top = 0;
  let bottom = 0;
  const shorthand = declarations.get("padding");

  if (shorthand !== undefined) {
    const tokens = shorthand.trim().split(/\s+/);
    const first = tokens[0] !== undefined ? parseLengthToRpx(tokens[0]) : null;
    const third = tokens[2] !== undefined ? parseLengthToRpx(tokens[2]) : null;

    if (first !== null) {
      top = first;
      bottom = tokens.length >= 3 && third !== null ? third : first;
    }
  }

  const paddingTop = declarations.get("padding-top");

  if (paddingTop !== undefined) {
    const parsedTop = parseLengthToRpx(paddingTop);

    if (parsedTop !== null) {
      top = parsedTop;
    }
  }

  const paddingBottom = declarations.get("padding-bottom");

  if (paddingBottom !== undefined) {
    const parsedBottom = parseLengthToRpx(paddingBottom);

    if (parsedBottom !== null) {
      bottom = parsedBottom;
    }
  }

  return top + bottom;
};

const mergeRuleDeclarations = (
  target: Map<string, string>,
  rules: Map<string, Map<string, string>>,
  key: string,
): void => {
  const source = rules.get(key);

  if (!source) {
    return;
  }

  for (const [property, value] of source) {
    target.set(property, value);
  }
};

const validateInputHeightsInWxml = (
  resolvedRoot: string,
  filePath: string,
  appWxssRules: Map<string, Map<string, string>>,
): void => {
  const withoutComments = readUtf8File(filePath).replace(
    /<!--[\s\S]*?-->/g,
    "",
  );
  const siblingWxssPath = filePath.replace(/\.wxml$/, ".wxss");
  const siblingWxssRules = indexSimpleWxssRules(
    collectWxssFileRules(resolvedRoot, siblingWxssPath),
  );

  for (const match of withoutComments.matchAll(/<input\b([^<>]*?)\/?\s*>/g)) {
    const attrs = match[1] ?? "";
    const classMatch = /\bclass\s*=\s*["']([^"']*)["']/.exec(attrs);
    const rawClassAttr = classMatch?.[1] ?? "";
    const staticClasses = rawClassAttr
      .replace(/{{[\s\S]*?}}/g, " ")
      .trim()
      .split(/\s+/)
      .filter(Boolean);

    const effective = new Map<string, string>();
    mergeRuleDeclarations(effective, appWxssRules, "__input__");
    mergeRuleDeclarations(effective, siblingWxssRules, "__input__");

    for (const className of staticClasses) {
      mergeRuleDeclarations(effective, appWxssRules, className);
    }

    for (const className of staticClasses) {
      mergeRuleDeclarations(effective, siblingWxssRules, className);
    }

    const boxSizing = (
      effective.get("box-sizing") ?? "content-box"
    ).toLowerCase();
    const rawHeight = effective.get("height");
    const rawMinHeight = effective.get("min-height");
    const parsedHeight =
      rawHeight !== undefined ? parseLengthToRpx(rawHeight) : null;
    const parsedMinHeight =
      rawMinHeight !== undefined ? parseLengthToRpx(rawMinHeight) : null;
    const verticalPaddingRpx = parseVerticalPaddingRpx(effective);
    const label = rawClassAttr ? `<input class="${rawClassAttr}">` : "<input>";

    if (
      boxSizing === "border-box" &&
      verticalPaddingRpx > 0 &&
      rawHeight === undefined
    ) {
      throw new Error(
        `${filePath}: ${label} sets vertical padding (${String(verticalPaddingRpx)}rpx) under box-sizing: border-box without an explicit height; WeChat's default 1.4rem <input> height collapses the text area`,
      );
    }

    if (rawHeight !== undefined && parsedHeight === null) {
      if (boxSizing === "border-box" && verticalPaddingRpx > 0) {
        throw new Error(
          `${filePath}: ${label} combines non-fixed height "${rawHeight}" with vertical padding (${String(verticalPaddingRpx)}rpx) under box-sizing: border-box`,
        );
      }

      continue;
    }

    const baseHeightRpx = parsedHeight ?? WECHAT_DEFAULT_INPUT_HEIGHT_RPX;
    const effectiveHeightRpx =
      parsedMinHeight !== null
        ? Math.max(baseHeightRpx, parsedMinHeight)
        : baseHeightRpx;
    const contentHeightRpx =
      boxSizing === "border-box"
        ? effectiveHeightRpx - verticalPaddingRpx
        : effectiveHeightRpx;

    if (contentHeightRpx < MIN_INPUT_CONTENT_HEIGHT_RPX) {
      throw new Error(
        `${filePath}: ${label} has only ${contentHeightRpx.toFixed(1)}rpx of content height (height ${effectiveHeightRpx.toFixed(1)}rpx minus ${String(verticalPaddingRpx)}rpx vertical padding); single-line <input> needs at least ${String(MIN_INPUT_CONTENT_HEIGHT_RPX)}rpx`,
      );
    }
  }
};

const selectorMatchesV2ButtonOverride = (
  selector: string,
  staticClasses: ReadonlySet<string>,
): boolean => {
  const segments = selector.trim().split(/[\s>]+/);
  const subject = segments.at(-1) ?? "";

  if (!subject || subject.includes(":")) {
    return false;
  }

  const hasButtonTag = /^button(?=[.#]|$)/.test(subject);
  const subjectClasses: string[] = [];

  for (const match of subject.matchAll(/\.([a-zA-Z_-][\w-]*)/g)) {
    const className = match[1];

    if (className) {
      subjectClasses.push(className);
    }
  }

  if (
    subjectClasses.length === 0 ||
    !subjectClasses.every((className) => staticClasses.has(className))
  ) {
    return false;
  }

  return hasButtonTag || subjectClasses.length >= 2;
};

const shouldIncludeAppWxss = (
  resolvedRoot: string,
  filePath: string,
): boolean => {
  const rel = path.relative(resolvedRoot, filePath).split(path.sep).join("/");

  if (!rel.startsWith("components/")) {
    return true;
  }

  const siblingJsonPath = filePath.replace(/\.wxml$/, ".json");

  if (!fs.existsSync(siblingJsonPath)) {
    return false;
  }

  const config = readJsonFile(siblingJsonPath);

  return (
    config.styleIsolation === "apply-shared" ||
    config.styleIsolation === "shared"
  );
};

const scanWxmlOpeningTags = (
  source: string,
): Array<{ attrs: string; name: string }> => {
  const tags: Array<{ attrs: string; name: string }> = [];
  let index = 0;

  while (index < source.length) {
    if (source.startsWith("<!--", index)) {
      const commentEnd = source.indexOf("-->", index + 4);
      index = commentEnd < 0 ? source.length : commentEnd + 3;
      continue;
    }

    if (source[index] !== "<") {
      index += 1;
      continue;
    }

    const start = index;
    index += 1;

    while (index < source.length) {
      if (source.startsWith("{{", index)) {
        const exprEnd = source.indexOf("}}", index + 2);
        index = exprEnd < 0 ? source.length : exprEnd + 2;
        continue;
      }

      const ch = source[index];

      if (ch === '"' || ch === "'") {
        const quote = ch;
        index += 1;

        while (index < source.length && source[index] !== quote) {
          if (source.startsWith("{{", index)) {
            const exprEnd = source.indexOf("}}", index + 2);
            index = exprEnd < 0 ? source.length : exprEnd + 2;
          } else {
            index += 1;
          }
        }

        index += 1;
        continue;
      }

      if (ch === ">") {
        index += 1;
        break;
      }

      index += 1;
    }

    const rawTag = source.slice(start, index);

    if (rawTag.startsWith("</") || rawTag.startsWith("<!")) {
      continue;
    }

    const headerMatch = /^<([a-zA-Z][\w-]*)([\s\S]*?)\/?\s*>$/.exec(rawTag);
    const name = headerMatch?.[1];

    if (name !== undefined) {
      tags.push({ attrs: headerMatch?.[2] ?? "", name });
    }
  }

  return tags;
};

const readWxmlAttr = (attrs: string, attrName: string): null | string => {
  const pattern = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`);
  const match = pattern.exec(attrs);

  if (!match) {
    return null;
  }

  return match[1] ?? match[2] ?? "";
};

const validateViewHoverTimingInWxml = (filePath: string): void => {
  const source = readUtf8File(filePath);

  for (const { attrs, name } of scanWxmlOpeningTags(source)) {
    if (name !== "view" && name !== "button") {
      continue;
    }

    const hoverClass = readWxmlAttr(attrs, "hover-class");

    if (hoverClass === null) {
      continue;
    }

    const trimmedHoverClass = hoverClass.trim();

    if (
      trimmedHoverClass === "" ||
      EMPTY_HOVER_CLASS_CONDITIONAL_PATTERN.test(trimmedHoverClass)
    ) {
      throw new Error(
        `${filePath}: <${name} hover-class="${hoverClass}"> uses an empty hover-class; use "none" to disable press feedback cleanly under Skyline`,
      );
    }

    if (name !== "view" || trimmedHoverClass === "none") {
      continue;
    }

    const rawStartTime = readWxmlAttr(attrs, "hover-start-time");
    const rawStayTime = readWxmlAttr(attrs, "hover-stay-time");
    const startMatch =
      rawStartTime !== null
        ? NUMERIC_MUSTACHE_PATTERN.exec(rawStartTime.trim())
        : null;
    const stayMatch =
      rawStayTime !== null
        ? NUMERIC_MUSTACHE_PATTERN.exec(rawStayTime.trim())
        : null;

    if (!startMatch?.[1]) {
      throw new Error(
        `${filePath}: <view hover-class="${hoverClass}"> must declare numeric hover-start-time="{{N}}" (0-${String(MAX_VIEW_HOVER_START_MS)}ms) so glass-easel/Skyline does not fall back to <view>'s 50ms default`,
      );
    }

    const startMs = Number(startMatch[1]);

    if (startMs > MAX_VIEW_HOVER_START_MS) {
      throw new Error(
        `${filePath}: <view hover-class="${hoverClass}"> hover-start-time="{{${String(startMs)}}}" exceeds ${String(MAX_VIEW_HOVER_START_MS)}ms and delays press feedback`,
      );
    }

    if (!stayMatch?.[1]) {
      throw new Error(
        `${filePath}: <view hover-class="${hoverClass}"> must declare numeric hover-stay-time="{{N}}" (1-${String(MAX_VIEW_HOVER_STAY_MS)}ms) to override <view>'s sluggish 400ms default`,
      );
    }

    const stayMs = Number(stayMatch[1]);

    if (stayMs < 1 || stayMs > MAX_VIEW_HOVER_STAY_MS) {
      throw new Error(
        `${filePath}: <view hover-class="${hoverClass}"> hover-stay-time="{{${String(stayMs)}}}" must be between 1 and ${String(MAX_VIEW_HOVER_STAY_MS)}ms to avoid delayed color/size snap-back`,
      );
    }
  }
};

const validateV2ButtonsInWxml = (
  resolvedRoot: string,
  filePath: string,
  appWxssRules: ReadonlyArray<ParsedWxssRule>,
): void => {
  const withoutComments = readUtf8File(filePath).replace(
    /<!--[\s\S]*?-->/g,
    "",
  );
  const matches = [...withoutComments.matchAll(/<button\b([^<>]*?)\/?\s*>/g)];

  if (matches.length === 0) {
    return;
  }

  const siblingWxssPath = filePath.replace(/\.wxml$/, ".wxss");
  const candidateRules = [
    ...(shouldIncludeAppWxss(resolvedRoot, filePath) ? appWxssRules : []),
    ...collectWxssFileRules(resolvedRoot, siblingWxssPath),
  ];

  for (const match of matches) {
    const attrs = match[1] ?? "";

    if (/\bsize\s*=\s*["']mini["']/.test(attrs)) {
      continue;
    }

    const classMatch = /\bclass\s*=\s*["']([^"']*)["']/.exec(attrs);
    const rawClassAttr = classMatch?.[1] ?? "";
    const staticClasses = new Set(
      rawClassAttr
        .replace(/{{[\s\S]*?}}/g, " ")
        .trim()
        .split(/\s+/)
        .filter(Boolean),
    );
    const effective = new Map<string, string>();

    for (const rule of candidateRules) {
      const matched = rule.selector
        .split(",")
        .some((rawSelector) =>
          selectorMatchesV2ButtonOverride(rawSelector, staticClasses),
        );

      if (!matched) {
        continue;
      }

      for (const [property, value] of parseDeclarations(rule.body)) {
        effective.set(property, value);
      }
    }

    const styleMatch = /\bstyle\s*=\s*["']([^"']*)["']/.exec(attrs);
    const rawStyleAttr = styleMatch?.[1] ?? "";

    if (rawStyleAttr) {
      for (const [property, value] of parseDeclarations(
        rawStyleAttr.replace(/{{[\s\S]*?}}/g, ""),
      )) {
        effective.set(property, value);
      }
    }

    const label = rawClassAttr
      ? `<button class="${rawClassAttr}">`
      : "<button>";

    if (!effective.has("width")) {
      throw new Error(
        `${filePath}: ${label} lacks a button-qualified width rule (e.g. button.<class>) to override WeChat style "v2" default button:not([size='mini']) { width: 184px }`,
      );
    }

    const hasHorizontalMargin =
      effective.has("margin") ||
      (effective.has("margin-left") && effective.has("margin-right"));

    if (!hasHorizontalMargin) {
      throw new Error(
        `${filePath}: ${label} lacks a button-qualified horizontal margin reset (e.g. margin: 0 on button.<class>) to override WeChat style "v2" default button:not([size='mini']) auto margins`,
      );
    }
  }
};

const validateWxssSelector = (filePath: string, selector: string): void => {
  if (selector.includes("*")) {
    throw new Error(
      `${filePath}: universal selector "${selector}" is a WXSS compile error in Skyline`,
    );
  }

  if (/\[[^\]]+\]/.test(selector)) {
    throw new Error(
      `${filePath}: attribute selector "${selector}" is dropped in Skyline and widens matches; use an explicit class instead`,
    );
  }

  if (/[+~]/.test(selector)) {
    throw new Error(
      `${filePath}: sibling combinator in "${selector}" is disallowed; use explicit conditional classes instead`,
    );
  }

  if (FORBIDDEN_PSEUDO_PATTERN.test(selector)) {
    throw new Error(
      `${filePath}: unsupported pseudo-class/element in "${selector}"; use hover-class or explicit classes instead`,
    );
  }

  if (/::?before\b/i.test(selector)) {
    throw new Error(
      `${filePath}: "::before" pseudo-element in "${selector}" is disallowed in Skyline; use explicit WXML markup instead`,
    );
  }

  if (/::?after\b/i.test(selector) && selector !== "button::after") {
    throw new Error(
      `${filePath}: "::after" pseudo-element in "${selector}" is disallowed (only "button::after" border reset is permitted for WebView style v2 parity)`,
    );
  }
};

const validateWxssDeclarations = (
  filePath: string,
  selector: string,
  declarations: ReadonlyArray<[string, string]>,
): void => {
  let hasDisplayFlex = false;
  let hasFlexDirection = false;
  let hasDashedOrDottedBorderStyle = false;
  let hasPartialZeroBorderWidth = false;

  for (const [property, value] of declarations) {
    if (
      /^overflow(?:-[xy])?$/.test(property) &&
      /\b(?:auto|scroll)\b/i.test(value)
    ) {
      throw new Error(
        `${filePath}: "${property}: ${value}" does not scroll in Skyline; use <scroll-view> instead`,
      );
    }

    if (property === "-webkit-overflow-scrolling") {
      throw new Error(
        `${filePath}: "-webkit-overflow-scrolling" is WebView-only; use <scroll-view> instead`,
      );
    }

    if (property === "display") {
      if (/^(?:grid|inline-grid|inline-flex|-webkit-box)$/i.test(value)) {
        throw new Error(
          `${filePath}: "display: ${value}" is unsupported in Skyline; use Flexbox instead`,
        );
      }

      if (/^flex$/i.test(value)) {
        hasDisplayFlex = true;
      }
    }

    if (property === "flex-direction") {
      hasFlexDirection = true;
    }

    if (property === "border-style" && /\b(?:dashed|dotted)\b/i.test(value)) {
      hasDashedOrDottedBorderStyle = true;
    }

    if (
      property === "border-width" &&
      /\s/.test(value) &&
      /(?:^|\s)0(?:px|rpx)?(?:\s|$)/i.test(value)
    ) {
      hasPartialZeroBorderWidth = true;
    }

    if (property === "position" && /\b(?:-webkit-)?sticky\b/i.test(value)) {
      throw new Error(
        `${filePath}: "position: ${value}" is unsupported in Skyline`,
      );
    }

    if (property === "-webkit-line-clamp" || property === "line-clamp") {
      throw new Error(
        `${filePath}: "${property}" is unsupported in Skyline; use <text overflow="ellipsis" max-lines="{{N}}"> instead`,
      );
    }

    if (property === "text-transform") {
      throw new Error(
        `${filePath}: "text-transform" is unsupported in Skyline`,
      );
    }

    if (
      property === "white-space" &&
      /^(?:pre|pre-wrap|pre-line)$/i.test(value)
    ) {
      throw new Error(
        `${filePath}: "white-space: ${value}" is unsupported in Skyline (only normal/nowrap are supported)`,
      );
    }

    if (property === "word-break" && /^(?:break-word|keep-all)$/i.test(value)) {
      throw new Error(
        `${filePath}: "word-break: ${value}" degrades in Skyline (only normal/break-all are supported)`,
      );
    }

    if (
      property === "filter" ||
      property === "backdrop-filter" ||
      property === "-webkit-backdrop-filter"
    ) {
      throw new Error(
        `${filePath}: "${property}" is disallowed in Skyline; use opacity or translucent background colors instead`,
      );
    }

    if (property === "inset") {
      throw new Error(
        `${filePath}: "inset" shorthand is disallowed in Skyline; use explicit top/right/bottom/left`,
      );
    }

    if (/\bmax-content\b/i.test(value)) {
      throw new Error(
        `${filePath}: "max-content" in "${property}: ${value}" is unsupported in Skyline`,
      );
    }

    if (/\b(?:max|min|clamp)\s*\(/i.test(value)) {
      throw new Error(
        `${filePath}: CSS math max()/min()/clamp() in "${property}: ${value}" fails in Skyline; compute safe-area values in JS`,
      );
    }

    if (property === "box-shadow" || property.startsWith("--shadow-")) {
      if (/\binset\b/i.test(value)) {
        throw new Error(
          `${filePath}: "box-shadow: inset" in "${property}" is disallowed in Skyline; use border instead`,
        );
      }

      if (hasTopLevelComma(value)) {
        throw new Error(
          `${filePath}: multi-layer comma-separated shadow in "${property}" is unsupported in Skyline`,
        );
      }
    }

    if (EM_UNIT_PATTERN.test(value)) {
      throw new Error(
        `${filePath}: "em" length unit in "${property}: ${value}" is unsupported in Skyline; use px or rpx`,
      );
    }

    if (/\bcurrentcolor\b/i.test(value)) {
      throw new Error(
        `${filePath}: "currentColor" in "${property}: ${value}" is unsupported in Skyline; specify an explicit color`,
      );
    }
  }

  if (hasDisplayFlex && !hasFlexDirection) {
    throw new Error(
      `${filePath}: "${selector}" declares "display: flex" without an explicit "flex-direction"`,
    );
  }

  if (hasDashedOrDottedBorderStyle && hasPartialZeroBorderWidth) {
    throw new Error(
      `${filePath}: "${selector}" combines dashed/dotted "border-style" with partial-zero "border-width" (renders a 4-sided rectangle border on Skyline); use a single-side solid border or divider view instead`,
    );
  }

  const transitionProperties = extractTransitionProperties(declarations);
  const transitionsBackground = transitionProperties.some(
    (prop) =>
      prop === "all" || prop === "background" || prop === "background-color",
  );
  const transitionsBorderColor = transitionProperties.some(
    (prop) =>
      prop === "all" ||
      prop === "border" ||
      prop === "border-color" ||
      /^border-(?:top|right|bottom|left)(?:-color)?$/.test(prop),
  );

  if (transitionsBackground) {
    const bgDecl = declarations
      .filter(
        ([property]) =>
          property === "background-color" || property === "background",
      )
      .at(-1);

    if (
      !bgDecl ||
      /\btransparent\b/i.test(bgDecl[1]) ||
      /^none$/i.test(bgDecl[1])
    ) {
      throw new Error(
        `${filePath}: "${selector}" transitions background color from an omitted or transparent base (Skyline interpolates rgba(0, 0, 0, 0) non-premultiplied, causing a dark grey flash); remove background-color from transition or declare an explicit opaque base background-color`,
      );
    }
  }

  if (transitionsBorderColor) {
    const borderDecls = declarations.filter(
      ([property]) =>
        property === "border" ||
        property === "border-color" ||
        /^border-(?:top|right|bottom|left)(?:-color)?$/.test(property),
    );
    const hasExplicitOpaqueBorder =
      borderDecls.length > 0 &&
      borderDecls.every(
        ([, value]) =>
          !/\btransparent\b/i.test(value) && !/^(?:none|0)$/i.test(value),
      );

    if (!hasExplicitOpaqueBorder) {
      throw new Error(
        `${filePath}: "${selector}" transitions border color from an omitted or transparent base (Skyline interpolates rgba(0, 0, 0, 0) non-premultiplied, causing a dark flash); remove border-color from transition or declare an explicit opaque base border-color`,
      );
    }
  }
};

const validateWxssFile = (filePath: string): void => {
  const parsed = parseWxss(readUtf8File(filePath));

  for (const media of parsed.medias) {
    const normalized = media.replace(/\s+/g, " ").trim();

    if (!DARK_MODE_MEDIA_PATTERN.test(normalized)) {
      throw new Error(
        `${filePath}: unsupported @media query "${normalized}" (Skyline strips non-prefers-color-scheme conditions and applies them unconditionally; use .vp-* classes from utils/skyline.ts)`,
      );
    }
  }

  for (const rule of parsed.rules) {
    for (const rawSelector of rule.selector.split(",")) {
      const selector = rawSelector.trim();

      if (selector) {
        validateWxssSelector(filePath, selector);
      }
    }

    validateWxssDeclarations(
      filePath,
      rule.selector,
      parseDeclarations(rule.body),
    );
  }
};

const stripTsComments = (source: string): string => {
  let result = "";
  let index = 0;

  while (index < source.length) {
    const ch = source[index];
    const next = source[index + 1];

    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      result += ch;
      index += 1;

      while (index < source.length) {
        const inner = source[index];
        result += inner ?? "";

        if (inner === "\\") {
          result += source[index + 1] ?? "";
          index += 2;
          continue;
        }

        index += 1;

        if (inner === quote) {
          break;
        }
      }

      continue;
    }

    if (ch === "/" && next === "/") {
      index += 2;

      while (index < source.length && source[index] !== "\n") {
        index += 1;
      }

      continue;
    }

    if (ch === "/" && next === "*") {
      index += 2;

      while (
        index < source.length &&
        !(source[index] === "*" && source[index + 1] === "/")
      ) {
        index += 1;
      }

      index += 2;
      result += " ";
      continue;
    }

    result += ch ?? "";
    index += 1;
  }

  return result;
};

const validateTsImports = (resolvedRoot: string, filePath: string): void => {
  const source = readUtf8File(filePath);

  for (const match of source.matchAll(IMPORT_PATTERN)) {
    const specifier = match[1];

    if (specifier === undefined) {
      continue;
    }

    if (!specifier.startsWith("./") && !specifier.startsWith("../")) {
      throw new Error(
        `${filePath}: non-relative import "${specifier}" is not allowed without npm packing`,
      );
    }

    if (!specifier.endsWith(".js")) {
      throw new Error(
        `${filePath}: import "${specifier}" must end with ".js" (use explicit ".js" specifiers for WeChat native TypeScript compilation)`,
      );
    }

    const baseTarget = path.resolve(
      path.dirname(filePath),
      specifier.slice(0, -3),
    );
    const candidates = [`${baseTarget}.ts`];
    const resolvedTarget = candidates.find(
      (candidate) =>
        fs.existsSync(candidate) && fs.statSync(candidate).isFile(),
    );

    if (!resolvedTarget) {
      throw new Error(
        `${filePath}: broken import "${specifier}" (target not found)`,
      );
    }

    assertInsideRoot(
      resolvedRoot,
      resolvedTarget,
      `${filePath}: import "${specifier}"`,
    );
  }
};

const validateTsSkylineRules = (
  filePath: string,
  isSkylinePage: boolean,
  isComponent: boolean,
): void => {
  if (!isSkylinePage && !isComponent) {
    return;
  }

  const stripped = stripTsComments(readUtf8File(filePath));

  if (/\bonPullDownRefresh\s*(?:\(|:)/.test(stripped)) {
    throw new Error(
      `${filePath}: onPullDownRefresh is unsupported in Skyline; use <scroll-view bind:refresherrefresh>`,
    );
  }

  if (/\bonReachBottom\s*(?:\(|:)/.test(stripped)) {
    throw new Error(
      `${filePath}: onReachBottom is unsupported in Skyline; use <scroll-view bind:scrolltolower>`,
    );
  }

  if (/\bonPageScroll\s*(?:\(|:)/.test(stripped)) {
    throw new Error(
      `${filePath}: onPageScroll is unsupported in Skyline; use <scroll-view bind:scroll>`,
    );
  }

  if (/\bwx\.pageScrollTo\b/.test(stripped)) {
    throw new Error(
      `${filePath}: wx.pageScrollTo is unsupported in Skyline; use <scroll-view scroll-into-view / scroll-top>`,
    );
  }

  if (/\bwx\.createSelectorQuery\s*\(/.test(stripped)) {
    throw new Error(
      `${filePath}: use this.createSelectorQuery() instead of wx.createSelectorQuery() under glass-easel`,
    );
  }
};

const validateSvgFile = (filePath: string): void => {
  const withoutComments = readUtf8File(filePath).replace(
    /<!--[\s\S]*?-->/g,
    "",
  );

  if (/<style\b/i.test(withoutComments)) {
    throw new Error(
      `${filePath}: SVG <style> elements are unsupported in Skyline; inline fill/stroke attributes instead`,
    );
  }

  if (/\brgba\s*\(/i.test(withoutComments)) {
    throw new Error(
      `${filePath}: SVG rgba() colors are unsupported in Skyline; use hex colors with fill-opacity/stroke-opacity`,
    );
  }

  if (/=\s*["'][^"']*%[^"']*["']/.test(withoutComments)) {
    throw new Error(
      `${filePath}: SVG percentage (%) attribute values are unsupported in Skyline; use absolute viewBox coordinates`,
    );
  }
};

export const validateMiniprogram = (
  rootDir: string = DEFAULT_ROOT,
): MiniprogramValidationSummary => {
  const resolvedRoot = path.resolve(rootDir);

  for (const filename of REQUIRED_ROOT_FILES) {
    const fullPath = path.join(resolvedRoot, filename);

    if (!fs.existsSync(fullPath)) {
      throw new Error(`Missing required root file: ${filename}`);
    }
  }

  const appJsonPath = path.join(resolvedRoot, "app.json");
  const app = readJsonFile(appJsonPath);
  const projectConfig = readJsonFile(
    path.join(resolvedRoot, "project.config.json"),
  );
  readJsonFile(path.join(resolvedRoot, "sitemap.json"));

  if (
    typeof projectConfig.appid !== "string" ||
    projectConfig.appid.trim().length === 0
  ) {
    throw new Error("project.config.json must declare a non-empty appid");
  }

  const setting = isRecord(projectConfig.setting) ? projectConfig.setting : {};

  if (setting.es6 !== true || setting.enhance !== true) {
    throw new Error(
      "project.config.json must enable setting.es6 and setting.enhance for ES module support",
    );
  }

  const compilerPlugins = setting.useCompilerPlugins;

  if (
    !Array.isArray(compilerPlugins) ||
    !compilerPlugins.includes("typescript")
  ) {
    throw new Error(
      'project.config.json must enable setting.useCompilerPlugins with "typescript" for native TypeScript compilation',
    );
  }

  if (setting.ignoreUploadUnusedFiles !== true) {
    throw new Error(
      "project.config.json must enable setting.ignoreUploadUnusedFiles to exclude unused files on upload",
    );
  }

  validateSkylineAppConfig(app);
  validatePermissionConfig(app);
  const themeTokens = validateThemeConfig(resolvedRoot, app);
  validateThemeReferences(themeTokens, app.window, "app.json window");

  const declaredPages = collectDeclaredPages(app);
  const skylinePageWxmlPaths = new Set<string>();
  const skylinePageTsPaths = new Set<string>();
  const missing: string[] = [];

  for (const page of declaredPages) {
    for (const extension of ENTRY_EXTENSIONS) {
      const fullPath = path.join(resolvedRoot, `${page}${extension}`);

      if (!fs.existsSync(fullPath)) {
        missing.push(`${page}${extension}`);
      } else if (extension === ".json") {
        const pageConfig = readJsonFile(fullPath);
        const pageContext = path.relative(resolvedRoot, fullPath);
        validateUsingComponents(
          resolvedRoot,
          fullPath,
          pageConfig.usingComponents,
        );
        validateThemeReferences(themeTokens, pageConfig, pageContext);
        const pageRenderer = validateSkylinePageConfig(pageConfig, pageContext);

        if (pageRenderer === "skyline") {
          skylinePageWxmlPaths.add(path.join(resolvedRoot, `${page}.wxml`));
          skylinePageTsPaths.add(path.join(resolvedRoot, `${page}.ts`));
        }
      }
    }
  }

  if (missing.length > 0) {
    throw new Error(`Missing page files: ${missing.join(", ")}`);
  }

  validateUsingComponents(resolvedRoot, appJsonPath, app.usingComponents);

  const componentsDir = path.join(resolvedRoot, "components");

  if (fs.existsSync(componentsDir)) {
    for (const entry of fs.readdirSync(componentsDir, {
      withFileTypes: true,
    })) {
      if (!entry.isDirectory()) {
        continue;
      }

      for (const extension of ENTRY_EXTENSIONS) {
        const fullPath = path.join(
          componentsDir,
          entry.name,
          `index${extension}`,
        );

        if (!fs.existsSync(fullPath)) {
          throw new Error(`Missing component file: ${fullPath}`);
        }

        if (extension === ".json") {
          const componentConfig = readJsonFile(fullPath);
          validateUsingComponents(
            resolvedRoot,
            fullPath,
            componentConfig.usingComponents,
          );
        }
      }
    }
  }

  const allFiles = collectFiles(resolvedRoot);
  const strayJsFiles = allFiles.filter((file) => file.endsWith(".js"));

  if (strayJsFiles.length > 0) {
    throw new Error(
      `Unexpected .js files inside TypeScript miniprogram root: ${strayJsFiles.join(", ")}`,
    );
  }

  const strayDtsFiles = allFiles.filter((file) => file.endsWith(".d.ts"));

  if (strayDtsFiles.length > 0) {
    throw new Error(
      `Declaration .d.ts files must not be placed inside miniprogram root: ${strayDtsFiles.join(", ")}`,
    );
  }

  let totalBytes = 0;

  for (const file of allFiles) {
    const relativePath = path.relative(resolvedRoot, file);
    const ext = path.extname(file).toLowerCase();

    if (!ALLOWED_EXTENSIONS.has(ext)) {
      throw new Error(
        `${relativePath}: extension "${ext || "<none>"}" is not in WeChat MiniProgram's allowed upload whitelist`,
      );
    }

    if (TEXT_EXTENSIONS.has(ext)) {
      readUtf8File(file);
    }

    if (!PACKAGE_SIZE_EXCLUDED_FILES.has(relativePath)) {
      totalBytes += fs.statSync(file).size;
    }
  }

  if (totalBytes > MAX_MAIN_PACKAGE_BYTES) {
    throw new Error(
      `MiniProgram raw unminified source size (${(totalBytes / 1024).toFixed(1)} KB) exceeds quality budget (${String(MAX_MAIN_PACKAGE_BYTES / 1024)} KB; compiled upload size is enforced by npm run test:miniprogram:compile via miniprogram-ci)`,
    );
  }

  const wxmlFiles = allFiles.filter((file) => file.endsWith(".wxml"));
  const wxssFiles = allFiles.filter((file) => file.endsWith(".wxss"));
  const tsFiles = allFiles.filter((file) => file.endsWith(".ts"));
  const svgFiles = allFiles.filter((file) => {
    const rel = path.relative(resolvedRoot, file).split(path.sep).join("/");

    return rel.startsWith("assets/") && file.toLowerCase().endsWith(".svg");
  });
  const appWxssPath = path.join(resolvedRoot, "app.wxss");
  const appWxssParsedRules = collectWxssFileRules(resolvedRoot, appWxssPath);
  const appWxssRules = indexSimpleWxssRules(appWxssParsedRules);
  const isStyleV2 = app.style === "v2";

  for (const file of wxmlFiles) {
    validateWxmlFile(resolvedRoot, file, skylinePageWxmlPaths.has(file));
    validateViewHoverTimingInWxml(file);
    validateInputHeightsInWxml(resolvedRoot, file, appWxssRules);

    if (isStyleV2) {
      validateV2ButtonsInWxml(resolvedRoot, file, appWxssParsedRules);
    }
  }

  for (const file of wxssFiles) {
    validateWxssFile(file);
  }

  for (const file of tsFiles) {
    validateTsImports(resolvedRoot, file);
    const rel = path.relative(resolvedRoot, file).split(path.sep).join("/");
    validateTsSkylineRules(
      file,
      skylinePageTsPaths.has(file),
      rel.startsWith("components/"),
    );
  }

  for (const file of svgFiles) {
    validateSvgFile(file);
  }

  return {
    pageCount: declaredPages.length,
    totalBytes,
    tsCount: tsFiles.length,
    wxmlCount: wxmlFiles.length,
    wxssCount: wxssFiles.length,
  };
};

const entryPath = process.argv[1];
const isDirectExecution =
  entryPath !== undefined &&
  path.resolve(entryPath) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const targetDir = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
  const summary = validateMiniprogram(targetDir);
  process.stdout.write(
    `Mini program checks OK: ${String(summary.pageCount)} pages, ${String(summary.wxmlCount)} WXML files, ${String(summary.wxssCount)} WXSS files, ${String(summary.tsCount)} TS files (${(summary.totalBytes / 1024).toFixed(1)} KB raw unminified source; compiled upload size checked via npm run test:miniprogram:compile)\n`,
  );
}
