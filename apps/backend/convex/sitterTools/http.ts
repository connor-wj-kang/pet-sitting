import { z } from "zod";

import { internal } from "../_generated/api";
import {
  assertTextContentSafe,
  WECHAT_CONTENT_SCENE,
} from "../lib/contentSecurity";
import {
  createDomainRouter,
  okData,
  parseJsonBody,
  parseLimitQuery,
  requireUserMiddleware,
} from "../lib/http";

const updateSitterCardRequestSchema = z
  .object({
    acceptedCategories: z.array(z.string()).optional(),
    extraPetPriceFen: z.number().optional(),
    feedBasePriceFen: z.number().optional(),
    holidayPriceFen: z.number().optional(),
    intro: z.string().optional(),
    introVideo: z.string().optional(),
    introVideoDurationSec: z.number().optional(),
    maxDogWeightKg: z.number().optional(),
    serviceCommunity: z.string().optional(),
    serviceRadiusKm: z.number().optional(),
    sitterPersona: z.string().optional(),
    sitterTags: z.array(z.string()).optional(),
    walkBasePriceFen: z.number().optional(),
  })
  .strict();

const createStandaloneReportRequestSchema = z
  .object({
    checkItems: z.array(z.string()),
    communityLabel: z.string().optional(),
    durationMinutes: z.number().optional(),
    locationLabel: z.string().optional(),
    note: z.string().optional(),
    ownerLabel: z.string().optional(),
    petName: z.string(),
    petType: z.string().optional(),
    photos: z.array(z.string()).optional(),
    publicVisible: z.boolean().optional(),
    visitDate: z.string().optional(),
    visitTimeLabel: z.string().optional(),
  })
  .strict();

export const sitterToolsHttp = createDomainRouter();

sitterToolsHttp.get("/sitter/card", requireUserMiddleware, async (c) => {
  const user = c.var.currentUser;
  const card = await c.env.runQuery(internal.sitterTools.ops.getSitterCard, {
    now: Date.now(),
    userId: user._id,
  });

  return okData(c, card, 200);
});

sitterToolsHttp.post("/sitter/card", requireUserMiddleware, async (c) => {
  const user = c.var.currentUser;
  const body = await parseJsonBody(c, updateSitterCardRequestSchema);

  await assertTextContentSafe(c.env, {
    fields: [body.intro, body.serviceCommunity, ...(body.sitterTags ?? [])],
    openId: user.openId,
    scene: WECHAT_CONTENT_SCENE.PROFILE,
    throwOnReview: true,
  });

  const card = await c.env.runMutation(
    internal.sitterTools.ops.updateSitterCard,
    {
      ...(body.acceptedCategories !== undefined
        ? { acceptedCategories: body.acceptedCategories }
        : {}),
      ...(body.extraPetPriceFen !== undefined
        ? { extraPetPriceFen: body.extraPetPriceFen }
        : {}),
      ...(body.feedBasePriceFen !== undefined
        ? { feedBasePriceFen: body.feedBasePriceFen }
        : {}),
      ...(body.holidayPriceFen !== undefined
        ? { holidayPriceFen: body.holidayPriceFen }
        : {}),
      ...(body.intro !== undefined ? { intro: body.intro } : {}),
      ...(body.introVideo !== undefined ? { introVideo: body.introVideo } : {}),
      ...(body.introVideoDurationSec !== undefined
        ? { introVideoDurationSec: body.introVideoDurationSec }
        : {}),
      ...(body.maxDogWeightKg !== undefined
        ? { maxDogWeightKg: body.maxDogWeightKg }
        : {}),
      now: Date.now(),
      ...(body.serviceCommunity !== undefined
        ? { serviceCommunity: body.serviceCommunity }
        : {}),
      ...(body.serviceRadiusKm !== undefined
        ? { serviceRadiusKm: body.serviceRadiusKm }
        : {}),
      ...(body.sitterPersona !== undefined
        ? { sitterPersona: body.sitterPersona }
        : {}),
      ...(body.sitterTags !== undefined ? { sitterTags: body.sitterTags } : {}),
      userId: user._id,
      ...(body.walkBasePriceFen !== undefined
        ? { walkBasePriceFen: body.walkBasePriceFen }
        : {}),
    },
  );

  return okData(c, card, 200);
});

sitterToolsHttp.get("/sitter/reports", requireUserMiddleware, async (c) => {
  const user = c.var.currentUser;
  const limit = parseLimitQuery(c.req.query("limit"), 20, { max: 50 });
  const reports = await c.env.runQuery(
    internal.sitterTools.ops.listStandaloneReports,
    {
      limit,
      sitterId: user._id,
    },
  );

  return okData(c, reports, 200);
});

sitterToolsHttp.post("/sitter/reports", requireUserMiddleware, async (c) => {
  const user = c.var.currentUser;
  const body = await parseJsonBody(c, createStandaloneReportRequestSchema);

  await assertTextContentSafe(c.env, {
    fields: [
      body.petName,
      body.ownerLabel,
      body.communityLabel,
      body.locationLabel,
      body.visitTimeLabel,
      body.note,
      ...body.checkItems,
    ],
    openId: user.openId,
    scene: WECHAT_CONTENT_SCENE.FORUM,
    throwOnReview: true,
  });

  const report = await c.env.runMutation(
    internal.sitterTools.ops.createStandaloneReport,
    {
      checkItems: body.checkItems,
      ...(body.communityLabel !== undefined
        ? { communityLabel: body.communityLabel }
        : {}),
      ...(body.durationMinutes !== undefined
        ? { durationMinutes: body.durationMinutes }
        : {}),
      ...(body.locationLabel !== undefined
        ? { locationLabel: body.locationLabel }
        : {}),
      ...(body.note !== undefined ? { note: body.note } : {}),
      now: Date.now(),
      ...(body.ownerLabel !== undefined ? { ownerLabel: body.ownerLabel } : {}),
      petName: body.petName,
      ...(body.petType !== undefined ? { petType: body.petType } : {}),
      ...(body.photos !== undefined ? { photos: body.photos } : {}),
      ...(body.publicVisible !== undefined
        ? { publicVisible: body.publicVisible }
        : {}),
      sitterId: user._id,
      ...(body.visitDate !== undefined ? { visitDate: body.visitDate } : {}),
      ...(body.visitTimeLabel !== undefined
        ? { visitTimeLabel: body.visitTimeLabel }
        : {}),
    },
  );

  return okData(c, report, 201);
});

sitterToolsHttp.post(
  "/sitter/reports/:id/delete",
  requireUserMiddleware,
  async (c) => {
    const user = c.var.currentUser;
    const result = await c.env.runMutation(
      internal.sitterTools.ops.deleteStandaloneReport,
      {
        rawReportId: c.req.param("id"),
        sitterId: user._id,
      },
    );

    return okData(c, result, 200);
  },
);

sitterToolsHttp.get("/public/sitters/:id/card", async (c) => {
  const card = await c.env.runQuery(internal.sitterTools.ops.getPublicCard, {
    now: Date.now(),
    sitterId: c.req.param("id"),
  });

  return okData(c, card, 200);
});

sitterToolsHttp.get("/public/reports/:shareCode", async (c) => {
  const report = await c.env.runQuery(
    internal.sitterTools.ops.getPublicReport,
    {
      now: Date.now(),
      shareCode: c.req.param("shareCode"),
    },
  );

  return okData(c, report, 200);
});
