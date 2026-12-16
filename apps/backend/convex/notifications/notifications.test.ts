import { afterEach, describe, expect, test, vi } from "vitest";

import type { Id } from "../_generated/dataModel";

import { api, internal } from "../_generated/api";
import {
  createTestConvex,
  createTestHttpClient,
  createTestUserSession,
  expectConvexError,
  signUpTestAdmin,
} from "../test.setup";
import { dispatchSubscribeNotification } from "./dispatch";
import {
  buildAuditResultPayload,
  buildOrderStatusPayload,
  buildUnreadMessagePayload,
  DEFAULT_SUBSCRIBE_TEMPLATES,
  formatServiceLabel,
  formatWeChatPhrase,
  formatWeChatThing,
  getSubscribeTemplateIdsFromEnv,
  MAX_SUBSCRIPTION_QUOTA,
} from "./model";

describe("notifications/model formatters & config", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test("formats thing, phrase, service label, and payloads within WeChat constraints", () => {
    const now = Date.UTC(2026, 11, 12, 9, 30, 0);

    expect(formatWeChatThing("  正常\n文案\t测试  ", "兜底")).toBe(
      "正常 文案 测试",
    );
    expect(formatWeChatThing("   \n\t ", "兜底文案")).toBe("兜底文案");
    expect(
      formatWeChatThing(
        "这是一段非常非常非常非常非常超过二十个字的说明文本",
        "兜底",
      ),
    ).toBe("这是一段非常非常非常非常非常超过二十个…");

    expect(formatWeChatPhrase("审核通过123!", "兜底")).toBe("审核通过");
    expect(formatWeChatPhrase("超级长六个汉字结果", "兜底")).toBe("超级长六个");
    expect(formatWeChatPhrase("OK 123", "通过啦")).toBe("通过啦");
    expect(formatWeChatPhrase("OK 123", "NO_HAN")).toBe("审核完成");

    expect(formatServiceLabel("FEEDING")).toBe("上门喂养");
    expect(formatServiceLabel("WALKING")).toBe("上门遛狗");
    expect(formatServiceLabel("FEEDING", "糯米")).toBe("上门喂养·糯米");
    expect(formatServiceLabel("WALKING", "  燕园社区  ")).toBe(
      "上门遛狗·燕园社区",
    );

    expect(
      buildOrderStatusPayload({
        hint: "点击查看详情",
        now,
        serviceName: "上门喂养·糯米",
        status: "已上门签到",
      }),
    ).toEqual({
      thing4: { value: "已上门签到" },
      thing6: { value: "上门喂养·糯米" },
      thing10: { value: "点击查看详情" },
      time5: { value: "2026-12-12 17:30" },
    });

    expect(
      buildAuditResultPayload({
        auditItem: "大学生身份认证",
        note: "已开通接单权限",
        now,
        result: "审核通过!",
      }),
    ).toEqual({
      date2: { value: "2026-12-12 17:30" },
      phrase3: { value: "审核通过" },
      thing1: { value: "大学生身份认证" },
      thing4: { value: "已开通接单权限" },
    });

    expect(
      buildUnreadMessagePayload({
        content: "已经到门口了",
        now,
        senderName: "周同学",
        serviceTitle: "上门喂养·燕园社区",
      }),
    ).toEqual({
      thing1: { value: "周同学" },
      thing2: { value: "已经到门口了" },
      thing4: { value: "上门喂养·燕园社区" },
      time3: { value: "2026-12-12 17:30" },
    });
  });

  test("resolves template IDs from defaults and env overrides", () => {
    expect(getSubscribeTemplateIdsFromEnv()).toEqual(
      DEFAULT_SUBSCRIBE_TEMPLATES,
    );

    vi.stubEnv("WECHAT_SUBSCRIBE_TMPL_ORDER_STATUS", "  custom_order_tmpl  ");
    vi.stubEnv("WECHAT_SUBSCRIBE_TMPL_AUDIT_RESULT", "custom_audit_tmpl");
    vi.stubEnv("WECHAT_SUBSCRIBE_TMPL_UNREAD_MESSAGE", "   ");

    expect(getSubscribeTemplateIdsFromEnv()).toEqual({
      AUDIT_RESULT: "custom_audit_tmpl",
      ORDER_STATUS: "custom_order_tmpl",
      UNREAD_MESSAGE: DEFAULT_SUBSCRIBE_TEMPLATES.UNREAD_MESSAGE,
    });
  });
});

describe("notifications HTTP, ops, and quota lifecycle", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test("requires auth, enforces strict schema, dedup, rate limit, and records subscribe results with quota tracking", async () => {
    const t = createTestConvex();
    const http = createTestHttpClient(t);
    const unauth = await http.get("/v1/notifications/subscribe/templates");

    expect(unauth.status).toBe(401);

    const session = await createTestUserSession(t, {
      user: { name: "测试宠主", openId: "wx_openid_owner_01" },
    });

    const initialConfig = await http.get(
      "/v1/notifications/subscribe/templates",
      { token: session.token },
    );

    expect(initialConfig.status).toBe(200);
    expect(initialConfig.json).toEqual({
      data: {
        quotas: {
          AUDIT_RESULT: 0,
          ORDER_STATUS: 0,
          UNREAD_MESSAGE: 0,
        },
        templates: DEFAULT_SUBSCRIBE_TEMPLATES,
      },
    });

    const extraFieldReject = await http.post("/v1/notifications/subscribe", {
      body: {
        extra: true,
        results: {
          [DEFAULT_SUBSCRIBE_TEMPLATES.ORDER_STATUS]: "accept",
        },
      },
      token: session.token,
    });
    expect(extraFieldReject.status).toBe(400);

    const elevenEntries: Record<string, string> = {};

    for (let index = 0; index < 11; index += 1) {
      elevenEntries[`tmpl_${String(index)}`] = "accept";
    }

    const tooManyEntriesHttp = await http.post("/v1/notifications/subscribe", {
      body: { results: elevenEntries },
      token: session.token,
    });
    expect(tooManyEntriesHttp.status).toBe(400);

    await expectConvexError(
      t.mutation(internal.notifications.ops.recordSubscriptions, {
        now: Date.now(),
        results: elevenEntries,
        userId: session.userId,
      }),
      "VALIDATION_ERROR",
    );

    const controlCharKeyReject = await http.post(
      "/v1/notifications/subscribe",
      {
        body: {
          results: {
            [`\t${DEFAULT_SUBSCRIBE_TEMPLATES.ORDER_STATUS}\n`]: "accept",
          },
        },
        token: session.token,
      },
    );
    expect(controlCharKeyReject.status).toBe(400);

    const firstRecord = await http.post("/v1/notifications/subscribe", {
      body: {
        results: {
          [` ${DEFAULT_SUBSCRIBE_TEMPLATES.ORDER_STATUS} `]: "accept",
          [`  ${DEFAULT_SUBSCRIBE_TEMPLATES.ORDER_STATUS}  `]: "accept",
          [DEFAULT_SUBSCRIBE_TEMPLATES.AUDIT_RESULT]: "acceptWithAudio",
          [DEFAULT_SUBSCRIBE_TEMPLATES.ORDER_STATUS]: "accept",
          [DEFAULT_SUBSCRIBE_TEMPLATES.UNREAD_MESSAGE]: "reject",
          unknown_template_id: "accept",
        },
      },
      token: session.token,
    });

    expect(firstRecord.status).toBe(200);
    expect(firstRecord.json).toEqual({
      data: {
        acceptedKeys: ["AUDIT_RESULT", "ORDER_STATUS"],
        quotas: {
          AUDIT_RESULT: 1,
          ORDER_STATUS: 1,
          UNREAD_MESSAGE: 0,
        },
      },
    });

    const secondRecord = await http.post("/v1/notifications/subscribe", {
      body: {
        results: {
          [DEFAULT_SUBSCRIBE_TEMPLATES.AUDIT_RESULT]: "ban",
          [DEFAULT_SUBSCRIBE_TEMPLATES.ORDER_STATUS]: "reject",
          [DEFAULT_SUBSCRIBE_TEMPLATES.UNREAD_MESSAGE]: "acceptWithAlert",
        },
      },
      token: session.token,
    });

    expect(secondRecord.status).toBe(200);
    expect(secondRecord.json).toEqual({
      data: {
        acceptedKeys: ["UNREAD_MESSAGE"],
        quotas: {
          AUDIT_RESULT: 0,
          ORDER_STATUS: 1,
          UNREAD_MESSAGE: 1,
        },
      },
    });

    const emptyStatusRecord = await t.mutation(
      internal.notifications.ops.recordSubscriptions,
      {
        now: Date.now(),
        results: {
          [DEFAULT_SUBSCRIBE_TEMPLATES.ORDER_STATUS]: "   ",
        },
        userId: session.userId,
      },
    );

    expect(emptyStatusRecord.acceptedKeys).toEqual([]);
    expect(emptyStatusRecord.quotas.ORDER_STATUS).toBe(1);

    await t.run(async (ctx) => {
      const sub = await ctx.db
        .query("notificationSubscriptions")
        .withIndex("by_user_id_and_template_key", (q) =>
          q.eq("userId", session.userId).eq("templateKey", "ORDER_STATUS"),
        )
        .unique();

      if (sub === null) {
        throw new Error("Expected subscription row to exist");
      }

      await ctx.db.patch("notificationSubscriptions", sub._id, {
        remainingCount: MAX_SUBSCRIPTION_QUOTA,
      });
    });

    const cappedRecord = await t.mutation(
      internal.notifications.ops.recordSubscriptions,
      {
        now: Date.now(),
        results: {
          [DEFAULT_SUBSCRIBE_TEMPLATES.ORDER_STATUS]: "accept",
        },
        userId: session.userId,
      },
    );

    expect(cappedRecord.quotas.ORDER_STATUS).toBe(MAX_SUBSCRIPTION_QUOTA);

    const rateLimitUser = await createTestUserSession(t, {
      user: { name: "限流用户", openId: "wx_openid_rate_limit" },
    });

    for (let index = 0; index < 15; index += 1) {
      const res = await http.post("/v1/notifications/subscribe", {
        body: {
          results: {
            [DEFAULT_SUBSCRIBE_TEMPLATES.ORDER_STATUS]: "accept",
          },
        },
        token: rateLimitUser.token,
      });
      expect(res.status).toBe(200);
    }

    const blocked = await http.post("/v1/notifications/subscribe", {
      body: {
        results: {
          [DEFAULT_SUBSCRIBE_TEMPLATES.ORDER_STATUS]: "accept",
        },
      },
      token: rateLimitUser.token,
    });
    expect(blocked.status).toBe(429);
  });

  test("short-circuits unconfigured creds and dev/empty openIds, guards QUEUED transitions, protects fresh quota on 43101, and refunds unconsumed quota", async () => {
    const t = createTestConvex();
    const now = Date.now();
    const activeSession = await createTestUserSession(t, {
      user: { name: "活跃用户", openId: "wx_openid_active" },
    });
    const devSession = await createTestUserSession(t, {
      user: { name: "开发用户", openId: "dev:local_device_1" },
    });
    const emptyOpenIdSession = await createTestUserSession(t, {
      user: { name: "空OpenId用户", openId: "   " },
    });
    const disabledSession = await createTestUserSession(t, {
      user: {
        accountStatus: "DISABLED",
        name: "禁用用户",
        openId: "wx_openid_disabled",
      },
    });

    await t.mutation(internal.notifications.ops.recordSubscriptions, {
      now,
      results: { [DEFAULT_SUBSCRIBE_TEMPLATES.ORDER_STATUS]: "accept" },
      userId: activeSession.userId,
    });
    await t.mutation(internal.notifications.ops.recordSubscriptions, {
      now,
      results: { [DEFAULT_SUBSCRIBE_TEMPLATES.ORDER_STATUS]: "accept" },
      userId: devSession.userId,
    });
    await t.mutation(internal.notifications.ops.recordSubscriptions, {
      now,
      results: { [DEFAULT_SUBSCRIBE_TEMPLATES.ORDER_STATUS]: "accept" },
      userId: emptyOpenIdSession.userId,
    });
    await t.mutation(internal.notifications.ops.recordSubscriptions, {
      now,
      results: { [DEFAULT_SUBSCRIBE_TEMPLATES.ORDER_STATUS]: "accept" },
      userId: disabledSession.userId,
    });

    const unconfiguredDelivery = await t.run(async (ctx) => {
      return await dispatchSubscribeNotification(ctx, {
        eventType: "ORDER_CHECKED_IN",
        now,
        page: "pages/owner/order/index?id=order_unconfigured",
        payload: buildOrderStatusPayload({
          hint: "未配置凭证",
          now,
          serviceName: "上门喂养",
          status: "已上门签到",
        }),
        templateKey: "ORDER_STATUS",
        userId: activeSession.userId,
      });
    });
    expect(unconfiguredDelivery).toBeNull();
    expect(
      (
        await t.query(internal.notifications.ops.getSubscribeConfig, {
          userId: activeSession.userId,
        })
      ).quotas.ORDER_STATUS,
    ).toBe(1);

    vi.stubEnv("WECHAT_APP_ID", "wx_test_app");
    vi.stubEnv("WECHAT_APP_SECRET", "wx_test_secret");

    const devDelivery = await t.run(async (ctx) => {
      return await dispatchSubscribeNotification(ctx, {
        eventType: "ORDER_CHECKED_IN",
        now,
        page: "pages/owner/order/index?id=order_dev",
        payload: buildOrderStatusPayload({
          hint: "开发用户",
          now,
          serviceName: "上门喂养",
          status: "已上门签到",
        }),
        templateKey: "ORDER_STATUS",
        userId: devSession.userId,
      });
    });
    expect(devDelivery).toBeNull();
    expect(
      (
        await t.query(internal.notifications.ops.getSubscribeConfig, {
          userId: devSession.userId,
        })
      ).quotas.ORDER_STATUS,
    ).toBe(1);

    const emptyOpenIdDelivery = await t.run(async (ctx) => {
      return await dispatchSubscribeNotification(ctx, {
        eventType: "ORDER_CHECKED_IN",
        now,
        page: "pages/owner/order/index?id=order_empty",
        payload: buildOrderStatusPayload({
          hint: "空OpenId",
          now,
          serviceName: "上门喂养",
          status: "已上门签到",
        }),
        templateKey: "ORDER_STATUS",
        userId: emptyOpenIdSession.userId,
      });
    });
    expect(emptyOpenIdDelivery).toBeNull();
    expect(
      (
        await t.query(internal.notifications.ops.getSubscribeConfig, {
          userId: emptyOpenIdSession.userId,
        })
      ).quotas.ORDER_STATUS,
    ).toBe(1);

    const noQuotaUser = await createTestUserSession(t, {
      user: { name: "无额度用户", openId: "wx_openid_no_quota" },
    });
    const noQuotaDelivery = await t.run(async (ctx) => {
      return await dispatchSubscribeNotification(ctx, {
        eventType: "ORDER_CHECKED_IN",
        now,
        page: "pages/owner/order/index?id=order_1",
        payload: buildOrderStatusPayload({
          hint: "已签到",
          now,
          serviceName: "上门喂养",
          status: "已上门签到",
        }),
        templateKey: "ORDER_STATUS",
        userId: noQuotaUser.userId,
      });
    });
    expect(noQuotaDelivery).toBeNull();

    const disabledDelivery = await t.run(async (ctx) => {
      return await dispatchSubscribeNotification(ctx, {
        eventType: "ORDER_CHECKED_IN",
        now,
        page: "pages/owner/order/index?id=order_1",
        payload: buildOrderStatusPayload({
          hint: "已签到",
          now,
          serviceName: "上门喂养",
          status: "已上门签到",
        }),
        templateKey: "ORDER_STATUS",
        userId: disabledSession.userId,
      });
    });
    expect(disabledDelivery).toBeNull();

    await t.mutation(internal.notifications.ops.recordSubscriptions, {
      now,
      results: {
        [DEFAULT_SUBSCRIBE_TEMPLATES.ORDER_STATUS]: "accept",
      },
      userId: activeSession.userId,
    });

    await t.run(async (ctx) => {
      const sub = await ctx.db
        .query("notificationSubscriptions")
        .withIndex("by_user_id_and_template_key", (q) =>
          q
            .eq("userId", activeSession.userId)
            .eq("templateKey", "ORDER_STATUS"),
        )
        .unique();

      if (sub === null) {
        throw new Error("Expected subscription row to exist");
      }

      await ctx.db.patch("notificationSubscriptions", sub._id, {
        templateId: "",
      });
    });

    const deliveryId = await t.run(async (ctx) => {
      return await dispatchSubscribeNotification(ctx, {
        eventType: "ORDER_CHECKED_IN",
        now,
        page: "pages/owner/order/index?id=order_1",
        payload: buildOrderStatusPayload({
          hint: "宠托师已拍照签到",
          now,
          serviceName: "上门喂养·糯米",
          status: "已上门签到",
        }),
        templateKey: "ORDER_STATUS",
        userId: activeSession.userId,
      });
    });

    if (deliveryId === null) {
      throw new Error("Expected deliveryId to be created");
    }

    const fetched = await t.query(
      internal.notifications.ops.getDeliveryForSend,
      {
        deliveryId,
      },
    );

    expect(fetched).toMatchObject({
      deliveryId,
      eventType: "ORDER_CHECKED_IN",
      openId: "wx_openid_active",
      page: "pages/owner/order/index?id=order_1",
      status: "QUEUED",
      templateId: DEFAULT_SUBSCRIBE_TEMPLATES.ORDER_STATUS,
      templateKey: "ORDER_STATUS",
      userId: activeSession.userId,
    });

    const markedReset = await t.mutation(
      internal.notifications.ops.markDeliveryResult,
      {
        deliveryId,
        errcode: 43101,
        errmsg: "user refuse to accept the msg",
        now: now + 1000,
        resetUserQuota: true,
        status: "SKIPPED",
      },
    );
    expect(markedReset).toBe(true);

    const configAfterReset = await t.query(
      internal.notifications.ops.getSubscribeConfig,
      { userId: activeSession.userId },
    );
    expect(configAfterReset.quotas.ORDER_STATUS).toBe(0);

    const markedAgain = await t.mutation(
      internal.notifications.ops.markDeliveryResult,
      {
        deliveryId,
        errcode: 0,
        errmsg: "ok",
        now: now + 2000,
        resetUserQuota: false,
        status: "SENT",
      },
    );
    expect(markedAgain).toBe(false);

    const unchangedDelivery = await t.query(
      internal.notifications.ops.getDeliveryForSend,
      { deliveryId },
    );
    expect(unchangedDelivery?.status).toBe("SKIPPED");

    await t.mutation(internal.notifications.ops.recordSubscriptions, {
      now: now + 3000,
      results: { [DEFAULT_SUBSCRIBE_TEMPLATES.ORDER_STATUS]: "accept" },
      userId: activeSession.userId,
    });
    const stale43101DeliveryId = await t.run(async (ctx) => {
      return await dispatchSubscribeNotification(ctx, {
        eventType: "ORDER_CHECKED_IN",
        now: now + 4000,
        page: "pages/owner/order/index?id=order_stale_43101",
        payload: buildOrderStatusPayload({
          hint: "旧消息",
          now: now + 4000,
          serviceName: "上门喂养",
          status: "已上门签到",
        }),
        templateKey: "ORDER_STATUS",
        userId: activeSession.userId,
      });
    });

    if (stale43101DeliveryId === null) {
      throw new Error("Expected stale43101DeliveryId");
    }

    await t.mutation(internal.notifications.ops.recordSubscriptions, {
      now: now + 5000,
      results: { [DEFAULT_SUBSCRIBE_TEMPLATES.ORDER_STATUS]: "accept" },
      userId: activeSession.userId,
    });

    await t.mutation(internal.notifications.ops.markDeliveryResult, {
      deliveryId: stale43101DeliveryId,
      errcode: 43101,
      errmsg: "user refuse to accept the msg",
      now: now + 6000,
      resetUserQuota: true,
      status: "SKIPPED",
    });

    const configPreserved = await t.query(
      internal.notifications.ops.getSubscribeConfig,
      { userId: activeSession.userId },
    );
    expect(configPreserved.quotas.ORDER_STATUS).toBe(1);

    const refundableDeliveryId = await t.run(async (ctx) => {
      return await dispatchSubscribeNotification(ctx, {
        eventType: "ORDER_CHECKED_IN",
        now: now + 7000,
        page: "pages/owner/order/index?id=order_refund",
        payload: buildOrderStatusPayload({
          hint: "重试耗尽",
          now: now + 7000,
          serviceName: "上门喂养",
          status: "已上门签到",
        }),
        templateKey: "ORDER_STATUS",
        userId: activeSession.userId,
      });
    });

    if (refundableDeliveryId === null) {
      throw new Error("Expected refundableDeliveryId");
    }

    expect(
      (
        await t.query(internal.notifications.ops.getSubscribeConfig, {
          userId: activeSession.userId,
        })
      ).quotas.ORDER_STATUS,
    ).toBe(0);

    await t.mutation(internal.notifications.ops.markDeliveryResult, {
      deliveryId: refundableDeliveryId,
      errcode: -1,
      errmsg: "transient failure",
      now: now + 8000,
      refundUserQuota: true,
      resetUserQuota: false,
      status: "FAILED",
    });

    expect(
      (
        await t.query(internal.notifications.ops.getSubscribeConfig, {
          userId: activeSession.userId,
        })
      ).quotas.ORDER_STATUS,
    ).toBe(1);

    const bannedDeliveryId = await t.run(async (ctx) => {
      return await dispatchSubscribeNotification(ctx, {
        eventType: "ORDER_CHECKED_IN",
        now: now + 9000,
        page: "pages/owner/order/index?id=order_banned",
        payload: buildOrderStatusPayload({
          hint: "已禁用",
          now: now + 9000,
          serviceName: "上门喂养",
          status: "已上门签到",
        }),
        templateKey: "ORDER_STATUS",
        userId: activeSession.userId,
      });
    });

    if (bannedDeliveryId === null) {
      throw new Error("Expected bannedDeliveryId");
    }

    await t.mutation(internal.notifications.ops.recordSubscriptions, {
      now: now + 10_000,
      results: { [DEFAULT_SUBSCRIBE_TEMPLATES.ORDER_STATUS]: "ban" },
      userId: activeSession.userId,
    });

    await t.mutation(internal.notifications.ops.markDeliveryResult, {
      deliveryId: bannedDeliveryId,
      errcode: -1,
      errmsg: "canceled",
      now: now + 11_000,
      refundUserQuota: true,
      resetUserQuota: false,
      status: "FAILED",
    });

    expect(
      (
        await t.query(internal.notifications.ops.getSubscribeConfig, {
          userId: activeSession.userId,
        })
      ).quotas.ORDER_STATUS,
    ).toBe(0);

    await t.run(async (ctx) => {
      await ctx.db.delete("notificationDeliveries", deliveryId);
    });

    const missingDelivery = await t.query(
      internal.notifications.ops.getDeliveryForSend,
      { deliveryId },
    );
    expect(missingDelivery).toBeNull();

    const markMissing = await t.mutation(
      internal.notifications.ops.markDeliveryResult,
      {
        deliveryId,
        errcode: 0,
        errmsg: "ok",
        now: now + 12_000,
        resetUserQuota: false,
        status: "SENT",
      },
    );
    expect(markMissing).toBe(false);
  });

  test("enqueues notifications across admin audits, orders, payments, and messages", async () => {
    vi.stubEnv("IS_TEST", "true");
    vi.stubEnv("WECHAT_APP_ID", "wx_test_app");
    vi.stubEnv("WECHAT_APP_SECRET", "wx_test_secret");
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);
    const seeded = await t.mutation(api.testingFunctions.seedAdminScenario, {});
    const now = Date.now();

    const grantAll = async (userId: Id<"users">, times: number) => {
      for (let i = 0; i < times; i += 1) {
        await t.mutation(internal.notifications.ops.recordSubscriptions, {
          now,
          results: {
            [DEFAULT_SUBSCRIBE_TEMPLATES.AUDIT_RESULT]: "accept",
            [DEFAULT_SUBSCRIBE_TEMPLATES.ORDER_STATUS]: "accept",
            [DEFAULT_SUBSCRIBE_TEMPLATES.UNREAD_MESSAGE]: "accept",
          },
          userId,
        });
      }
    };

    await grantAll(seeded.ownerId, 10);
    await grantAll(seeded.studentId, 10);

    await asAdmin.mutation(api.verifications.admin.approveStudentVerification, {
      id: seeded.studentVerificationId,
    });
    await asAdmin.mutation(
      api.verifications.admin.approveIdentityVerification,
      {
        id: seeded.identityVerificationId,
      },
    );
    await asAdmin.action(api.marketplace.admin.approveWithdrawal, {
      id: seeded.withdrawalId,
      note: "已打款",
    });
    await asAdmin.mutation(api.marketplace.admin.resolveDispute, {
      action: "RELEASE",
      id: seeded.disputeId,
      resolution: "核实记录完整，正常结算",
    });
    await t.mutation(internal.orders.ops.sendOrderMessage, {
      content: "请问猫粮放在哪里？",
      now: Date.now(),
      orderId: seeded.refundOrderId,
      senderId: seeded.studentId,
    });
    await asAdmin.action(api.orders.admin.approveRefund, {
      completeImmediately: true,
      id: seeded.refundId,
    });

    const deliveries = await t.run(async (ctx) => {
      const list = [];

      for await (const doc of ctx.db.query("notificationDeliveries")) {
        list.push(doc);
      }

      return list;
    });

    const eventTypes = deliveries.map((d) => d.eventType).sort();

    expect(eventTypes).toEqual([
      "DISPUTE_RESOLVED",
      "DISPUTE_RESOLVED",
      "IDENTITY_VERIFICATION_APPROVED",
      "ORDER_MESSAGE",
      "REFUND_COMPLETED",
      "STUDENT_VERIFICATION_APPROVED",
      "WITHDRAWAL_PAID",
    ]);

    const messageDelivery = deliveries.find(
      (d) => d.eventType === "ORDER_MESSAGE",
    );

    expect(messageDelivery?.userId).toBe(seeded.ownerId);
    expect(messageDelivery?.templateKey).toBe("UNREAD_MESSAGE");
    expect(messageDelivery?.page).toBe(
      `pages/owner/order/index?id=${seeded.refundOrderId}`,
    );
  });
});
