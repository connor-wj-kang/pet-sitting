import { Buffer } from "node:buffer";
import path from "node:path";
import process from "node:process";

import { MONOREPO_ROOT } from "./eslint-workspaces.ts";

const GENERATED_FILE_PATTERNS = [
  /^apps\/backend\/api-spec\/api\.ts$/,
  /^apps\/backend\/convex\/_generated\//,
] as const;

const FORBIDDEN_BASH_RULES: ReadonlyArray<{
  message: string;
  pattern: RegExp;
}> = [
  {
    message:
      "Bypassing git hooks (--no-verify or HUSKY=0) is forbidden. Fix the underlying lint, typecheck, or test failure instead.",
    pattern:
      /(?:^|[\s;&|()])(?:HUSKY=0\b|git\s+(?:commit|push)\b[^\n;|&]*\s(?:--no-verify|-n)\b)/,
  },
  {
    message:
      "Destructive git operations (force push or hard reset) require explicit user execution.",
    pattern:
      /(?:^|[\s;&|()])git\s+(?:push\b[^\n;|&]*\s(?:--force(?:-with-lease)?|-f)\b|reset\s+--hard\b)/,
  },
  {
    message:
      "Production deployments and runtime secret mutations require explicit user confirmation and must not be run autonomously.",
    pattern:
      /(?:npm\s+run\s+deploy:backend:prod\b|convex\s+(?:deploy|env\s+(?:set|remove))\b|upload-miniprogram\.ts\b)/,
  },
  {
    message:
      "Reading secret .env or .pem files via shell is blocked. Use .env.example or ask the user for non-secret configuration.",
    pattern:
      /(?:^|[\s/"'=])(?:\.env(?:\.(?!example\b)[a-zA-Z0-9._-]+)?(?=$|[\s"'|;&])|[^\s/"'=]+\.pem(?=$|[\s"'|;&]))/,
  },
];

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

const isSecretPath = (rawPath: string): boolean => {
  const normalized = rawPath.split(path.sep).join("/");
  const baseName = path.posix.basename(normalized);

  if (baseName.endsWith(".pem")) {
    return true;
  }

  if (baseName === ".env") {
    return true;
  }

  if (baseName.startsWith(".env.") && !baseName.endsWith(".example")) {
    return true;
  }

  return false;
};

const toRepoRelativePath = (rawPath: string): string => {
  const absolutePath = path.isAbsolute(rawPath)
    ? rawPath
    : path.resolve(process.cwd(), rawPath);

  return path.relative(MONOREPO_ROOT, absolutePath).split(path.sep).join("/");
};

const extractCandidatePaths = (
  toolInput: Record<string, unknown>,
): string[] => {
  const fields = [toolInput.file_path, toolInput.path, toolInput.glob];

  return fields.filter(
    (field): field is string =>
      typeof field === "string" && field.trim().length > 0,
  );
};

const evaluateToolUse = (payload: unknown): null | string => {
  if (!isRecord(payload)) {
    return null;
  }

  const toolName =
    typeof payload.tool_name === "string" ? payload.tool_name : "";
  const toolInput = isRecord(payload.tool_input) ? payload.tool_input : {};

  if (
    toolName === "Edit" ||
    toolName === "MultiEdit" ||
    toolName === "Write" ||
    toolName === "Read" ||
    toolName === "Grep"
  ) {
    for (const candidate of extractCandidatePaths(toolInput)) {
      if (isSecretPath(candidate)) {
        return `Blocked ${toolName} on secret file "${candidate}". Do not inspect or modify .env* or .pem secrets; use *.example files instead.`;
      }

      if (
        toolName === "Edit" ||
        toolName === "MultiEdit" ||
        toolName === "Write"
      ) {
        const relativePath = toRepoRelativePath(candidate);

        if (
          GENERATED_FILE_PATTERNS.some((pattern) => pattern.test(relativePath))
        ) {
          return `Blocked ${toolName} on generated file "${relativePath}". Run \`npm run api-spec:refresh\` instead of hand-editing generated Convex outputs.`;
        }
      }
    }

    return null;
  }

  if (toolName === "Bash" && typeof toolInput.command === "string") {
    const command = toolInput.command;

    for (const rule of FORBIDDEN_BASH_RULES) {
      if (rule.pattern.test(command)) {
        return `Blocked Bash command: ${rule.message}`;
      }
    }
  }

  return null;
};

const readStdin = async (): Promise<string> => {
  const chunks: Buffer[] = [];

  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }

  return Buffer.concat(chunks).toString("utf8");
};

const main = async (): Promise<void> => {
  const rawInput = await readStdin();

  if (!rawInput.trim()) {
    return;
  }

  let payload: unknown;

  try {
    payload = JSON.parse(rawInput);
  } catch {
    return;
  }

  const rejection = evaluateToolUse(payload);

  if (rejection !== null) {
    process.stderr.write(`[pre-tool-guard] ${rejection}\n`);
    process.exitCode = 2;
  }
};

await main();
