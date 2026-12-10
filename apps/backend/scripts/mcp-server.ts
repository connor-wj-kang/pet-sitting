import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

import { createConvexReadOnlyClient } from "./lib/mcp-client.ts";
import { resolveMcpConfig } from "./lib/mcp-config.ts";
import { createMcpServerHandler } from "./lib/mcp-protocol.ts";
import { isExecutedDirectly } from "./lib/workspace.ts";

type ParsedCliArgs = {
  apiUrlOverride?: string;
  envFileOverride?: string;
  showHelp: boolean;
  siteUrlOverride?: string;
};

const HELP_TEXT = [
  "Usage: node apps/backend/scripts/mcp-server.ts [options]",
  "",
  "Read-only self-hosted Convex MCP server (stdio JSON-RPC 2.0).",
  "Defaults to https://api.homepet.cn and https://site.homepet.cn and reads",
  "CONVEX_SELF_HOSTED_* from apps/backend/.env.production (or process env).",
  "",
  "Options:",
  "  --env-file <path>   Path to .env file with CONVEX_SELF_HOSTED_* variables",
  "  --url <origin>      Override Convex API origin (CONVEX_SELF_HOSTED_URL)",
  "  --site-url <origin> Override Convex HTTP actions origin (CONVEX_SELF_HOSTED_SITE_URL)",
  "  -h, --help          Show this help message",
].join("\n");

const readOptionValue = (
  argv: readonly string[],
  index: number,
  flag: string,
): string => {
  const next = argv[index + 1];
  if (next === undefined || next.startsWith("-")) {
    throw new Error(`Missing value for ${flag}.`);
  }
  return next;
};

const parseCliArgs = (argv: readonly string[]): ParsedCliArgs => {
  let apiUrlOverride: string | undefined;
  let envFileOverride: string | undefined;
  let showHelp = false;
  let siteUrlOverride: string | undefined;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) {
      continue;
    }

    if (arg === "-h" || arg === "--help") {
      showHelp = true;
    } else if (arg === "--env-file") {
      envFileOverride = readOptionValue(argv, index, "--env-file");
      index += 1;
    } else if (arg === "--url") {
      apiUrlOverride = readOptionValue(argv, index, "--url");
      index += 1;
    } else if (arg === "--site-url") {
      siteUrlOverride = readOptionValue(argv, index, "--site-url");
      index += 1;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return {
    ...(apiUrlOverride !== undefined ? { apiUrlOverride } : {}),
    ...(envFileOverride !== undefined ? { envFileOverride } : {}),
    showHelp,
    ...(siteUrlOverride !== undefined ? { siteUrlOverride } : {}),
  };
};

const startStdioServer = (argv: readonly string[]): void => {
  const cliArgs = parseCliArgs(argv);
  if (cliArgs.showHelp) {
    process.stdout.write(`${HELP_TEXT}\n`);
    return;
  }

  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const backendDir = path.resolve(scriptDir, "..");
  const config = resolveMcpConfig({
    ...(cliArgs.apiUrlOverride !== undefined
      ? { apiUrlOverride: cliArgs.apiUrlOverride }
      : {}),
    backendDir,
    ...(cliArgs.envFileOverride !== undefined
      ? { envFileOverride: cliArgs.envFileOverride }
      : {}),
    ...(cliArgs.siteUrlOverride !== undefined
      ? { siteUrlOverride: cliArgs.siteUrlOverride }
      : {}),
  });

  const client = createConvexReadOnlyClient(config);
  const handler = createMcpServerHandler(config, client);
  const rl = readline.createInterface({
    crlfDelay: Number.POSITIVE_INFINITY,
    input: process.stdin,
    terminal: false,
  });

  let queue = Promise.resolve();

  rl.on("line", (line) => {
    queue = queue
      .then(async () => {
        const response = await handler.handleLine(line);
        if (response !== null) {
          process.stdout.write(`${JSON.stringify(response)}\n`);
        }
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        process.stderr.write(`Convex MCP server error: ${message}\n`);
      });
  });

  rl.on("close", () => {
    void queue.finally(() => {
      process.exitCode = 0;
    });
  });
};

if (isExecutedDirectly(import.meta.url)) {
  try {
    startStdioServer(process.argv.slice(2));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`Failed to start Convex MCP server: ${message}\n`);
    process.exitCode = 1;
  }
}
