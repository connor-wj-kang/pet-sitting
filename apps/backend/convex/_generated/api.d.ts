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
import type * as adminAuth_model from "../adminAuth/model.js";
import type * as adminAuth_ops from "../adminAuth/ops.js";
import type * as adminAuth_public from "../adminAuth/public.js";
import type * as audits_admin from "../audits/admin.js";
import type * as audits_model from "../audits/model.js";
import type * as auth from "../auth.js";
import type * as community_actions from "../community/actions.js";
import type * as community_admin from "../community/admin.js";
import type * as community_http from "../community/http.js";
import type * as community_model_index from "../community/model/index.js";
import type * as community_model_moderation from "../community/model/moderation.js";
import type * as community_model_posts from "../community/model/posts.js";
import type * as community_model_streams from "../community/model/streams.js";
import type * as community_model_validators from "../community/model/validators.js";
import type * as community_ops from "../community/ops.js";
import type * as community_workflows from "../community/workflows.js";
import type * as crons from "../crons.js";
import type * as dailyTips_actions from "../dailyTips/actions.js";
import type * as dailyTips_model from "../dailyTips/model.js";
import type * as dailyTips_ops from "../dailyTips/ops.js";
import type * as dispatch_admin from "../dispatch/admin.js";
import type * as dispatch_model from "../dispatch/model.js";
import type * as health from "../health.js";
import type * as home_http from "../home/http.js";
import type * as home_model from "../home/model.js";
import type * as home_ops from "../home/ops.js";
import type * as http from "../http.js";
import type * as leads_admin from "../leads/admin.js";
import type * as leads_model from "../leads/model.js";
import type * as leads_ops from "../leads/ops.js";
import type * as leads_public from "../leads/public.js";
import type * as legal_admin from "../legal/admin.js";
import type * as legal_http from "../legal/http.js";
import type * as legal_model_agreement from "../legal/model/agreement.js";
import type * as legal_model_index from "../legal/model/index.js";
import type * as legal_model_userAgreement from "../legal/model/userAgreement.js";
import type * as legal_ops from "../legal/ops.js";
import type * as lib_audit from "../lib/audit.js";
import type * as lib_auth from "../lib/auth.js";
import type * as lib_counter from "../lib/counter.js";
import type * as lib_crypto from "../lib/crypto.js";
import type * as lib_db from "../lib/db.js";
import type * as lib_errors from "../lib/errors.js";
import type * as lib_functions from "../lib/functions.js";
import type * as lib_geo from "../lib/geo.js";
import type * as lib_http from "../lib/http.js";
import type * as lib_media from "../lib/media.js";
import type * as lib_pii from "../lib/pii.js";
import type * as lib_piiCrypto from "../lib/piiCrypto.js";
import type * as lib_rateLimit from "../lib/rateLimit.js";
import type * as lib_session from "../lib/session.js";
import type * as lib_tencentFaceId from "../lib/tencentFaceId.js";
import type * as lib_text from "../lib/text.js";
import type * as lib_time from "../lib/time.js";
import type * as lib_triggers_community from "../lib/triggers/community.js";
import type * as lib_triggers_helpers from "../lib/triggers/helpers.js";
import type * as lib_triggers_index from "../lib/triggers/index.js";
import type * as lib_triggers_leads from "../lib/triggers/leads.js";
import type * as lib_triggers_marketplace from "../lib/triggers/marketplace.js";
import type * as lib_triggers_orders from "../lib/triggers/orders.js";
import type * as lib_triggers_users from "../lib/triggers/users.js";
import type * as lib_triggers_verifications from "../lib/triggers/verifications.js";
import type * as lib_validators from "../lib/validators.js";
import type * as lib_wechatAuth from "../lib/wechatAuth.js";
import type * as lib_workflow from "../lib/workflow.js";
import type * as lib_workpool from "../lib/workpool.js";
import type * as lib_zhipu from "../lib/zhipu.js";
import type * as marketplace_admin from "../marketplace/admin.js";
import type * as marketplace_http from "../marketplace/http.js";
import type * as marketplace_model_disputeChecks from "../marketplace/model/disputeChecks.js";
import type * as marketplace_model_disputes from "../marketplace/model/disputes.js";
import type * as marketplace_model_earnings from "../marketplace/model/earnings.js";
import type * as marketplace_model_index from "../marketplace/model/index.js";
import type * as marketplace_model_pricing from "../marketplace/model/pricing.js";
import type * as marketplace_model_settlements from "../marketplace/model/settlements.js";
import type * as marketplace_model_validators from "../marketplace/model/validators.js";
import type * as marketplace_model_withdrawalRequests from "../marketplace/model/withdrawalRequests.js";
import type * as marketplace_model_withdrawalTransfers from "../marketplace/model/withdrawalTransfers.js";
import type * as marketplace_ops from "../marketplace/ops.js";
import type * as notifications_actions from "../notifications/actions.js";
import type * as notifications_dispatch from "../notifications/dispatch.js";
import type * as notifications_http from "../notifications/http.js";
import type * as notifications_model from "../notifications/model.js";
import type * as notifications_ops from "../notifications/ops.js";
import type * as orders_admin from "../orders/admin.js";
import type * as orders_http from "../orders/http.js";
import type * as orders_model_admin from "../orders/model/admin.js";
import type * as orders_model_agreements from "../orders/model/agreements.js";
import type * as orders_model_bids from "../orders/model/bids.js";
import type * as orders_model_constants from "../orders/model/constants.js";
import type * as orders_model_index from "../orders/model/index.js";
import type * as orders_model_lifecycle from "../orders/model/lifecycle.js";
import type * as orders_model_messages from "../orders/model/messages.js";
import type * as orders_model_reviews from "../orders/model/reviews.js";
import type * as orders_model_taskLifecycle from "../orders/model/taskLifecycle.js";
import type * as orders_model_taskPublish from "../orders/model/taskPublish.js";
import type * as orders_model_taskQueries from "../orders/model/taskQueries.js";
import type * as orders_model_validators from "../orders/model/validators.js";
import type * as orders_model_views from "../orders/model/views.js";
import type * as orders_model_visits from "../orders/model/visits.js";
import type * as orders_ops from "../orders/ops.js";
import type * as overview_admin from "../overview/admin.js";
import type * as overview_model from "../overview/model.js";
import type * as payments_http from "../payments/http.js";
import type * as payments_model_config from "../payments/model/config.js";
import type * as payments_model_expiry from "../payments/model/expiry.js";
import type * as payments_model_index from "../payments/model/index.js";
import type * as payments_model_payments from "../payments/model/payments.js";
import type * as payments_model_refunds from "../payments/model/refunds.js";
import type * as payments_model_validators from "../payments/model/validators.js";
import type * as payments_node from "../payments/node.js";
import type * as payments_node_types from "../payments/node/types.js";
import type * as payments_ops from "../payments/ops.js";
import type * as petPlaces_admin from "../petPlaces/admin.js";
import type * as petPlaces_model_amap from "../petPlaces/model/amap.js";
import type * as petPlaces_model_index from "../petPlaces/model/index.js";
import type * as petPlaces_model_openData from "../petPlaces/model/openData.js";
import type * as petPlaces_model_places from "../petPlaces/model/places.js";
import type * as petPlaces_ops from "../petPlaces/ops.js";
import type * as siteSelection_admin from "../siteSelection/admin.js";
import type * as siteSelection_amap from "../siteSelection/amap.js";
import type * as siteSelection_model_beijingCatalog from "../siteSelection/model/beijingCatalog.js";
import type * as siteSelection_model_scoring from "../siteSelection/model/scoring.js";
import type * as siteSelection_model_snapshots from "../siteSelection/model/snapshots.js";
import type * as siteSelection_ops from "../siteSelection/ops.js";
import type * as siteSelection_workflows from "../siteSelection/workflows.js";
import type * as sitterSchedule_http from "../sitterSchedule/http.js";
import type * as sitterSchedule_model_clients from "../sitterSchedule/model/clients.js";
import type * as sitterSchedule_model_constants from "../sitterSchedule/model/constants.js";
import type * as sitterSchedule_model_helpers from "../sitterSchedule/model/helpers.js";
import type * as sitterSchedule_model_index from "../sitterSchedule/model/index.js";
import type * as sitterSchedule_model_offlineInvoices from "../sitterSchedule/model/offlineInvoices.js";
import type * as sitterSchedule_model_publicShares from "../sitterSchedule/model/publicShares.js";
import type * as sitterSchedule_model_services from "../sitterSchedule/model/services.js";
import type * as sitterSchedule_model_validators from "../sitterSchedule/model/validators.js";
import type * as sitterSchedule_model_visits from "../sitterSchedule/model/visits.js";
import type * as sitterSchedule_ops from "../sitterSchedule/ops.js";
import type * as sitterTools_http from "../sitterTools/http.js";
import type * as sitterTools_model from "../sitterTools/model.js";
import type * as sitterTools_ops from "../sitterTools/ops.js";
import type * as testingFunctions from "../testingFunctions.js";
import type * as uploads_http from "../uploads/http.js";
import type * as uploads_model from "../uploads/model.js";
import type * as uploads_ops from "../uploads/ops.js";
import type * as users_admin from "../users/admin.js";
import type * as users_http from "../users/http.js";
import type * as users_model_addresses from "../users/model/addresses.js";
import type * as users_model_auth from "../users/model/auth.js";
import type * as users_model_index from "../users/model/index.js";
import type * as users_model_matching from "../users/model/matching.js";
import type * as users_model_pets from "../users/model/pets.js";
import type * as users_model_profile from "../users/model/profile.js";
import type * as users_model_validators from "../users/model/validators.js";
import type * as users_ops from "../users/ops.js";
import type * as verifications_admin from "../verifications/admin.js";
import type * as verifications_http from "../verifications/http.js";
import type * as verifications_model_identity from "../verifications/model/identity.js";
import type * as verifications_model_index from "../verifications/model/index.js";
import type * as verifications_model_student from "../verifications/model/student.js";
import type * as verifications_model_validators from "../verifications/model/validators.js";
import type * as verifications_ops from "../verifications/ops.js";
import type * as wechat_client from "../wechat/client.js";
import type * as wechat_ops from "../wechat/ops.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  "adminAuth/admin": typeof adminAuth_admin;
  "adminAuth/model": typeof adminAuth_model;
  "adminAuth/ops": typeof adminAuth_ops;
  "adminAuth/public": typeof adminAuth_public;
  "audits/admin": typeof audits_admin;
  "audits/model": typeof audits_model;
  auth: typeof auth;
  "community/actions": typeof community_actions;
  "community/admin": typeof community_admin;
  "community/http": typeof community_http;
  "community/model/index": typeof community_model_index;
  "community/model/moderation": typeof community_model_moderation;
  "community/model/posts": typeof community_model_posts;
  "community/model/streams": typeof community_model_streams;
  "community/model/validators": typeof community_model_validators;
  "community/ops": typeof community_ops;
  "community/workflows": typeof community_workflows;
  crons: typeof crons;
  "dailyTips/actions": typeof dailyTips_actions;
  "dailyTips/model": typeof dailyTips_model;
  "dailyTips/ops": typeof dailyTips_ops;
  "dispatch/admin": typeof dispatch_admin;
  "dispatch/model": typeof dispatch_model;
  health: typeof health;
  "home/http": typeof home_http;
  "home/model": typeof home_model;
  "home/ops": typeof home_ops;
  http: typeof http;
  "leads/admin": typeof leads_admin;
  "leads/model": typeof leads_model;
  "leads/ops": typeof leads_ops;
  "leads/public": typeof leads_public;
  "legal/admin": typeof legal_admin;
  "legal/http": typeof legal_http;
  "legal/model/agreement": typeof legal_model_agreement;
  "legal/model/index": typeof legal_model_index;
  "legal/model/userAgreement": typeof legal_model_userAgreement;
  "legal/ops": typeof legal_ops;
  "lib/audit": typeof lib_audit;
  "lib/auth": typeof lib_auth;
  "lib/counter": typeof lib_counter;
  "lib/crypto": typeof lib_crypto;
  "lib/db": typeof lib_db;
  "lib/errors": typeof lib_errors;
  "lib/functions": typeof lib_functions;
  "lib/geo": typeof lib_geo;
  "lib/http": typeof lib_http;
  "lib/media": typeof lib_media;
  "lib/pii": typeof lib_pii;
  "lib/piiCrypto": typeof lib_piiCrypto;
  "lib/rateLimit": typeof lib_rateLimit;
  "lib/session": typeof lib_session;
  "lib/tencentFaceId": typeof lib_tencentFaceId;
  "lib/text": typeof lib_text;
  "lib/time": typeof lib_time;
  "lib/triggers/community": typeof lib_triggers_community;
  "lib/triggers/helpers": typeof lib_triggers_helpers;
  "lib/triggers/index": typeof lib_triggers_index;
  "lib/triggers/leads": typeof lib_triggers_leads;
  "lib/triggers/marketplace": typeof lib_triggers_marketplace;
  "lib/triggers/orders": typeof lib_triggers_orders;
  "lib/triggers/users": typeof lib_triggers_users;
  "lib/triggers/verifications": typeof lib_triggers_verifications;
  "lib/validators": typeof lib_validators;
  "lib/wechatAuth": typeof lib_wechatAuth;
  "lib/workflow": typeof lib_workflow;
  "lib/workpool": typeof lib_workpool;
  "lib/zhipu": typeof lib_zhipu;
  "marketplace/admin": typeof marketplace_admin;
  "marketplace/http": typeof marketplace_http;
  "marketplace/model/disputeChecks": typeof marketplace_model_disputeChecks;
  "marketplace/model/disputes": typeof marketplace_model_disputes;
  "marketplace/model/earnings": typeof marketplace_model_earnings;
  "marketplace/model/index": typeof marketplace_model_index;
  "marketplace/model/pricing": typeof marketplace_model_pricing;
  "marketplace/model/settlements": typeof marketplace_model_settlements;
  "marketplace/model/validators": typeof marketplace_model_validators;
  "marketplace/model/withdrawalRequests": typeof marketplace_model_withdrawalRequests;
  "marketplace/model/withdrawalTransfers": typeof marketplace_model_withdrawalTransfers;
  "marketplace/ops": typeof marketplace_ops;
  "notifications/actions": typeof notifications_actions;
  "notifications/dispatch": typeof notifications_dispatch;
  "notifications/http": typeof notifications_http;
  "notifications/model": typeof notifications_model;
  "notifications/ops": typeof notifications_ops;
  "orders/admin": typeof orders_admin;
  "orders/http": typeof orders_http;
  "orders/model/admin": typeof orders_model_admin;
  "orders/model/agreements": typeof orders_model_agreements;
  "orders/model/bids": typeof orders_model_bids;
  "orders/model/constants": typeof orders_model_constants;
  "orders/model/index": typeof orders_model_index;
  "orders/model/lifecycle": typeof orders_model_lifecycle;
  "orders/model/messages": typeof orders_model_messages;
  "orders/model/reviews": typeof orders_model_reviews;
  "orders/model/taskLifecycle": typeof orders_model_taskLifecycle;
  "orders/model/taskPublish": typeof orders_model_taskPublish;
  "orders/model/taskQueries": typeof orders_model_taskQueries;
  "orders/model/validators": typeof orders_model_validators;
  "orders/model/views": typeof orders_model_views;
  "orders/model/visits": typeof orders_model_visits;
  "orders/ops": typeof orders_ops;
  "overview/admin": typeof overview_admin;
  "overview/model": typeof overview_model;
  "payments/http": typeof payments_http;
  "payments/model/config": typeof payments_model_config;
  "payments/model/expiry": typeof payments_model_expiry;
  "payments/model/index": typeof payments_model_index;
  "payments/model/payments": typeof payments_model_payments;
  "payments/model/refunds": typeof payments_model_refunds;
  "payments/model/validators": typeof payments_model_validators;
  "payments/node": typeof payments_node;
  "payments/node/types": typeof payments_node_types;
  "payments/ops": typeof payments_ops;
  "petPlaces/admin": typeof petPlaces_admin;
  "petPlaces/model/amap": typeof petPlaces_model_amap;
  "petPlaces/model/index": typeof petPlaces_model_index;
  "petPlaces/model/openData": typeof petPlaces_model_openData;
  "petPlaces/model/places": typeof petPlaces_model_places;
  "petPlaces/ops": typeof petPlaces_ops;
  "siteSelection/admin": typeof siteSelection_admin;
  "siteSelection/amap": typeof siteSelection_amap;
  "siteSelection/model/beijingCatalog": typeof siteSelection_model_beijingCatalog;
  "siteSelection/model/scoring": typeof siteSelection_model_scoring;
  "siteSelection/model/snapshots": typeof siteSelection_model_snapshots;
  "siteSelection/ops": typeof siteSelection_ops;
  "siteSelection/workflows": typeof siteSelection_workflows;
  "sitterSchedule/http": typeof sitterSchedule_http;
  "sitterSchedule/model/clients": typeof sitterSchedule_model_clients;
  "sitterSchedule/model/constants": typeof sitterSchedule_model_constants;
  "sitterSchedule/model/helpers": typeof sitterSchedule_model_helpers;
  "sitterSchedule/model/index": typeof sitterSchedule_model_index;
  "sitterSchedule/model/offlineInvoices": typeof sitterSchedule_model_offlineInvoices;
  "sitterSchedule/model/publicShares": typeof sitterSchedule_model_publicShares;
  "sitterSchedule/model/services": typeof sitterSchedule_model_services;
  "sitterSchedule/model/validators": typeof sitterSchedule_model_validators;
  "sitterSchedule/model/visits": typeof sitterSchedule_model_visits;
  "sitterSchedule/ops": typeof sitterSchedule_ops;
  "sitterTools/http": typeof sitterTools_http;
  "sitterTools/model": typeof sitterTools_model;
  "sitterTools/ops": typeof sitterTools_ops;
  testingFunctions: typeof testingFunctions;
  "uploads/http": typeof uploads_http;
  "uploads/model": typeof uploads_model;
  "uploads/ops": typeof uploads_ops;
  "users/admin": typeof users_admin;
  "users/http": typeof users_http;
  "users/model/addresses": typeof users_model_addresses;
  "users/model/auth": typeof users_model_auth;
  "users/model/index": typeof users_model_index;
  "users/model/matching": typeof users_model_matching;
  "users/model/pets": typeof users_model_pets;
  "users/model/profile": typeof users_model_profile;
  "users/model/validators": typeof users_model_validators;
  "users/ops": typeof users_ops;
  "verifications/admin": typeof verifications_admin;
  "verifications/http": typeof verifications_http;
  "verifications/model/identity": typeof verifications_model_identity;
  "verifications/model/index": typeof verifications_model_index;
  "verifications/model/student": typeof verifications_model_student;
  "verifications/model/validators": typeof verifications_model_validators;
  "verifications/ops": typeof verifications_ops;
  "wechat/client": typeof wechat_client;
  "wechat/ops": typeof wechat_ops;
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
  shardedCounter: import("@convex-dev/sharded-counter/_generated/component.js").ComponentApi<"shardedCounter">;
  workflow: import("@convex-dev/workflow/_generated/component.js").ComponentApi<"workflow">;
  aiWorkpool: import("@convex-dev/workpool/_generated/component.js").ComponentApi<"aiWorkpool">;
  dailyTipsWorkpool: import("@convex-dev/workpool/_generated/component.js").ComponentApi<"dailyTipsWorkpool">;
  notificationWorkpool: import("@convex-dev/workpool/_generated/component.js").ComponentApi<"notificationWorkpool">;
  paymentWorkpool: import("@convex-dev/workpool/_generated/component.js").ComponentApi<"paymentWorkpool">;
};
