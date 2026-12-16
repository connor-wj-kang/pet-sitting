import type { FunctionReference } from "convex/server";

import { getFunctionName } from "convex/server";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { ActionCtx } from "../_generated/server";
import type { FetchLike } from "./client";

import { internal } from "../_generated/api";
import { createTestConvex } from "../test.setup";
import {
  callWeChatApiWithTokenRetry,
  fetchWeChatWithTimeout,
  getWeChatAccessToken,
  isInvalidWeChatTokenErrcode,
  parseWeChatClientConfig,
  readWeChatAppConfigFromEnv,
  weChatApiStatusSchema,
  weChatIntSchema,
  weChatJsonRecordSchema,
  weChatStringSchema,
} from "./client";

const BASE_CONFIG = {
  apiBaseUrl: "https://wx.test",
  appId: "wx-id",
  appSecret: "wx-sec",
};

describe("wechat/ops token cache mutations and queries", () => {
  test("gets, upserts, respects safety margin, and conditionally invalidates tokens", async () => {
    const t = createTestConvex();
    const now = Date.UTC(2026, 11, 10, 6, 0, 0);

    expect(
      await t.query(internal.wechat.ops.getCachedWeChatToken, {
        key: "miniprogram",
        now,
      }),
    ).toBeNull();

    await t.mutation(internal.wechat.ops.upsertWeChatToken, {
      accessToken: "tok-1",
      expiresAt: now + 7_200_000,
      key: "miniprogram",
      now,
    });
    expect(
      await t.query(internal.wechat.ops.getCachedWeChatToken, {
        key: "miniprogram",
        now,
      }),
    ).toEqual({ accessToken: "tok-1", expiresAt: now + 7_200_000 });

    await t.mutation(internal.wechat.ops.upsertWeChatToken, {
      accessToken: "tok-2",
      expiresAt: now + 120_000,
      key: "miniprogram",
      now,
    });
    expect(
      await t.query(internal.wechat.ops.getCachedWeChatToken, {
        key: "miniprogram",
        now: now + 70_000,
      }),
    ).toBeNull();

    await t.mutation(internal.wechat.ops.invalidateWeChatToken, {
      accessToken: "tok-wrong",
      key: "miniprogram",
    });
    expect(
      await t.query(internal.wechat.ops.getCachedWeChatToken, {
        key: "miniprogram",
        now,
      }),
    ).toEqual({ accessToken: "tok-2", expiresAt: now + 120_000 });

    await t.mutation(internal.wechat.ops.invalidateWeChatToken, {
      accessToken: "tok-2",
      key: "miniprogram",
    });
    expect(
      await t.query(internal.wechat.ops.getCachedWeChatToken, {
        key: "miniprogram",
        now,
      }),
    ).toBeNull();

    await t.mutation(internal.wechat.ops.upsertWeChatToken, {
      accessToken: "",
      expiresAt: now + 7_200_000,
      key: "empty-key",
      now,
    });
    expect(
      await t.query(internal.wechat.ops.getCachedWeChatToken, {
        key: "empty-key",
        now,
      }),
    ).toBeNull();
  });
});

describe("wechat/client shared V8 access-token and API retry helpers", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test("parses Zod schemas, client config, token error codes, and aborts timed-out requests", async () => {
    expect(weChatJsonRecordSchema.safeParse({ ok: true }).success).toBe(true);
    expect(weChatJsonRecordSchema.safeParse([]).success).toBe(false);
    expect(weChatJsonRecordSchema.safeParse(null).success).toBe(false);

    expect(weChatStringSchema.parse("  hi ")).toBe("hi");
    expect(weChatStringSchema.parse(123)).toBe("123");
    expect(weChatStringSchema.parse(false)).toBe("");

    expect(weChatIntSchema.parse(42.9)).toBe(42);
    expect(weChatIntSchema.parse(" 40001 ")).toBe(40001);
    expect(weChatIntSchema.parse("not-int")).toBe(0);
    expect(weChatIntSchema.parse(undefined)).toBe(0);

    expect(
      weChatApiStatusSchema.parse({ errcode: "40001", errmsg: "x" }),
    ).toEqual({ errcode: 40001, errmsg: "x" });

    expect(parseWeChatClientConfig({})).toBeNull();
    expect(
      parseWeChatClientConfig({
        apiBaseUrl: "https://proxy.wx.test///",
        appId: " wx1 ",
        appSecret: " sec1 ",
      }),
    ).toEqual({
      apiBaseUrl: "https://proxy.wx.test",
      appId: "wx1",
      appSecret: "sec1",
    });

    vi.stubEnv("WECHAT_APP_ID", "");
    vi.stubEnv("WECHAT_APP_SECRET", "");
    expect(readWeChatAppConfigFromEnv()).toBeNull();

    vi.stubEnv("WECHAT_APP_ID", "wx-env");
    vi.stubEnv("WECHAT_APP_SECRET", "sec-env");
    expect(readWeChatAppConfigFromEnv("   ", "https://alt.wx.test/")).toEqual({
      apiBaseUrl: "https://alt.wx.test",
      appId: "wx-env",
      appSecret: "sec-env",
    });

    expect(isInvalidWeChatTokenErrcode(40001)).toBe(true);
    expect(isInvalidWeChatTokenErrcode(42001)).toBe(true);
    expect(isInvalidWeChatTokenErrcode(40014)).toBe(true);
    expect(isInvalidWeChatTokenErrcode(0)).toBe(false);

    let aborted = false;

    await expect(
      fetchWeChatWithTimeout(
        async (_url, init) =>
          await new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              aborted = true;
              reject(new Error("wechat timeout"));
            });
          }),
        "https://wx.test/slow",
        { method: "GET" },
        5,
      ),
    ).rejects.toThrow(/wechat timeout/);
    expect(aborted).toBe(true);
  });

  test("fetches, caches, invalidates, and retries WeChat API calls against real convex-test ops", async () => {
    const t = createTestConvex();
    const now = Date.UTC(2026, 11, 10, 8, 0, 0);
    const liveCtx: Pick<ActionCtx, "runMutation" | "runQuery"> = {
      runMutation: t.mutation.bind(t) as ActionCtx["runMutation"],
      runQuery: t.query.bind(t) as ActionCtx["runQuery"],
    };

    let tokenCalls = 0;
    let apiCalls = 0;

    const retryFetch: FetchLike = async (url) => {
      const target = String(url);

      if (target.includes("/cgi-bin/token")) {
        tokenCalls += 1;

        return Response.json({
          access_token: `live-tok-${String(tokenCalls)}`,
          expires_in: tokenCalls === 1 ? 0 : 7200,
        });
      }

      apiCalls += 1;

      if (apiCalls === 1) {
        return Response.json({ errcode: 40001, errmsg: "expired token" });
      }

      return Response.json({ errcode: 0, errmsg: "ok", trace_id: "tr-1" });
    };

    const firstResult = await callWeChatApiWithTokenRetry(
      liveCtx,
      BASE_CONFIG,
      {
        errorLabel: "wechat content security",
        path: "/wxa/msg_sec_check",
        payload: { content: "hello" },
      },
      now,
      retryFetch,
    );

    expect(firstResult).toEqual({ errcode: 0, errmsg: "ok", trace_id: "tr-1" });
    expect(tokenCalls).toBe(2);
    expect(apiCalls).toBe(2);

    const secondResult = await callWeChatApiWithTokenRetry(
      liveCtx,
      BASE_CONFIG,
      {
        errorLabel: "wechat content security",
        path: "/wxa/msg_sec_check",
        payload: { content: "cached" },
      },
      now,
      retryFetch,
    );

    expect(secondResult).toEqual({
      errcode: 0,
      errmsg: "ok",
      trace_id: "tr-1",
    });
    expect(tokenCalls).toBe(2);
    expect(apiCalls).toBe(3);

    const cached = await t.query(internal.wechat.ops.getCachedWeChatToken, {
      key: "miniprogram",
      now,
    });

    expect(cached?.accessToken).toBe("live-tok-2");
  });

  test("validates token and API HTTP/JSON error branches and double-expiry responses", async () => {
    const now = Date.UTC(2026, 11, 10, 9, 0, 0);
    let cachedToken: null | { accessToken: string; expiresAt: number } = null;
    const mutationNames: string[] = [];

    const mockCtx: Pick<ActionCtx, "runMutation" | "runQuery"> = {
      runMutation: vi.fn(async (fn: unknown, args: unknown) => {
        const fnName = getFunctionName(
          fn as FunctionReference<"mutation", "internal">,
        );

        mutationNames.push(fnName);

        if (fnName === getFunctionName(internal.wechat.ops.upsertWeChatToken)) {
          const rec = args as { accessToken: string; expiresAt: number };

          cachedToken = {
            accessToken: rec.accessToken,
            expiresAt: rec.expiresAt,
          };
        } else if (
          fnName === getFunctionName(internal.wechat.ops.invalidateWeChatToken)
        ) {
          cachedToken = null;
        }

        return null;
      }) as ActionCtx["runMutation"],
      runQuery: vi.fn(async () => cachedToken),
    };

    await expect(
      getWeChatAccessToken(
        mockCtx,
        BASE_CONFIG,
        now,
        async () => new Response("err", { status: 502 }),
      ),
    ).rejects.toThrow(/HTTP 502/);

    await expect(
      getWeChatAccessToken(mockCtx, BASE_CONFIG, now, async () =>
        Response.json("not-object"),
      ),
    ).rejects.toThrow(/not an object/);

    await expect(
      getWeChatAccessToken(mockCtx, BASE_CONFIG, now, async () =>
        Response.json({ errcode: 40013, errmsg: "invalid appid" }),
      ),
    ).rejects.toThrow(/40013 invalid appid/);

    cachedToken = { accessToken: "stale-tok", expiresAt: now + 3_600_000 };

    await expect(
      callWeChatApiWithTokenRetry(
        mockCtx,
        BASE_CONFIG,
        {
          errorLabel: "wechat subscribe",
          httpErrorLabel: "wechat subscribe send",
          path: "/cgi-bin/message/subscribe/send",
          payload: {},
        },
        now,
        async () => new Response("fail", { status: 503 }),
      ),
    ).rejects.toThrow(/wechat subscribe send returned HTTP 503/);

    await expect(
      callWeChatApiWithTokenRetry(
        mockCtx,
        BASE_CONFIG,
        {
          errorLabel: "wechat subscribe",
          path: "/cgi-bin/message/subscribe/send",
          payload: {},
        },
        now,
        async () => Response.json([]),
      ),
    ).rejects.toThrow(
      /decode wechat subscribe response: payload is not an object/,
    );

    const doubleExpired = await callWeChatApiWithTokenRetry(
      mockCtx,
      BASE_CONFIG,
      {
        errorLabel: "wechat subscribe",
        path: "/cgi-bin/message/subscribe/send",
        payload: {},
      },
      now,
      async (url) => {
        if (String(url).includes("/cgi-bin/token")) {
          return Response.json({ access_token: "refreshed", expires_in: 7200 });
        }

        return Response.json({ errcode: 42001, errmsg: "expired" });
      },
    );

    expect(doubleExpired).toEqual({ errcode: 42001, errmsg: "expired" });
    expect(mutationNames).toContain(
      getFunctionName(internal.wechat.ops.invalidateWeChatToken),
    );
  });
});
