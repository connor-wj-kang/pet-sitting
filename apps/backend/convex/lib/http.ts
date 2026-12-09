import type { HonoWithConvex } from "convex-helpers/server/hono";

import { Hono } from "hono";

import type { ActionCtx } from "../_generated/server";

import { getAppErrorHttpStatus, parseAppError } from "./errors";

type DomainHttpRouter = HonoWithConvex<ActionCtx>;

export const createDomainRouter = (): DomainHttpRouter => {
  return new Hono();
};

export const createApiRouter = (): DomainHttpRouter => {
  const app: DomainHttpRouter = new Hono();

  app.onError((error, c) => {
    const appError = parseAppError(error);

    if (appError !== null) {
      return c.json(
        {
          code: appError.code,
          message: appError.message,
        },
        getAppErrorHttpStatus(appError.code),
      );
    }

    console.error("Unhandled HTTP API error:", error);

    return c.json(
      {
        code: "INTERNAL_ERROR",
        message: "Internal server error",
      },
      500,
    );
  });

  app.notFound((c) => {
    return c.json(
      {
        code: "NOT_FOUND",
        message: "Endpoint not found",
      },
      404,
    );
  });

  return app;
};
