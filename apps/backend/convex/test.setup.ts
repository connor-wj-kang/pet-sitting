/// <reference types="vite/client" />

import aggregateTest from "@convex-dev/aggregate/test";
import authPasswordTest from "@convex-dev/auth/components/password/test";
import authUsernameTest from "@convex-dev/auth/components/username/test";
import authTest, { sessionIdentity } from "@convex-dev/auth/test";
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import shardedCounterTest from "@convex-dev/sharded-counter/test";
import workflowTest from "@convex-dev/workflow/test";
import workpoolTest from "@convex-dev/workpool/test";
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { expect } from "vitest";

import type { Doc, Id, TableNames } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import type { AppErrorCode, AppErrorData } from "./lib/errors";
import type { DomainHttpRouter } from "./lib/http";

import { api } from "./_generated/api";
import { parseAppError } from "./lib/errors";
import { createApiRouter } from "./lib/http";
import {
  generateSessionToken,
  hashSessionToken,
  SESSION_TTL_MS,
} from "./lib/session";
import { getShanghaiDateString } from "./lib/time";
import { triggers } from "./lib/triggers";
import schema from "./schema";

const TEST_HTTP_ORIGIN = "https://example.test";

const modules = import.meta.glob([
  "./**/*.{js,ts}",
  "!./**/*.test.{js,ts}",
  "!./**/*.d.ts",
  "!./test.setup.ts",
]);

let testSeedSeq = 0;

const nextTestSeedSeq = (): number => {
  testSeedSeq += 1;

  return testSeedSeq;
};

type DomainRouterActionRef = Parameters<ActionCtx["runAction"]>[0];

type DomainRouterClientOptions = {
  basePath?: string;
  runAction?: DomainRouterRunAction;
};

type DomainRouterRunAction = (
  action: DomainRouterActionRef,
  args?: Record<string, unknown>,
) => unknown;

type ExpectedConvexError =
  | AppErrorCode
  | {
      code: AppErrorCode;
      message?: RegExp | string;
    };

type InsertDoc<TableName extends TableNames> = Omit<
  Doc<TableName>,
  "_creationTime" | "_id"
>;

type SeedOptions = {
  useTriggers?: boolean;
};

type TestHttpClient = {
  delete: (
    path: string,
    options?: TestHttpRequestOptions,
  ) => Promise<TestHttpResponse>;
  get: (
    path: string,
    options?: Omit<TestHttpRequestOptions, "body" | "rawBody">,
  ) => Promise<TestHttpResponse>;
  patch: (
    path: string,
    options?: TestHttpRequestOptions,
  ) => Promise<TestHttpResponse>;
  post: (
    path: string,
    options?: TestHttpRequestOptions,
  ) => Promise<TestHttpResponse>;
  put: (
    path: string,
    options?: TestHttpRequestOptions,
  ) => Promise<TestHttpResponse>;
  request: (
    method: string,
    path: string,
    options?: TestHttpRequestOptions,
  ) => Promise<TestHttpResponse>;
};

type TestHttpRequestOptions = {
  body?: unknown;
  headers?: Record<string, string>;
  rawBody?: BodyInit | null;
  token?: string;
};

type TestHttpResponse = {
  headers: Record<string, string>;
  json: unknown;
  res: Response;
  status: number;
  text: string;
};

type TestOrderOverrides = Partial<InsertDoc<"orders">>;
type TestSettlementOverrides = Partial<InsertDoc<"settlementRecords">>;
type TestTaskOverrides = Partial<InsertDoc<"tasks">>;
type TestUserOverrides = Partial<InsertDoc<"users">>;

const hasHeaderCaseInsensitive = (
  headers: Record<string, string>,
  targetName: string,
): boolean => {
  const lower = targetName.toLowerCase();

  return Object.keys(headers).some((key) => key.toLowerCase() === lower);
};

const buildRequestInit = (
  method: string,
  options: TestHttpRequestOptions = {},
): RequestInit => {
  const headers: Record<string, string> = {
    ...options.headers,
  };

  if (
    options.token !== undefined &&
    options.token.length > 0 &&
    !hasHeaderCaseInsensitive(headers, "authorization")
  ) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  if (options.rawBody !== undefined) {
    return {
      body: options.rawBody,
      headers,
      method,
    };
  }

  if (options.body !== undefined) {
    if (!hasHeaderCaseInsensitive(headers, "content-type")) {
      headers["Content-Type"] = "application/json";
    }

    return {
      body: JSON.stringify(options.body),
      headers,
      method,
    };
  }

  return {
    headers,
    method,
  };
};

const tryParseJson = (rawText: string): unknown => {
  if (rawText.trim().length === 0) {
    return undefined;
  }

  try {
    const parsed: unknown = JSON.parse(rawText);

    return parsed;
  } catch {
    return undefined;
  }
};

const buildTestHttpResponse = async (
  res: Response,
): Promise<TestHttpResponse> => {
  const text = await res.clone().text();
  const headers: Record<string, string> = {};

  res.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });

  return {
    headers,
    json: tryParseJson(text),
    res,
    status: res.status,
    text,
  };
};

const createHttpClientFromRequester = (
  execute: (
    method: string,
    path: string,
    options?: TestHttpRequestOptions,
  ) => Promise<TestHttpResponse>,
): TestHttpClient => {
  return {
    delete: (path, options) => execute("DELETE", path, options),
    get: (path, options) => execute("GET", path, options),
    patch: (path, options) => execute("PATCH", path, options),
    post: (path, options) => execute("POST", path, options),
    put: (path, options) => execute("PUT", path, options),
    request: execute,
  };
};

export const createTestConvex = () => {
  const t = convexTest(schema, modules);

  aggregateTest.register(t);
  rateLimiterTest.register(t);
  shardedCounterTest.register(t);
  workflowTest.register(t);
  workpoolTest.register(t, "aiWorkpool");
  workpoolTest.register(t, "dailyTipsWorkpool");
  workpoolTest.register(t, "notificationWorkpool");
  workpoolTest.register(t, "paymentWorkpool");
  authTest.registerCore(t);
  authPasswordTest.registerPassword(t);
  authUsernameTest.registerUsername(t);

  return t;
};

export type TestConvexInstance = ReturnType<typeof createTestConvex>;

export const signUpTestAdmin = async (
  t: TestConvexInstance,
  credentials: {
    password?: string;
    username?: string;
  } = {},
) => {
  const username = credentials.username ?? "admin";
  const password = credentials.password ?? "Str0ng!AdminPass2026";
  const result = await t.mutation(api.auth.signUpWithUsernamePassword, {
    password,
    username,
  });

  if (result.status !== "complete") {
    throw new Error(
      `Failed to sign up test admin: ${JSON.stringify(result.userError)}`,
    );
  }

  return {
    asAdmin: t.withIdentity(sessionIdentity(result.tokens)),
    tokens: result.tokens,
    username,
  };
};

/**
 * Asserts that an already-caught error is a structured `ConvexError` matching
 * the expected `AppErrorCode` and optional exact string or RegExp message.
 */
export const expectConvexErrorData = (
  error: unknown,
  expected: ExpectedConvexError,
): AppErrorData => {
  expect(error).toBeInstanceOf(ConvexError);

  const parsed = parseAppError(error);

  expect(parsed).not.toBeNull();

  if (parsed === null) {
    throw new Error("Expected ConvexError to contain structured AppErrorData");
  }

  const expectedCode = typeof expected === "string" ? expected : expected.code;
  const expectedMessage =
    typeof expected === "string" ? undefined : expected.message;

  expect(parsed.code).toBe(expectedCode);

  if (typeof expectedMessage === "string") {
    expect(parsed.message).toBe(expectedMessage);
  } else if (expectedMessage instanceof RegExp) {
    expect(parsed.message).toMatch(expectedMessage);
  }

  return parsed;
};

/**
 * Asserts that a promise rejects with a structured `ConvexError` matching the
 * expected `AppErrorCode` (or `{ code, message? }` where `message` may be an
 * exact string or a `RegExp`).
 */
export const expectConvexError = async (
  promise: Promise<unknown>,
  expected: ExpectedConvexError,
): Promise<AppErrorData> => {
  let caught: unknown;
  let threw = false;

  try {
    await promise;
  } catch (error) {
    caught = error;
    threw = true;
  }

  if (!threw) {
    expect.unreachable("Expected ConvexError to be thrown");
  }

  return expectConvexErrorData(caught, expected);
};

/**
 * Builds a JSON `RequestInit` with an optional bearer token or header map.
 */
export const jsonInit = (
  body: unknown,
  tokenOrHeaders?: Record<string, string> | string,
  method = "POST",
): RequestInit => {
  const headers: Record<string, string> =
    typeof tokenOrHeaders === "string"
      ? tokenOrHeaders.length > 0
        ? { Authorization: `Bearer ${tokenOrHeaders}` }
        : {}
      : { ...tokenOrHeaders };

  if (!hasHeaderCaseInsensitive(headers, "content-type")) {
    headers["Content-Type"] = "application/json";
  }

  return {
    body: JSON.stringify(body),
    headers,
    method,
  };
};

/**
 * Constructs a `Request` against a synthetic test origin for Hono router tests.
 */
export const jsonReq = (path: string, init?: RequestInit): Request => {
  const url =
    path.startsWith("http://") || path.startsWith("https://")
      ? path
      : `${TEST_HTTP_ORIGIN}${path.startsWith("/") ? path : `/${path}`}`;

  return new Request(url, init);
};

/**
 * Wraps `t.fetch(...)` (the full root `convex/http.ts` Hono router) with
 * ergonomic verb methods returning `{ headers, json, res, status, text }`.
 */
export const createTestHttpClient = (t: TestConvexInstance): TestHttpClient => {
  return createHttpClientFromRequester(async (method, path, options) => {
    const res = await t.fetch(path, buildRequestInit(method, options));

    return await buildTestHttpResponse(res);
  });
};

/**
 * Mounts an isolated domain Hono router onto `createApiRouter()` and executes
 * requests inside `t.action(...)` with a real `ActionCtx` and optional
 * `runAction` override (eliminating scattered `as ActionCtx` casts in tests).
 */
export const createDomainRouterClient = (
  t: TestConvexInstance,
  router: DomainHttpRouter,
  options: DomainRouterClientOptions = {},
): TestHttpClient => {
  const app = createApiRouter();

  app.route(options.basePath ?? "/v1", router);

  const runActionOverride = options.runAction;

  return createHttpClientFromRequester(async (method, path, requestOptions) => {
    const request = jsonReq(path, buildRequestInit(method, requestOptions));
    let capturedRes: Response | undefined;

    await t.action(async (ctx) => {
      const env =
        runActionOverride === undefined
          ? ctx
          : {
              ...ctx,
              runAction: async (
                action: DomainRouterActionRef,
                ...args: [Record<string, unknown>?]
              ): Promise<unknown> => {
                if (args.length === 0) {
                  return runActionOverride(action);
                }

                return runActionOverride(action, args[0]);
              },
            };

      capturedRes = await app.fetch(request, env);

      return null;
    });

    if (capturedRes === undefined) {
      throw new Error("Domain router fetch did not produce a Response");
    }

    return await buildTestHttpResponse(capturedRes);
  });
};

export const makeUserDoc = (
  overrides: TestUserOverrides = {},
): InsertDoc<"users"> => {
  const now = Date.now();
  const openId = overrides.openId ?? `openid_test_${nextTestSeedSeq()}`;

  return {
    acceptedCategories: ["FEEDING", "WALKING"],
    accountStatus: "ACTIVE",
    avatarStorageId: null,
    avatarUrl: "",
    disabledAt: null,
    disabledReason: "",
    doneCount: 0,
    earlyBird: false,
    earlyBirdQuota: 10,
    earlyBirdUsed: 0,
    intro: "",
    locationUpdatedAt: null,
    maxDogWeightKg: 15,
    name: "测试用户",
    openId,
    ownerVerified: false,
    phoneMask: "",
    rating: 0,
    school: "",
    serviceLatitude: null,
    serviceLongitude: null,
    serviceRadiusKm: 5,
    studentStatus: "UNVERIFIED",
    studentVerified: false,
    updatedAt: now,
    verificationExpiresAt: null,
    ...overrides,
  };
};

/**
 * Inserts a deterministic user document into `users`.
 * Defaults `options.useTriggers` to `true` so aggregate triggers stay in sync;
 * pass `{ useTriggers: false }` to write directly with raw `ctx.db`.
 */
export const seedUser = async (
  t: TestConvexInstance,
  overrides: TestUserOverrides = {},
  options: SeedOptions = {},
): Promise<Id<"users">> => {
  const useTriggers = options.useTriggers ?? true;
  const doc = makeUserDoc(overrides);

  return await t.run(async (rawCtx) => {
    const db = useTriggers ? triggers.wrapDB(rawCtx).db : rawCtx.db;

    return await db.insert("users", doc);
  });
};

export const makeTaskDoc = (
  ownerId: Id<"users">,
  overrides: TestTaskOverrides = {},
): InsertDoc<"tasks"> => {
  const now = Date.now();
  const startAt = overrides.startAt ?? now + 7_200_000;
  const budgetFen = overrides.budgetFen ?? overrides.priceFen ?? 8000;
  const priceFen = overrides.priceFen ?? budgetFen;

  return {
    addressMasked: "海淀区朗润园",
    bidDeadlineAt: now + 3_600_000,
    budgetFen,
    community: "朗润园",
    dogWeightKg: null,
    latitude: 39.99,
    longitude: 116.31,
    mode: "fixed",
    note: "",
    orderId: null,
    ownerId,
    petId: null,
    petSnapshot: "布偶猫",
    priceFen,
    serviceCategory: "FEEDING",
    serviceDate: getShanghaiDateString(startAt),
    startAt,
    status: "BIDDING",
    timeWindow: "10:00-11:00",
    visitDays: 1,
    walkDurationMin: null,
    ...overrides,
  };
};

/**
 * Inserts a deterministic task document into `tasks`.
 * Defaults `options.useTriggers` to `true` so aggregate triggers stay in sync;
 * pass `{ useTriggers: false }` to write directly with raw `ctx.db`.
 */
export const seedTask = async (
  t: TestConvexInstance,
  ownerId: Id<"users">,
  overrides: TestTaskOverrides = {},
  options: SeedOptions = {},
): Promise<Id<"tasks">> => {
  const useTriggers = options.useTriggers ?? true;
  const doc = makeTaskDoc(ownerId, overrides);

  return await t.run(async (rawCtx) => {
    const db = useTriggers ? triggers.wrapDB(rawCtx).db : rawCtx.db;

    return await db.insert("tasks", doc);
  });
};

export const makeOrderDoc = (
  taskId: Id<"tasks">,
  ownerId: Id<"users">,
  studentId: Id<"users">,
  overrides: TestOrderOverrides = {},
): InsertDoc<"orders"> => {
  const now = Date.now();
  const baseAmountFen = overrides.baseAmountFen ?? 8000;
  const ownerFeeFen = overrides.ownerFeeFen ?? Math.round(baseAmountFen * 0.06);
  const sitterFeeFen =
    overrides.sitterFeeFen ??
    (overrides.studentFen !== undefined
      ? Math.max(0, baseAmountFen - overrides.studentFen)
      : Math.round(baseAmountFen * 0.15));
  const amountFen = overrides.amountFen ?? baseAmountFen + ownerFeeFen;
  const feeFen = overrides.feeFen ?? ownerFeeFen + sitterFeeFen;
  const studentFen = overrides.studentFen ?? baseAmountFen - sitterFeeFen;
  const status = overrides.status ?? "PAID";

  return {
    amountFen,
    baseAmountFen,
    checkInAt: null,
    community: "朗润园",
    completedAt: null,
    confirmedAt: null,
    feeFen,
    ownerFeeFen,
    ownerId,
    paidAt: status === "UNPAID" ? null : now,
    petId: null,
    ratingStars: null,
    serviceCategory: "FEEDING",
    serviceDate: getShanghaiDateString(now),
    sitterFeeFen,
    status,
    studentFen,
    studentId,
    taskId,
    timeWindow: "10:00-11:00",
    ...overrides,
  };
};

/**
 * Inserts a deterministic order document into `orders`.
 * Defaults `options.useTriggers` to `true` so aggregate triggers stay in sync;
 * pass `{ useTriggers: false }` to write directly with raw `ctx.db`.
 */
export const seedOrder = async (
  t: TestConvexInstance,
  taskId: Id<"tasks">,
  ownerId: Id<"users">,
  studentId: Id<"users">,
  overrides: TestOrderOverrides = {},
  options: SeedOptions = {},
): Promise<Id<"orders">> => {
  const useTriggers = options.useTriggers ?? true;
  const doc = makeOrderDoc(taskId, ownerId, studentId, overrides);

  return await t.run(async (rawCtx) => {
    const db = useTriggers ? triggers.wrapDB(rawCtx).db : rawCtx.db;

    return await db.insert("orders", doc);
  });
};

export const makeSettlementDoc = (
  orderId: Id<"orders">,
  studentId: Id<"users">,
  overrides: TestSettlementOverrides & { taskId: Id<"tasks"> },
): InsertDoc<"settlementRecords"> => {
  const now = Date.now();
  const baseAmountFen = overrides.baseAmountFen ?? 8000;
  const ownerFeeFen = overrides.ownerFeeFen ?? Math.round(baseAmountFen * 0.06);
  const sitterFeeFen =
    overrides.sitterFeeFen ??
    (overrides.sitterPayoutFen !== undefined
      ? Math.max(0, baseAmountFen - overrides.sitterPayoutFen)
      : Math.round(baseAmountFen * 0.15));
  const ownerPayFen = overrides.ownerPayFen ?? baseAmountFen + ownerFeeFen;
  const platformRevenueFen =
    overrides.platformRevenueFen ?? ownerFeeFen + sitterFeeFen;
  const sitterPayoutFen =
    overrides.sitterPayoutFen ?? baseAmountFen - sitterFeeFen;
  const status = overrides.status ?? "ELIGIBLE";
  const outOrderNo = overrides.outOrderNo ?? `set_test_${nextTestSeedSeq()}`;

  return {
    baseAmountFen,
    channel: "WECHAT_PARTNER_PENDING",
    channelOrderId: "",
    earlyBirdApplied: false,
    eligibleAt: status === "ELIGIBLE" ? now : null,
    holdReason: status === "ON_HOLD" ? "争议冻结" : "",
    lastError: "",
    orderId,
    outOrderNo,
    ownerFeeFen,
    ownerPayFen,
    platformRevenueFen,
    settledAt: status === "SETTLED" ? now : null,
    sitterFeeFen,
    sitterId: studentId,
    sitterPayoutFen,
    status,
    updatedAt: now,
    withdrawalId: null,
    ...overrides,
  };
};

/**
 * Inserts a deterministic settlement record into `settlementRecords`.
 * Resolves `taskId` from `orders` automatically when `overrides.taskId` is
 * omitted. Defaults `options.useTriggers` to `true` so aggregate triggers stay
 * in sync; pass `{ useTriggers: false }` to write directly with raw `ctx.db`.
 */
export const seedSettlement = async (
  t: TestConvexInstance,
  orderId: Id<"orders">,
  studentId: Id<"users">,
  overrides: TestSettlementOverrides = {},
  options: SeedOptions = {},
): Promise<Id<"settlementRecords">> => {
  const useTriggers = options.useTriggers ?? true;

  return await t.run(async (rawCtx) => {
    const db = useTriggers ? triggers.wrapDB(rawCtx).db : rawCtx.db;
    let taskId = overrides.taskId;

    if (taskId === undefined) {
      const order = await db.get("orders", orderId);

      if (order === null) {
        throw new Error(
          `seedSettlement: order ${orderId} not found and overrides.taskId was not provided`,
        );
      }

      taskId = order.taskId;
    }

    const doc = makeSettlementDoc(orderId, studentId, {
      ...overrides,
      taskId,
    });

    return await db.insert("settlementRecords", doc);
  });
};

/**
 * Creates a user document and active bearer session token for HTTP/ops tests.
 * Defaults `options.useTriggers` to `false` to preserve existing test behavior.
 */
export const createTestUserSession = async (
  t: TestConvexInstance,
  options: {
    expiresAt?: number;
    now?: number;
    token?: string;
    user?: TestUserOverrides;
    useTriggers?: boolean;
  } = {},
): Promise<{
  openId: string;
  token: string;
  userId: Id<"users">;
}> => {
  const now = options.now ?? Date.now();
  const token = options.token ?? generateSessionToken();
  const tokenHash = await hashSessionToken(token);
  const openId = options.user?.openId ?? `openid_test_${token.slice(0, 12)}`;
  const expiresAt = options.expiresAt ?? now + SESSION_TTL_MS;
  const useTriggers = options.useTriggers ?? false;

  const userId = await t.run(async (rawCtx) => {
    const db = useTriggers ? triggers.wrapDB(rawCtx).db : rawCtx.db;
    const id = await db.insert(
      "users",
      makeUserDoc({
        openId,
        updatedAt: now,
        ...options.user,
      }),
    );

    await db.insert("userSessions", {
      expiresAt,
      tokenHash,
      userId: id,
    });

    return id;
  });

  return {
    openId,
    token,
    userId,
  };
};
