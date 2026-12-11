import type { JSONRPCMessage } from "@modelcontextprotocol/server";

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
  client: ConvexReadOnlyClient,
) => {
  const server = createConvexMcpServer(config, client);
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const pending = new Map<number, (message: JSONRPCMessage) => void>();

  clientTransport.onmessage = (message) => {
    if ("id" in message && typeof message.id === "number") {
      const resolve = pending.get(message.id);
      if (resolve) {
        pending.delete(message.id);
        resolve(message);
      }
    }
  };

  await server.connect(serverTransport);
  await clientTransport.start();

  let nextId = 1;
  const request = async (
    method: string,
    params?: Record<string, unknown>,
  ): Promise<JSONRPCMessage> => {
    const id = nextId;
    nextId += 1;
    const promise = new Promise<JSONRPCMessage>((resolve) => {
      pending.set(id, resolve);
    });
    await clientTransport.send({
      id,
      jsonrpc: "2.0",
      method,
      ...(params !== undefined ? { params } : {}),
    });
    return promise;
  };

  const close = async (): Promise<void> => {
    await clientTransport.close();
    await server.close();
  };

  await request("initialize", {
    capabilities: {},
    clientInfo: { name: "vitest", version: "1.0.0" },
    protocolVersion: "2025-03-26",
  });
  await clientTransport.send({
    jsonrpc: "2.0",
    method: "notifications/initialized",
  });

  return { close, request };
};

describe("createConvexMcpServer", () => {
  it("registers only read-only tools with readOnlyHint=true and destructiveHint=false", async () => {
    const session = await createTestSession(makeConfig(), makeClient());
    try {
      const listResponse = await session.request("tools/list");
      expect("result" in listResponse).toBe(true);
      if (!("result" in listResponse)) {
        throw new Error("Expected JSON-RPC result response.");
      }
      const result = listResponse.result as {
        tools: Array<{
          annotations?: { destructiveHint?: boolean; readOnlyHint?: boolean };
          name: string;
        }>;
      };

      expect(result.tools).toHaveLength(8);
      for (const tool of result.tools) {
        expect(tool.annotations?.readOnlyHint).toBe(true);
        expect(tool.annotations?.destructiveHint).toBe(false);
      }

      const toolNames = result.tools.map((tool) => tool.name);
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
    const client = makeClient();
    const session = await createTestSession(
      makeConfig({ allowOneoffQuery: true }),
      client,
    );
    try {
      const calls = [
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
        const response = await session.request("tools/call", call);
        expect(JSON.stringify(response)).not.toContain("secret-key");
        expect(response).toMatchObject({
          result: {
            content: [{ type: "text" }],
          },
        });
      }

      expect(client.readTableData).toHaveBeenCalledWith({
        cursor: "c0",
        limit: 10,
        order: "asc",
        tableName: "leads",
      });
      expect(client.runQuery).toHaveBeenCalledWith({
        args: { limit: 5 },
        functionName: "health:check",
      });
      expect(client.runOneoffQuery).toHaveBeenCalledWith({
        componentId: "c1",
        query: 'await ctx.db.query("leads").take(1)',
      });
    } finally {
      await session.close();
    }
  });

  it("returns tool errors on invalid args and runtime client failures", async () => {
    const client = makeClient();
    client.listTables = vi.fn(async () => {
      throw new Error("Missing CONVEX_SELF_HOSTED_ADMIN_KEY");
    });
    const session = await createTestSession(makeConfig(), client);
    try {
      const clientErr = await session.request("tools/call", {
        arguments: {},
        name: "tables",
      });
      expect(clientErr).toMatchObject({
        result: {
          isError: true,
        },
      });

      const badJsonArgs = await session.request("tools/call", {
        arguments: { args: "[]", functionName: "health:check" },
        name: "runQuery",
      });
      expect(badJsonArgs).toMatchObject({
        result: {
          isError: true,
        },
      });

      const badOrder = await session.request("tools/call", {
        arguments: { order: "sideways", tableName: "leads" },
        name: "data",
      });
      expect(badOrder).toMatchObject({
        result: {
          isError: true,
        },
      });
    } finally {
      await session.close();
    }
  });
});
