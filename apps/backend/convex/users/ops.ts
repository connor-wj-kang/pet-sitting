import { v } from "convex/values";

import { internalQuery } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import { hashSessionToken } from "../lib/session";
import {
  buildProfileView,
  buildStudentView,
  createPetTx,
  findNearbySitters,
  getOwnerAddressForUser,
  getPetForOwner,
  getUserOrThrow,
  listPetsForOwner,
  listReviewsForUser,
  loginSessionValidator,
  loginWithOpenIdTx,
  logoutByTokenTx,
  matchSittersForOrigin,
  matchSittersForUser as matchSittersForUserQuery,
  ownerAddressViewValidator,
  petViewValidator,
  profileViewValidator,
  registerSitterTx,
  reviewViewValidator,
  saveOwnerAddressTx,
  sitterMatchResultValidator,
  sitterRegistrationViewValidator,
  studentLocationViewValidator,
  studentViewValidator,
  updatePetTx,
  updateProfileTx,
  updateSitterProfileTx,
  updateStudentLocationTx,
} from "./model";
import { studentStatusValidator, userAccountStatusValidator } from "./schema";

const authenticatedUserValidator = v.object({
  _id: v.id("users"),
  accountStatus: userAccountStatusValidator,
  name: v.string(),
  openId: v.string(),
  ownerVerified: v.boolean(),
  studentStatus: studentStatusValidator,
  studentVerified: v.boolean(),
});

export const authenticate = internalQuery({
  args: {
    now: v.number(),
    token: v.string(),
  },
  handler: async (ctx, args) => {
    const trimmed = args.token.trim();

    if (trimmed.length === 0) {
      return null;
    }

    const tokenHash = await hashSessionToken(trimmed);
    const session = await ctx.db
      .query("userSessions")
      .withIndex("by_token_hash", (q) => q.eq("tokenHash", tokenHash))
      .unique();

    if (!session || session.expiresAt <= args.now) {
      return null;
    }

    const user = await ctx.db.get("users", session.userId);

    if (!user) {
      return null;
    }

    const studentExpired =
      user.studentVerified &&
      user.verificationExpiresAt !== null &&
      user.verificationExpiresAt <= args.now;

    return {
      _id: user._id,
      accountStatus: user.accountStatus,
      name: user.name,
      openId: user.openId,
      ownerVerified: user.ownerVerified,
      studentStatus: studentExpired ? "EXPIRED" : user.studentStatus,
      studentVerified: studentExpired ? false : user.studentVerified,
    };
  },
  returns: v.union(authenticatedUserValidator, v.null()),
});

export const login = internalMutation({
  args: {
    avatar: v.string(),
    nickname: v.string(),
    now: v.number(),
    openId: v.string(),
    phoneMask: v.string(),
  },
  handler: async (ctx, args) => {
    return await loginWithOpenIdTx(ctx, args);
  },
  returns: loginSessionValidator,
});

export const logout = internalMutation({
  args: {
    token: v.string(),
  },
  handler: async (ctx, args) => {
    await logoutByTokenTx(ctx, args.token);

    return { ok: true };
  },
  returns: v.object({
    ok: v.boolean(),
  }),
});

export const getProfile = internalQuery({
  args: {
    now: v.number(),
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const user = await getUserOrThrow(ctx, args.userId);

    return await buildProfileView(ctx, user, args.now);
  },
  returns: profileViewValidator,
});

export const updateProfile = internalMutation({
  args: {
    avatar: v.optional(v.string()),
    name: v.string(),
    now: v.number(),
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await updateProfileTx(ctx, args);
  },
  returns: profileViewValidator,
});

export const getOwnerAddress = internalQuery({
  args: {
    ownerId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await getOwnerAddressForUser(ctx, args.ownerId);
  },
  returns: v.union(ownerAddressViewValidator, v.null()),
});

export const saveOwnerAddress = internalMutation({
  args: {
    community: v.string(),
    detail: v.string(),
    latitude: v.number(),
    locationName: v.string(),
    longitude: v.number(),
    now: v.number(),
    ownerId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await saveOwnerAddressTx(ctx, args);
  },
  returns: ownerAddressViewValidator,
});

export const listPets = internalQuery({
  args: {
    ownerId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await listPetsForOwner(ctx, args.ownerId);
  },
  returns: v.array(petViewValidator),
});

export const getPet = internalQuery({
  args: {
    ownerId: v.id("users"),
    petId: v.string(),
  },
  handler: async (ctx, args) => {
    return await getPetForOwner(ctx, args);
  },
  returns: petViewValidator,
});

export const createPet = internalMutation({
  args: {
    age: v.string(),
    breed: v.string(),
    flags: v.array(v.string()),
    image: v.string(),
    name: v.string(),
    note: v.string(),
    now: v.number(),
    ownerId: v.id("users"),
    species: v.string(),
  },
  handler: async (ctx, args) => {
    return await createPetTx(ctx, args);
  },
  returns: petViewValidator,
});

export const updatePet = internalMutation({
  args: {
    age: v.string(),
    breed: v.string(),
    flags: v.array(v.string()),
    image: v.optional(v.string()),
    name: v.string(),
    note: v.string(),
    now: v.number(),
    ownerId: v.id("users"),
    petId: v.string(),
    species: v.string(),
  },
  handler: async (ctx, args) => {
    return await updatePetTx(ctx, args);
  },
  returns: petViewValidator,
});

export const getStudentProfile = internalQuery({
  args: {
    now: v.number(),
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const user = await getUserOrThrow(ctx, args.userId);

    return await buildStudentView(ctx, user, args.now);
  },
  returns: studentViewValidator,
});

export const registerSitter = internalMutation({
  args: {
    acceptedCategories: v.optional(v.array(v.string())),
    intro: v.optional(v.string()),
    maxDogWeightKg: v.optional(v.number()),
    now: v.number(),
    serviceRadiusKm: v.optional(v.number()),
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await registerSitterTx(ctx, args);
  },
  returns: sitterRegistrationViewValidator,
});

export const updateSitterProfile = internalMutation({
  args: {
    acceptedCategories: v.optional(v.array(v.string())),
    intro: v.string(),
    maxDogWeightKg: v.optional(v.number()),
    now: v.number(),
    serviceRadiusKm: v.optional(v.number()),
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await updateSitterProfileTx(ctx, args);
  },
  returns: studentViewValidator,
});

export const updateStudentLocation = internalMutation({
  args: {
    latitude: v.number(),
    longitude: v.number(),
    now: v.number(),
    radiusKm: v.optional(v.number()),
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await updateStudentLocationTx(ctx, args);
  },
  returns: studentLocationViewValidator,
});

export const nearbySitters = internalQuery({
  args: {
    category: v.optional(v.string()),
    lat: v.number(),
    lng: v.number(),
    now: v.number(),
    radiusKm: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    return await findNearbySitters(ctx, args);
  },
  returns: v.array(studentViewValidator),
});

export const matchSitters = internalQuery({
  args: {
    category: v.optional(v.string()),
    lat: v.number(),
    lng: v.number(),
    now: v.number(),
    originName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    return await matchSittersForOrigin(ctx, args);
  },
  returns: sitterMatchResultValidator,
});

export const matchSittersForUser = internalQuery({
  args: {
    category: v.optional(v.string()),
    lat: v.optional(v.number()),
    lng: v.optional(v.number()),
    now: v.number(),
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await matchSittersForUserQuery(ctx, args);
  },
  returns: sitterMatchResultValidator,
});

export const getSitterReviews = internalQuery({
  args: {
    limit: v.number(),
    role: v.string(),
    targetId: v.string(),
  },
  handler: async (ctx, args) => {
    return await listReviewsForUser(ctx, args);
  },
  returns: v.array(reviewViewValidator),
});
