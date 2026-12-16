import aggregate from "@convex-dev/aggregate/convex.config.js";
import authPassword from "@convex-dev/auth/components/password/convex.config.js";
import authUsername from "@convex-dev/auth/components/username/convex.config.js";
import auth from "@convex-dev/auth/convex.config.js";
import rateLimiter from "@convex-dev/rate-limiter/convex.config.js";
import shardedCounter from "@convex-dev/sharded-counter/convex.config.js";
import workflow from "@convex-dev/workflow/convex.config.js";
import workpool from "@convex-dev/workpool/convex.config.js";
import { defineApp } from "convex/server";
import { v } from "convex/values";

const app = defineApp({
  env: {
    AMAP_API_BASE_URL: v.optional(v.string()),
    AMAP_WEB_SERVICE_KEY: v.optional(v.string()),
    DEV_AUTH: v.optional(v.string()),
    IS_TEST: v.optional(v.string()),
    MIN_FEEDING_SERVICE_MINUTES: v.optional(v.string()),
    PII_ENCRYPTION_KEY: v.optional(v.string()),
    PII_HASH_KEY: v.optional(v.string()),
    STRICT_FULFILLMENT: v.optional(v.string()),
    TENCENT_FACEID_ENDPOINT: v.optional(v.string()),
    TENCENT_FACEID_MP_APP_ID: v.optional(v.string()),
    TENCENT_FACEID_REDIRECT_URL: v.optional(v.string()),
    TENCENT_FACEID_REGION: v.optional(v.string()),
    TENCENT_FACEID_RULE_ID: v.optional(v.string()),
    TENCENT_FACEID_SECRET_ID: v.optional(v.string()),
    TENCENT_FACEID_SECRET_KEY: v.optional(v.string()),
    UGC_AUTO_APPROVE_TEXT: v.optional(v.string()),
    UGC_BLOCKED_TERMS: v.optional(v.string()),
    UGC_MACHINE_REVIEW_ENABLED: v.optional(v.string()),
    UGC_REQUIRE_IMAGE_REVIEW: v.optional(v.string()),
    WECHAT_APP_ID: v.optional(v.string()),
    WECHAT_APP_SECRET: v.optional(v.string()),
    WECHAT_CONTENT_SECURITY_AES_KEY: v.optional(v.string()),
    WECHAT_CONTENT_SECURITY_API_BASE_URL: v.optional(v.string()),
    WECHAT_CONTENT_SECURITY_TOKEN: v.optional(v.string()),
    WECHAT_MCH_ID: v.optional(v.string()),
    WECHAT_MINIPROGRAM_STATE: v.optional(v.string()),
    WECHAT_PAY_API_BASE_URL: v.optional(v.string()),
    WECHAT_PAY_API_V3_KEY: v.optional(v.string()),
    WECHAT_PAY_NOTIFY_URL: v.optional(v.string()),
    WECHAT_PAY_PLATFORM_PUBLIC_KEY_PEM: v.optional(v.string()),
    WECHAT_PAY_PLATFORM_SECONDARY_PUBLIC_KEY_PEM: v.optional(v.string()),
    WECHAT_PAY_PLATFORM_SECONDARY_SERIAL_NO: v.optional(v.string()),
    WECHAT_PAY_PLATFORM_SERIAL_NO: v.optional(v.string()),
    WECHAT_PAY_PRIVATE_KEY_PEM: v.optional(v.string()),
    WECHAT_PAY_SERIAL_NO: v.optional(v.string()),
    WECHAT_REFUND_NOTIFY_URL: v.optional(v.string()),
    WECHAT_SUBSCRIBE_API_BASE_URL: v.optional(v.string()),
    WECHAT_SUBSCRIBE_TMPL_AUDIT_RESULT: v.optional(v.string()),
    WECHAT_SUBSCRIBE_TMPL_ORDER_STATUS: v.optional(v.string()),
    WECHAT_SUBSCRIBE_TMPL_UNREAD_MESSAGE: v.optional(v.string()),
    WECHAT_TRANSFER_NOTIFY_URL: v.optional(v.string()),
    WITHDRAWAL_COOLING_HOURS: v.optional(v.string()),
    WITHDRAWAL_MAX_DAILY_FEN: v.optional(v.string()),
    WITHDRAWAL_MIN_FEN: v.optional(v.string()),
    WITHDRAWAL_WEEKLY_LIMIT: v.optional(v.string()),
    ZHIPU_API_KEY: v.optional(v.string()),
    ZHIPU_BASE_URL: v.optional(v.string()),
    ZHIPU_TEXT_MODEL: v.optional(v.string()),
    ZHIPU_VISION_MODEL: v.optional(v.string()),
  },
});

app.use(aggregate);
app.use(auth);
app.use(authPassword);
app.use(authUsername);
app.use(rateLimiter);
app.use(shardedCounter);
app.use(workflow);
app.use(workpool, { name: "aiWorkpool" });
app.use(workpool, { name: "dailyTipsWorkpool" });
app.use(workpool, { name: "notificationWorkpool" });
app.use(workpool, { name: "paymentWorkpool" });

export default app;
