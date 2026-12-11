import type { ConvexTestingHelper } from "convex-helpers/testing";

import { spawn } from "node:child_process";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { api } from "@/convex/_generated/api";
import { createConvexReadOnlyClient } from "@/scripts/lib/mcp-client";
import { resolveMcpConfig } from "@/scripts/lib/mcp-config";

import { createBackendTestHelper } from "./helpers";
import { getLocalTestBackendUrl, getLocalTestSiteUrl } from "./urlGuard";

const sendStdioRequests = async (
  scriptPath: string,
  env: NodeJS.ProcessEnv,
  requests: ReadonlyArray<Record<string, unknown>>,
  expectedResponses: number,
): Promise<Array<Record<string, unknown>>> => {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath], {
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });

    const parsed: Array<Record<string, unknown>> = [];
    let buffer = "";
    let stderr = "";
    let stdinClosed = false;

    const closeStdinOnce = (): void => {
      if (!stdinClosed) {
        stdinClosed = true;
        child.stdin.end();
      }
    };

    const timeout = setTimeout(() => {
      child.kill();
      reject(
        new Error(
          `Timed out waiting for ${String(expectedResponses)} stdio responses (got ${String(parsed.length)}): ${stderr.trim()}`,
        ),
      );
    }, 10_000);

    child.stdout.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.length === 0) {
          continue;
        }
        parsed.push(JSON.parse(trimmed) as Record<string, unknown>);
      }
      if (parsed.length >= expectedResponses) {
        closeStdinOnce();
      }
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timeout);
      if (code !== 0) {
        reject(
          new Error(
            `mcp-server exited with code ${String(code)}: ${stderr.trim()}`,
          ),
        );
        return;
      }
      resolve(parsed);
    });

    for (const request of requests) {
      child.stdin.write(`${JSON.stringify(request)}\n`);
    }
  });
};

describe("self-hosted read-only Convex MCP server (local backend)", () => {
  let t: ConvexTestingHelper;

  beforeEach(() => {
    t = createBackendTestHelper();
  });

  afterEach(async () => {
    try {
      await t.mutation(api.testingFunctions.clearAll, {});
    } finally {
      await t.close();
    }
  });

  test("executes all read-only tools against a live self-hosted Convex backend and blocks mutations", async () => {
    const apiUrl = getLocalTestBackendUrl();
    const siteUrl = getLocalTestSiteUrl();
    const adminKey = process.env.CONVEX_SELF_HOSTED_ADMIN_KEY;
    expect(adminKey).toBeTruthy();

    const config = resolveMcpConfig({
      apiUrlOverride: apiUrl,
      backendDir: path.resolve(import.meta.dirname, "../.."),
      env: {
        CONVEX_SELF_HOSTED_ADMIN_KEY: adminKey,
      },
      siteUrlOverride: siteUrl,
    });
    const client = createConvexReadOnlyClient(config);

    const health = await client.getHealth();
    expect(health.ok).toBe(true);
    expect(health.api.ok).toBe(true);
    expect(health.site.body).toEqual({ status: "ok" });

    const tables = await client.listTables();
    expect(Object.keys(tables.tables)).toContain("leads");

    await expect(
      client.readTableData({
        limit: 10,
        order: "desc",
        tableName: "leads",
      }),
    ).rejects.toThrow(/sensitive PII or credentials/);

    const data = await client.readTableData({
      limit: 10,
      order: "desc",
      tableName: "orders",
    });
    expect(data.isDone).toBe(true);
    expect(Array.isArray(data.page)).toBe(true);

    const spec = await client.getFunctionSpec();
    expect(Array.isArray(spec)).toBe(true);

    const queryResult = await client.runQuery({
      args: {},
      functionName: "health:check",
    });
    expect(queryResult.result).toEqual({ status: "ok" });

    await expect(
      client.runQuery({
        args: {},
        functionName: "testingFunctions:clearAll",
      }),
    ).rejects.toThrow(/failed/i);

    await expect(
      client.runOneoffQuery({
        query: 'await ctx.db.query("orders").take(5)',
      }),
    ).rejects.toThrow(/disabled by default/);

    const optInClient = createConvexReadOnlyClient(
      resolveMcpConfig({
        allowOneoffQuery: true,
        allowSensitiveTables: true,
        apiUrlOverride: apiUrl,
        backendDir: path.resolve(import.meta.dirname, "../.."),
        env: {
          CONVEX_SELF_HOSTED_ADMIN_KEY: adminKey,
        },
        siteUrlOverride: siteUrl,
      }),
    );

    const sensitiveData = await optInClient.readTableData({
      limit: 10,
      order: "desc",
      tableName: "leads",
    });
    expect(sensitiveData.isDone).toBe(true);

    const oneoffResult = await optInClient.runOneoffQuery({
      query: 'await ctx.db.query("orders").take(5)',
    });
    expect(oneoffResult.result).toEqual([]);

    await expect(
      optInClient.runOneoffQuery({
        query: "process.env",
      }),
    ).rejects.toThrow(/process\.env/);

    const logs = await client.getLogs({ cursor: 0, entriesLimit: 10 });
    expect(typeof logs.newCursor).toBe("number");
    expect(typeof logs.entries).toBe("string");

    const envNames = await client.listEnvNames();
    expect(envNames.names).toContain("IS_TEST");
    expect(JSON.stringify(envNames)).not.toContain("true");
  });

  test("speaks JSON-RPC 2.0 over stdio end-to-end", async () => {
    const scriptPath = path.resolve(
      import.meta.dirname,
      "../../scripts/mcp-server.ts",
    );
    const responses = await sendStdioRequests(
      scriptPath,
      {
        ...process.env,
        CONVEX_SELF_HOSTED_SITE_URL: getLocalTestSiteUrl(),
        CONVEX_SELF_HOSTED_URL: getLocalTestBackendUrl(),
      },
      [
        {
          id: 1,
          jsonrpc: "2.0",
          method: "initialize",
          params: {
            capabilities: {},
            clientInfo: { name: "integration-test", version: "1.0.0" },
            protocolVersion: "2025-03-26",
          },
        },
        { jsonrpc: "2.0", method: "notifications/initialized" },
        { id: 2, jsonrpc: "2.0", method: "tools/list" },
        {
          id: 3,
          jsonrpc: "2.0",
          method: "tools/call",
          params: { arguments: {}, name: "status" },
        },
        {
          id: 4,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: { args: {}, functionName: "health:check" },
            name: "runQuery",
          },
        },
      ],
      4,
    );

    expect(responses).toHaveLength(4);
    const byId = new Map(responses.map((response) => [response.id, response]));
    expect(byId.get(1)).toMatchObject({
      id: 1,
      result: { serverInfo: { name: "pet-sitting-convex-prod" } },
    });
    expect(byId.get(2)).toMatchObject({ id: 2 });

    const statusPayload = byId.get(3)?.result as {
      content: Array<{ text: string }>;
    };
    const parsedStatus = JSON.parse(statusPayload.content[0]?.text ?? "{}") as {
      adminAuthConfigured: boolean;
      allowOneoffQuery: boolean;
      allowSensitiveTables: boolean;
      health: { ok: boolean };
      mode: string;
    };
    expect(parsedStatus.adminAuthConfigured).toBe(true);
    expect(parsedStatus.allowOneoffQuery).toBe(false);
    expect(parsedStatus.allowSensitiveTables).toBe(false);
    expect(parsedStatus.mode).toBe("read-only");
    expect(parsedStatus.health.ok).toBe(true);

    const queryPayload = byId.get(4)?.result as {
      content: Array<{ text: string }>;
    };
    expect(JSON.parse(queryPayload.content[0]?.text ?? "{}")).toMatchObject({
      result: { status: "ok" },
    });
  });
});
