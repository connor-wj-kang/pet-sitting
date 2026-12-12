import { afterEach, describe, expect, test, vi } from "vitest";

import type { Id } from "../_generated/dataModel";
import type { TestConvexInstance } from "../test.setup";

import { api, internal } from "../_generated/api";
import { createApiRouter } from "../lib/http";
import {
  createTestConvex,
  createTestUserSession,
  signUpTestAdmin,
} from "../test.setup";
import { dispatchSubscribeNotification } from "./dispatch";
import { notificationsHttp } from "./http";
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

const callNotificationsHttp = async (
  t: TestConvexInstance,
  path: string,
  options: {
    body?: Record<string, unknown>;
    method?: "GET" | "POST";
    token?: string;
  } = {},
): Promise<{
  body: Record<string, unknown>;
  status: number;
}> => {
  const app = createApiRouter();

  app.route("/v1", notificationsHttp);

  const headers: Record<string, string> = {};

  if (options.token !== undefined) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  return await t.action(async (ctx) => {
    const response = await app.fetch(
      new Request(`https://api.test${path}`, {
        ...(options.body !== undefined
          ? { body: JSON.stringify(options.body) }
          : {}),
        headers,
        method: options.method ?? "GET",
      }),
      ctx,
    );
    const parsed = (await response.json()) as Record<string, unknown>;

    return {
      body: parsed,
      status: response.status,
    };
  });
};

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
  test("requires auth and records subscribe results with quota tracking", async () => {
    const t = createTestConvex();
    const unauth = await callNotificationsHttp(
      t,
      "/v1/notifications/subscribe/templates",
    );

    expect(unauth.status).toBe(401);

    const session = await createTestUserSession(t, {
      user: { name: "测试宠主", openId: "wx_openid_owner_01" },
    });

    const initialConfig = await callNotificationsHttp(
      t,
      "/v1/notifications/subscribe/templates",
      { token: session.token },
    );

    expect(initialConfig.status).toBe(200);
    expect(initialConfig.body).toEqual({
      data: {
        quotas: {
          AUDIT_RESULT: 0,
          ORDER_STATUS: 0,
          UNREAD_MESSAGE: 0,
        },
        templates: DEFAULT_SUBSCRIBE_TEMPLATES,
      },
    });

    const firstRecord = await callNotificationsHttp(
      t,
      "/v1/notifications/subscribe",
      {
        body: {
          results: {
            [DEFAULT_SUBSCRIBE_TEMPLATES.AUDIT_RESULT]: "acceptWithAudio",
            [DEFAULT_SUBSCRIBE_TEMPLATES.ORDER_STATUS]: "accept",
            [DEFAULT_SUBSCRIBE_TEMPLATES.UNREAD_MESSAGE]: "reject",
            unknown_template_id: "accept",
          },
        },
        method: "POST",
        token: session.token,
      },
    );

    expect(firstRecord.status).toBe(200);
    expect(firstRecord.body).toEqual({
      data: {
        acceptedKeys: ["AUDIT_RESULT", "ORDER_STATUS"],
        quotas: {
          AUDIT_RESULT: 1,
          ORDER_STATUS: 1,
          UNREAD_MESSAGE: 0,
        },
      },
    });

    const secondRecord = await callNotificationsHttp(
      t,
      "/v1/notifications/subscribe",
      {
        body: {
          results: {
            [DEFAULT_SUBSCRIBE_TEMPLATES.AUDIT_RESULT]: "ban",
            [DEFAULT_SUBSCRIBE_TEMPLATES.ORDER_STATUS]: "reject",
            [DEFAULT_SUBSCRIBE_TEMPLATES.UNREAD_MESSAGE]: "acceptWithAlert",
          },
        },
        method: "POST",
        token: session.token,
      },
    );

    expect(secondRecord.status).toBe(200);
    expect(secondRecord.body).toEqual({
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
  });

  test("queues deliveries, handles inactive/missing quota, and updates delivery results", async () => {
    const t = createTestConvex();
    const now = Date.now();
    const activeSession = await createTestUserSession(t, {
      user: { name: "活跃用户", openId: "wx_openid_active" },
    });
    const disabledSession = await createTestUserSession(t, {
      user: {
        accountStatus: "DISABLED",
        name: "禁用用户",
        openId: "wx_openid_disabled",
      },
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
        userId: activeSession.userId,
      });
    });

    expect(noQuotaDelivery).toBeNull();

    await t.mutation(internal.notifications.ops.recordSubscriptions, {
      now,
      results: {
        [DEFAULT_SUBSCRIBE_TEMPLATES.ORDER_STATUS]: "accept",
      },
      userId: disabledSession.userId,
    });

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
        resetUserQuota: true,
        status: "SENT",
      },
    );

    expect(markedAgain).toBe(true);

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
        now: now + 3000,
        resetUserQuota: false,
        status: "SENT",
      },
    );

    expect(markMissing).toBe(false);
  });

  test("enqueues notifications across admin audits, orders, payments, and messages", async () => {
    vi.stubEnv("IS_TEST", "true");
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
    await asAdmin.mutation(api.marketplace.admin.processWithdrawal, {
      action: "APPROVE",
      channelOrderId: "wx_change_001",
      id: seeded.withdrawalId,
      note: "已打款",
    });
    await asAdmin.mutation(api.marketplace.admin.resolveDispute, {
      action: "RELEASE",
      id: seeded.disputeId,
      resolution: "核实记录完整，正常结算",
    });
    await asAdmin.mutation(api.orders.admin.approveRefund, {
      completeImmediately: true,
      id: seeded.refundId,
    });

    await t.mutation(internal.orders.ops.sendOrderMessage, {
      content: "请问猫粮放在哪里？",
      orderId: seeded.refundOrderId,
      senderId: seeded.studentId,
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

    vi.unstubAllEnvs();
  });
});
