import type { FunctionReference } from "convex/server";

import { getFunctionName } from "convex/server";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";

import { internal } from "../_generated/api";
import { buildOrderStatusPayload, DEFAULT_SUBSCRIBE_TEMPLATES } from "./model";
import {
  deliverSubscribeMessage,
  getWeChatSubscribeAccessToken,
  parseWeChatSubscribeConfig,
  runDeliverSubscribeMessage,
  sendWeChatSubscribeMessage,
} from "./node";

const readFetchUrl = (input: Request | string | URL): string => {
  if (typeof input === "string") {
    return input;
  }

  if (input instanceof URL) {
    return input.toString();
  }

  return input.url;
};

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json" },
    status,
  });

const createMockActionCtx = (options: {
  cachedToken?: null | { accessToken: string; expiresAt: number };
  delivery?: null | {
    deliveryId: Id<"notificationDeliveries">;
    eventType: string;
    openId: string;
    page: string;
    payload: Record<string, { value: string }>;
    status: "FAILED" | "QUEUED" | "SENT" | "SKIPPED";
    templateId: string;
    templateKey: "AUDIT_RESULT" | "ORDER_STATUS" | "UNREAD_MESSAGE";
    userId: Id<"users">;
  };
}) => {
  let cachedToken = options.cachedToken ?? null;
  const mutationCalls: Array<{ args: unknown; fnName: string }> = [];

  const ctx: Pick<ActionCtx, "runMutation" | "runQuery"> = {
    runMutation: vi.fn(async (fn: unknown, args: unknown) => {
      const fnName = getFunctionName(
        fn as FunctionReference<"mutation", "internal">,
      );

      mutationCalls.push({ args, fnName });

      if (
        fnName === getFunctionName(internal.community.ops.upsertWeChatToken)
      ) {
        const record = args as { accessToken: string; expiresAt: number };

        cachedToken = {
          accessToken: record.accessToken,
          expiresAt: record.expiresAt,
        };
      }

      if (
        fnName === getFunctionName(internal.community.ops.invalidateWeChatToken)
      ) {
        cachedToken = null;
      }

      return true;
    }) as ActionCtx["runMutation"],
    runQuery: vi.fn(async (fn: unknown) => {
      const fnName = getFunctionName(
        fn as FunctionReference<"query", "internal">,
      );

      if (
        fnName === getFunctionName(internal.community.ops.getCachedWeChatToken)
      ) {
        return cachedToken;
      }

      if (
        fnName ===
        getFunctionName(internal.notifications.ops.getDeliveryForSend)
      ) {
        return options.delivery ?? null;
      }

      return null;
    }) as ActionCtx["runQuery"],
  };

  return { ctx, mutationCalls };
};

const DELIVERY_ID = "delivery_test_1" as Id<"notificationDeliveries">;
const USER_ID = "user_test_1" as Id<"users">;

const BASE_CONFIG = {
  apiBaseUrl: "https://wx.mock",
  appId: "wx_test_appid",
  appSecret: "wx_test_secret",
  miniprogramState: "formal" as const,
};

const SAMPLE_DELIVERY = {
  deliveryId: DELIVERY_ID,
  eventType: "ORDER_CHECKED_IN",
  openId: "wx_openid_real_001",
  page: "pages/owner/order/index?id=order_1",
  payload: buildOrderStatusPayload({
    hint: "已签到",
    now: Date.UTC(2026, 11, 12, 9, 30, 0),
    serviceName: "上门喂养·糯米",
    status: "已上门签到",
  }),
  status: "QUEUED" as const,
  templateId: DEFAULT_SUBSCRIBE_TEMPLATES.ORDER_STATUS,
  templateKey: "ORDER_STATUS" as const,
  userId: USER_ID,
};

describe("notifications/node WeChat subscribe client", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test("parses subscribe config with defaults and fallbacks", () => {
    expect(parseWeChatSubscribeConfig({})).toBeNull();
    expect(
      parseWeChatSubscribeConfig({
        WECHAT_APP_ID: "wx123",
      }),
    ).toBeNull();

    expect(
      parseWeChatSubscribeConfig({
        WECHAT_APP_ID: " wx123 ",
        WECHAT_APP_SECRET: " sec456 ",
      }),
    ).toEqual({
      apiBaseUrl: "https://api.weixin.qq.com",
      appId: "wx123",
      appSecret: "sec456",
      miniprogramState: "formal",
    });

    expect(
      parseWeChatSubscribeConfig({
        WECHAT_APP_ID: "wx123",
        WECHAT_APP_SECRET: "sec456",
        WECHAT_CONTENT_SECURITY_API_BASE_URL: "https://proxy.wx.test///",
        WECHAT_MINIPROGRAM_STATE: "TRIAL",
      }),
    ).toEqual({
      apiBaseUrl: "https://proxy.wx.test",
      appId: "wx123",
      appSecret: "sec456",
      miniprogramState: "trial",
    });

    expect(
      parseWeChatSubscribeConfig({
        WECHAT_APP_ID: "wx123",
        WECHAT_APP_SECRET: "sec456",
        WECHAT_MINIPROGRAM_STATE: "developer",
        WECHAT_SUBSCRIBE_API_BASE_URL: "https://sub.wx.test/",
      }),
    ).toEqual({
      apiBaseUrl: "https://sub.wx.test",
      appId: "wx123",
      appSecret: "sec456",
      miniprogramState: "developer",
    });
  });

  test("fetches, caches, and validates access tokens", async () => {
    const now = Date.UTC(2026, 11, 12, 9, 0, 0);
    const { ctx: cachedCtx } = createMockActionCtx({
      cachedToken: { accessToken: "cached_tok", expiresAt: now + 3600_000 },
    });
    const unusedFetch = vi.fn();

    await expect(
      getWeChatSubscribeAccessToken(
        cachedCtx,
        BASE_CONFIG,
        now,
        unusedFetch as typeof fetch,
      ),
    ).resolves.toBe("cached_tok");
    expect(unusedFetch).not.toHaveBeenCalled();

    const { ctx: freshCtx, mutationCalls } = createMockActionCtx({});
    const okFetch = vi.fn(async () =>
      jsonResponse({ access_token: "fresh_tok", expires_in: 0 }),
    );

    await expect(
      getWeChatSubscribeAccessToken(
        freshCtx,
        BASE_CONFIG,
        now,
        okFetch as typeof fetch,
      ),
    ).resolves.toBe("fresh_tok");
    expect(mutationCalls).toHaveLength(1);

    const { ctx: httpErrCtx } = createMockActionCtx({});

    await expect(
      getWeChatSubscribeAccessToken(
        httpErrCtx,
        BASE_CONFIG,
        now,
        vi.fn(async () => jsonResponse({}, 502)) as typeof fetch,
      ),
    ).rejects.toThrow("HTTP 502");

    const { ctx: nonObjCtx } = createMockActionCtx({});

    await expect(
      getWeChatSubscribeAccessToken(
        nonObjCtx,
        BASE_CONFIG,
        now,
        vi.fn(async () => jsonResponse("bad")) as typeof fetch,
      ),
    ).rejects.toThrow("not an object");

    const { ctx: errcodeCtx } = createMockActionCtx({});

    await expect(
      getWeChatSubscribeAccessToken(
        errcodeCtx,
        BASE_CONFIG,
        now,
        vi.fn(async () =>
          jsonResponse({ errcode: 40013, errmsg: "invalid appid" }),
        ) as typeof fetch,
      ),
    ).rejects.toThrow("40013 invalid appid");
  });

  test("sends subscribe message and retries once on expired access_token", async () => {
    const now = Date.UTC(2026, 11, 12, 9, 0, 0);
    const { ctx, mutationCalls } = createMockActionCtx({
      cachedToken: { accessToken: "stale_tok", expiresAt: now + 3600_000 },
    });

    let sendCalls = 0;
    const fetchFn: typeof fetch = vi.fn(
      async (input: Request | string | URL) => {
        const url = readFetchUrl(input);

        if (url.includes("/cgi-bin/token")) {
          return jsonResponse({ access_token: "new_tok", expires_in: 7200 });
        }

        sendCalls += 1;

        if (sendCalls === 1) {
          return jsonResponse({ errcode: 40001, errmsg: "invalid credential" });
        }

        return jsonResponse({ errcode: 0, errmsg: "ok" });
      },
    );

    const result = await sendWeChatSubscribeMessage(
      ctx,
      BASE_CONFIG,
      {
        openId: SAMPLE_DELIVERY.openId,
        page: SAMPLE_DELIVERY.page,
        payload: SAMPLE_DELIVERY.payload,
        templateId: SAMPLE_DELIVERY.templateId,
      },
      now,
      fetchFn,
    );

    expect(result).toEqual({ errcode: 0, errmsg: "ok" });
    expect(sendCalls).toBe(2);
    expect(
      mutationCalls.some(
        (call) =>
          call.fnName ===
          getFunctionName(internal.community.ops.invalidateWeChatToken),
      ),
    ).toBe(true);

    const { ctx: rejectBothCtx } = createMockActionCtx({
      cachedToken: { accessToken: "stale_tok", expiresAt: now + 3600_000 },
    });

    await expect(
      sendWeChatSubscribeMessage(
        rejectBothCtx,
        BASE_CONFIG,
        {
          openId: SAMPLE_DELIVERY.openId,
          page: SAMPLE_DELIVERY.page,
          payload: SAMPLE_DELIVERY.payload,
          templateId: SAMPLE_DELIVERY.templateId,
        },
        now,
        vi.fn(async (input: Request | string | URL) => {
          if (readFetchUrl(input).includes("/cgi-bin/token")) {
            return jsonResponse({ access_token: "new_tok", expires_in: 7200 });
          }

          return jsonResponse({ errcode: 42001, errmsg: "expired" });
        }),
      ),
    ).resolves.toEqual({ errcode: 42001, errmsg: "expired" });

    const { ctx: httpFailCtx } = createMockActionCtx({
      cachedToken: { accessToken: "tok", expiresAt: now + 3600_000 },
    });

    await expect(
      sendWeChatSubscribeMessage(
        httpFailCtx,
        BASE_CONFIG,
        {
          openId: SAMPLE_DELIVERY.openId,
          page: SAMPLE_DELIVERY.page,
          payload: SAMPLE_DELIVERY.payload,
          templateId: SAMPLE_DELIVERY.templateId,
        },
        now,
        vi.fn(async () => jsonResponse({}, 500)) as typeof fetch,
      ),
    ).rejects.toThrow("HTTP 500");

    const { ctx: badJsonCtx } = createMockActionCtx({
      cachedToken: { accessToken: "tok", expiresAt: now + 3600_000 },
    });

    await expect(
      sendWeChatSubscribeMessage(
        badJsonCtx,
        BASE_CONFIG,
        {
          openId: SAMPLE_DELIVERY.openId,
          page: SAMPLE_DELIVERY.page,
          payload: SAMPLE_DELIVERY.payload,
          templateId: SAMPLE_DELIVERY.templateId,
        },
        now,
        vi.fn(async () => jsonResponse([])) as typeof fetch,
      ),
    ).rejects.toThrow("not an object");
  });

  test("runDeliverSubscribeMessage handles all delivery outcomes and retries", async () => {
    const now = Date.UTC(2026, 11, 12, 9, 0, 0);

    const { ctx: missingCtx } = createMockActionCtx({ delivery: null });

    expect(
      await runDeliverSubscribeMessage(missingCtx, {
        config: BASE_CONFIG,
        deliveryId: DELIVERY_ID,
        nowMs: now,
      }),
    ).toEqual({
      errcode: 0,
      errmsg: "delivery record not found",
      status: "SKIPPED",
    });

    const { ctx: finalizedCtx } = createMockActionCtx({
      delivery: { ...SAMPLE_DELIVERY, status: "SENT" },
    });

    expect(
      await runDeliverSubscribeMessage(finalizedCtx, {
        config: BASE_CONFIG,
        deliveryId: DELIVERY_ID,
        nowMs: now,
      }),
    ).toEqual({
      errcode: 0,
      errmsg: "already finalized",
      status: "SENT",
    });

    const { ctx: noConfigCtx } = createMockActionCtx({
      delivery: SAMPLE_DELIVERY,
    });

    expect(
      await runDeliverSubscribeMessage(noConfigCtx, {
        config: null,
        deliveryId: DELIVERY_ID,
        nowMs: now,
      }),
    ).toEqual({
      errcode: 0,
      errmsg: "wechat subscribe credentials not configured",
      status: "SKIPPED",
    });

    const { ctx: devOpenIdCtx } = createMockActionCtx({
      delivery: { ...SAMPLE_DELIVERY, openId: "dev:device_123" },
    });

    expect(
      await runDeliverSubscribeMessage(devOpenIdCtx, {
        config: BASE_CONFIG,
        deliveryId: DELIVERY_ID,
        nowMs: now,
      }),
    ).toEqual({
      errcode: 0,
      errmsg: "recipient has dev or empty openId",
      status: "SKIPPED",
    });

    const { ctx: okCtx } = createMockActionCtx({
      cachedToken: { accessToken: "tok", expiresAt: now + 3600_000 },
      delivery: SAMPLE_DELIVERY,
    });

    expect(
      await runDeliverSubscribeMessage(okCtx, {
        config: BASE_CONFIG,
        deliveryId: DELIVERY_ID,
        fetchFn: vi.fn(async () => jsonResponse({ errcode: 0, errmsg: "ok" })),
        nowMs: now,
      }),
    ).toEqual({ errcode: 0, errmsg: "ok", status: "SENT" });

    const { ctx: refusedCtx, mutationCalls: refusedMutations } =
      createMockActionCtx({
        cachedToken: { accessToken: "tok", expiresAt: now + 3600_000 },
        delivery: SAMPLE_DELIVERY,
      });

    expect(
      await runDeliverSubscribeMessage(refusedCtx, {
        config: BASE_CONFIG,
        deliveryId: DELIVERY_ID,
        fetchFn: vi.fn(async () =>
          jsonResponse({ errcode: 43101, errmsg: "user refuse" }),
        ),
        nowMs: now,
      }),
    ).toEqual({ errcode: 43101, errmsg: "user refuse", status: "SKIPPED" });
    expect(refusedMutations[0]?.args).toMatchObject({
      resetUserQuota: true,
      status: "SKIPPED",
    });

    const { ctx: permFailCtx } = createMockActionCtx({
      cachedToken: { accessToken: "tok", expiresAt: now + 3600_000 },
      delivery: SAMPLE_DELIVERY,
    });

    expect(
      await runDeliverSubscribeMessage(permFailCtx, {
        config: BASE_CONFIG,
        deliveryId: DELIVERY_ID,
        fetchFn: vi.fn(async () =>
          jsonResponse({ errcode: 47003, errmsg: "argument invalid" }),
        ),
        nowMs: now,
      }),
    ).toEqual({
      errcode: 47003,
      errmsg: "argument invalid",
      status: "FAILED",
    });

    const { ctx: retryErrCtx } = createMockActionCtx({
      cachedToken: { accessToken: "tok", expiresAt: now + 3600_000 },
      delivery: SAMPLE_DELIVERY,
    });

    await expect(
      runDeliverSubscribeMessage(retryErrCtx, {
        config: BASE_CONFIG,
        deliveryId: DELIVERY_ID,
        fetchFn: vi.fn(async () =>
          jsonResponse({ errcode: -1, errmsg: "system busy" }),
        ),
        nowMs: now,
      }),
    ).rejects.toThrow("retryable error -1");

    const { ctx: netErrCtx, mutationCalls: netMutations } = createMockActionCtx(
      {
        cachedToken: { accessToken: "tok", expiresAt: now + 3600_000 },
        delivery: SAMPLE_DELIVERY,
      },
    );

    await expect(
      runDeliverSubscribeMessage(netErrCtx, {
        config: BASE_CONFIG,
        deliveryId: DELIVERY_ID,
        fetchFn: vi.fn(async () => {
          throw new Error("socket timeout");
        }),
        nowMs: now,
      }),
    ).rejects.toThrow("socket timeout");
    expect(netMutations[0]?.args).toMatchObject({
      errmsg: "socket timeout",
      status: "FAILED",
    });
  });

  test("deliverSubscribeMessage internalAction handler is registered", () => {
    expect(deliverSubscribeMessage).toBeDefined();
  });
});
