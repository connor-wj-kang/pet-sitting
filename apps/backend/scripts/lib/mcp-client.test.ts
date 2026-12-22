import { describe, expect, it, vi } from "vitest";

import type { FetchLike } from "./mcp-client.ts";
import type { McpConfig } from "./mcp-config.ts";

import schema from "../../convex/schema.ts";
import {
  buildOneoffQuerySource,
  createConvexReadOnlyClient,
  SENSITIVE_PII_TABLE_NAMES,
} from "./mcp-client.ts";

const makeConfig = (overrides: Partial<McpConfig> = {}): McpConfig => ({
  adminKey: "test-admin-key",
  allowOneoffQuery: false,
  allowSensitiveTables: false,
  apiUrl: "https://api.homepet.cn",
  envFileExists: true,
  envFilePath: "/repo/apps/backend/.env.production",
  siteUrl: "https://site.homepet.cn",
  timeoutMs: 5000,
  ...overrides,
});

const readRequestUrl = (input: RequestInfo | URL): string => {
  if (typeof input === "string") {
    return input;
  }

  return input instanceof URL ? input.href : input.url;
};

const readRequestBody = (init?: RequestInit): string => {
  if (typeof init?.body !== "string") {
    throw new Error("Expected string request body");
  }

  return init.body;
};

describe("SENSITIVE_PII_TABLE_NAMES", () => {
  it("matches real tables declared in convex/schema.ts without drift", () => {
    const schemaTables = new Set(Object.keys(schema.tables));
    expect(SENSITIVE_PII_TABLE_NAMES.length).toBeGreaterThan(0);

    for (const tableName of SENSITIVE_PII_TABLE_NAMES) {
      expect(schemaTables.has(tableName), `schema.tables.${tableName}`).toBe(
        true,
      );
    }
  });
});

describe("buildOneoffQuerySource", () => {
  it("wraps simple inline expressions in a default query module", () => {
    const source = buildOneoffQuerySource(
      'await ctx.db.query("leads").take(5);',
    );
    expect(source).toContain(
      'import { query, internalQuery } from "convex:/_system/repl/wrappers.js";',
    );
    expect(source).toContain('return (await ctx.db.query("leads").take(5));');
  });

  it("wraps multi-line statements without adding an extra return wrapper", () => {
    const source = buildOneoffQuerySource(
      'const rows = await ctx.db.query("leads").take(2);\nreturn rows.length;',
    );
    expect(source).toContain(
      'const rows = await ctx.db.query("leads").take(2);',
    );
    expect(source).toContain("return rows.length;");
  });

  it("preserves full query modules and injects preamble only when missing", () => {
    const withoutPreamble =
      'export default query({ handler: async (ctx) => ctx.db.query("leads").take(1) });';
    const withPreamble = [
      'import { query } from "convex:/_system/repl/wrappers.js";',
      withoutPreamble,
    ].join("\n");

    expect(buildOneoffQuerySource(withoutPreamble)).toContain(
      'import { query, internalQuery } from "convex:/_system/repl/wrappers.js";',
    );
    expect(buildOneoffQuerySource(withPreamble)).toBe(withPreamble);
  });

  it("rejects empty query source and process.env secret access", () => {
    expect(() => buildOneoffQuerySource("   ")).toThrow(/must not be empty/);
    expect(() => buildOneoffQuerySource("process.env")).toThrow(/process\.env/);
    expect(() => buildOneoffQuerySource('process["env"]')).toThrow(
      /process\.env/,
    );
    expect(() => buildOneoffQuerySource("globalThis.process")).toThrow(
      /process\.env/,
    );
  });
});

describe("createConvexReadOnlyClient", () => {
  it("checks both API /version and site /v1/health without requiring admin key", async () => {
    const fetchMock = vi.fn<FetchLike>(async (input) => {
      const url = readRequestUrl(input);
      if (url === "https://api.homepet.cn/version") {
        return new Response("1.0.0-oss", { status: 200 });
      }
      if (url === "https://site.homepet.cn/v1/health") {
        return Response.json({ status: "ok" });
      }
      return new Response("not found", { status: 404 });
    });

    const client = createConvexReadOnlyClient(
      makeConfig({ adminKey: undefined }),
      fetchMock,
    );
    const health = await client.getHealth();

    expect(health).toEqual({
      api: {
        body: "1.0.0-oss",
        ok: true,
        statusCode: 200,
        url: "https://api.homepet.cn/version",
      },
      ok: true,
      site: {
        body: { status: "ok" },
        ok: true,
        statusCode: 200,
        url: "https://site.homepet.cn/v1/health",
      },
    });
  });

  it("reports network errors cleanly in getHealth", async () => {
    const fetchMock = vi.fn<FetchLike>(async (input) => {
      if (readRequestUrl(input).includes("site.homepet.cn")) {
        throw new Error("ECONNREFUSED");
      }
      return new Response("", { status: 200 });
    });

    const client = createConvexReadOnlyClient(makeConfig(), fetchMock);
    const health = await client.getHealth();

    expect(health.ok).toBe(false);
    expect(health.api.ok).toBe(true);
    expect(health.api.body).toBeNull();
    expect(health.site).toEqual({
      error: "ECONNREFUSED",
      ok: false,
      url: "https://site.homepet.cn/v1/health",
    });
  });

  it("throws actionable error when admin key is missing for authenticated tools", async () => {
    const fetchMock = vi.fn<FetchLike>();
    const client = createConvexReadOnlyClient(
      makeConfig({ adminKey: undefined }),
      fetchMock,
    );

    await expect(client.listTables()).rejects.toThrow(
      /Missing CONVEX_SELF_HOSTED_ADMIN_KEY/,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("merges active declared schema and inferred shapes in listTables", async () => {
    const fetchMock = vi.fn<FetchLike>(async (input, init) => {
      const url = readRequestUrl(input);
      const headers = new Headers(init?.headers);
      expect(headers.get("Authorization")).toBe("Convex test-admin-key");

      if (url.endsWith("/api/query")) {
        return Response.json({
          status: "success",
          value: {
            active: JSON.stringify({
              tables: [{ indexes: [], tableName: "leads" }],
            }),
          },
        });
      }
      if (url.endsWith("/api/shapes2")) {
        return Response.json({
          leads: { type: "Object" },
          orders: { type: "Object" },
        });
      }
      return new Response("unexpected", { status: 500 });
    });

    const client = createConvexReadOnlyClient(makeConfig(), fetchMock);
    const result = await client.listTables();

    expect(result).toEqual({
      tables: {
        leads: {
          inferredSchema: { type: "Object" },
          schema: { indexes: [], tableName: "leads" },
        },
        orders: {
          inferredSchema: { type: "Object" },
        },
      },
    });
  });

  it("paginates table data and validates tableName", async () => {
    const fetchMock = vi.fn<FetchLike>(async (_input, init) => {
      const parsed = JSON.parse(readRequestBody(init)) as {
        args: {
          order: string;
          paginationOpts: { cursor: null | string; numItems: number };
          table: string;
        };
        path: string;
      };
      expect(parsed.path).toBe("_system/cli/tableData");
      expect(parsed.args).toEqual({
        order: "asc",
        paginationOpts: { cursor: "c1", numItems: 1000 },
        table: "orders",
      });
      return Response.json({
        status: "success",
        value: {
          continueCursor: "c2",
          isDone: true,
          page: [{ _id: "1" }],
        },
      });
    });

    const client = createConvexReadOnlyClient(makeConfig(), fetchMock);
    await expect(client.readTableData({ tableName: "   " })).rejects.toThrow(
      /non-empty string/,
    );
    await expect(client.readTableData({ tableName: "users" })).rejects.toThrow(
      /sensitive PII or credentials/,
    );
    await expect(
      client.readTableData({ tableName: "wechatTokens" }),
    ).rejects.toThrow(/sensitive PII or credentials/);
    await expect(
      client.readTableData({ tableName: "sitterClients" }),
    ).rejects.toThrow(/sensitive PII or credentials/);
    await expect(
      client.readTableData({ tableName: "sitterVisits" }),
    ).rejects.toThrow(/sensitive PII or credentials/);
    await expect(
      client.readTableData({ tableName: "sitterClientIntakeInvites" }),
    ).rejects.toThrow(/sensitive PII or credentials/);
    await expect(
      client.readTableData({ tableName: "sitterOfflineInvoices" }),
    ).rejects.toThrow(/sensitive PII or credentials/);

    const data = await client.readTableData({
      cursor: "c1",
      limit: 5000,
      order: "asc",
      tableName: "orders",
    });
    expect(data).toEqual({
      continueCursor: "c2",
      isDone: true,
      page: [{ _id: "1" }],
    });

    const optInClient = createConvexReadOnlyClient(
      makeConfig({ allowSensitiveTables: true }),
      vi.fn<FetchLike>(async () =>
        Response.json({
          status: "success",
          value: { continueCursor: "c3", isDone: true, page: [] },
        }),
      ),
    );
    expect(await optInClient.readTableData({ tableName: "leads" })).toEqual({
      continueCursor: "c3",
      isDone: true,
      page: [],
    });
  });

  it("runs deployed queries, blocks _system/ calls, and surfaces Convex errors", async () => {
    const fetchMock = vi.fn<FetchLike>(async (_input, init) => {
      const parsed = JSON.parse(readRequestBody(init)) as { path: string };
      if (parsed.path === "health:check") {
        return Response.json({
          logLines: ["checked"],
          status: "success",
          value: { status: "ok" },
        });
      }
      return Response.json({
        errorMessage: "Function is a mutation, not a query",
        status: "error",
      });
    });

    const client = createConvexReadOnlyClient(makeConfig(), fetchMock);
    expect(await client.runQuery({ functionName: "health:check" })).toEqual({
      logLines: ["checked"],
      result: { status: "ok" },
    });

    await expect(
      client.runQuery({ functionName: "_system/cli/tableData" }),
    ).rejects.toThrow(/blocked/);

    await expect(
      client.runQuery({ functionName: "leads/public:submitLead" }),
    ).rejects.toThrow(/mutation, not a query/);
  });

  it("fetches functionSpec and runs sandboxed one-off queries", async () => {
    const fetchMock = vi.fn<FetchLike>(async (input, init) => {
      const url = readRequestUrl(input);
      if (url.endsWith("/api/query")) {
        return Response.json({
          status: "success",
          value: [{ identifier: "health.js:check", udfType: "Query" }],
        });
      }
      const parsed = JSON.parse(readRequestBody(init)) as {
        componentId?: string;
      };
      expect(parsed.componentId).toBe("comp-1");
      return Response.json({
        logLines: ["ok"],
        status: "success",
        value: 42,
      });
    });

    const defaultClient = createConvexReadOnlyClient(makeConfig(), fetchMock);
    await expect(defaultClient.runOneoffQuery({ query: "42" })).rejects.toThrow(
      /disabled by default/,
    );

    const client = createConvexReadOnlyClient(
      makeConfig({ allowOneoffQuery: true }),
      fetchMock,
    );
    expect(await client.getFunctionSpec()).toEqual([
      { identifier: "health.js:check", udfType: "Query" },
    ]);
    expect(
      await client.runOneoffQuery({
        componentId: "comp-1",
        query: "42",
      }),
    ).toEqual({
      logLines: ["ok"],
      result: 42,
    });
  });

  it("filters, limits, and formats execution logs", async () => {
    const entries = [
      {
        identifier: "health.js:check",
        kind: "Log",
        level: "INFO",
        messages: ["hello", { count: 1 }],
        timestamp: 1_700_000_000_000,
        udfType: "Query",
      },
      {
        identifier: "health.js:check",
        kind: "Completion",
        timestamp: 1_700_000_000_010,
        udfType: "Query",
      },
      {
        error: "Boom",
        identifier: "leads/admin.js:list",
        kind: "Completion",
        timestamp: 1_700_000_000_020,
        udfType: "Query",
      },
    ];
    const fetchMock = vi.fn<FetchLike>(async () =>
      Response.json({ entries, newCursor: 999 }),
    );

    const client = createConvexReadOnlyClient(makeConfig(), fetchMock);
    const failures = await client.getLogs({ status: "failure" });
    expect(failures.newCursor).toBe(999);
    expect(failures.entries).toContain("ERROR: Boom");
    expect(failures.entries).not.toContain("health.js:check");

    const allJsonl = await client.getLogs({
      cursor: 10,
      entriesLimit: 2,
      jsonl: true,
    });
    expect(allJsonl.entries.split("\n")).toHaveLength(2);

    const textAll = await client.getLogs({ status: "all" });
    expect(textAll.entries).toContain("[INFO] hello");
    expect(textAll.entries).toContain("-> OK");

    const tightBudget = await client.getLogs({
      jsonl: true,
      status: "all",
      tokensLimit: 40,
    });
    expect(tightBudget.entries).toContain("Boom");
    expect(tightBudget.entries).not.toContain("hello");
  });

  it("lists sorted environment variable names without ever returning values", async () => {
    const fetchMock = vi.fn<FetchLike>(async () =>
      Response.json({
        status: "success",
        value: [
          { name: "Z_SECRET", value: "super-secret-z" },
          { name: "A_KEY", value: "super-secret-a" },
        ],
      }),
    );

    const client = createConvexReadOnlyClient(makeConfig(), fetchMock);
    const result = await client.listEnvNames();

    expect(result).toEqual({ names: ["A_KEY", "Z_SECRET"] });
    expect(JSON.stringify(result)).not.toContain("super-secret");
  });

  it("throws on non-2xx HTTP status from Convex admin API", async () => {
    const fetchMock = vi.fn<FetchLike>(
      async () => new Response("Unauthorized", { status: 401 }),
    );
    const client = createConvexReadOnlyClient(makeConfig(), fetchMock);

    await expect(client.getFunctionSpec()).rejects.toThrow(
      /Convex HTTP 401 from \/api\/query/,
    );
  });
});
