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
const VOID_TAGS = new Set(["image", "input", "switch", "textarea"]);
const IMPORT_PATTERN =
  /\b(?:import|export)\s+(?:[^"'`]*?\s+from\s+)?["']([^"']+)["']/g;
const STATIC_ASSET_SRC_PATTERN = /\bsrc\s*=\s*["'](\/assets\/[^"']+)["']/g;
const OVERFLOW_SCROLL_PATTERN = /\boverflow(?:-[xy])?\s*:\s*(?:scroll|auto)\b/i;
const TOUCH_SCROLL_PATTERN = /-webkit-overflow-scrolling\s*:\s*touch\b/i;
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

    const selfClosing = match[3] === "/" || VOID_TAGS.has(name);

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

    if (specifier.endsWith(".ts")) {
      throw new Error(
        `${filePath}: import "${specifier}" must not end with ".ts" (use ".js" or extensionless specifier for WeChat native TypeScript compilation)`,
      );
    }

    const baseTarget = path.resolve(
      path.dirname(filePath),
      specifier.endsWith(".js") ? specifier.slice(0, -3) : specifier,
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

  for (const file of wxmlFiles) {
    validateWxmlFile(resolvedRoot, file);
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
