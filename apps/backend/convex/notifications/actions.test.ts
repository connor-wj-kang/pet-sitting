import type { WorkId } from "@convex-dev/workpool";
import type { FunctionReference } from "convex/server";

import { getFunctionName } from "convex/server";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import type { FetchLike } from "../wechat/client";

import { internal } from "../_generated/api";
import { cancelAllWorkpools } from "../lib/workpool";
import { createTestConvex, createTestUserSession } from "../test.setup";
import {
  parseWeChatSubscribeConfig,
  runDeliverSubscribeMessage,
  sendWeChatSubscribeMessage,
} from "./actions";
import { dispatchSubscribeNotification } from "./dispatch";
import { buildOrderStatusPayload, DEFAULT_SUBSCRIBE_TEMPLATES } from "./model";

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

      if (fnName === getFunctionName(internal.wechat.ops.upsertWeChatToken)) {
        const record = args as { accessToken: string; expiresAt: number };

        cachedToken = {
          accessToken: record.accessToken,
          expiresAt: record.expiresAt,
        };
      }

      if (
        fnName === getFunctionName(internal.wechat.ops.invalidateWeChatToken)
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
        fnName === getFunctionName(internal.wechat.ops.getCachedWeChatToken)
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
const MOCK_WORK_ID = "work_notif_1" as WorkId;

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

describe("notifications/actions V8 WeChat subscribe client", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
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

  test("sends subscribe message and retries once on expired access_token via wechat/client", async () => {
    const now = Date.UTC(2026, 11, 12, 9, 0, 0);
    const { ctx, mutationCalls } = createMockActionCtx({
      cachedToken: { accessToken: "stale_tok", expiresAt: now + 3_600_000 },
    });

    let sendCalls = 0;
    const fetchFn: FetchLike = vi.fn(async (input) => {
      const url = String(input);

      if (url.includes("/cgi-bin/token")) {
        return Response.json({ access_token: "new_tok", expires_in: 7200 });
      }

      sendCalls += 1;

      if (sendCalls === 1) {
        return Response.json({ errcode: 40001, errmsg: "invalid credential" });
      }

      return Response.json({ errcode: 0, errmsg: "ok" });
    });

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
          getFunctionName(internal.wechat.ops.invalidateWeChatToken),
      ),
    ).toBe(true);

    const { ctx: rejectBothCtx } = createMockActionCtx({
      cachedToken: { accessToken: "stale_tok", expiresAt: now + 3_600_000 },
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
        vi.fn(async (input) => {
          if (String(input).includes("/cgi-bin/token")) {
            return Response.json({ access_token: "new_tok", expires_in: 7200 });
          }

          return Response.json({ errcode: 42001, errmsg: "expired" });
        }),
      ),
    ).resolves.toEqual({ errcode: 42001, errmsg: "expired" });

    const { ctx: httpFailCtx } = createMockActionCtx({
      cachedToken: { accessToken: "tok", expiresAt: now + 3_600_000 },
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
        vi.fn(async () => Response.json({}, { status: 500 })),
      ),
    ).rejects.toThrow("HTTP 500");

    const { ctx: badJsonCtx } = createMockActionCtx({
      cachedToken: { accessToken: "tok", expiresAt: now + 3_600_000 },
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
        vi.fn(async () => Response.json([])),
      ),
    ).rejects.toThrow("not an object");
  });

  test("runDeliverSubscribeMessage handles all delivery outcomes and delegates transient failures to Workpool retries", async () => {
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
      cachedToken: { accessToken: "tok", expiresAt: now + 3_600_000 },
      delivery: SAMPLE_DELIVERY,
    });

    expect(
      await runDeliverSubscribeMessage(okCtx, {
        config: BASE_CONFIG,
        deliveryId: DELIVERY_ID,
        fetchFn: vi.fn(async () => Response.json({ errcode: 0, errmsg: "ok" })),
        nowMs: now,
      }),
    ).toEqual({ errcode: 0, errmsg: "ok", status: "SENT" });

    const { ctx: refusedCtx, mutationCalls: refusedMutations } =
      createMockActionCtx({
        cachedToken: { accessToken: "tok", expiresAt: now + 3_600_000 },
        delivery: SAMPLE_DELIVERY,
      });

    expect(
      await runDeliverSubscribeMessage(refusedCtx, {
        config: BASE_CONFIG,
        deliveryId: DELIVERY_ID,
        fetchFn: vi.fn(async () =>
          Response.json({ errcode: 43101, errmsg: "user refuse" }),
        ),
        nowMs: now,
      }),
    ).toEqual({ errcode: 43101, errmsg: "user refuse", status: "SKIPPED" });
    expect(refusedMutations[0]?.args).toMatchObject({
      resetUserQuota: true,
      status: "SKIPPED",
    });

    const { ctx: permFailCtx } = createMockActionCtx({
      cachedToken: { accessToken: "tok", expiresAt: now + 3_600_000 },
      delivery: SAMPLE_DELIVERY,
    });

    expect(
      await runDeliverSubscribeMessage(permFailCtx, {
        config: BASE_CONFIG,
        deliveryId: DELIVERY_ID,
        fetchFn: vi.fn(async () =>
          Response.json({ errcode: 47003, errmsg: "argument invalid" }),
        ),
        nowMs: now,
      }),
    ).toEqual({
      errcode: 47003,
      errmsg: "argument invalid",
      status: "FAILED",
    });

    const { ctx: retryErrCtx, mutationCalls: retryMutations } =
      createMockActionCtx({
        cachedToken: { accessToken: "tok", expiresAt: now + 3_600_000 },
        delivery: SAMPLE_DELIVERY,
      });

    await expect(
      runDeliverSubscribeMessage(retryErrCtx, {
        config: BASE_CONFIG,
        deliveryId: DELIVERY_ID,
        fetchFn: vi.fn(async () =>
          Response.json({ errcode: -1, errmsg: "system busy" }),
        ),
        nowMs: now,
      }),
    ).rejects.toThrow("retryable error -1");
    expect(retryMutations).toHaveLength(0);

    const { ctx: netErrCtx, mutationCalls: netMutations } = createMockActionCtx(
      {
        cachedToken: { accessToken: "tok", expiresAt: now + 3_600_000 },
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
    expect(netMutations).toHaveLength(0);
  });

  test("executes deliverSubscribeMessage and onDeliveryComplete terminal failure recording end-to-end", async () => {
    const now = Date.UTC(2026, 11, 12, 10, 0, 0);

    vi.setSystemTime(now);
    const t = createTestConvex();
    const { userId } = await createTestUserSession(t, {
      now,
      user: { name: "订阅测试用户", openId: "wx_real_openid_e2e" },
    });

    await t.mutation(internal.notifications.ops.recordSubscriptions, {
      now,
      results: {
        [DEFAULT_SUBSCRIBE_TEMPLATES.ORDER_STATUS]: "accept",
      },
      userId,
    });
    await t.mutation(internal.notifications.ops.recordSubscriptions, {
      now,
      results: {
        [DEFAULT_SUBSCRIBE_TEMPLATES.ORDER_STATUS]: "accept",
      },
      userId,
    });

    const deliveryId = await t.run(async (ctx) => {
      return await dispatchSubscribeNotification(ctx, {
        eventType: "ORDER_CHECKED_IN",
        now,
        page: "pages/owner/order/index?id=order_e2e",
        payload: buildOrderStatusPayload({
          hint: "宠托师已上门",
          now,
          serviceName: "上门喂养",
          status: "已上门签到",
        }),
        templateKey: "ORDER_STATUS",
        userId,
      });
    });

    const failedDeliveryId = await t.run(async (ctx) => {
      return await dispatchSubscribeNotification(ctx, {
        eventType: "ORDER_CHECKED_IN",
        now,
        page: "pages/owner/order/index?id=order_fail",
        payload: buildOrderStatusPayload({
          hint: "重试失败测试",
          now,
          serviceName: "上门喂养",
          status: "已上门签到",
        }),
        templateKey: "ORDER_STATUS",
        userId,
      });
    });

    if (deliveryId === null || failedDeliveryId === null) {
      throw new Error("Expected delivery IDs");
    }

    await t.run(async (ctx) => {
      await cancelAllWorkpools(ctx);
    });

    vi.stubEnv("WECHAT_APP_ID", "wx_e2e_id");
    vi.stubEnv("WECHAT_APP_SECRET", "wx_e2e_secret");
    vi.stubEnv("WECHAT_SUBSCRIBE_API_BASE_URL", "https://wx.mock");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL) => {
        if (String(url).includes("/cgi-bin/token")) {
          return Response.json({ access_token: "e2e_tok", expires_in: 7200 });
        }

        return Response.json({ errcode: 0, errmsg: "ok" });
      }),
    );

    const outcome = await t.action(
      internal.notifications.actions.deliverSubscribeMessage,
      { deliveryId },
    );

    expect(outcome).toEqual({
      errcode: 0,
      errmsg: "ok",
      status: "SENT",
    });

    await t.mutation(internal.notifications.ops.onDeliveryComplete, {
      context: { deliveryId },
      result: { kind: "success", returnValue: outcome },
      workId: MOCK_WORK_ID,
    });
    await t.mutation(internal.notifications.ops.onDeliveryComplete, {
      context: { deliveryId: failedDeliveryId },
      result: { kind: "canceled" },
      workId: MOCK_WORK_ID,
    });

    const queuedBeforeFailure = await t.run(async (ctx) => {
      return await ctx.db.get("notificationDeliveries", failedDeliveryId);
    });

    expect(queuedBeforeFailure?.status).toBe("QUEUED");

    await t.mutation(internal.notifications.ops.onDeliveryComplete, {
      context: { deliveryId: failedDeliveryId },
      result: {
        error: "wechat subscribe retryable error 45009: freq limit",
        kind: "failed",
      },
      workId: MOCK_WORK_ID,
    });

    const [sentRow, failedRow] = await t.run(async (ctx) => {
      return await Promise.all([
        ctx.db.get("notificationDeliveries", deliveryId),
        ctx.db.get("notificationDeliveries", failedDeliveryId),
      ]);
    });

    expect(sentRow?.status).toBe("SENT");
    expect(failedRow).toMatchObject({
      errcode: 45009,
      errmsg: "wechat subscribe retryable error 45009: freq limit",
      status: "FAILED",
    });

    await t.mutation(internal.notifications.ops.onDeliveryComplete, {
      context: { deliveryId: failedDeliveryId },
      result: {
        error: "socket timeout",
        kind: "failed",
      },
      workId: MOCK_WORK_ID,
    });

    const networkFailedRow = await t.run(async (ctx) => {
      return await ctx.db.get("notificationDeliveries", failedDeliveryId);
    });

    expect(networkFailedRow).toMatchObject({
      errcode: -1,
      errmsg: "socket timeout",
      status: "FAILED",
    });
  });
});
