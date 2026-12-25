import { z } from "zod";

import { internal } from "../_generated/api";
import {
  assertTextContentSafe,
  WECHAT_CONTENT_SCENE,
} from "../lib/contentSecurity";
import { createAppError } from "../lib/errors";
import {
  createDomainRouter,
  okData,
  parseJsonBody,
  parseOptionalJsonBody,
  requireUserMiddleware,
} from "../lib/http";
import { rateLimiter } from "../lib/rateLimit";

const pricingPreviewSchema = z
  .object({
    baseAmountFen: z.number().int("基础服务金额必须为整数"),
    ownerId: z.string().optional(),
    serviceCategory: z.string().optional(),
    sitterId: z.string().optional(),
  })
  .strict();

const openDisputeSchema = z
  .object({
    category: z.string().optional(),
    description: z.string(),
    evidencePhotos: z.array(z.string()).optional(),
  })
  .strict();

const createWithdrawalSchema = z
  .object({
    note: z.string().optional(),
  })
  .strict();

export const marketplaceHttp = createDomainRouter();

marketplaceHttp.post("/pricing/preview", requireUserMiddleware, async (c) => {
  const user = c.var.currentUser;
  const body = await parseJsonBody(c, pricingPreviewSchema);
  const trimmedSitterId = (body.sitterId ?? "").trim();
  const isSelfAsSitter = trimmedSitterId === user._id;
  const breakdown = await c.env.runQuery(
    internal.marketplace.ops.previewPricing,
    {
      baseAmountFen: body.baseAmountFen,
      currentUserId: user._id,
      ownerId: isSelfAsSitter ? body.ownerId : user._id,
      serviceCategory: body.serviceCategory,
      sitterId: body.sitterId,
    },
  );

  return okData(c, breakdown, 200);
});

marketplaceHttp.post(
  "/orders/:id/disputes",
  requireUserMiddleware,
  async (c) => {
    const user = c.var.currentUser;
    const body = await parseJsonBody(c, openDisputeSchema);

    await assertTextContentSafe(c.env, {
      fields: [body.description],
      openId: user.openId,
      scene: WECHAT_CONTENT_SCENE.COMMENT,
      throwOnReview: true,
    });

    const dispute = await c.env.runMutation(
      internal.marketplace.ops.openDispute,
      {
        actorId: user._id,
        category: body.category,
        description: body.description,
        evidencePhotos: body.evidencePhotos,
        now: Date.now(),
        orderId: c.req.param("id"),
      },
    );

    return okData(c, dispute, 201);
  },
);

marketplaceHttp.get("/student/earnings", requireUserMiddleware, async (c) => {
  const user = c.var.currentUser;
  const earnings = await c.env.runQuery(
    internal.marketplace.ops.getStudentEarnings,
    {
      now: Date.now(),
      studentId: user._id,
    },
  );

  return okData(c, earnings, 200);
});

marketplaceHttp.post(
  "/student/withdrawals",
  requireUserMiddleware,
  async (c) => {
    const user = c.var.currentUser;
    const body = await parseOptionalJsonBody(c, createWithdrawalSchema);
    const withdrawal = await c.env.runMutation(
      internal.marketplace.ops.requestWithdrawal,
      {
        note: body.note,
        now: Date.now(),
        sitterId: user._id,
      },
    );

    return okData(c, withdrawal, 200);
  },
);

marketplaceHttp.post(
  "/student/withdrawals/:id/sync",
  requireUserMiddleware,
  async (c) => {
    const user = c.var.currentUser;
    const limit = await rateLimiter.limit(c.env, "withdrawalSync", {
      key: user._id,
    });

    if (!limit.ok) {
      throw createAppError("RATE_LIMITED", "提现状态查询过于频繁，请稍后再试");
    }

    const withdrawal = await c.env.runAction(
      internal.payments.node.syncWithdrawalForSitter,
      {
        sitterId: user._id,
        withdrawalId: c.req.param("id"),
      },
    );

    return okData(c, withdrawal, 200);
  },
);
