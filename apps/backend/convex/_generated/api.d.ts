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
import type * as community_model from "../community/model.js";
import type * as crons from "../crons.js";
import type * as dispatch_admin from "../dispatch/admin.js";
import type * as dispatch_model from "../dispatch/model.js";
import type * as health from "../health.js";
import type * as http from "../http.js";
import type * as leads_admin from "../leads/admin.js";
import type * as leads_model from "../leads/model.js";
import type * as leads_ops from "../leads/ops.js";
import type * as leads_public from "../leads/public.js";
import type * as lib_audit from "../lib/audit.js";
import type * as lib_auth from "../lib/auth.js";
import type * as lib_errors from "../lib/errors.js";
import type * as lib_functions from "../lib/functions.js";
import type * as lib_http from "../lib/http.js";
import type * as lib_pii from "../lib/pii.js";
import type * as lib_rateLimit from "../lib/rateLimit.js";
import type * as lib_text from "../lib/text.js";
import type * as lib_triggers from "../lib/triggers.js";
import type * as lib_validators from "../lib/validators.js";
import type * as marketplace_admin from "../marketplace/admin.js";
import type * as marketplace_model from "../marketplace/model.js";
import type * as orders_admin from "../orders/admin.js";
import type * as orders_model from "../orders/model.js";
import type * as orders_ops from "../orders/ops.js";
import type * as overview_admin from "../overview/admin.js";
import type * as overview_model from "../overview/model.js";
import type * as testingFunctions from "../testingFunctions.js";
import type * as users_admin from "../users/admin.js";
import type * as users_model from "../users/model.js";
import type * as verifications_admin from "../verifications/admin.js";
import type * as verifications_model from "../verifications/model.js";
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
  "community/model": typeof community_model;
  crons: typeof crons;
  "dispatch/admin": typeof dispatch_admin;
  "dispatch/model": typeof dispatch_model;
  health: typeof health;
  http: typeof http;
  "leads/admin": typeof leads_admin;
  "leads/model": typeof leads_model;
  "leads/ops": typeof leads_ops;
  "leads/public": typeof leads_public;
  "lib/audit": typeof lib_audit;
  "lib/auth": typeof lib_auth;
  "lib/errors": typeof lib_errors;
  "lib/functions": typeof lib_functions;
  "lib/http": typeof lib_http;
  "lib/pii": typeof lib_pii;
  "lib/rateLimit": typeof lib_rateLimit;
  "lib/text": typeof lib_text;
  "lib/triggers": typeof lib_triggers;
  "lib/validators": typeof lib_validators;
  "marketplace/admin": typeof marketplace_admin;
  "marketplace/model": typeof marketplace_model;
  "orders/admin": typeof orders_admin;
  "orders/model": typeof orders_model;
  "orders/ops": typeof orders_ops;
  "overview/admin": typeof overview_admin;
  "overview/model": typeof overview_model;
  testingFunctions: typeof testingFunctions;
  "users/admin": typeof users_admin;
  "users/model": typeof users_model;
  "verifications/admin": typeof verifications_admin;
  "verifications/model": typeof verifications_model;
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
};
