import type {
  ConvexLogStatusFilter,
  ConvexReadOnlyClient,
} from "./mcp-client.ts";
import type { McpConfig } from "./mcp-config.ts";

type JsonRpcError = {
  code: number;
  message: string;
};

type JsonRpcId = number | string;

type JsonRpcResponse =
  | {
      error: JsonRpcError;
      id: JsonRpcId | null;
      jsonrpc: "2.0";
    }
  | {
      id: JsonRpcId;
      jsonrpc: "2.0";
      result: unknown;
    };

type McpServerHandler = {
  handleLine: (line: string) => Promise<JsonRpcResponse | null>;
  handleMessage: (message: unknown) => Promise<JsonRpcResponse | null>;
};

type McpToolDefinition = {
  annotations: {
    destructiveHint: false;
    idempotentHint: true;
    openWorldHint: false;
    readOnlyHint: true;
  };
  description: string;
  inputSchema: Record<string, unknown>;
  name: string;
};

const SERVER_NAME = "pet-sitting-convex-prod";
const SERVER_VERSION = "1.0.0";
const DEFAULT_PROTOCOL_VERSION = "2025-03-26";
const SUPPORTED_PROTOCOL_VERSIONS = new Set([
  "2024-11-05",
  "2025-03-26",
  "2025-06-18",
  "2025-11-25",
]);

const JSON_RPC_PARSE_ERROR = -32700;
const JSON_RPC_INVALID_REQUEST = -32600;
const JSON_RPC_METHOD_NOT_FOUND = -32601;
const JSON_RPC_INVALID_PARAMS = -32602;

const READ_ONLY_ANNOTATIONS = {
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
  readOnlyHint: true,
} as const;

export const MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    annotations: READ_ONLY_ANNOTATIONS,
    description:
      "Show the configured self-hosted Convex API and site origins, env file status, read-only guardrails, and live health probes.",
    inputSchema: {
      additionalProperties: false,
      properties: {},
      type: "object",
    },
    name: "status",
  },
  {
    annotations: READ_ONLY_ANNOTATIONS,
    description:
      "Check deployment health against /version on the Convex API origin and /v1/health on the Convex HTTP actions site origin.",
    inputSchema: {
      additionalProperties: false,
      properties: {},
      type: "object",
    },
    name: "health",
  },
  {
    annotations: READ_ONLY_ANNOTATIONS,
    description:
      "List all Convex tables together with their active declared schemas and inferred shapes (read-only).",
    inputSchema: {
      additionalProperties: false,
      properties: {},
      type: "object",
    },
    name: "tables",
  },
  {
    annotations: READ_ONLY_ANNOTATIONS,
    description:
      "Read a paginated slice of documents from a table in the Convex deployment (read-only).",
    inputSchema: {
      additionalProperties: false,
      properties: {
        cursor: {
          description: "Pagination cursor returned by a previous data call.",
          type: "string",
        },
        limit: {
          description: "Maximum documents to return (1-1000, default 100).",
          maximum: 1000,
          minimum: 1,
          type: "integer",
        },
        order: {
          description: "Sort order by creation time (default: desc).",
          enum: ["asc", "desc"],
          type: "string",
        },
        tableName: {
          description: "Convex table name to read.",
          type: "string",
        },
      },
      required: ["tableName"],
      type: "object",
    },
    name: "data",
  },
  {
    annotations: READ_ONLY_ANNOTATIONS,
    description:
      "Return deployed Convex function metadata including types, visibility, args validators, and return validators (read-only).",
    inputSchema: {
      additionalProperties: false,
      properties: {},
      type: "object",
    },
    name: "functionSpec",
  },
  {
    annotations: READ_ONLY_ANNOTATIONS,
    description:
      "Execute a deployed read-only Convex query or internalQuery via /api/query (mutations and actions are blocked).",
    inputSchema: {
      additionalProperties: false,
      properties: {
        args: {
          description:
            "Query argument object (either a JSON object or JSON-encoded object string).",
          type: ["object", "string"],
        },
        functionName: {
          description:
            'Convex query identifier, e.g. "health:check" or "leads/admin:listLeads".',
          type: "string",
        },
      },
      required: ["functionName"],
      type: "object",
    },
    name: "runQuery",
  },
  {
    annotations: READ_ONLY_ANNOTATIONS,
    description:
      "Execute a sandboxed read-only JavaScript query or inline expression against the Convex database (cannot write data or call the network).",
    inputSchema: {
      additionalProperties: false,
      properties: {
        componentId: {
          description: "Optional mounted Convex component ID.",
          type: "string",
        },
        query: {
          description:
            'Inline JS query expression (e.g. `await ctx.db.query("leads").take(5)`) or full `export default query(...)` module.',
          type: "string",
        },
      },
      required: ["query"],
      type: "object",
    },
    name: "runOneoffQuery",
  },
  {
    annotations: READ_ONLY_ANNOTATIONS,
    description:
      "Fetch recent Convex function execution logs with optional status filtering and cursor pagination (read-only).",
    inputSchema: {
      additionalProperties: false,
      properties: {
        cursor: {
          description:
            "Optional cursor in milliseconds from a previous logs call (default 0).",
          type: "number",
        },
        entriesLimit: {
          description: "Maximum log entries to return from the tail (1-1000).",
          maximum: 1000,
          minimum: 1,
          type: "integer",
        },
        jsonl: {
          description:
            "Return raw JSONL entries instead of formatted text lines (default false).",
          type: "boolean",
        },
        status: {
          description:
            'Filter completions by outcome: "all" (default), "success", or "failure".',
          enum: ["all", "success", "failure"],
          type: "string",
        },
        tokensLimit: {
          description: "Approximate output token budget (default 20000).",
          minimum: 1,
          type: "integer",
        },
      },
      type: "object",
    },
    name: "logs",
  },
  {
    annotations: READ_ONLY_ANNOTATIONS,
    description:
      "List configured Convex runtime environment variable names only. Secret values are intentionally omitted.",
    inputSchema: {
      additionalProperties: false,
      properties: {},
      type: "object",
    },
    name: "envNames",
  },
];

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

const isJsonRpcId = (value: unknown): value is JsonRpcId => {
  return typeof value === "string" || typeof value === "number";
};

const expectString = (args: Record<string, unknown>, field: string): string => {
  const value = args[field];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`Expected non-empty string for "${field}".`);
  }
  return value;
};

const optionalString = (
  args: Record<string, unknown>,
  field: string,
): string | undefined => {
  const value = args[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new Error(`Expected string for "${field}".`);
  }
  return value;
};

const optionalNumber = (
  args: Record<string, unknown>,
  field: string,
): number | undefined => {
  const value = args[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`Expected finite number for "${field}".`);
  }
  return value;
};

const optionalBoolean = (
  args: Record<string, unknown>,
  field: string,
): boolean | undefined => {
  const value = args[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "boolean") {
    throw new Error(`Expected boolean for "${field}".`);
  }
  return value;
};

const parseQueryArgs = (value: unknown): Record<string, unknown> => {
  if (value === undefined) {
    return {};
  }
  if (typeof value === "string") {
    const parsed: unknown = JSON.parse(value);
    if (!isRecord(parsed)) {
      throw new Error('Expected "args" JSON string to decode to an object.');
    }
    return parsed;
  }
  if (!isRecord(value)) {
    throw new Error('Expected "args" to be a JSON object or JSON string.');
  }
  return value;
};

const parseOrder = (value: unknown): "asc" | "desc" | undefined => {
  if (value === undefined) {
    return undefined;
  }
  if (value === "asc" || value === "desc") {
    return value;
  }
  throw new Error('Expected "order" to be "asc" or "desc".');
};

const parseLogStatus = (value: unknown): ConvexLogStatusFilter | undefined => {
  if (value === undefined) {
    return undefined;
  }
  if (value === "all" || value === "failure" || value === "success") {
    return value;
  }
  throw new Error('Expected "status" to be "all", "success", or "failure".');
};

const negotiateProtocolVersion = (params: unknown): string => {
  if (
    isRecord(params) &&
    typeof params.protocolVersion === "string" &&
    SUPPORTED_PROTOCOL_VERSIONS.has(params.protocolVersion)
  ) {
    return params.protocolVersion;
  }
  return DEFAULT_PROTOCOL_VERSION;
};

export const createMcpServerHandler = (
  config: McpConfig,
  client: ConvexReadOnlyClient,
): McpServerHandler => {
  const callTool = async (
    toolName: string,
    rawArgs: unknown,
  ): Promise<unknown> => {
    const args = isRecord(rawArgs) ? rawArgs : {};

    switch (toolName) {
      case "data": {
        const cursor = optionalString(args, "cursor");
        const limit = optionalNumber(args, "limit");
        const order = parseOrder(args.order);
        return client.readTableData({
          ...(cursor !== undefined ? { cursor } : {}),
          ...(limit !== undefined ? { limit } : {}),
          ...(order !== undefined ? { order } : {}),
          tableName: expectString(args, "tableName"),
        });
      }
      case "envNames":
        return client.listEnvNames();
      case "functionSpec":
        return client.getFunctionSpec();
      case "health":
        return client.getHealth();
      case "logs": {
        const cursor = optionalNumber(args, "cursor");
        const entriesLimit = optionalNumber(args, "entriesLimit");
        const jsonl = optionalBoolean(args, "jsonl");
        const status = parseLogStatus(args.status);
        const tokensLimit = optionalNumber(args, "tokensLimit");
        return client.getLogs({
          ...(cursor !== undefined ? { cursor } : {}),
          ...(entriesLimit !== undefined ? { entriesLimit } : {}),
          ...(jsonl !== undefined ? { jsonl } : {}),
          ...(status !== undefined ? { status } : {}),
          ...(tokensLimit !== undefined ? { tokensLimit } : {}),
        });
      }
      case "runOneoffQuery": {
        const componentId = optionalString(args, "componentId");
        return client.runOneoffQuery({
          ...(componentId !== undefined ? { componentId } : {}),
          query: expectString(args, "query"),
        });
      }
      case "runQuery":
        return client.runQuery({
          args: parseQueryArgs(args.args),
          functionName: expectString(args, "functionName"),
        });
      case "status": {
        const health = await client.getHealth();
        return {
          adminAuthConfigured: config.adminKey !== undefined,
          apiUrl: config.apiUrl,
          envFileExists: config.envFileExists,
          envFilePath: config.envFilePath,
          health,
          mode: "read-only",
          siteUrl: config.siteUrl,
        };
      }
      case "tables":
        return client.listTables();
      default:
        throw new Error(`Unknown MCP tool "${toolName}".`);
    }
  };

  const handleMessage = async (
    message: unknown,
  ): Promise<JsonRpcResponse | null> => {
    if (!isRecord(message) || message.jsonrpc !== "2.0") {
      return {
        error: {
          code: JSON_RPC_INVALID_REQUEST,
          message: "Invalid JSON-RPC 2.0 request.",
        },
        id: null,
        jsonrpc: "2.0",
      };
    }

    const method = message.method;
    const hasId = "id" in message && message.id !== undefined;
    const id = isJsonRpcId(message.id) ? message.id : null;

    if (typeof method !== "string") {
      return {
        error: {
          code: JSON_RPC_INVALID_REQUEST,
          message: 'Missing string "method" field.',
        },
        id,
        jsonrpc: "2.0",
      };
    }

    if (!hasId || id === null) {
      return null;
    }

    switch (method) {
      case "initialize":
        return {
          id,
          jsonrpc: "2.0",
          result: {
            capabilities: {
              tools: {},
            },
            protocolVersion: negotiateProtocolVersion(message.params),
            serverInfo: {
              name: SERVER_NAME,
              version: SERVER_VERSION,
            },
          },
        };
      case "ping":
        return {
          id,
          jsonrpc: "2.0",
          result: {},
        };
      case "tools/call": {
        if (
          !isRecord(message.params) ||
          typeof message.params.name !== "string"
        ) {
          return {
            error: {
              code: JSON_RPC_INVALID_PARAMS,
              message: 'tools/call requires a string "name" parameter.',
            },
            id,
            jsonrpc: "2.0",
          };
        }

        try {
          const toolResult = await callTool(
            message.params.name,
            message.params.arguments,
          );
          return {
            id,
            jsonrpc: "2.0",
            result: {
              content: [
                {
                  text: JSON.stringify(toolResult, null, 2),
                  type: "text",
                },
              ],
            },
          };
        } catch (error) {
          const errorMessage =
            error instanceof Error ? error.message : String(error);
          return {
            id,
            jsonrpc: "2.0",
            result: {
              content: [
                {
                  text: JSON.stringify({ error: errorMessage }),
                  type: "text",
                },
              ],
              isError: true,
            },
          };
        }
      }
      case "tools/list":
        return {
          id,
          jsonrpc: "2.0",
          result: {
            tools: MCP_TOOLS,
          },
        };
      default:
        return {
          error: {
            code: JSON_RPC_METHOD_NOT_FOUND,
            message: `Method "${method}" is not supported.`,
          },
          id,
          jsonrpc: "2.0",
        };
    }
  };

  const handleLine = async (line: string): Promise<JsonRpcResponse | null> => {
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      return null;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed) as unknown;
    } catch {
      return {
        error: {
          code: JSON_RPC_PARSE_ERROR,
          message: "Malformed JSON payload.",
        },
        id: null,
        jsonrpc: "2.0",
      };
    }

    return handleMessage(parsed);
  };

  return {
    handleLine,
    handleMessage,
  };
};
