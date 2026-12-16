import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { describe, expect, it, vi } from "vitest";

import type { ConvexReadOnlyClient } from "./mcp-client.ts";
import type { McpConfig } from "./mcp-config.ts";

import { createConvexMcpServer } from "./mcp-protocol.ts";

const makeConfig = (overrides: Partial<McpConfig> = {}): McpConfig => ({
  adminKey: "secret-key",
  allowOneoffQuery: false,
  allowSensitiveTables: false,
  apiUrl: "https://api.homepet.cn",
  envFileExists: true,
  envFilePath: "/repo/apps/backend/.env.production",
  siteUrl: "https://site.homepet.cn",
  timeoutMs: 15_000,
  ...overrides,
});

const makeClient = (): ConvexReadOnlyClient => ({
  getFunctionSpec: vi.fn(async () => [{ identifier: "health.js:check" }]),
  getHealth: vi.fn(async () => ({
    api: { ok: true, statusCode: 200, url: "https://api.homepet.cn/version" },
    ok: true,
    site: {
      body: { status: "ok" },
      ok: true,
      statusCode: 200,
      url: "https://site.homepet.cn/v1/health",
    },
  })),
  getLogs: vi.fn(async () => ({ entries: "log line", newCursor: 123 })),
  listEnvNames: vi.fn(async () => ({ names: ["SITE_URL"] })),
  listTables: vi.fn(async () => ({ tables: { leads: {} } })),
  readTableData: vi.fn(async () => ({
    continueCursor: "next",
    isDone: true,
    page: [{ _id: "1" }],
  })),
  runOneoffQuery: vi.fn(async () => ({ logLines: [], result: 7 })),
  runQuery: vi.fn(async () => ({ logLines: [], result: { status: "ok" } })),
});

const createTestSession = async (
  config: McpConfig,
  convexClient: ConvexReadOnlyClient,
) => {
  const server = createConvexMcpServer(config, convexClient);
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "vitest", version: "1.0.0" });

  await server.connect(serverTransport);
  await client.connect(clientTransport);

  const close = async (): Promise<void> => {
    await client.close();
    await server.close();
  };

  return { client, close };
};

describe("createConvexMcpServer", () => {
  it("registers only read-only tools with readOnlyHint=true and destructiveHint=false", async () => {
    const session = await createTestSession(makeConfig(), makeClient());
    try {
      const { tools } = await session.client.listTools();

      expect(tools).toHaveLength(8);
      for (const tool of tools) {
        expect(tool.annotations?.readOnlyHint).toBe(true);
        expect(tool.annotations?.destructiveHint).toBe(false);
      }

      const toolNames = tools.map((tool) => tool.name);
      expect(toolNames).not.toContain("envSet");
      expect(toolNames).not.toContain("envRemove");
      expect(toolNames).not.toContain("envGet");
      expect(toolNames).not.toContain("run");
      expect(toolNames).not.toContain("runOneoffQuery");
    } finally {
      await session.close();
    }
  });

  it("dispatches all 9 read-only tools when allowOneoffQuery is opted in without leaking adminKey", async () => {
    const convexClient = makeClient();
    const session = await createTestSession(
      makeConfig({ allowOneoffQuery: true }),
      convexClient,
    );
    try {
      const calls: Array<{ arguments: Record<string, unknown>; name: string }> =
        [
          { arguments: {}, name: "status" },
          { arguments: {}, name: "health" },
          { arguments: {}, name: "tables" },
          {
            arguments: {
              cursor: "c0",
              limit: 10,
              order: "asc",
              tableName: "leads",
            },
            name: "data",
          },
          { arguments: {}, name: "functionSpec" },
          {
            arguments: { args: '{"limit":5}', functionName: "health:check" },
            name: "runQuery",
          },
          {
            arguments: {
              componentId: "c1",
              query: 'await ctx.db.query("leads").take(1)',
            },
            name: "runOneoffQuery",
          },
          {
            arguments: {
              cursor: 0,
              entriesLimit: 20,
              jsonl: true,
              status: "failure",
              tokensLimit: 5000,
            },
            name: "logs",
          },
          { arguments: {}, name: "envNames" },
        ];

      for (const call of calls) {
        const response = await session.client.callTool(call);
        expect(JSON.stringify(response)).not.toContain("secret-key");
        expect(response).toMatchObject({
          content: [{ type: "text" }],
        });
      }

      expect(convexClient.readTableData).toHaveBeenCalledWith({
        cursor: "c0",
        limit: 10,
        order: "asc",
        tableName: "leads",
      });
      expect(convexClient.runQuery).toHaveBeenCalledWith({
        args: { limit: 5 },
        functionName: "health:check",
      });
      expect(convexClient.runOneoffQuery).toHaveBeenCalledWith({
        componentId: "c1",
        query: 'await ctx.db.query("leads").take(1)',
      });
    } finally {
      await session.close();
    }
  });

  it("returns tool errors on invalid args and runtime client failures", async () => {
    const convexClient = makeClient();
    convexClient.listTables = vi.fn(async () => {
      throw new Error("Missing CONVEX_SELF_HOSTED_ADMIN_KEY");
    });
    const session = await createTestSession(makeConfig(), convexClient);
    try {
      const clientErr = await session.client.callTool({
        arguments: {},
        name: "tables",
      });
      expect(clientErr.isError).toBe(true);

      const badJsonArgs = await session.client.callTool({
        arguments: { args: "[]", functionName: "health:check" },
        name: "runQuery",
      });
      expect(badJsonArgs.isError).toBe(true);

      const malformedJsonArgs = await session.client.callTool({
        arguments: { args: "{bad-json", functionName: "health:check" },
        name: "runQuery",
      });
      expect(malformedJsonArgs.isError).toBe(true);

      const badOrder = await session.client.callTool({
        arguments: { order: "sideways", tableName: "leads" },
        name: "data",
      });
      expect(badOrder.isError).toBe(true);
    } finally {
      await session.close();
    }
  });
});
