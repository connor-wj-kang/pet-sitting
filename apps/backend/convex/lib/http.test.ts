import { afterEach, describe, expect, test, vi } from "vitest";

import type { ActionCtx } from "../_generated/server";

import { createAppError } from "./errors";
import { createApiRouter, createDomainRouter } from "./http";

const mockActionCtx = {} as ActionCtx;

describe("lib/http", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("mounts domain routers and returns JSON responses", async () => {
    const domain = createDomainRouter();

    domain.get("/:id", (c) => {
      return c.json({ id: c.req.param("id") }, 200);
    });

    const app = createApiRouter();
    app.route("/v1/demo", domain);

    const response = await app.fetch(
      new Request("https://example.test/v1/demo/abc"),
      mockActionCtx,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: "abc" });
  });

  test("maps structured AppError instances to semantic HTTP statuses", async () => {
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
      mockActionCtx,
    );
    expect(rateLimited.status).toBe(429);
    expect(await rateLimited.json()).toEqual({
      code: "RATE_LIMITED",
      message: "请求过于频繁",
    });

    const missing = await app.fetch(
      new Request("https://example.test/v1/demo/missing"),
      mockActionCtx,
    );
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({
      code: "NOT_FOUND",
      message: "记录不存在",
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
      mockActionCtx,
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      code: "INTERNAL_ERROR",
      message: "Internal server error",
    });
    expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
  });

  test("returns structured 404 JSON for unmatched paths", async () => {
    const app = createApiRouter();

    const response = await app.fetch(
      new Request("https://example.test/v1/does-not-exist"),
      mockActionCtx,
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      code: "NOT_FOUND",
      message: "Endpoint not found",
    });
  });
});
