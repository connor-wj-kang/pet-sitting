import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { z } from "zod";

import { createConvexReadOnlyClient } from "@/scripts/lib/mcp-client";
import { resolveMcpConfig } from "@/scripts/lib/mcp-config";

import { useBackendTestHelper } from "./helpers";
import { getLocalTestBackendUrl, getLocalTestSiteUrl } from "./urlGuard";

const buildStringEnv = (env: NodeJS.ProcessEnv): Record<string, string> => {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === "string") {
      result[key] = value;
    }
  }
  return result;
};

const mcpStatusPayloadSchema = z.object({
  adminAuthConfigured: z.boolean(),
  allowOneoffQuery: z.boolean(),
  allowSensitiveTables: z.boolean(),
  health: z.object({
    ok: z.boolean(),
  }),
  mode: z.string(),
});

const getFirstTextContent = (
  content: ReadonlyArray<{ text?: string; type: string }>,
): string => {
  const first = content[0];
  if (first?.type !== "text" || typeof first.text !== "string") {
    throw new Error(
      `Expected text content block from MCP tool response, got: ${JSON.stringify(content)}`,
    );
  }
  return first.text;
};

describe("self-hosted read-only Convex MCP server (local backend)", () => {
  useBackendTestHelper();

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
    const transport = new StdioClientTransport({
      args: [scriptPath],
      command: process.execPath,
      env: {
        ...buildStringEnv(process.env),
        CONVEX_SELF_HOSTED_SITE_URL: getLocalTestSiteUrl(),
        CONVEX_SELF_HOSTED_URL: getLocalTestBackendUrl(),
      },
      stderr: "pipe",
    });
    const client = new Client({
      name: "integration-test",
      version: "1.0.0",
    });

    await client.connect(transport);
    try {
      expect(client.getServerVersion()).toMatchObject({
        name: "pet-sitting-convex-prod",
      });

      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name)).toContain("status");

      const statusResult = await client.callTool({
        arguments: {},
        name: "status",
      });
      const parsedStatus = mcpStatusPayloadSchema.parse(
        JSON.parse(getFirstTextContent(statusResult.content)),
      );
      expect(parsedStatus.adminAuthConfigured).toBe(true);
      expect(parsedStatus.allowOneoffQuery).toBe(false);
      expect(parsedStatus.allowSensitiveTables).toBe(false);
      expect(parsedStatus.mode).toBe("read-only");
      expect(parsedStatus.health.ok).toBe(true);

      const queryResult = await client.callTool({
        arguments: { args: {}, functionName: "health:check" },
        name: "runQuery",
      });
      expect(
        JSON.parse(getFirstTextContent(queryResult.content)),
      ).toMatchObject({
        result: { status: "ok" },
      });
    } finally {
      await client.close();
    }
  });
});
