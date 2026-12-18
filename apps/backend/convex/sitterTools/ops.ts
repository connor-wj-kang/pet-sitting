import { v } from "convex/values";

import { internalQuery } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import {
  createStandaloneReportTx,
  deleteStandaloneReportTx,
  getPublicSitterCard,
  getPublicStandaloneReport,
  getSitterCardForUser,
  listStandaloneReportsForSitter,
  publicReportViewValidator,
  publicSitterCardViewValidator,
  sitterCardViewValidator,
  standaloneReportViewValidator,
  updateSitterCardTx,
} from "./model";

export const getSitterCard = internalQuery({
  args: {
    now: v.number(),
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await getSitterCardForUser(ctx, args.userId, args.now);
  },
  returns: sitterCardViewValidator,
});

export const updateSitterCard = internalMutation({
  args: {
    acceptedCategories: v.optional(v.array(v.string())),
    extraPetPriceFen: v.optional(v.number()),
    feedBasePriceFen: v.optional(v.number()),
    holidayPriceFen: v.optional(v.number()),
    intro: v.optional(v.string()),
    introVideo: v.optional(v.string()),
    introVideoDurationSec: v.optional(v.number()),
    maxDogWeightKg: v.optional(v.number()),
    now: v.number(),
    serviceCommunity: v.optional(v.string()),
    serviceRadiusKm: v.optional(v.number()),
    sitterPersona: v.optional(v.string()),
    sitterTags: v.optional(v.array(v.string())),
    userId: v.id("users"),
    walkBasePriceFen: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    return await updateSitterCardTx(ctx, args);
  },
  returns: sitterCardViewValidator,
});

export const getPublicCard = internalQuery({
  args: {
    now: v.number(),
    sitterId: v.string(),
  },
  handler: async (ctx, args) => {
    return await getPublicSitterCard(ctx, args.sitterId, args.now);
  },
  returns: publicSitterCardViewValidator,
});

export const listStandaloneReports = internalQuery({
  args: {
    limit: v.number(),
    sitterId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await listStandaloneReportsForSitter(ctx, args.sitterId, args.limit);
  },
  returns: v.array(standaloneReportViewValidator),
});

export const createStandaloneReport = internalMutation({
  args: {
    checkItems: v.array(v.string()),
    communityLabel: v.optional(v.string()),
    durationMinutes: v.optional(v.number()),
    locationLabel: v.optional(v.string()),
    note: v.optional(v.string()),
    now: v.number(),
    ownerLabel: v.optional(v.string()),
    petName: v.string(),
    petType: v.optional(v.string()),
    photos: v.optional(v.array(v.string())),
    publicVisible: v.optional(v.boolean()),
    sitterId: v.id("users"),
    visitDate: v.optional(v.string()),
    visitTimeLabel: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    return await createStandaloneReportTx(ctx, args);
  },
  returns: standaloneReportViewValidator,
});

export const deleteStandaloneReport = internalMutation({
  args: {
    rawReportId: v.string(),
    sitterId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await deleteStandaloneReportTx(ctx, args);
  },
  returns: v.object({
    deleted: v.boolean(),
  }),
});

export const getPublicReport = internalQuery({
  args: {
    now: v.number(),
    shareCode: v.string(),
  },
  handler: async (ctx, args) => {
    return await getPublicStandaloneReport(ctx, args.shareCode, args.now);
  },
  returns: publicReportViewValidator,
});
