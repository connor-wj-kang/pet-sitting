import { z } from "zod";

import { internal } from "../_generated/api";
import {
  assertTextContentSafe,
  WECHAT_CONTENT_SCENE,
} from "../lib/contentSecurity";
import { createAppError } from "../lib/errors";
import {
  createDomainRouter,
  extractBearerToken,
  getClientMetadata,
  okData,
  parseFiniteQueryNumber,
  parseJsonBody,
  parseLimitQuery,
  requireUserMiddleware,
} from "../lib/http";
import {
  getEnvWeChatAuthConfig,
  resolveWeChatLoginOpenId,
} from "../lib/wechatAuth";

const loginRequestSchema = z.object({
  avatar: z.string().optional().default(""),
  code: z.string().optional().default(""),
  deviceId: z.string().optional().default(""),
  nickname: z.string().optional().default(""),
});

const updateProfileRequestSchema = z.object({
  avatar: z.string().optional(),
  name: z.string().optional().default(""),
});

const completeOnboardingRequestSchema = z
  .object({
    agreed: z.boolean(),
    role: z.string(),
  })
  .strict();

const switchPrimaryRoleRequestSchema = z
  .object({
    role: z.string(),
  })
  .strict();

const saveOwnerAddressRequestSchema = z.object({
  community: z.string().optional().default(""),
  detail: z.string().optional().default(""),
  latitude: z.number(),
  locationName: z.string().optional().default(""),
  longitude: z.number(),
});

const createPetRequestSchema = z.object({
  age: z.string().optional().default(""),
  breed: z.string().optional().default(""),
  flags: z.array(z.string()).optional().default([]),
  image: z.string().optional().default(""),
  name: z.string().optional().default(""),
  note: z.string().optional().default(""),
  species: z.string().optional().default(""),
});

const updatePetRequestSchema = createPetRequestSchema.extend({
  image: z.string().optional(),
});

const sitterProfileFieldsSchema = z.object({
  acceptedCategories: z.array(z.string()).optional(),
  intro: z.string().optional(),
  maxDogWeightKg: z.number().optional(),
  serviceRadiusKm: z.number().optional(),
});

const registerSitterRequestSchema = sitterProfileFieldsSchema
  .extend({
    serviceCommunity: z.string().optional(),
    sitterPersona: z.string().optional(),
  })
  .strict();

const updateSitterProfileRequestSchema = sitterProfileFieldsSchema;

const updateLocationRequestSchema = z.object({
  latitude: z.number(),
  longitude: z.number(),
  radiusKm: z.number().optional(),
});

const MAX_LOGIN_FALLBACK_KEY_LENGTH = 128;

const resolveLoginRateLimitKey = (
  clientIp: string,
  body: { code: string; deviceId: string },
): string => {
  if (clientIp.length > 0) {
    return `ip:${clientIp}`;
  }

  const device = body.deviceId.trim();

  if (device.length > 0) {
    return `device:${device.slice(0, MAX_LOGIN_FALLBACK_KEY_LENGTH)}`;
  }

  const code = body.code.trim();

  if (code.length > 0) {
    return `code:${code.slice(0, MAX_LOGIN_FALLBACK_KEY_LENGTH)}`;
  }

  return "anonymous";
};

export const usersHttp = createDomainRouter();

usersHttp.post("/auth/wechat/login", async (c) => {
  const body = await parseJsonBody(c, loginRequestSchema);
  const { clientIp } = getClientMetadata(c);

  await c.env.runMutation(internal.users.ops.reserveLoginQuota, {
    key: resolveLoginRateLimitKey(clientIp, body),
  });

  const openId = await resolveWeChatLoginOpenId({
    code: body.code,
    config: getEnvWeChatAuthConfig(),
    deviceId: body.deviceId,
  });
  const session = await c.env.runMutation(internal.users.ops.login, {
    avatar: body.avatar,
    nickname: body.nickname,
    now: Date.now(),
    openId,
    phoneMask: "",
  });

  return okData(c, session, 200);
});

usersHttp.get("/auth/me", requireUserMiddleware, async (c) => {
  const profile = await c.env.runQuery(internal.users.ops.getProfile, {
    now: Date.now(),
    userId: c.var.currentUser._id,
  });

  return okData(c, profile, 200);
});

usersHttp.post("/auth/logout", requireUserMiddleware, async (c) => {
  const result = await c.env.runMutation(internal.users.ops.logout, {
    token: extractBearerToken(c),
  });

  return okData(c, result, 200);
});

usersHttp.post("/profile", requireUserMiddleware, async (c) => {
  const user = c.var.currentUser;
  const body = await parseJsonBody(c, updateProfileRequestSchema);

  await assertTextContentSafe(c.env, {
    fields: [body.name],
    openId: user.openId,
    scene: WECHAT_CONTENT_SCENE.PROFILE,
    throwOnReview: true,
  });

  const profile = await c.env.runMutation(internal.users.ops.updateProfile, {
    avatar: body.avatar,
    name: body.name,
    now: Date.now(),
    userId: user._id,
  });

  return okData(c, profile, 200);
});

usersHttp.post("/onboarding/complete", requireUserMiddleware, async (c) => {
  const body = await parseJsonBody(c, completeOnboardingRequestSchema);
  const profile = await c.env.runMutation(
    internal.users.ops.completeOnboarding,
    {
      agreed: body.agreed,
      now: Date.now(),
      role: body.role,
      userId: c.var.currentUser._id,
    },
  );

  return okData(c, profile, 200);
});

usersHttp.post("/onboarding/switch-role", requireUserMiddleware, async (c) => {
  const body = await parseJsonBody(c, switchPrimaryRoleRequestSchema);
  const profile = await c.env.runMutation(
    internal.users.ops.switchPrimaryRole,
    {
      now: Date.now(),
      role: body.role,
      userId: c.var.currentUser._id,
    },
  );

  return okData(c, profile, 200);
});

usersHttp.get("/owner/address", requireUserMiddleware, async (c) => {
  const address = await c.env.runQuery(internal.users.ops.getOwnerAddress, {
    ownerId: c.var.currentUser._id,
  });

  return okData(c, address, 200);
});

usersHttp.post("/owner/address", requireUserMiddleware, async (c) => {
  const user = c.var.currentUser;
  const body = await parseJsonBody(c, saveOwnerAddressRequestSchema);

  await assertTextContentSafe(c.env, {
    fields: [body.community, body.locationName, body.detail],
    openId: user.openId,
    scene: WECHAT_CONTENT_SCENE.PROFILE,
    throwOnReview: true,
  });

  const address = await c.env.runMutation(internal.users.ops.saveOwnerAddress, {
    community: body.community,
    detail: body.detail,
    latitude: body.latitude,
    locationName: body.locationName,
    longitude: body.longitude,
    now: Date.now(),
    ownerId: user._id,
  });

  return okData(c, address, 200);
});

usersHttp.get("/owner/profile", requireUserMiddleware, async (c) => {
  const profile = await c.env.runQuery(internal.users.ops.getProfile, {
    now: Date.now(),
    userId: c.var.currentUser._id,
  });

  return okData(c, profile, 200);
});

usersHttp.get("/owner/pets", requireUserMiddleware, async (c) => {
  const pets = await c.env.runQuery(internal.users.ops.listPets, {
    ownerId: c.var.currentUser._id,
  });

  return okData(c, pets, 200);
});

usersHttp.post("/pets", requireUserMiddleware, async (c) => {
  const user = c.var.currentUser;
  const body = await parseJsonBody(c, createPetRequestSchema);

  await assertTextContentSafe(c.env, {
    fields: [body.name, body.breed, body.age, body.note, ...body.flags],
    openId: user.openId,
    scene: WECHAT_CONTENT_SCENE.PROFILE,
    throwOnReview: true,
  });

  const pet = await c.env.runMutation(internal.users.ops.createPet, {
    age: body.age,
    breed: body.breed,
    flags: body.flags,
    image: body.image,
    name: body.name,
    note: body.note,
    now: Date.now(),
    ownerId: user._id,
    species: body.species,
  });

  return okData(c, pet, 201);
});

usersHttp.get("/pets/:id", requireUserMiddleware, async (c) => {
  const pet = await c.env.runQuery(internal.users.ops.getPet, {
    ownerId: c.var.currentUser._id,
    petId: c.req.param("id"),
  });

  return okData(c, pet, 200);
});

usersHttp.post("/pets/:id", requireUserMiddleware, async (c) => {
  const user = c.var.currentUser;
  const body = await parseJsonBody(c, updatePetRequestSchema);

  await assertTextContentSafe(c.env, {
    fields: [body.name, body.breed, body.age, body.note, ...body.flags],
    openId: user.openId,
    scene: WECHAT_CONTENT_SCENE.PROFILE,
    throwOnReview: true,
  });

  const pet = await c.env.runMutation(internal.users.ops.updatePet, {
    age: body.age,
    breed: body.breed,
    flags: body.flags,
    image: body.image,
    name: body.name,
    note: body.note,
    now: Date.now(),
    ownerId: user._id,
    petId: c.req.param("id"),
    species: body.species,
  });

  return okData(c, pet, 200);
});

usersHttp.get("/sitters/nearby", requireUserMiddleware, async (c) => {
  const lat = parseFiniteQueryNumber(c.req.query("lat"));

  if (lat === null) {
    throw createAppError("VALIDATION_ERROR", "请提供有效纬度 lat");
  }

  const lng = parseFiniteQueryNumber(c.req.query("lng"));

  if (lng === null) {
    throw createAppError("VALIDATION_ERROR", "请提供有效经度 lng");
  }

  const radiusKm = parseFiniteQueryNumber(c.req.query("radiusKm")) ?? undefined;
  const sitters = await c.env.runQuery(internal.users.ops.nearbySitters, {
    category: c.req.query("category"),
    lat,
    lng,
    now: Date.now(),
    radiusKm,
    viewerId: c.var.currentUser._id,
  });

  return okData(c, sitters, 200);
});

usersHttp.get("/sitters/match", requireUserMiddleware, async (c) => {
  const lat = parseFiniteQueryNumber(c.req.query("lat"));
  const lng = parseFiniteQueryNumber(c.req.query("lng"));
  const result = await c.env.runQuery(internal.users.ops.matchSittersForUser, {
    category: c.req.query("category"),
    ...(lat !== null && lng !== null ? { lat, lng } : {}),
    now: Date.now(),
    userId: c.var.currentUser._id,
  });

  return okData(c, result, 200);
});

usersHttp.get("/sitters/:id/reviews", requireUserMiddleware, async (c) => {
  const requestedRole = c.req.query("role")?.trim().toUpperCase();

  if (
    requestedRole !== undefined &&
    requestedRole.length > 0 &&
    requestedRole !== "OWNER"
  ) {
    throw createAppError("FORBIDDEN", "仅支持查看宠主对宠护师的公开评价");
  }

  const reviews = await c.env.runQuery(internal.users.ops.getSitterReviews, {
    limit: parseLimitQuery(c.req.query("limit"), 20),
    targetId: c.req.param("id"),
    viewerId: c.var.currentUser._id,
  });

  return okData(c, reviews, 200);
});

usersHttp.post("/sitter/register", requireUserMiddleware, async (c) => {
  const user = c.var.currentUser;
  const body = await parseJsonBody(c, registerSitterRequestSchema);

  await assertTextContentSafe(c.env, {
    fields: [body.intro, body.serviceCommunity],
    openId: user.openId,
    scene: WECHAT_CONTENT_SCENE.PROFILE,
    throwOnReview: true,
  });

  const result = await c.env.runMutation(internal.users.ops.registerSitter, {
    acceptedCategories: body.acceptedCategories,
    intro: body.intro,
    maxDogWeightKg: body.maxDogWeightKg,
    now: Date.now(),
    serviceCommunity: body.serviceCommunity,
    serviceRadiusKm: body.serviceRadiusKm,
    sitterPersona: body.sitterPersona,
    userId: user._id,
  });

  return okData(c, result, 200);
});

usersHttp.post("/sitter/profile", requireUserMiddleware, async (c) => {
  const user = c.var.currentUser;
  const body = await parseJsonBody(c, updateSitterProfileRequestSchema);

  await assertTextContentSafe(c.env, {
    fields: [body.intro],
    openId: user.openId,
    scene: WECHAT_CONTENT_SCENE.PROFILE,
    throwOnReview: true,
  });

  const student = await c.env.runMutation(
    internal.users.ops.updateSitterProfile,
    {
      acceptedCategories: body.acceptedCategories,
      intro: body.intro,
      maxDogWeightKg: body.maxDogWeightKg,
      now: Date.now(),
      serviceRadiusKm: body.serviceRadiusKm,
      userId: user._id,
    },
  );

  return okData(c, student, 200);
});

usersHttp.post("/student/location", requireUserMiddleware, async (c) => {
  const body = await parseJsonBody(c, updateLocationRequestSchema);
  const location = await c.env.runMutation(
    internal.users.ops.updateStudentLocation,
    {
      latitude: body.latitude,
      longitude: body.longitude,
      now: Date.now(),
      radiusKm: body.radiusKm,
      userId: c.var.currentUser._id,
    },
  );

  return okData(c, location, 200);
});

usersHttp.get("/student/profile", requireUserMiddleware, async (c) => {
  const student = await c.env.runQuery(internal.users.ops.getStudentProfile, {
    now: Date.now(),
    userId: c.var.currentUser._id,
  });

  return okData(c, student, 200);
});
