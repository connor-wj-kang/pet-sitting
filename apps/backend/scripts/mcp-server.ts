import { serveStdio } from "@modelcontextprotocol/server/stdio";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { createConvexReadOnlyClient } from "./lib/mcp-client.ts";
import { resolveMcpConfig } from "./lib/mcp-config.ts";
import { createConvexMcpServer } from "./lib/mcp-protocol.ts";
import { isExecutedDirectly } from "./lib/workspace.ts";

const HELP_TEXT = [
  "Usage: node apps/backend/scripts/mcp-server.ts [options]",
  "",
  "Read-only self-hosted Convex MCP server (stdio via @modelcontextprotocol/server).",
  "Defaults to https://api.homepet.cn and https://site.homepet.cn and reads",
  "CONVEX_SELF_HOSTED_* from apps/backend/.env.production (or process env).",
  "",
  "Options:",
  "  --allow-oneoff-query     Enable opt-in runOneoffQuery tool (disabled by default)",
  "  --allow-sensitive-tables Allow reading PII/auth/token tables via data tool (disabled by default)",
  "  --env-file <path>        Path to .env file with CONVEX_SELF_HOSTED_* variables",
  "  --url <origin>           Override Convex API origin (CONVEX_SELF_HOSTED_URL)",
  "  --site-url <origin>      Override Convex HTTP actions origin (CONVEX_SELF_HOSTED_SITE_URL)",
  "  -h, --help               Show this help message",
].join("\n");

const startStdioServer = (argv: readonly string[]): void => {
  const { values } = parseArgs({
    allowPositionals: false,
    args: [...argv],
    options: {
      "allow-oneoff-query": { type: "boolean" },
      "allow-sensitive-tables": { type: "boolean" },
      "env-file": { type: "string" },
      help: { short: "h", type: "boolean" },
      "site-url": { type: "string" },
      url: { type: "string" },
    },
  });

  if (values.help) {
    process.stdout.write(`${HELP_TEXT}\n`);
    return;
  }

  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const backendDir = path.resolve(scriptDir, "..");
  const config = resolveMcpConfig({
    ...(values["allow-oneoff-query"] === true
      ? { allowOneoffQuery: true }
      : {}),
    ...(values["allow-sensitive-tables"] === true
      ? { allowSensitiveTables: true }
      : {}),
    ...(values.url !== undefined ? { apiUrlOverride: values.url } : {}),
    backendDir,
    ...(values["env-file"] !== undefined
      ? { envFileOverride: values["env-file"] }
      : {}),
    ...(values["site-url"] !== undefined
      ? { siteUrlOverride: values["site-url"] }
      : {}),
  });

  const client = createConvexReadOnlyClient(config);

  serveStdio(() => createConvexMcpServer(config, client), {
    legacy: "serve",
    onerror: (error) => {
      process.stderr.write(`Convex MCP server error: ${error.message}\n`);
    },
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
