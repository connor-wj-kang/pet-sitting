import { describe, expect, it, vi } from "vitest";

import type { ConvexReadOnlyClient } from "./mcp-client.ts";
import type { McpConfig } from "./mcp-config.ts";

import { createMcpServerHandler, MCP_TOOLS } from "./mcp-protocol.ts";

const makeConfig = (): McpConfig => ({
  adminKey: "secret-key",
  apiUrl: "https://api.homepet.cn",
  envFileExists: true,
  envFilePath: "/repo/apps/backend/.env.production",
  siteUrl: "https://site.homepet.cn",
  timeoutMs: 15_000,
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

describe("createMcpServerHandler", () => {
  it("marks every registered tool as strictly read-only and non-destructive", () => {
    expect(MCP_TOOLS.length).toBeGreaterThan(0);
    for (const tool of MCP_TOOLS) {
      expect(tool.annotations.readOnlyHint).toBe(true);
      expect(tool.annotations.destructiveHint).toBe(false);
    }
    const toolNames = MCP_TOOLS.map((tool) => tool.name);
    expect(toolNames).not.toContain("envSet");
    expect(toolNames).not.toContain("envRemove");
    expect(toolNames).not.toContain("envGet");
    expect(toolNames).not.toContain("run");
  });

  it("handles initialize, ping, notifications, and tools/list", async () => {
    const handler = createMcpServerHandler(makeConfig(), makeClient());

    const initResp = await handler.handleLine(
      JSON.stringify({
        id: 1,
        jsonrpc: "2.0",
        method: "initialize",
        params: { protocolVersion: "2024-11-05" },
      }),
    );
    expect(initResp).toEqual({
      id: 1,
      jsonrpc: "2.0",
      result: {
        capabilities: { tools: {} },
        protocolVersion: "2024-11-05",
        serverInfo: { name: "pet-sitting-convex-prod", version: "1.0.0" },
      },
    });

    expect(
      await handler.handleLine(
        JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      ),
    ).toBeNull();
    expect(await handler.handleLine("   ")).toBeNull();

    expect(
      await handler.handleLine(
        JSON.stringify({ id: "p1", jsonrpc: "2.0", method: "ping" }),
      ),
    ).toEqual({
      id: "p1",
      jsonrpc: "2.0",
      result: {},
    });

    const listResp = await handler.handleLine(
      JSON.stringify({ id: 2, jsonrpc: "2.0", method: "tools/list" }),
    );
    expect(listResp).toEqual({
      id: 2,
      jsonrpc: "2.0",
      result: { tools: MCP_TOOLS },
    });
  });

  it("dispatches all read-only tools cleanly without leaking adminKey", async () => {
    const client = makeClient();
    const handler = createMcpServerHandler(makeConfig(), client);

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

    for (let index = 0; index < calls.length; index += 1) {
      const call = calls[index];
      const response = await handler.handleMessage({
        id: index + 10,
        jsonrpc: "2.0",
        method: "tools/call",
        params: call,
      });

      expect(response).not.toBeNull();
      expect(JSON.stringify(response)).not.toContain("secret-key");
      expect(response && "result" in response).toBe(true);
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
  });

  it("returns JSON-RPC and tool errors for malformed input and unknown tools", async () => {
    const handler = createMcpServerHandler(makeConfig(), makeClient());

    const parseError = await handler.handleLine("{bad-json");
    expect(parseError).toMatchObject({ error: { code: -32700 } });

    const invalidReq = await handler.handleMessage({ foo: "bar" });
    expect(invalidReq).toMatchObject({ error: { code: -32600 } });

    const missingMethod = await handler.handleMessage({
      id: 1,
      jsonrpc: "2.0",
    });
    expect(missingMethod).toMatchObject({ error: { code: -32600 }, id: 1 });

    const unknownMethod = await handler.handleMessage({
      id: 2,
      jsonrpc: "2.0",
      method: "resources/list",
    });
    expect(unknownMethod).toMatchObject({ error: { code: -32601 }, id: 2 });

    const invalidParams = await handler.handleMessage({
      id: 3,
      jsonrpc: "2.0",
      method: "tools/call",
      params: {},
    });
    expect(invalidParams).toMatchObject({ error: { code: -32602 }, id: 3 });

    const unknownTool = await handler.handleMessage({
      id: 4,
      jsonrpc: "2.0",
      method: "tools/call",
      params: { arguments: {}, name: "deleteEverything" },
    });
    expect(unknownTool).toMatchObject({
      id: 4,
      result: { isError: true },
    });

    const badArgs = await handler.handleMessage({
      id: 5,
      jsonrpc: "2.0",
      method: "tools/call",
      params: {
        arguments: { order: "sideways", tableName: "leads" },
        name: "data",
      },
    });
    expect(badArgs).toMatchObject({
      id: 5,
      result: { isError: true },
    });
  });
});
