import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import type { ConvexReadOnlyClient } from "./mcp-client.ts";
import type { McpConfig } from "./mcp-config.ts";

const SERVER_NAME = "pet-sitting-convex-prod";
const SERVER_VERSION = "1.0.0";

const READ_ONLY_ANNOTATIONS = {
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
  readOnlyHint: true,
} as const;

type ToolTextResult = {
  content: Array<{ text: string; type: "text" }>;
  isError?: true;
};

const jsonObjectSchema = z.record(z.string(), z.unknown());

const queryArgsSchema = z
  .union([
    jsonObjectSchema,
    z.string().transform((raw, ctx): Record<string, unknown> => {
      try {
        const parsed: unknown = JSON.parse(raw);
        const checked = jsonObjectSchema.safeParse(parsed);
        if (!checked.success) {
          ctx.addIssue({
            code: "custom",
            message: 'Expected "args" JSON string to decode to an object.',
          });
          return z.NEVER;
        }
        return checked.data;
      } catch {
        ctx.addIssue({
          code: "custom",
          message: 'Expected "args" to be a valid JSON object string.',
        });
        return z.NEVER;
      }
    }),
  ])
  .optional();

const executeTool = async (
  action: () => Promise<unknown>,
): Promise<ToolTextResult> => {
  try {
    const result = await action();
    return {
      content: [
        {
          text: JSON.stringify(result, null, 2),
          type: "text",
        },
      ],
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      content: [
        {
          text: JSON.stringify({ error: message }),
          type: "text",
        },
      ],
      isError: true,
    };
  }
};

export const createConvexMcpServer = (
  config: McpConfig,
  client: ConvexReadOnlyClient,
): McpServer => {
  const server = new McpServer(
    {
      name: SERVER_NAME,
      version: SERVER_VERSION,
    },
    {
      capabilities: {
        tools: {},
      },
    },
  );

  server.registerTool(
    "status",
    {
      annotations: READ_ONLY_ANNOTATIONS,
      description:
        "Show the configured self-hosted Convex API and site origins, env file status, read-only guardrails, and live health probes.",
    },
    async () =>
      executeTool(async () => ({
        adminAuthConfigured: config.adminKey !== undefined,
        allowOneoffQuery: config.allowOneoffQuery,
        allowSensitiveTables: config.allowSensitiveTables,
        apiUrl: config.apiUrl,
        envFileExists: config.envFileExists,
        envFilePath: config.envFilePath,
        health: await client.getHealth(),
        mode: "read-only",
        siteUrl: config.siteUrl,
      })),
  );

  server.registerTool(
    "health",
    {
      annotations: READ_ONLY_ANNOTATIONS,
      description:
        "Check deployment health against /version on the Convex API origin and /v1/health on the Convex HTTP actions site origin.",
    },
    async () => executeTool(() => client.getHealth()),
  );

  server.registerTool(
    "tables",
    {
      annotations: READ_ONLY_ANNOTATIONS,
      description:
        "List all Convex tables together with their active declared schemas and inferred shapes (read-only).",
    },
    async () => executeTool(() => client.listTables()),
  );

  server.registerTool(
    "data",
    {
      annotations: READ_ONLY_ANNOTATIONS,
      description:
        "Read a paginated slice of documents from a table in the Convex deployment (read-only).",
      inputSchema: z.object({
        cursor: z
          .string()
          .optional()
          .describe("Pagination cursor returned by a previous data call."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(1000)
          .optional()
          .describe("Maximum documents to return (1-1000, default 100)."),
        order: z
          .enum(["asc", "desc"])
          .optional()
          .describe("Sort order by creation time (default: desc)."),
        tableName: z.string().min(1).describe("Convex table name to read."),
      }),
    },
    async ({ cursor, limit, order, tableName }) =>
      executeTool(() =>
        client.readTableData({
          ...(cursor !== undefined ? { cursor } : {}),
          ...(limit !== undefined ? { limit } : {}),
          ...(order !== undefined ? { order } : {}),
          tableName,
        }),
      ),
  );

  server.registerTool(
    "functionSpec",
    {
      annotations: READ_ONLY_ANNOTATIONS,
      description:
        "Return deployed Convex function metadata including types, visibility, args validators, and return validators (read-only).",
    },
    async () => executeTool(() => client.getFunctionSpec()),
  );

  server.registerTool(
    "runQuery",
    {
      annotations: READ_ONLY_ANNOTATIONS,
      description:
        "Execute a deployed read-only Convex query or internalQuery via /api/query (mutations and actions are blocked).",
      inputSchema: z.object({
        args: queryArgsSchema.describe(
          "Query argument object (either a JSON object or JSON-encoded object string).",
        ),
        functionName: z
          .string()
          .min(1)
          .describe(
            'Convex query identifier, e.g. "health:check" or "leads/admin:listLeads".',
          ),
      }),
    },
    async ({ args, functionName }) =>
      executeTool(() =>
        client.runQuery({
          args: args ?? {},
          functionName,
        }),
      ),
  );

  if (config.allowOneoffQuery) {
    server.registerTool(
      "runOneoffQuery",
      {
        annotations: READ_ONLY_ANNOTATIONS,
        description:
          "Execute a sandboxed read-only JavaScript query or inline expression against the Convex database (opt-in via --allow-oneoff-query; cannot write data or read process.env).",
        inputSchema: z.object({
          componentId: z
            .string()
            .optional()
            .describe("Optional mounted Convex component ID."),
          query: z
            .string()
            .min(1)
            .describe(
              'Inline JS query expression (e.g. `await ctx.db.query("orders").take(5)`) or full `export default query(...)` module.',
            ),
        }),
      },
      async ({ componentId, query }) =>
        executeTool(() =>
          client.runOneoffQuery({
            ...(componentId !== undefined ? { componentId } : {}),
            query,
          }),
        ),
    );
  }

  server.registerTool(
    "logs",
    {
      annotations: READ_ONLY_ANNOTATIONS,
      description:
        "Fetch recent Convex function execution logs with optional status filtering and cursor pagination (read-only).",
      inputSchema: z.object({
        cursor: z
          .number()
          .optional()
          .describe(
            "Optional cursor in milliseconds from a previous logs call (default 0).",
          ),
        entriesLimit: z
          .number()
          .int()
          .min(1)
          .max(1000)
          .optional()
          .describe("Maximum log entries to return from the tail (1-1000)."),
        jsonl: z
          .boolean()
          .optional()
          .describe(
            "Return raw JSONL entries instead of formatted text lines (default false).",
          ),
        status: z
          .enum(["all", "success", "failure"])
          .optional()
          .describe(
            'Filter completions by outcome: "all" (default), "success", or "failure".',
          ),
        tokensLimit: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe("Approximate output token budget (default 20000)."),
      }),
    },
    async ({ cursor, entriesLimit, jsonl, status, tokensLimit }) =>
      executeTool(() =>
        client.getLogs({
          ...(cursor !== undefined ? { cursor } : {}),
          ...(entriesLimit !== undefined ? { entriesLimit } : {}),
          ...(jsonl !== undefined ? { jsonl } : {}),
          ...(status !== undefined ? { status } : {}),
          ...(tokensLimit !== undefined ? { tokensLimit } : {}),
        }),
      ),
  );

  server.registerTool(
    "envNames",
    {
      annotations: READ_ONLY_ANNOTATIONS,
      description:
        "List configured Convex runtime environment variable names only. Secret values are intentionally omitted.",
    },
    async () => executeTool(() => client.listEnvNames()),
  );

  return server;
};
