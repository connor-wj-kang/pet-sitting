import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const DEFAULT_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "apps",
  "miniprogram",
  "miniprogram",
);

const REQUIRED_ROOT_FILES = [
  "app.js",
  "app.json",
  "app.wxss",
  "project.config.json",
  "sitemap.json",
];

const ENTRY_EXTENSIONS = [".js", ".json", ".wxml", ".wxss"];
const VOID_TAGS = new Set(["image", "input", "switch", "textarea"]);
const IMPORT_PATTERN =
  /\b(?:import|export)\s+(?:[^"'`]*?\s+from\s+)?["']([^"']+)["']/g;

const readJsonFile = (filePath) => {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid JSON in ${filePath}: ${reason}`, { cause: error });
  }
};

const collectFiles = (directory, files = []) => {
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

const validateWxmlFile = (filePath) => {
  const source = fs
    .readFileSync(filePath, "utf8")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/{{[\s\S]*?}}/g, "EXPR");
  const stack = [];
  const tagPattern = /<\/?([a-zA-Z][\w-]*)(?:\s[^<>]*?)?(\/?)>/g;

  for (const match of source.matchAll(tagPattern)) {
    const closing = match[0].startsWith("</");
    const name = match[1];
    const selfClosing = match[2] === "/" || VOID_TAGS.has(name);

    if (closing) {
      const top = stack.pop();

      if (top !== name) {
        throw new Error(`${filePath}: expected </${top}> but found </${name}>`);
      }
    } else if (!selfClosing) {
      stack.push(name);
    }
  }

  if (stack.length > 0) {
    throw new Error(`${filePath}: unclosed tags ${stack.join(", ")}`);
  }
};

const validateJsImports = (rootDir, filePath) => {
  const source = fs.readFileSync(filePath, "utf8");
  const resolvedRoot = path.resolve(rootDir);

  for (const match of source.matchAll(IMPORT_PATTERN)) {
    const specifier = match[1];

    if (!specifier.startsWith("./") && !specifier.startsWith("../")) {
      throw new Error(
        `${filePath}: non-relative import "${specifier}" is not allowed without npm packing`,
      );
    }

    const baseTarget = path.resolve(path.dirname(filePath), specifier);
    const candidates = [baseTarget, `${baseTarget}.js`];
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

export const validateMiniprogram = (rootDir = DEFAULT_ROOT) => {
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

  const setting = projectConfig.setting ?? {};

  if (setting.es6 !== true || setting.enhance !== true) {
    throw new Error(
      "project.config.json must enable setting.es6 and setting.enhance for ES module support",
    );
  }

  if (!Array.isArray(app.pages) || app.pages.length === 0) {
    throw new Error("app.json must declare at least one page");
  }

  const missing = [];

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

  const usingComponents = app.usingComponents ?? {};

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
  const wxmlFiles = allFiles.filter((file) => file.endsWith(".wxml"));
  const jsFiles = allFiles.filter((file) => file.endsWith(".js"));

  for (const file of wxmlFiles) {
    validateWxmlFile(file);
  }

  for (const file of jsFiles) {
    validateJsImports(resolvedRoot, file);
  }

  return {
    jsCount: jsFiles.length,
    pageCount: app.pages.length,
    wxmlCount: wxmlFiles.length,
  };
};

const isDirectExecution =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const targetDir = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
  const summary = validateMiniprogram(targetDir);
  process.stdout.write(
    `Mini program checks OK: ${String(summary.pageCount)} pages, ${String(summary.wxmlCount)} WXML files, ${String(summary.jsCount)} JS files\n`,
  );
}
