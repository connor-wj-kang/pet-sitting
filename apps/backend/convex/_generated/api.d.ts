/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as adminAuth_admin from "../adminAuth/admin.js";
import type * as adminAuth_ops from "../adminAuth/ops.js";
import type * as adminAuth_public from "../adminAuth/public.js";
import type * as audits_admin from "../audits/admin.js";
import type * as audits_model from "../audits/model.js";
import type * as auth from "../auth.js";
import type * as community_admin from "../community/admin.js";
import type * as community_http from "../community/http.js";
import type * as community_model from "../community/model.js";
import type * as community_node from "../community/node.js";
import type * as community_ops from "../community/ops.js";
import type * as crons from "../crons.js";
import type * as dispatch_admin from "../dispatch/admin.js";
import type * as dispatch_model from "../dispatch/model.js";
import type * as health from "../health.js";
import type * as http from "../http.js";
import type * as leads_admin from "../leads/admin.js";
import type * as leads_model from "../leads/model.js";
import type * as leads_ops from "../leads/ops.js";
import type * as leads_public from "../leads/public.js";
import type * as legal_admin from "../legal/admin.js";
import type * as legal_http from "../legal/http.js";
import type * as legal_model from "../legal/model.js";
import type * as legal_ops from "../legal/ops.js";
import type * as lib_agreement from "../lib/agreement.js";
import type * as lib_audit from "../lib/audit.js";
import type * as lib_auth from "../lib/auth.js";
import type * as lib_dailyTips from "../lib/dailyTips.js";
import type * as lib_errors from "../lib/errors.js";
import type * as lib_functions from "../lib/functions.js";
import type * as lib_geo from "../lib/geo.js";
import type * as lib_http from "../lib/http.js";
import type * as lib_media from "../lib/media.js";
import type * as lib_pii from "../lib/pii.js";
import type * as lib_piiCrypto from "../lib/piiCrypto.js";
import type * as lib_rateLimit from "../lib/rateLimit.js";
import type * as lib_session from "../lib/session.js";
import type * as lib_text from "../lib/text.js";
import type * as lib_time from "../lib/time.js";
import type * as lib_triggers from "../lib/triggers.js";
import type * as lib_validators from "../lib/validators.js";
import type * as lib_workpool from "../lib/workpool.js";
import type * as marketplace_admin from "../marketplace/admin.js";
import type * as marketplace_http from "../marketplace/http.js";
import type * as marketplace_model from "../marketplace/model.js";
import type * as marketplace_ops from "../marketplace/ops.js";
import type * as notifications_dispatch from "../notifications/dispatch.js";
import type * as notifications_http from "../notifications/http.js";
import type * as notifications_model from "../notifications/model.js";
import type * as notifications_node from "../notifications/node.js";
import type * as notifications_ops from "../notifications/ops.js";
import type * as orders_admin from "../orders/admin.js";
import type * as orders_http from "../orders/http.js";
import type * as orders_model from "../orders/model.js";
import type * as orders_ops from "../orders/ops.js";
import type * as overview_admin from "../overview/admin.js";
import type * as overview_model from "../overview/model.js";
import type * as payments_http from "../payments/http.js";
import type * as payments_model from "../payments/model.js";
import type * as payments_node from "../payments/node.js";
import type * as payments_ops from "../payments/ops.js";
import type * as testingFunctions from "../testingFunctions.js";
import type * as uploads_http from "../uploads/http.js";
import type * as uploads_model from "../uploads/model.js";
import type * as uploads_ops from "../uploads/ops.js";
import type * as users_admin from "../users/admin.js";
import type * as users_http from "../users/http.js";
import type * as users_model from "../users/model.js";
import type * as users_node from "../users/node.js";
import type * as users_ops from "../users/ops.js";
import type * as verifications_admin from "../verifications/admin.js";
import type * as verifications_http from "../verifications/http.js";
import type * as verifications_model from "../verifications/model.js";
import type * as verifications_node from "../verifications/node.js";
import type * as verifications_ops from "../verifications/ops.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  "adminAuth/admin": typeof adminAuth_admin;
  "adminAuth/ops": typeof adminAuth_ops;
  "adminAuth/public": typeof adminAuth_public;
  "audits/admin": typeof audits_admin;
  "audits/model": typeof audits_model;
  auth: typeof auth;
  "community/admin": typeof community_admin;
  "community/http": typeof community_http;
  "community/model": typeof community_model;
  "community/node": typeof community_node;
  "community/ops": typeof community_ops;
  crons: typeof crons;
  "dispatch/admin": typeof dispatch_admin;
  "dispatch/model": typeof dispatch_model;
  health: typeof health;
  http: typeof http;
  "leads/admin": typeof leads_admin;
  "leads/model": typeof leads_model;
  "leads/ops": typeof leads_ops;
  "leads/public": typeof leads_public;
  "legal/admin": typeof legal_admin;
  "legal/http": typeof legal_http;
  "legal/model": typeof legal_model;
  "legal/ops": typeof legal_ops;
  "lib/agreement": typeof lib_agreement;
  "lib/audit": typeof lib_audit;
  "lib/auth": typeof lib_auth;
  "lib/dailyTips": typeof lib_dailyTips;
  "lib/errors": typeof lib_errors;
  "lib/functions": typeof lib_functions;
  "lib/geo": typeof lib_geo;
  "lib/http": typeof lib_http;
  "lib/media": typeof lib_media;
  "lib/pii": typeof lib_pii;
  "lib/piiCrypto": typeof lib_piiCrypto;
  "lib/rateLimit": typeof lib_rateLimit;
  "lib/session": typeof lib_session;
  "lib/text": typeof lib_text;
  "lib/time": typeof lib_time;
  "lib/triggers": typeof lib_triggers;
  "lib/validators": typeof lib_validators;
  "lib/workpool": typeof lib_workpool;
  "marketplace/admin": typeof marketplace_admin;
  "marketplace/http": typeof marketplace_http;
  "marketplace/model": typeof marketplace_model;
  "marketplace/ops": typeof marketplace_ops;
  "notifications/dispatch": typeof notifications_dispatch;
  "notifications/http": typeof notifications_http;
  "notifications/model": typeof notifications_model;
  "notifications/node": typeof notifications_node;
  "notifications/ops": typeof notifications_ops;
  "orders/admin": typeof orders_admin;
  "orders/http": typeof orders_http;
  "orders/model": typeof orders_model;
  "orders/ops": typeof orders_ops;
  "overview/admin": typeof overview_admin;
  "overview/model": typeof overview_model;
  "payments/http": typeof payments_http;
  "payments/model": typeof payments_model;
  "payments/node": typeof payments_node;
  "payments/ops": typeof payments_ops;
  testingFunctions: typeof testingFunctions;
  "uploads/http": typeof uploads_http;
  "uploads/model": typeof uploads_model;
  "uploads/ops": typeof uploads_ops;
  "users/admin": typeof users_admin;
  "users/http": typeof users_http;
  "users/model": typeof users_model;
  "users/node": typeof users_node;
  "users/ops": typeof users_ops;
  "verifications/admin": typeof verifications_admin;
  "verifications/http": typeof verifications_http;
  "verifications/model": typeof verifications_model;
  "verifications/node": typeof verifications_node;
  "verifications/ops": typeof verifications_ops;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  aggregate: import("@convex-dev/aggregate/_generated/component.js").ComponentApi<"aggregate">;
  auth: import("@convex-dev/auth/_generated/component.js").ComponentApi<"auth">;
  authPassword: import("@convex-dev/auth/components/password/_generated/component.js").ComponentApi<"authPassword">;
  authUsername: import("@convex-dev/auth/components/username/_generated/component.js").ComponentApi<"authUsername">;
  rateLimiter: import("@convex-dev/rate-limiter/_generated/component.js").ComponentApi<"rateLimiter">;
  aiWorkpool: import("@convex-dev/workpool/_generated/component.js").ComponentApi<"aiWorkpool">;
  notificationWorkpool: import("@convex-dev/workpool/_generated/component.js").ComponentApi<"notificationWorkpool">;
  paymentWorkpool: import("@convex-dev/workpool/_generated/component.js").ComponentApi<"paymentWorkpool">;
};
