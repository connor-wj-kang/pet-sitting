import {
  customAction,
  customCtx,
  customMutation,
  customQuery,
} from "convex-helpers/server/customFunctions";

import {
  action as rawAction,
  internalMutation as rawInternalMutation,
  mutation as rawMutation,
  query as rawQuery,
} from "../_generated/server";
import { requireAdmin, requireSuperAdmin } from "./auth";
import { triggers } from "./triggers";

export const mutation = customMutation(rawMutation, customCtx(triggers.wrapDB));

export const internalMutation = customMutation(
  rawInternalMutation,
  customCtx(triggers.wrapDB),
);

export const adminAction = customAction(
  rawAction,
  customCtx(async (ctx) => ({
    admin: await requireAdmin(ctx),
  })),
);

export const adminQuery = customQuery(
  rawQuery,
  customCtx(async (ctx) => ({
    admin: await requireAdmin(ctx),
  })),
);

export const adminMutation = customMutation(
  rawMutation,
  customCtx(async (ctx) => {
    const admin = await requireAdmin(ctx);

    return { ...triggers.wrapDB(ctx), admin };
  }),
);

export const superAdminQuery = customQuery(
  rawQuery,
  customCtx(async (ctx) => ({
    admin: await requireSuperAdmin(ctx),
  })),
);

export const superAdminMutation = customMutation(
  rawMutation,
  customCtx(async (ctx) => {
    const admin = await requireSuperAdmin(ctx);

    return { ...triggers.wrapDB(ctx), admin };
  }),
);
