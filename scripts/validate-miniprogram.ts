import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

export type MiniprogramValidationSummary = {
  pageCount: number;
  tsCount: number;
  wxmlCount: number;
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
const VOID_TAGS = new Set(["image", "input", "switch", "textarea"]);
const IMPORT_PATTERN =
  /\b(?:import|export)\s+(?:[^"'`]*?\s+from\s+)?["']([^"']+)["']/g;

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

const readJsonFile = (filePath: string): Record<string, unknown> => {
  let parsed: unknown;

  try {
    parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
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

const validateWxmlFile = (filePath: string): void => {
  const source = fs
    .readFileSync(filePath, "utf8")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/{{[\s\S]*?}}/g, "EXPR");
  const stack: string[] = [];
  const tagPattern = /<\/?([a-zA-Z][\w-]*)(?:\s[^<>]*?)?(\/?)>/g;

  for (const match of source.matchAll(tagPattern)) {
    const closing = match[0].startsWith("</");
    const name = match[1];

    if (name === undefined) {
      continue;
    }

    const selfClosing = match[2] === "/" || VOID_TAGS.has(name);

    if (closing) {
      const top = stack.pop();

      if (top !== name) {
        throw new Error(
          `${filePath}: expected </${String(top)}> but found </${name}>`,
        );
      }
    } else if (!selfClosing) {
      stack.push(name);
    }
  }

  if (stack.length > 0) {
    throw new Error(`${filePath}: unclosed tags ${stack.join(", ")}`);
  }
};

const validateTsImports = (rootDir: string, filePath: string): void => {
  const source = fs.readFileSync(filePath, "utf8");
  const resolvedRoot = path.resolve(rootDir);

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

    const relativeToRoot = path.relative(resolvedRoot, resolvedTarget);

    if (relativeToRoot.startsWith("..") || path.isAbsolute(relativeToRoot)) {
      throw new Error(
        `${filePath}: import "${specifier}" escapes miniprogram root`,
      );
    }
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

  const app = readJsonFile(path.join(resolvedRoot, "app.json"));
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

  if (
    !Array.isArray(app.pages) ||
    app.pages.length === 0 ||
    !app.pages.every((page): page is string => typeof page === "string")
  ) {
    throw new Error("app.json must declare at least one page");
  }

  const missing: string[] = [];

  for (const page of app.pages) {
    for (const extension of ENTRY_EXTENSIONS) {
      const fullPath = path.join(resolvedRoot, `${page}${extension}`);

      if (!fs.existsSync(fullPath)) {
        missing.push(`${page}${extension}`);
      } else if (extension === ".json") {
        readJsonFile(fullPath);
      }
    }
  }

  if (missing.length > 0) {
    throw new Error(`Missing page files: ${missing.join(", ")}`);
  }

  const usingComponents = isRecord(app.usingComponents)
    ? app.usingComponents
    : {};

  for (const [componentName, rawComponentPath] of Object.entries(
    usingComponents,
  )) {
    const normalizedPath = String(rawComponentPath).replace(/^\/+/, "");

    for (const extension of ENTRY_EXTENSIONS) {
      const fullPath = path.join(resolvedRoot, `${normalizedPath}${extension}`);

      if (!fs.existsSync(fullPath)) {
        throw new Error(
          `Missing global component "${componentName}" file: ${normalizedPath}${extension}`,
        );
      }
    }
  }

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
          readJsonFile(fullPath);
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

  const wxmlFiles = allFiles.filter((file) => file.endsWith(".wxml"));
  const tsFiles = allFiles.filter((file) => file.endsWith(".ts"));

  for (const file of wxmlFiles) {
    validateWxmlFile(file);
  }

  for (const file of tsFiles) {
    validateTsImports(resolvedRoot, file);
  }

  return {
    pageCount: app.pages.length,
    tsCount: tsFiles.length,
    wxmlCount: wxmlFiles.length,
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
    `Mini program checks OK: ${String(summary.pageCount)} pages, ${String(summary.wxmlCount)} WXML files, ${String(summary.tsCount)} TS files\n`,
  );
}
