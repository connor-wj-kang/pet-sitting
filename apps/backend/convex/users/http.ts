import { z } from "zod";

import { internal } from "../_generated/api";
import { createAppError } from "../lib/errors";
import {
  createDomainRouter,
  extractBearerToken,
  getCurrentUser,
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

const updatePetRequestSchema = z.object({
  age: z.string().optional().default(""),
  breed: z.string().optional().default(""),
  flags: z.array(z.string()).optional().default([]),
  image: z.string().optional(),
  name: z.string().optional().default(""),
  note: z.string().optional().default(""),
  species: z.string().optional().default(""),
});

const registerSitterRequestSchema = z
  .object({
    acceptedCategories: z.array(z.string()).optional(),
    intro: z.string().optional(),
    maxDogWeightKg: z.number().optional(),
    serviceRadiusKm: z.number().optional(),
  })
  .strict();

const updateSitterProfileRequestSchema = z.object({
  acceptedCategories: z.array(z.string()).optional(),
  intro: z.string().optional().default(""),
  maxDogWeightKg: z.number().optional(),
  serviceRadiusKm: z.number().optional(),
});

const updateLocationRequestSchema = z.object({
  latitude: z.number(),
  longitude: z.number(),
  radiusKm: z.number().optional(),
});

export const usersHttp = createDomainRouter();

usersHttp.post("/auth/wechat/login", async (c) => {
  const body = await parseJsonBody(c, loginRequestSchema);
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
  const user = getCurrentUser(c);
  const profile = await c.env.runQuery(internal.users.ops.getProfile, {
    now: Date.now(),
    userId: user._id,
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
  const user = getCurrentUser(c);
  const body = await parseJsonBody(c, updateProfileRequestSchema);
  const profile = await c.env.runMutation(internal.users.ops.updateProfile, {
    ...(body.avatar !== undefined ? { avatar: body.avatar } : {}),
    name: body.name,
    now: Date.now(),
    userId: user._id,
  });

  return okData(c, profile, 200);
});

usersHttp.get("/owner/address", requireUserMiddleware, async (c) => {
  const user = getCurrentUser(c);
  const address = await c.env.runQuery(internal.users.ops.getOwnerAddress, {
    ownerId: user._id,
  });

  return okData(c, address, 200);
});

usersHttp.post("/owner/address", requireUserMiddleware, async (c) => {
  const user = getCurrentUser(c);
  const body = await parseJsonBody(c, saveOwnerAddressRequestSchema);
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
  const user = getCurrentUser(c);
  const profile = await c.env.runQuery(internal.users.ops.getProfile, {
    now: Date.now(),
    userId: user._id,
  });

  return okData(c, profile, 200);
});

usersHttp.get("/owner/pets", requireUserMiddleware, async (c) => {
  const user = getCurrentUser(c);
  const pets = await c.env.runQuery(internal.users.ops.listPets, {
    ownerId: user._id,
  });

  return okData(c, pets, 200);
});

usersHttp.post("/pets", requireUserMiddleware, async (c) => {
  const user = getCurrentUser(c);
  const body = await parseJsonBody(c, createPetRequestSchema);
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
  const user = getCurrentUser(c);
  const pet = await c.env.runQuery(internal.users.ops.getPet, {
    ownerId: user._id,
    petId: c.req.param("id"),
  });

  return okData(c, pet, 200);
});

usersHttp.post("/pets/:id", requireUserMiddleware, async (c) => {
  const user = getCurrentUser(c);
  const body = await parseJsonBody(c, updatePetRequestSchema);
  const pet = await c.env.runMutation(internal.users.ops.updatePet, {
    age: body.age,
    breed: body.breed,
    flags: body.flags,
    ...(body.image !== undefined ? { image: body.image } : {}),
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
  const category = c.req.query("category");
  const sitters = await c.env.runQuery(internal.users.ops.nearbySitters, {
    ...(category !== undefined ? { category } : {}),
    lat,
    lng,
    now: Date.now(),
    ...(radiusKm !== undefined ? { radiusKm } : {}),
  });

  return okData(c, sitters, 200);
});

usersHttp.get("/sitters/match", requireUserMiddleware, async (c) => {
  const user = getCurrentUser(c);
  const lat = parseFiniteQueryNumber(c.req.query("lat"));
  const lng = parseFiniteQueryNumber(c.req.query("lng"));
  const category = c.req.query("category");
  const result = await c.env.runQuery(internal.users.ops.matchSittersForUser, {
    ...(category !== undefined ? { category } : {}),
    ...(lat !== null && lng !== null ? { lat, lng } : {}),
    now: Date.now(),
    userId: user._id,
  });

  return okData(c, result, 200);
});

usersHttp.get("/sitters/:id/reviews", requireUserMiddleware, async (c) => {
  const user = getCurrentUser(c);
  const targetId = c.req.param("id");

  if (targetId === user._id) {
    return okData(c, [], 200);
  }

  const role = c.req.query("role") ?? "OWNER";
  const limit = parseLimitQuery(c.req.query("limit"), 20);
  const reviews = await c.env.runQuery(internal.users.ops.getSitterReviews, {
    limit,
    role,
    targetId,
  });

  return okData(c, reviews, 200);
});

usersHttp.post("/sitter/register", requireUserMiddleware, async (c) => {
  const user = getCurrentUser(c);
  const body = await parseJsonBody(c, registerSitterRequestSchema);
  const result = await c.env.runMutation(internal.users.ops.registerSitter, {
    ...(body.acceptedCategories !== undefined
      ? { acceptedCategories: body.acceptedCategories }
      : {}),
    ...(body.intro !== undefined ? { intro: body.intro } : {}),
    ...(body.maxDogWeightKg !== undefined
      ? { maxDogWeightKg: body.maxDogWeightKg }
      : {}),
    now: Date.now(),
    ...(body.serviceRadiusKm !== undefined
      ? { serviceRadiusKm: body.serviceRadiusKm }
      : {}),
    userId: user._id,
  });

  return okData(c, result, 200);
});

usersHttp.post("/sitter/profile", requireUserMiddleware, async (c) => {
  const user = getCurrentUser(c);
  const body = await parseJsonBody(c, updateSitterProfileRequestSchema);
  const student = await c.env.runMutation(
    internal.users.ops.updateSitterProfile,
    {
      ...(body.acceptedCategories !== undefined
        ? { acceptedCategories: body.acceptedCategories }
        : {}),
      intro: body.intro,
      ...(body.maxDogWeightKg !== undefined
        ? { maxDogWeightKg: body.maxDogWeightKg }
        : {}),
      now: Date.now(),
      ...(body.serviceRadiusKm !== undefined
        ? { serviceRadiusKm: body.serviceRadiusKm }
        : {}),
      userId: user._id,
    },
  );

  return okData(c, student, 200);
});

usersHttp.post("/student/location", requireUserMiddleware, async (c) => {
  const user = getCurrentUser(c);
  const body = await parseJsonBody(c, updateLocationRequestSchema);
  const location = await c.env.runMutation(
    internal.users.ops.updateStudentLocation,
    {
      latitude: body.latitude,
      longitude: body.longitude,
      now: Date.now(),
      ...(body.radiusKm !== undefined ? { radiusKm: body.radiusKm } : {}),
      userId: user._id,
    },
  );

  return okData(c, location, 200);
});

usersHttp.get("/student/profile", requireUserMiddleware, async (c) => {
  const user = getCurrentUser(c);
  const student = await c.env.runQuery(internal.users.ops.getStudentProfile, {
    now: Date.now(),
    userId: user._id,
  });

  return okData(c, { ...student, rating: 0 }, 200);
});
