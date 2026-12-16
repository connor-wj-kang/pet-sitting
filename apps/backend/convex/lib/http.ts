import type { HonoWithConvex } from "convex-helpers/server/hono";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { z } from "zod";

import { Hono } from "hono";
import { cors } from "hono/cors";
import { createMiddleware } from "hono/factory";

import type { Doc, Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";

import { internal } from "../_generated/api";
import { createAppError, getAppErrorHttpStatus, parseAppError } from "./errors";

export type ApiContext = Context<ApiEnv>;

export type ApiEnv = {
  Bindings: {
    [Name in keyof ActionCtx]: ActionCtx[Name];
  };
  Variables: ApiVariables;
};

export type ApiVariables = {
  currentUser?: AuthenticatedUser;
};

export type AuthenticatedApiEnv = {
  Bindings: ApiEnv["Bindings"];
  Variables: {
    currentUser: AuthenticatedUser;
  };
};

export type AuthenticatedUser = {
  _id: Id<"users">;
  accountStatus: Doc<"users">["accountStatus"];
  name: string;
  openId: string;
  ownerVerified: boolean;
  studentStatus: Doc<"users">["studentStatus"];
  studentVerified: boolean;
};

export type ClientMetadata = {
  clientIp: string;
  userAgent: string;
};

export type DomainHttpRouter = HonoWithConvex<ActionCtx, ApiVariables>;

const AUTH_TIMESTAMP_BUCKET_MS = 60_000;
const BEARER_HEADER_PATTERN = /^Bearer\s+(.+)$/i;
const CONTENT_LENGTH_PATTERN = /^\d+$/;
const MAX_HEADER_LENGTH = 512;
const MAX_JSON_BODY_BYTES = 1024 * 1024;
const TEXT_ENCODER = new TextEncoder();

export const parseContentLengthHeader = (
  raw: string | undefined,
): null | number => {
  if (raw === undefined) {
    return null;
  }

  const trimmed = raw.trim();

  if (!CONTENT_LENGTH_PATTERN.test(trimmed)) {
    return null;
  }

  return Number(trimmed);
};

const extractRightmostForwardedIp = (raw: string | undefined): string => {
  if (raw === undefined) {
    return "";
  }

  const parts = raw.split(",");

  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const candidate = parts[index]?.trim() ?? "";

    if (candidate.length > 0) {
      return candidate;
    }
  }

  return "";
};

const assertJsonContentLength = <E extends ApiEnv>(c: Context<E>): void => {
  const contentLength = parseContentLengthHeader(
    c.req.header("content-length"),
  );

  if (contentLength !== null && contentLength > MAX_JSON_BODY_BYTES) {
    throw createAppError("INVALID_JSON", "请求体过大");
  }
};

const assertJsonBodySize = (rawText: string): void => {
  if (TEXT_ENCODER.encode(rawText).byteLength > MAX_JSON_BODY_BYTES) {
    throw createAppError("INVALID_JSON", "请求体过大");
  }
};

export const createDomainRouter = (): DomainHttpRouter => {
  return new Hono<ApiEnv>();
};

export const okData = <T, E extends ApiEnv = ApiEnv>(
  c: Context<E>,
  data: T,
  status: ContentfulStatusCode = 200,
): Response => {
  return c.json({ data }, status);
};

export const extractBearerToken = <E extends ApiEnv>(c: Context<E>): string => {
  const header = (c.req.header("Authorization") ?? "").trim();
  const match = BEARER_HEADER_PATTERN.exec(header);

  return match?.[1]?.trim() ?? "";
};

export const getClientMetadata = <E extends ApiEnv>(
  c: Context<E>,
): ClientMetadata => {
  const realIp = (c.req.header("x-real-ip") ?? "").trim();
  const forwardedIp = extractRightmostForwardedIp(
    c.req.header("x-forwarded-for"),
  );
  const clientIp = (realIp || forwardedIp).slice(0, MAX_HEADER_LENGTH);
  const userAgent = (c.req.header("user-agent") ?? "")
    .trim()
    .slice(0, MAX_HEADER_LENGTH);

  return { clientIp, userAgent };
};

export const parseFiniteQueryNumber = (
  raw: string | undefined,
): null | number => {
  if (raw === undefined) {
    return null;
  }

  const trimmed = raw.trim();

  if (trimmed.length === 0) {
    return null;
  }

  const parsed = Number(trimmed);

  return Number.isFinite(parsed) ? parsed : null;
};

export const parseLimitQuery = (
  raw: string | undefined,
  fallback: number,
  options?: {
    max?: number;
    min?: number;
  },
): number => {
  const parsed = parseFiniteQueryNumber(raw);

  if (parsed === null) {
    return fallback;
  }

  const truncated = Math.trunc(parsed);
  const min = options?.min ?? 1;

  if (truncated < min) {
    return fallback;
  }

  if (options?.max !== undefined && truncated > options.max) {
    return options.max;
  }

  return truncated;
};

export const parseJsonBody = async <T, E extends ApiEnv = ApiEnv>(
  c: Context<E>,
  schema: z.ZodType<T>,
  options?: { allowEmpty?: boolean },
): Promise<T> => {
  assertJsonContentLength(c);
  const rawText = await c.req.text();
  assertJsonBodySize(rawText);
  let parsedJson: unknown;

  if (options?.allowEmpty && rawText.trim().length === 0) {
    parsedJson = {};
  } else {
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      throw createAppError("INVALID_JSON", "请求内容格式不正确");
    }
  }

  const result = schema.safeParse(parsedJson);

  if (!result.success) {
    throw createAppError(
      "VALIDATION_ERROR",
      result.error.issues[0]?.message ?? "请求参数无效",
    );
  }

  return result.data;
};

export const parseOptionalJsonBody = async <T, E extends ApiEnv = ApiEnv>(
  c: Context<E>,
  schema: z.ZodType<T>,
): Promise<T> => {
  return await parseJsonBody(c, schema, { allowEmpty: true });
};

export const requireUserMiddleware = createMiddleware<AuthenticatedApiEnv>(
  async (c, next) => {
    const token = extractBearerToken(c);

    if (token.length === 0) {
      throw createAppError("UNAUTHORIZED", "请先登录");
    }

    const nowBucket =
      Math.floor(Date.now() / AUTH_TIMESTAMP_BUCKET_MS) *
      AUTH_TIMESTAMP_BUCKET_MS;
    const user = await c.env.runQuery(internal.users.ops.authenticate, {
      now: nowBucket,
      token,
    });

    if (user === null) {
      throw createAppError("UNAUTHORIZED", "登录已过期，请重新登录");
    }

    if (user.accountStatus === "DISABLED") {
      throw createAppError("FORBIDDEN", "账号已被停用，请联系平台客服");
    }

    c.set("currentUser", user);
    await next();
  },
);

export const createApiRouter = (): DomainHttpRouter => {
  const app: DomainHttpRouter = new Hono<ApiEnv>();

  app.use(
    "*",
    cors({
      allowHeaders: ["Content-Type", "Authorization"],
      allowMethods: ["GET", "POST", "OPTIONS"],
      origin: "*",
    }),
  );

  app.use("*", async (c, next) => {
    await next();
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
  });

  app.onError((error, c) => {
    const appError = parseAppError(error);

    if (appError !== null) {
      return c.json(
        {
          error: {
            code: appError.code,
            message: appError.message,
          },
        },
        getAppErrorHttpStatus(appError.code),
      );
    }

    console.error("Unhandled HTTP API error:", error);

    return c.json(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "Internal server error",
        },
      },
      500,
    );
  });

  app.notFound((c) => {
    return c.json(
      {
        error: {
          code: "NOT_FOUND",
          message: "Endpoint not found",
        },
      },
      404,
    );
  });

  return app;
};
