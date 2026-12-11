import type { McpConfig } from "./mcp-config.ts";

export type ConvexReadOnlyClient = {
  getFunctionSpec: () => Promise<unknown>;
  getHealth: () => Promise<HealthCheckResult>;
  getLogs: (params?: LogsParams) => Promise<LogsResult>;
  listEnvNames: () => Promise<{ names: string[] }>;
  listTables: () => Promise<TablesResult>;
  readTableData: (params: TableDataParams) => Promise<TableDataResult>;
  runOneoffQuery: (params: OneoffQueryParams) => Promise<OneoffQueryResult>;
  runQuery: (params: QueryParams) => Promise<QueryResult>;
};

export type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

type ConvexLogStatusFilter = "all" | "failure" | "success";

type EndpointHealth = {
  body?: unknown;
  error?: string;
  ok: boolean;
  statusCode?: number;
  url: string;
};

type HealthCheckResult = {
  api: EndpointHealth;
  ok: boolean;
  site: EndpointHealth;
};

type LogsParams = {
  cursor?: number;
  entriesLimit?: number;
  jsonl?: boolean;
  status?: ConvexLogStatusFilter;
  tokensLimit?: number;
};

type LogsResult = {
  entries: string;
  newCursor: number;
};

type OneoffQueryParams = {
  componentId?: string;
  query: string;
};

type OneoffQueryResult = {
  logLines: string[];
  result: unknown;
};

type QueryParams = {
  args?: Record<string, unknown>;
  functionName: string;
};

type QueryResult = {
  logLines: string[];
  result: unknown;
};

type TableDataParams = {
  cursor?: string;
  limit?: number;
  order?: "asc" | "desc";
  tableName: string;
};

type TableDataResult = {
  continueCursor: string;
  isDone: boolean;
  page: unknown[];
};

type TablesResult = {
  tables: Record<
    string,
    {
      inferredSchema?: unknown;
      schema?: unknown;
    }
  >;
};

const QUERY_MODULE_PREAMBLE =
  'import { query, internalQuery } from "convex:/_system/repl/wrappers.js";';
const DEFAULT_TABLE_DATA_LIMIT = 100;
const MAX_TABLE_DATA_LIMIT = 1000;
const DEFAULT_LOGS_TOKENS_LIMIT = 20_000;
const MAX_LOGS_ENTRIES_LIMIT = 1000;
const APPROX_CHARS_PER_TOKEN = 4;

const FORBIDDEN_ONEOFF_QUERY_PATTERNS = [
  /\bprocess\s*\.\s*env\b/,
  /\bprocess\s*\[\s*["'`]env["'`]\s*\]/,
  /\bglobalThis\s*(?:\.\s*process|\[\s*["'`]process["'`]\s*\])/,
  /\bDeno\s*\.\s*env\b/,
] as const;

const SENSITIVE_PII_TABLES: ReadonlySet<string> = new Set([
  "adminAccounts",
  "identityVerifications",
  "leads",
  "ownerAddresses",
  "studentVerifications",
  "users",
  "userSessions",
  "wechatTokens",
  "withdrawalRequests",
]);

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

const isStringArray = (value: unknown): value is string[] => {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
};

const looksLikeQueryModuleSource = (querySource: string): boolean => {
  return (
    querySource.includes("export default") &&
    /\b(?:query|internalQuery)\s*\(/.test(querySource)
  );
};

const isSimpleExpression = (inlineQuery: string): boolean => {
  if (inlineQuery.includes("\n")) {
    return false;
  }
  return !/^(?:const|let|var|if|for|while|switch|try|throw|return)\b/.test(
    inlineQuery,
  );
};

const indentLines = (text: string, spaces: number): string => {
  const prefix = " ".repeat(spaces);
  return text
    .split("\n")
    .map((line) => `${prefix}${line}`)
    .join("\n");
};

export const buildOneoffQuerySource = (rawQuery: string): string => {
  const trimmed = rawQuery.trim();
  if (trimmed.length === 0) {
    throw new Error("Query source must not be empty.");
  }

  if (
    FORBIDDEN_ONEOFF_QUERY_PATTERNS.some((pattern) => pattern.test(trimmed))
  ) {
    throw new Error(
      "Reading process.env or runtime secrets inside runOneoffQuery is blocked. Use envNames to inspect configured variable names.",
    );
  }

  if (looksLikeQueryModuleSource(trimmed)) {
    if (trimmed.includes("convex:/_system/repl/wrappers.js")) {
      return trimmed;
    }
    return `${QUERY_MODULE_PREAMBLE}\n\n${trimmed}`;
  }

  const body = isSimpleExpression(trimmed)
    ? `return (${trimmed.replace(/;$/, "")});`
    : trimmed;

  return [
    QUERY_MODULE_PREAMBLE,
    "",
    "export default query({",
    "  handler: async (ctx) => {",
    indentLines(body, 4),
    "  },",
    "});",
  ].join("\n");
};

const parseJsonOrText = async (response: Response): Promise<unknown> => {
  const text = await response.text();
  if (text.length === 0) {
    return null;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
};

const formatLogEntryAsText = (entry: unknown): string => {
  if (!isRecord(entry)) {
    return JSON.stringify(entry);
  }

  const timestamp =
    typeof entry.timestamp === "number"
      ? new Date(entry.timestamp).toISOString()
      : "unknown-time";
  const udfType = typeof entry.udfType === "string" ? entry.udfType : "udf";
  const identifier =
    typeof entry.identifier === "string" ? entry.identifier : "unknown";
  const kind = typeof entry.kind === "string" ? entry.kind : "event";

  if (kind === "Completion") {
    const error = typeof entry.error === "string" ? entry.error : undefined;
    const statusLabel = error ? `ERROR: ${error}` : "OK";
    return `[${timestamp}] ${udfType} ${identifier} -> ${statusLabel}`;
  }

  if (kind === "Log" && Array.isArray(entry.messages)) {
    const level = typeof entry.level === "string" ? entry.level : "LOG";
    const text = entry.messages
      .map((message) =>
        typeof message === "string" ? message : JSON.stringify(message),
      )
      .join(" ");
    return `[${timestamp}] ${udfType} ${identifier} [${level}] ${text}`;
  }

  return `[${timestamp}] ${udfType} ${identifier} ${JSON.stringify(entry)}`;
};

const limitLogEntries = (
  entries: readonly unknown[],
  entriesLimit: number | undefined,
  tokensLimit: number,
): unknown[] => {
  const sliced =
    entriesLimit !== undefined && entriesLimit < entries.length
      ? entries.slice(entries.length - entriesLimit)
      : [...entries];

  const budgetedNewestFirst: unknown[] = [];
  let tokenEstimate = 0;

  for (let index = sliced.length - 1; index >= 0; index -= 1) {
    const entry = sliced[index];
    const serialized = JSON.stringify(entry);
    const entryTokens = Math.ceil(serialized.length / APPROX_CHARS_PER_TOKEN);
    tokenEstimate += entryTokens;
    if (tokenEstimate > tokensLimit) {
      break;
    }
    budgetedNewestFirst.push(entry);
  }

  return budgetedNewestFirst.reverse();
};

const extractEnvelopeResult = (
  payload: unknown,
  label: string,
): QueryResult => {
  if (!isRecord(payload)) {
    throw new Error(`${label} returned an unexpected non-object response.`);
  }

  if (payload.status === "success") {
    return {
      logLines: isStringArray(payload.logLines) ? payload.logLines : [],
      result: payload.value,
    };
  }

  const errorMessage =
    typeof payload.errorMessage === "string"
      ? payload.errorMessage
      : JSON.stringify(payload);
  throw new Error(`${label} failed: ${errorMessage}`);
};

const requireAdminKey = (config: McpConfig): string => {
  if (!config.adminKey) {
    throw new Error(
      `Missing CONVEX_SELF_HOSTED_ADMIN_KEY. Set it in ${config.envFilePath} or your environment to use authenticated Convex MCP tools.`,
    );
  }
  return config.adminKey;
};

const probeEndpoint = async (
  fetchImpl: FetchLike,
  url: string,
  timeoutMs: number,
): Promise<EndpointHealth> => {
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = await parseJsonOrText(response);
    return {
      body,
      ok: response.ok,
      statusCode: response.status,
      url,
    };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : String(error),
      ok: false,
      url,
    };
  }
};

export const createConvexReadOnlyClient = (
  config: McpConfig,
  fetchImpl: FetchLike = globalThis.fetch,
): ConvexReadOnlyClient => {
  const adminFetch = async (
    pathname: string,
    init: RequestInit = {},
  ): Promise<Response> => {
    const adminKey = requireAdminKey(config);
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Convex ${adminKey}`);
    if (!headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }

    const url = new URL(pathname, config.apiUrl).toString();
    const response = await fetchImpl(url, {
      ...init,
      headers,
      signal: AbortSignal.timeout(config.timeoutMs),
    });

    if (!response.ok) {
      const details = await response.text();
      throw new Error(
        `Convex HTTP ${String(response.status)} from ${pathname}: ${details}`,
      );
    }

    return response;
  };

  const executeQuery = async (
    functionPath: string,
    args: Record<string, unknown>,
  ): Promise<QueryResult> => {
    const response = await adminFetch("/api/query", {
      body: JSON.stringify({
        args,
        format: "convex_encoded_json",
        path: functionPath,
      }),
      method: "POST",
    });

    const payload: unknown = await response.json();
    return extractEnvelopeResult(payload, `Query "${functionPath}"`);
  };

  const getHealth = async (): Promise<HealthCheckResult> => {
    const [api, site] = await Promise.all([
      probeEndpoint(
        fetchImpl,
        new URL("/version", config.apiUrl).toString(),
        config.timeoutMs,
      ),
      probeEndpoint(
        fetchImpl,
        new URL("/v1/health", config.siteUrl).toString(),
        config.timeoutMs,
      ),
    ]);

    return {
      api,
      ok: api.ok && site.ok,
      site,
    };
  };

  const listTables = async (): Promise<TablesResult> => {
    const [schemasOutcome, shapesResponse] = await Promise.all([
      executeQuery("_system/frontend/getSchemas", {}),
      adminFetch("/api/shapes2", { method: "GET" }),
    ]);

    const declaredTables: Record<string, unknown> = {};
    if (
      isRecord(schemasOutcome.result) &&
      typeof schemasOutcome.result.active === "string"
    ) {
      const parsedActive: unknown = JSON.parse(schemasOutcome.result.active);
      if (isRecord(parsedActive) && Array.isArray(parsedActive.tables)) {
        for (const table of parsedActive.tables) {
          if (isRecord(table) && typeof table.tableName === "string") {
            declaredTables[table.tableName] = table;
          }
        }
      }
    }

    const rawShapes: unknown = await shapesResponse.json();
    const inferredShapes: Record<string, unknown> = isRecord(rawShapes)
      ? rawShapes
      : {};

    const tableNames = Array.from(
      new Set([...Object.keys(declaredTables), ...Object.keys(inferredShapes)]),
    ).sort();

    const tables: TablesResult["tables"] = {};
    for (const tableName of tableNames) {
      tables[tableName] = {
        ...(tableName in inferredShapes
          ? { inferredSchema: inferredShapes[tableName] }
          : {}),
        ...(tableName in declaredTables
          ? { schema: declaredTables[tableName] }
          : {}),
      };
    }

    return { tables };
  };

  const readTableData = async (
    params: TableDataParams,
  ): Promise<TableDataResult> => {
    const tableName = params.tableName.trim();
    if (tableName.length === 0) {
      throw new Error("tableName must be a non-empty string.");
    }
    if (!config.allowSensitiveTables && SENSITIVE_PII_TABLES.has(tableName)) {
      throw new Error(
        `Table "${tableName}" contains sensitive PII or credentials and is blocked by default. Restart with --allow-sensitive-tables (or CONVEX_MCP_ALLOW_SENSITIVE_TABLES=1) only with explicit user approval.`,
      );
    }

    const order = params.order ?? "desc";
    const limit = Math.min(
      Math.max(Math.trunc(params.limit ?? DEFAULT_TABLE_DATA_LIMIT), 1),
      MAX_TABLE_DATA_LIMIT,
    );

    const outcome = await executeQuery("_system/cli/tableData", {
      order,
      paginationOpts: {
        cursor: params.cursor ?? null,
        numItems: limit,
      },
      table: tableName,
    });

    if (
      !isRecord(outcome.result) ||
      !Array.isArray(outcome.result.page) ||
      typeof outcome.result.isDone !== "boolean" ||
      typeof outcome.result.continueCursor !== "string"
    ) {
      throw new Error(
        `Unexpected pagination response while reading table "${tableName}".`,
      );
    }

    return {
      continueCursor: outcome.result.continueCursor,
      isDone: outcome.result.isDone,
      page: outcome.result.page,
    };
  };

  const getFunctionSpec = async (): Promise<unknown> => {
    const outcome = await executeQuery("_system/cli/modules:apiSpec", {});
    return outcome.result;
  };

  const runQuery = async (params: QueryParams): Promise<QueryResult> => {
    const functionName = params.functionName.trim();
    if (functionName.length === 0) {
      throw new Error("functionName must be a non-empty string.");
    }
    if (functionName.startsWith("_system/")) {
      throw new Error(
        "Direct calls to _system/ functions are blocked; use the dedicated read-only tools instead.",
      );
    }

    return executeQuery(functionName, params.args ?? {});
  };

  const runOneoffQuery = async (
    params: OneoffQueryParams,
  ): Promise<OneoffQueryResult> => {
    if (!config.allowOneoffQuery) {
      throw new Error(
        "runOneoffQuery is disabled by default to prevent arbitrary code execution and secret exposure against production. Restart with --allow-oneoff-query (or CONVEX_MCP_ALLOW_ONEOFF_QUERY=1) only with explicit user approval.",
      );
    }

    const adminKey = requireAdminKey(config);
    const source = buildOneoffQuerySource(params.query);

    const response = await adminFetch("/api/run_test_function", {
      body: JSON.stringify({
        adminKey,
        args: {},
        bundle: {
          path: "testQuery.js",
          source,
        },
        ...(params.componentId !== undefined
          ? { componentId: params.componentId }
          : {}),
        format: "convex_encoded_json",
      }),
      method: "POST",
    });

    const payload: unknown = await response.json();
    return extractEnvelopeResult(payload, "Read-only one-off query");
  };

  const getLogs = async (params: LogsParams = {}): Promise<LogsResult> => {
    const cursor = params.cursor ?? 0;
    const response = await adminFetch(
      `/api/stream_function_logs?cursor=${encodeURIComponent(String(cursor))}`,
      { method: "GET" },
    );
    const payload: unknown = await response.json();

    if (
      !isRecord(payload) ||
      !Array.isArray(payload.entries) ||
      typeof payload.newCursor !== "number"
    ) {
      throw new Error(
        "Unexpected response format from function logs endpoint.",
      );
    }

    const status = params.status ?? "all";
    const filtered =
      status === "all"
        ? payload.entries
        : payload.entries.filter((entry) => {
            if (!isRecord(entry) || entry.kind !== "Completion") {
              return false;
            }
            const hasError = entry.error !== undefined && entry.error !== null;
            return status === "failure" ? hasError : !hasError;
          });

    const entriesLimit =
      params.entriesLimit !== undefined
        ? Math.min(
            Math.max(Math.trunc(params.entriesLimit), 1),
            MAX_LOGS_ENTRIES_LIMIT,
          )
        : undefined;
    const tokensLimit = Math.max(
      Math.trunc(params.tokensLimit ?? DEFAULT_LOGS_TOKENS_LIMIT),
      1,
    );

    const limited = limitLogEntries(filtered, entriesLimit, tokensLimit);
    const entriesText = params.jsonl
      ? limited.map((entry) => JSON.stringify(entry)).join("\n")
      : limited.map((entry) => formatLogEntryAsText(entry)).join("\n");

    return {
      entries: entriesText,
      newCursor: payload.newCursor,
    };
  };

  const listEnvNames = async (): Promise<{ names: string[] }> => {
    const outcome = await executeQuery(
      "_system/cli/queryEnvironmentVariables",
      {},
    );
    if (!Array.isArray(outcome.result)) {
      throw new Error(
        "Unexpected response format when listing environment variable names.",
      );
    }

    const names: string[] = [];
    for (const item of outcome.result) {
      if (isRecord(item) && typeof item.name === "string") {
        names.push(item.name);
      }
    }

    names.sort();
    return { names };
  };

  return {
    getFunctionSpec,
    getHealth,
    getLogs,
    listEnvNames,
    listTables,
    readTableData,
    runOneoffQuery,
    runQuery,
  };
};
