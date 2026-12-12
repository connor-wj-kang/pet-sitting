import { afterEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";

import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import type { AuthenticatedUser } from "./http";

import { createAppError } from "./errors";
import {
  createApiRouter,
  createDomainRouter,
  extractBearerToken,
  getClientMetadata,
  getCurrentUser,
  getOptionalUser,
  okData,
  optionalUserMiddleware,
  parseFiniteQueryNumber,
  parseJsonBody,
  parseLimitQuery,
  parseOptionalJsonBody,
  requireUserMiddleware,
} from "./http";

const mockActionCtx = (
  runQueryImpl?: (ref: unknown, args: unknown) => Promise<unknown>,
): ActionCtx => {
  return {
    runQuery: runQueryImpl ?? vi.fn().mockResolvedValue(null),
  } as ActionCtx;
};

const activeUser: AuthenticatedUser = {
  _id: "user_1" as Id<"users">,
  accountStatus: "ACTIVE",
  name: "林同学",
  openId: "openid_1",
  ownerVerified: true,
  studentStatus: "VERIFIED",
  studentVerified: true,
};

describe("lib/http", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("mounts domain routers, sets security & CORS headers, and returns JSON responses", async () => {
    const domain = createDomainRouter();

    domain.get("/:id", (c) => {
      return okData(c, { id: c.req.param("id") });
    });

    const app = createApiRouter();
    app.route("/v1/demo", domain);

    const response = await app.fetch(
      new Request("https://example.test/v1/demo/abc"),
      mockActionCtx(),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(await response.json()).toEqual({ data: { id: "abc" } });

    const preflight = await app.fetch(
      new Request("https://example.test/v1/demo/abc", {
        headers: {
          "Access-Control-Request-Method": "POST",
          Origin: "https://servicewechat.com",
        },
        method: "OPTIONS",
      }),
      mockActionCtx(),
    );
    expect(preflight.status).toBe(204);
  });

  test("maps structured AppError instances to nested error envelope", async () => {
    const domain = createDomainRouter();

    domain.get("/rate-limit", () => {
      throw createAppError("RATE_LIMITED", "请求过于频繁");
    });
    domain.get("/missing", () => {
      throw createAppError("NOT_FOUND", "记录不存在");
    });

    const app = createApiRouter();
    app.route("/v1/demo", domain);

    const rateLimited = await app.fetch(
      new Request("https://example.test/v1/demo/rate-limit"),
      mockActionCtx(),
    );
    expect(rateLimited.status).toBe(429);
    expect(await rateLimited.json()).toEqual({
      error: {
        code: "RATE_LIMITED",
        message: "请求过于频繁",
      },
    });

    const missing = await app.fetch(
      new Request("https://example.test/v1/demo/missing"),
      mockActionCtx(),
    );
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({
      error: {
        code: "NOT_FOUND",
        message: "记录不存在",
      },
    });
  });

  test("maps unexpected errors to HTTP 500 without leaking internal details", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const domain = createDomainRouter();

    domain.get("/boom", () => {
      throw new Error("sensitive database string");
    });

    const app = createApiRouter();
    app.route("/v1/demo", domain);

    const response = await app.fetch(
      new Request("https://example.test/v1/demo/boom"),
      mockActionCtx(),
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: {
        code: "INTERNAL_ERROR",
        message: "Internal server error",
      },
    });
    expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
  });

  test("returns structured 404 JSON for unmatched paths", async () => {
    const app = createApiRouter();

    const response = await app.fetch(
      new Request("https://example.test/v1/does-not-exist"),
      mockActionCtx(),
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: {
        code: "NOT_FOUND",
        message: "Endpoint not found",
      },
    });
  });

  test("extracts bearer token and client metadata headers", async () => {
    const domain = createDomainRouter();

    domain.get("/meta", (c) => {
      return okData(c, {
        meta: getClientMetadata(c),
        token: extractBearerToken(c),
      });
    });

    const app = createApiRouter();
    app.route("/v1/demo", domain);

    const withCf = await app.fetch(
      new Request("https://example.test/v1/demo/meta", {
        headers: {
          Authorization: "Bearer tok_123",
          "cf-connecting-ip": "1.2.3.4",
          "user-agent": "WeChat/8.0",
        },
      }),
      mockActionCtx(),
    );
    expect(await withCf.json()).toEqual({
      data: {
        meta: { clientIp: "1.2.3.4", userAgent: "WeChat/8.0" },
        token: "tok_123",
      },
    });

    const withForwarded = await app.fetch(
      new Request("https://example.test/v1/demo/meta", {
        headers: {
          Authorization: "Basic abc",
          "x-forwarded-for": "5.6.7.8, 9.9.9.9",
        },
      }),
      mockActionCtx(),
    );
    expect(await withForwarded.json()).toEqual({
      data: {
        meta: { clientIp: "5.6.7.8", userAgent: "" },
        token: "",
      },
    });

    const withRealIp = await app.fetch(
      new Request("https://example.test/v1/demo/meta", {
        headers: { "x-real-ip": "10.0.0.1" },
      }),
      mockActionCtx(),
    );
    expect(await withRealIp.json()).toEqual({
      data: {
        meta: { clientIp: "10.0.0.1", userAgent: "" },
        token: "",
      },
    });
  });

  test("parses required and optional JSON bodies with Zod validation", async () => {
    const bodySchema = z.object({
      name: z.string().min(1, "姓名不能为空"),
    });
    const optionalSchema = z.object({
      note: z.string().optional(),
    });
    const domain = createDomainRouter();

    domain.post("/strict", async (c) => {
      const body = await parseJsonBody(c, bodySchema);

      return okData(c, body);
    });
    domain.post("/optional", async (c) => {
      const body = await parseOptionalJsonBody(c, optionalSchema);

      return okData(c, body);
    });

    const app = createApiRouter();
    app.route("/v1/demo", domain);

    const valid = await app.fetch(
      new Request("https://example.test/v1/demo/strict", {
        body: JSON.stringify({ name: "糯米" }),
        method: "POST",
      }),
      mockActionCtx(),
    );
    expect(valid.status).toBe(200);
    expect(await valid.json()).toEqual({ data: { name: "糯米" } });

    const invalidJson = await app.fetch(
      new Request("https://example.test/v1/demo/strict", {
        body: "{bad",
        method: "POST",
      }),
      mockActionCtx(),
    );
    expect(invalidJson.status).toBe(400);
    expect(await invalidJson.json()).toEqual({
      error: { code: "INVALID_JSON", message: "请求内容格式不正确" },
    });

    const validationFail = await app.fetch(
      new Request("https://example.test/v1/demo/strict", {
        body: JSON.stringify({ name: "" }),
        method: "POST",
      }),
      mockActionCtx(),
    );
    expect(validationFail.status).toBe(400);
    expect(await validationFail.json()).toEqual({
      error: { code: "VALIDATION_ERROR", message: "姓名不能为空" },
    });

    const emptyOptional = await app.fetch(
      new Request("https://example.test/v1/demo/optional", {
        body: "",
        method: "POST",
      }),
      mockActionCtx(),
    );
    expect(emptyOptional.status).toBe(200);
    expect(await emptyOptional.json()).toEqual({ data: {} });

    const badOptionalJson = await app.fetch(
      new Request("https://example.test/v1/demo/optional", {
        body: "{bad",
        method: "POST",
      }),
      mockActionCtx(),
    );
    expect(badOptionalJson.status).toBe(400);

    const badOptionalSchema = await app.fetch(
      new Request("https://example.test/v1/demo/optional", {
        body: JSON.stringify({ note: 123 }),
        method: "POST",
      }),
      mockActionCtx(),
    );
    expect(badOptionalSchema.status).toBe(400);

    const oversizedBody = JSON.stringify({ name: "a".repeat(1024 * 1024) });
    const oversizedStrict = await app.fetch(
      new Request("https://example.test/v1/demo/strict", {
        body: oversizedBody,
        method: "POST",
      }),
      mockActionCtx(),
    );
    expect(oversizedStrict.status).toBe(400);
    expect(await oversizedStrict.json()).toEqual({
      error: { code: "INVALID_JSON", message: "请求体过大" },
    });

    const oversizedOptional = await app.fetch(
      new Request("https://example.test/v1/demo/optional", {
        body: oversizedBody,
        method: "POST",
      }),
      mockActionCtx(),
    );
    expect(oversizedOptional.status).toBe(400);
    expect(await oversizedOptional.json()).toEqual({
      error: { code: "INVALID_JSON", message: "请求体过大" },
    });
  });

  test("enforces requireUserMiddleware and supports optionalUserMiddleware", async () => {
    const domain = createDomainRouter();

    domain.get("/protected", requireUserMiddleware, (c) => {
      return okData(c, { userId: getCurrentUser(c)._id });
    });
    domain.get("/optional", optionalUserMiddleware, (c) => {
      return okData(c, { userId: getOptionalUser(c)?._id ?? null });
    });
    domain.get("/missing-middleware", (c) => {
      return okData(c, { userId: getCurrentUser(c)._id });
    });

    const app = createApiRouter();
    app.route("/v1/demo", domain);

    const noToken = await app.fetch(
      new Request("https://example.test/v1/demo/protected"),
      mockActionCtx(),
    );
    expect(noToken.status).toBe(401);

    const expired = await app.fetch(
      new Request("https://example.test/v1/demo/protected", {
        headers: { Authorization: "Bearer expired_tok" },
      }),
      mockActionCtx(async () => null),
    );
    expect(expired.status).toBe(401);

    const disabled = await app.fetch(
      new Request("https://example.test/v1/demo/protected", {
        headers: { Authorization: "Bearer disabled_tok" },
      }),
      mockActionCtx(async () => ({
        ...activeUser,
        accountStatus: "DISABLED",
      })),
    );
    expect(disabled.status).toBe(403);

    const ok = await app.fetch(
      new Request("https://example.test/v1/demo/protected", {
        headers: { Authorization: "Bearer valid_tok" },
      }),
      mockActionCtx(async () => activeUser),
    );
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ data: { userId: "user_1" } });

    const optAnon = await app.fetch(
      new Request("https://example.test/v1/demo/optional"),
      mockActionCtx(),
    );
    expect(await optAnon.json()).toEqual({ data: { userId: null } });

    const optUser = await app.fetch(
      new Request("https://example.test/v1/demo/optional", {
        headers: { Authorization: "Bearer valid_tok" },
      }),
      mockActionCtx(async () => activeUser),
    );
    expect(await optUser.json()).toEqual({ data: { userId: "user_1" } });

    const noMw = await app.fetch(
      new Request("https://example.test/v1/demo/missing-middleware"),
      mockActionCtx(),
    );
    expect(noMw.status).toBe(401);
  });

  test("parses finite numeric and limit query parameters safely", () => {
    expect(parseFiniteQueryNumber(undefined)).toBeNull();
    expect(parseFiniteQueryNumber("")).toBeNull();
    expect(parseFiniteQueryNumber("   ")).toBeNull();
    expect(parseFiniteQueryNumber("abc")).toBeNull();
    expect(parseFiniteQueryNumber("Infinity")).toBeNull();
    expect(parseFiniteQueryNumber("NaN")).toBeNull();
    expect(parseFiniteQueryNumber(" 39.9929 ")).toBe(39.9929);
    expect(parseFiniteQueryNumber("-12.5")).toBe(-12.5);
    expect(parseFiniteQueryNumber("0")).toBe(0);

    expect(parseLimitQuery(undefined, 20)).toBe(20);
    expect(parseLimitQuery("invalid", 20)).toBe(20);
    expect(parseLimitQuery("0", 20)).toBe(20);
    expect(parseLimitQuery("-5", 20)).toBe(20);
    expect(parseLimitQuery("15.9", 20)).toBe(15);
    expect(parseLimitQuery("50", 20, { max: 50 })).toBe(50);
    expect(parseLimitQuery("51", 20, { max: 50 })).toBe(20);
    expect(parseLimitQuery("0", 20, { min: 0 })).toBe(0);
    expect(parseLimitQuery("-1", 20, { min: 0 })).toBe(20);
  });
});
