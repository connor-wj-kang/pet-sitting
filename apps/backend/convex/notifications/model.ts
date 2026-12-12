import { v } from "convex/values";

import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

import { env } from "../_generated/server";
import { charLength, truncateChars } from "../lib/text";
import { formatShanghaiDateTime } from "../lib/time";
import {
  notificationDeliveryStatusValidator,
  notificationTemplateKeyValidator,
} from "../lib/validators";

export type NotificationDeliveryStatus =
  "FAILED" | "QUEUED" | "SENT" | "SKIPPED";

export type NotificationTemplateKey =
  "AUDIT_RESULT" | "ORDER_STATUS" | "UNREAD_MESSAGE";

export type SubscribeMessagePayload = Record<string, { value: string }>;

export type SubscribeQuotaMap = Record<NotificationTemplateKey, number>;

export type SubscribeTemplateMap = Record<NotificationTemplateKey, string>;

export const DEFAULT_SUBSCRIBE_TEMPLATES: SubscribeTemplateMap = {
  AUDIT_RESULT: "tVYJmF28dDKv7wqazIT0O_3B-7G0I6Vxed8CMSLUQ0Y",
  ORDER_STATUS: "oylmwI6AOJuVihpsG49S4LKru9z7Qdy9ucUPVeyx-D8",
  UNREAD_MESSAGE: "yvP5esEMdox4jMtCgHr6XzMLTL0TyAw7fVs77W-KBC4",
};

export const MAX_SUBSCRIPTION_QUOTA = 100;

const MAX_WECHAT_THING_CHARS = 20;
const MAX_WECHAT_PHRASE_CHARS = 5;
const MAX_ERRMSG_CHARS = 300;
const CONTROL_AND_WHITESPACE_REGEX = /[\p{Cc}\s]+/gu;
const NON_HAN_REGEX = /[^\u4E00-\u9FA5]+/gu;

export const subscribePayloadValidator = v.record(
  v.string(),
  v.object({
    value: v.string(),
  }),
);

export const subscribeQuotaMapValidator = v.object({
  AUDIT_RESULT: v.number(),
  ORDER_STATUS: v.number(),
  UNREAD_MESSAGE: v.number(),
});

export const subscribeTemplateMapValidator = v.object({
  AUDIT_RESULT: v.string(),
  ORDER_STATUS: v.string(),
  UNREAD_MESSAGE: v.string(),
});

export const subscribeConfigResponseValidator = v.object({
  quotas: subscribeQuotaMapValidator,
  templates: subscribeTemplateMapValidator,
});

export const recordSubscriptionsResponseValidator = v.object({
  acceptedKeys: v.array(notificationTemplateKeyValidator),
  quotas: subscribeQuotaMapValidator,
});

export const deliveryForSendValidator = v.object({
  deliveryId: v.id("notificationDeliveries"),
  eventType: v.string(),
  openId: v.string(),
  page: v.string(),
  payload: subscribePayloadValidator,
  status: notificationDeliveryStatusValidator,
  templateId: v.string(),
  templateKey: notificationTemplateKeyValidator,
  userId: v.id("users"),
});

const readEnvTemplateId = (
  raw: string | undefined,
  fallback: string,
): string => {
  const trimmed = (raw ?? "").trim();

  return trimmed.length > 0 ? trimmed : fallback;
};

export const getSubscribeTemplateIdsFromEnv = (): SubscribeTemplateMap => ({
  AUDIT_RESULT: readEnvTemplateId(
    env.WECHAT_SUBSCRIBE_TMPL_AUDIT_RESULT,
    DEFAULT_SUBSCRIBE_TEMPLATES.AUDIT_RESULT,
  ),
  ORDER_STATUS: readEnvTemplateId(
    env.WECHAT_SUBSCRIBE_TMPL_ORDER_STATUS,
    DEFAULT_SUBSCRIBE_TEMPLATES.ORDER_STATUS,
  ),
  UNREAD_MESSAGE: readEnvTemplateId(
    env.WECHAT_SUBSCRIBE_TMPL_UNREAD_MESSAGE,
    DEFAULT_SUBSCRIBE_TEMPLATES.UNREAD_MESSAGE,
  ),
});

export const formatWeChatThing = (raw: string, fallback: string): string => {
  const cleaned = raw.replace(CONTROL_AND_WHITESPACE_REGEX, " ").trim();
  const base = cleaned.length > 0 ? cleaned : fallback;

  if (charLength(base) <= MAX_WECHAT_THING_CHARS) {
    return base;
  }

  return `${truncateChars(base, MAX_WECHAT_THING_CHARS - 1)}…`;
};

export const formatWeChatPhrase = (raw: string, fallback: string): string => {
  const cleaned = raw.replace(NON_HAN_REGEX, "");

  if (cleaned.length > 0) {
    return truncateChars(cleaned, MAX_WECHAT_PHRASE_CHARS);
  }

  const fallbackCleaned = fallback.replace(NON_HAN_REGEX, "");

  return fallbackCleaned.length > 0
    ? truncateChars(fallbackCleaned, MAX_WECHAT_PHRASE_CHARS)
    : "审核完成";
};

export const formatServiceLabel = (
  serviceCategory: string,
  detail?: string,
): string => {
  const base = serviceCategory === "WALKING" ? "上门遛狗" : "上门喂养";
  const trimmedDetail = (detail ?? "").trim();

  if (trimmedDetail.length === 0) {
    return base;
  }

  return formatWeChatThing(`${base}·${trimmedDetail}`, base);
};

export const buildOrderStatusPayload = (params: {
  hint: string;
  now: number;
  serviceName: string;
  status: string;
}): SubscribeMessagePayload => ({
  thing4: { value: formatWeChatThing(params.status, "状态已更新") },
  thing6: { value: formatWeChatThing(params.serviceName, "宠物上门照护") },
  thing10: { value: formatWeChatThing(params.hint, "点击查看订单详情") },
  time5: { value: formatShanghaiDateTime(params.now) },
});

export const buildAuditResultPayload = (params: {
  auditItem: string;
  note: string;
  now: number;
  result: string;
}): SubscribeMessagePayload => ({
  date2: { value: formatShanghaiDateTime(params.now) },
  phrase3: { value: formatWeChatPhrase(params.result, "审核完成") },
  thing1: { value: formatWeChatThing(params.auditItem, "平台审核") },
  thing4: { value: formatWeChatThing(params.note, "点击进入小程序查看") },
});

export const buildUnreadMessagePayload = (params: {
  content: string;
  now: number;
  senderName: string;
  serviceTitle: string;
}): SubscribeMessagePayload => ({
  thing1: { value: formatWeChatThing(params.senderName, "订单联系人") },
  thing2: { value: formatWeChatThing(params.content, "发来一条新消息") },
  thing4: { value: formatWeChatThing(params.serviceTitle, "宠物上门照护") },
  time3: { value: formatShanghaiDateTime(params.now) },
});

const readUserQuotas = async (
  ctx: Pick<QueryCtx, "db">,
  userId: Id<"users">,
): Promise<SubscribeQuotaMap> => {
  const quotas: SubscribeQuotaMap = {
    AUDIT_RESULT: 0,
    ORDER_STATUS: 0,
    UNREAD_MESSAGE: 0,
  };

  for await (const row of ctx.db
    .query("notificationSubscriptions")
    .withIndex("by_user_id_and_template_key", (q) => q.eq("userId", userId))) {
    quotas[row.templateKey] = row.remainingCount;
  }

  return quotas;
};

export const getSubscribeConfigForUserQuery = async (
  ctx: QueryCtx,
  userId: Id<"users">,
): Promise<{
  quotas: SubscribeQuotaMap;
  templates: SubscribeTemplateMap;
}> => {
  const [quotas, templates] = await Promise.all([
    readUserQuotas(ctx, userId),
    Promise.resolve(getSubscribeTemplateIdsFromEnv()),
  ]);

  return {
    quotas,
    templates,
  };
};

const isAcceptedSubscribeStatus = (status: string): boolean =>
  status === "accept" ||
  status === "acceptWithAudio" ||
  status === "acceptWithAlert";

export const recordUserSubscriptionsTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    results: Record<string, string>;
    userId: Id<"users">;
  },
): Promise<{
  acceptedKeys: NotificationTemplateKey[];
  quotas: SubscribeQuotaMap;
}> => {
  const templates = getSubscribeTemplateIdsFromEnv();
  const idToKey = new Map<string, NotificationTemplateKey>([
    [templates.AUDIT_RESULT, "AUDIT_RESULT"],
    [templates.ORDER_STATUS, "ORDER_STATUS"],
    [templates.UNREAD_MESSAGE, "UNREAD_MESSAGE"],
  ]);

  const acceptedKeys: NotificationTemplateKey[] = [];

  for (const [rawTemplateId, rawStatus] of Object.entries(params.results)) {
    const templateId = rawTemplateId.trim();
    const templateKey = idToKey.get(templateId);

    if (templateKey === undefined) {
      continue;
    }

    const status = rawStatus.trim();

    if (status.length === 0) {
      continue;
    }

    const existing = await ctx.db
      .query("notificationSubscriptions")
      .withIndex("by_user_id_and_template_key", (q) =>
        q.eq("userId", params.userId).eq("templateKey", templateKey),
      )
      .unique();

    const accepted = isAcceptedSubscribeStatus(status);
    const banned = status === "ban";
    const currentCount = existing?.remainingCount ?? 0;
    let nextRemaining = currentCount;

    if (accepted) {
      nextRemaining = Math.min(MAX_SUBSCRIPTION_QUOTA, currentCount + 1);
      acceptedKeys.push(templateKey);
    } else if (banned) {
      nextRemaining = 0;
    }

    if (existing !== null) {
      await ctx.db.patch("notificationSubscriptions", existing._id, {
        lastStatus: status,
        remainingCount: nextRemaining,
        templateId,
        updatedAt: params.now,
      });
    } else {
      await ctx.db.insert("notificationSubscriptions", {
        lastStatus: status,
        remainingCount: nextRemaining,
        templateId,
        templateKey,
        updatedAt: params.now,
        userId: params.userId,
      });
    }
  }

  const quotas = await readUserQuotas(ctx, params.userId);

  acceptedKeys.sort();

  return {
    acceptedKeys,
    quotas,
  };
};

export const claimAndQueueNotificationTx = async (
  ctx: MutationCtx,
  params: {
    eventType: string;
    now: number;
    page: string;
    payload: SubscribeMessagePayload;
    templateKey: NotificationTemplateKey;
    userId: Id<"users">;
  },
): Promise<Id<"notificationDeliveries"> | null> => {
  const subscription = await ctx.db
    .query("notificationSubscriptions")
    .withIndex("by_user_id_and_template_key", (q) =>
      q.eq("userId", params.userId).eq("templateKey", params.templateKey),
    )
    .unique();

  if (subscription === null || subscription.remainingCount <= 0) {
    return null;
  }

  const user = await ctx.db.get("users", params.userId);

  if (user === null || user.accountStatus !== "ACTIVE") {
    return null;
  }

  const templates = getSubscribeTemplateIdsFromEnv();
  const templateId =
    subscription.templateId.trim().length > 0
      ? subscription.templateId.trim()
      : templates[params.templateKey];

  await ctx.db.patch("notificationSubscriptions", subscription._id, {
    remainingCount: Math.max(0, subscription.remainingCount - 1),
    updatedAt: params.now,
  });

  return await ctx.db.insert("notificationDeliveries", {
    createdAt: params.now,
    errcode: 0,
    errmsg: "",
    eventType: params.eventType,
    page: params.page,
    payload: params.payload,
    status: "QUEUED",
    templateId,
    templateKey: params.templateKey,
    updatedAt: params.now,
    userId: params.userId,
  });
};

export const getDeliveryForSendQuery = async (
  ctx: QueryCtx,
  deliveryId: Id<"notificationDeliveries">,
) => {
  const delivery = await ctx.db.get("notificationDeliveries", deliveryId);

  if (delivery === null) {
    return null;
  }

  const user = await ctx.db.get("users", delivery.userId);

  return {
    deliveryId: delivery._id,
    eventType: delivery.eventType,
    openId: user?.openId ?? "",
    page: delivery.page,
    payload: delivery.payload,
    status: delivery.status,
    templateId: delivery.templateId,
    templateKey: delivery.templateKey,
    userId: delivery.userId,
  };
};

export const markDeliveryResultTx = async (
  ctx: MutationCtx,
  params: {
    deliveryId: Id<"notificationDeliveries">;
    errcode: number;
    errmsg: string;
    now: number;
    resetUserQuota: boolean;
    status: NotificationDeliveryStatus;
  },
): Promise<boolean> => {
  const delivery = await ctx.db.get(
    "notificationDeliveries",
    params.deliveryId,
  );

  if (delivery === null) {
    return false;
  }

  await ctx.db.patch("notificationDeliveries", delivery._id, {
    errcode: params.errcode,
    errmsg: truncateChars(params.errmsg.trim(), MAX_ERRMSG_CHARS),
    status: params.status,
    updatedAt: params.now,
  });

  if (params.resetUserQuota) {
    const subscription = await ctx.db
      .query("notificationSubscriptions")
      .withIndex("by_user_id_and_template_key", (q) =>
        q.eq("userId", delivery.userId).eq("templateKey", delivery.templateKey),
      )
      .unique();

    if (subscription !== null && subscription.remainingCount > 0) {
      await ctx.db.patch("notificationSubscriptions", subscription._id, {
        lastStatus: "reject",
        remainingCount: 0,
        updatedAt: params.now,
      });
    }
  }

  return true;
};
