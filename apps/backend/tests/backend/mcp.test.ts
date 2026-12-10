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
): Promise<Array<Record<string, unknown>>> => {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath], {
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(
          new Error(
            `mcp-server exited with code ${String(code)}: ${stderr.trim()}`,
          ),
        );
        return;
      }

      const lines = stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      resolve(lines.map((line) => JSON.parse(line) as Record<string, unknown>));
    });

    for (const request of requests) {
      child.stdin.write(`${JSON.stringify(request)}\n`);
    }
    child.stdin.end();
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

    const data = await client.readTableData({
      limit: 10,
      order: "desc",
      tableName: "leads",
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

    const oneoffResult = await client.runOneoffQuery({
      query: 'await ctx.db.query("leads").take(5)',
    });
    expect(oneoffResult.result).toEqual([]);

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
          params: { protocolVersion: "2025-03-26" },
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
    );

    expect(responses).toHaveLength(4);
    expect(responses[0]).toMatchObject({
      id: 1,
      result: { serverInfo: { name: "pet-sitting-convex-prod" } },
    });
    expect(responses[1]).toMatchObject({ id: 2 });
    expect(responses[2]).toMatchObject({ id: 3 });
    expect(responses[3]).toMatchObject({ id: 4 });

    const statusPayload = responses[2]?.result as {
      content: Array<{ text: string }>;
    };
    const parsedStatus = JSON.parse(statusPayload.content[0]?.text ?? "{}") as {
      adminAuthConfigured: boolean;
      health: { ok: boolean };
      mode: string;
    };
    expect(parsedStatus.adminAuthConfigured).toBe(true);
    expect(parsedStatus.mode).toBe("read-only");
    expect(parsedStatus.health.ok).toBe(true);

    const queryPayload = responses[3]?.result as {
      content: Array<{ text: string }>;
    };
    expect(JSON.parse(queryPayload.content[0]?.text ?? "{}")).toMatchObject({
      result: { status: "ok" },
    });
  });
});
