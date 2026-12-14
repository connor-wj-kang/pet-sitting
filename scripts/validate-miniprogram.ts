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
  ".wxml",
  ".wxs",
  ".wxss",
]);
const PACKAGE_SIZE_EXCLUDED_FILES = new Set([
  "project.config.json",
  "project.private.config.json",
]);
const MAX_MAIN_PACKAGE_BYTES = 1536 * 1024;
const IMPORT_PATTERN =
  /\b(?:import|export)\s+(?:[^"'`]*?\s+from\s+)?["']([^"']+)["']/g;
const STATIC_ASSET_SRC_PATTERN = /\bsrc\s*=\s*["'](\/assets\/[^"']+)["']/g;
const OVERFLOW_SCROLL_PATTERN = /\boverflow(?:-[xy])?\s*:\s*(?:scroll|auto)\b/i;
const TOUCH_SCROLL_PATTERN = /-webkit-overflow-scrolling\s*:\s*touch\b/i;
const WECHAT_DEFAULT_INPUT_HEIGHT_RPX = 44.8;
const MIN_INPUT_CONTENT_HEIGHT_RPX = 40;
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

const validateWxmlFile = (resolvedRoot: string, filePath: string): void => {
  const withoutComments = readUtf8File(filePath).replace(
    /<!--[\s\S]*?-->/g,
    "",
  );
  const source = withoutComments.replace(/{{[\s\S]*?}}/g, "EXPR");
  const stack: string[] = [];
  const tagPattern = /<\/?([a-zA-Z][\w-]*)(\s[^<>]*?)?(\/?)>/g;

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
      if (/\bwx:for\s*=/.test(attrs) && !/\bwx:key\s*=/.test(attrs)) {
        throw new Error(
          `${filePath}: <${name}> with wx:for must declare wx:key`,
        );
      }

      if (!selfClosing) {
        stack.push(name);
      }
    }
  }

  if (stack.length > 0) {
    throw new Error(`${filePath}: unclosed tags ${stack.join(", ")}`);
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

const extractWxssRules = (
  wxssSource: string,
): Map<string, Map<string, string>> => {
  const stripped = wxssSource.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = new Map<string, Map<string, string>>();

  for (const match of stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const rawSelectors = match[1];
    const rawBody = match[2];

    if (rawSelectors === undefined || rawBody === undefined) {
      continue;
    }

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

    if (declarations.length === 0) {
      continue;
    }

    for (const rawSelector of rawSelectors.split(",")) {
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
  filePath: string,
  appWxssRules: Map<string, Map<string, string>>,
): void => {
  const withoutComments = readUtf8File(filePath).replace(
    /<!--[\s\S]*?-->/g,
    "",
  );
  const siblingWxssPath = filePath.replace(/\.wxml$/, ".wxss");
  const siblingWxssRules = fs.existsSync(siblingWxssPath)
    ? extractWxssRules(readUtf8File(siblingWxssPath))
    : new Map<string, Map<string, string>>();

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

const validateWxssFile = (filePath: string): void => {
  const source = readUtf8File(filePath).replace(/\/\*[\s\S]*?\*\//g, "");

  if (/:active\b/.test(source)) {
    throw new Error(
      `${filePath}: avoid CSS :active pseudo-class in WXSS; use WeChat hover-class instead`,
    );
  }

  for (const match of source.matchAll(/\{([^{}]*)\}/g)) {
    const body = match[1];

    if (
      body !== undefined &&
      OVERFLOW_SCROLL_PATTERN.test(body) &&
      !TOUCH_SCROLL_PATTERN.test(body)
    ) {
      throw new Error(
        `${filePath}: WXSS rule using overflow scroll/auto must include -webkit-overflow-scrolling: touch`,
      );
    }
  }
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

  const themeTokens = validateThemeConfig(resolvedRoot, app);
  validateThemeReferences(themeTokens, app.window, "app.json window");

  const declaredPages = collectDeclaredPages(app);
  const missing: string[] = [];

  for (const page of declaredPages) {
    for (const extension of ENTRY_EXTENSIONS) {
      const fullPath = path.join(resolvedRoot, `${page}${extension}`);

      if (!fs.existsSync(fullPath)) {
        missing.push(`${page}${extension}`);
      } else if (extension === ".json") {
        const pageConfig = readJsonFile(fullPath);
        validateUsingComponents(
          resolvedRoot,
          fullPath,
          pageConfig.usingComponents,
        );
        validateThemeReferences(
          themeTokens,
          pageConfig,
          path.relative(resolvedRoot, fullPath),
        );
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
      `MiniProgram bundle size (${(totalBytes / 1024).toFixed(1)} KB) exceeds quality budget (${String(MAX_MAIN_PACKAGE_BYTES / 1024)} KB)`,
    );
  }

  const wxmlFiles = allFiles.filter((file) => file.endsWith(".wxml"));
  const wxssFiles = allFiles.filter((file) => file.endsWith(".wxss"));
  const tsFiles = allFiles.filter((file) => file.endsWith(".ts"));
  const appWxssRules = extractWxssRules(
    readUtf8File(path.join(resolvedRoot, "app.wxss")),
  );

  for (const file of wxmlFiles) {
    validateWxmlFile(resolvedRoot, file);
    validateInputHeightsInWxml(file, appWxssRules);
  }

  for (const file of wxssFiles) {
    validateWxssFile(file);
  }

  for (const file of tsFiles) {
    validateTsImports(resolvedRoot, file);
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
    `Mini program checks OK: ${String(summary.pageCount)} pages, ${String(summary.wxmlCount)} WXML files, ${String(summary.wxssCount)} WXSS files, ${String(summary.tsCount)} TS files (${(summary.totalBytes / 1024).toFixed(1)} KB)\n`,
  );
}
