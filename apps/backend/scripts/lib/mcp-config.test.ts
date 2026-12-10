import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  DEFAULT_PROD_API_URL,
  DEFAULT_PROD_SITE_URL,
  normalizeHttpOrigin,
  parseEnvFileContent,
  resolveMcpConfig,
} from "./mcp-config.ts";

const tempDirs: string[] = [];

const makeTempDir = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "convex-mcp-config-test-"));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { force: true, recursive: true });
    }
  }
});

describe("parseEnvFileContent", () => {
  it("parses standard, quoted, exported, and commented dotenv entries", () => {
    const content = [
      "# comment line",
      "",
      "CONVEX_SELF_HOSTED_URL=https://api.homepet.cn/ # trailing comment",
      'export CONVEX_SELF_HOSTED_SITE_URL="https://site.homepet.cn"',
      "CONVEX_SELF_HOSTED_ADMIN_KEY='prod-key|abc#123'",
      'ESCAPED_VALUE="line1\\nline2\\r\\"quoted\\"\\\\end"',
      "INVALID-KEY=ignored",
      "NO_EQUALS_LINE",
    ].join("\n");

    expect(parseEnvFileContent(content)).toEqual({
      CONVEX_SELF_HOSTED_ADMIN_KEY: "prod-key|abc#123",
      CONVEX_SELF_HOSTED_SITE_URL: "https://site.homepet.cn",
      CONVEX_SELF_HOSTED_URL: "https://api.homepet.cn/",
      ESCAPED_VALUE: 'line1\nline2\r"quoted"\\end',
    });
  });

  it("handles inline hash at start of unquoted value", () => {
    expect(parseEnvFileContent("EMPTY_VAL=# just comment\n")).toEqual({
      EMPTY_VAL: "",
    });
  });
});

describe("normalizeHttpOrigin", () => {
  it("normalizes http and https origins and strips paths", () => {
    expect(normalizeHttpOrigin("  https://api.homepet.cn///v1 ", "api")).toBe(
      "https://api.homepet.cn",
    );
    expect(normalizeHttpOrigin("http://127.0.0.1:3220/", "api")).toBe(
      "http://127.0.0.1:3220",
    );
  });

  it("rejects malformed URLs and non-http protocols", () => {
    expect(() => normalizeHttpOrigin("not-a-url", "api")).toThrow(
      /Invalid api/,
    );
    expect(() => normalizeHttpOrigin("ftp://api.homepet.cn", "api")).toThrow(
      /Protocol must be http: or https:/,
    );
  });
});

describe("resolveMcpConfig", () => {
  it("falls back to production homepet.cn defaults when .env.production does not exist", () => {
    const backendDir = makeTempDir();
    const config = resolveMcpConfig({
      backendDir,
      cwd: backendDir,
      env: {},
    });

    expect(config).toEqual({
      apiUrl: DEFAULT_PROD_API_URL,
      envFileExists: false,
      envFilePath: path.join(backendDir, ".env.production"),
      siteUrl: DEFAULT_PROD_SITE_URL,
      timeoutMs: 15_000,
    });
    expect(config.adminKey).toBeUndefined();
  });

  it("loads values from .env.production and applies env and CLI precedence", () => {
    const backendDir = makeTempDir();
    const envFilePath = path.join(backendDir, ".env.production");
    fs.writeFileSync(
      envFilePath,
      [
        "CONVEX_SELF_HOSTED_URL=https://api.homepet.cn/",
        "CONVEX_SELF_HOSTED_SITE_URL=https://site.homepet.cn/",
        "CONVEX_SELF_HOSTED_ADMIN_KEY=file-admin-key",
      ].join("\n"),
      "utf8",
    );

    const fromFile = resolveMcpConfig({
      backendDir,
      cwd: backendDir,
      env: {},
    });
    expect(fromFile.adminKey).toBe("file-admin-key");
    expect(fromFile.apiUrl).toBe("https://api.homepet.cn");
    expect(fromFile.siteUrl).toBe("https://site.homepet.cn");
    expect(fromFile.envFileExists).toBe(true);

    const fromEnvAndCli = resolveMcpConfig({
      apiUrlOverride: "http://127.0.0.1:3220/",
      backendDir,
      cwd: backendDir,
      env: {
        CONVEX_SELF_HOSTED_ADMIN_KEY: "env-admin-key",
        CONVEX_SELF_HOSTED_SITE_URL: "http://127.0.0.1:3221/",
      },
      timeoutMs: 5000,
    });
    expect(fromEnvAndCli.adminKey).toBe("env-admin-key");
    expect(fromEnvAndCli.apiUrl).toBe("http://127.0.0.1:3220");
    expect(fromEnvAndCli.siteUrl).toBe("http://127.0.0.1:3221");
    expect(fromEnvAndCli.timeoutMs).toBe(5000);
  });

  it("supports custom env file path override", () => {
    const backendDir = makeTempDir();
    const customFile = path.join(backendDir, "custom.env");
    fs.writeFileSync(
      customFile,
      "CONVEX_SELF_HOSTED_ADMIN_KEY=custom-key\n",
      "utf8",
    );

    const config = resolveMcpConfig({
      backendDir,
      cwd: backendDir,
      env: {},
      envFileOverride: "custom.env",
      siteUrlOverride: "https://site.homepet.cn",
    });
    expect(config.adminKey).toBe("custom-key");
    expect(config.envFilePath).toBe(customFile);
    expect(config.envFileExists).toBe(true);
  });
});
