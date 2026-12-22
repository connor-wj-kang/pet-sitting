import { v } from "convex/values";

import { internalQuery } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import {
  accessRevealViewValidator,
  batchUndoResultValidator,
  batchVisitsCreateResultValidator,
  clientDeleteResultValidator,
  clientPetInputValidator,
  clientRestoreResultValidator,
  clientUpdateResultValidator,
  createBatchVisitsTx,
  createClientTx,
  createIntakeInviteTx,
  createOfflineInvoiceTx,
  createVisitReportTx,
  deleteClientTx,
  deleteOfflineInvoiceTx,
  deleteVisitTx,
  ensureDefaultServicesTx,
  getPublicIntakeQuery,
  getPublicInvoiceQuery,
  getScheduleBootstrapQuery,
  intakeInviteCreateResultValidator,
  offlineInvoiceDeleteResultValidator,
  offlineInvoiceItemInputValidator,
  publicIntakeInfoViewValidator,
  publicIntakeSubmitResultValidator,
  publicInvoiceViewValidator,
  restoreClientTx,
  restoreOfflineInvoiceTx,
  revealClientAccessQuery,
  revealVisitAccessQuery,
  saveServiceRatesTx,
  scheduleBootstrapViewValidator,
  serviceRateInputValidator,
  setTripPaidTx,
  sitterClientViewValidator,
  sitterOfflineInvoiceViewValidator,
  sitterServiceRateViewValidator,
  submitPublicIntakeTx,
  tripPaidResultValidator,
  undoBatchTx,
  updateClientTx,
  updateOfflineInvoiceTx,
  updateVisitTx,
  visitDeleteResultValidator,
  visitReportResultValidator,
  visitSlotInputValidator,
  visitUpdateResultValidator,
} from "./model";
import {
  sitterChecklistItemValidator,
  sitterVisitStatusValidator,
} from "./schema";

export const getBootstrap = internalQuery({
  args: {
    sitterId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await getScheduleBootstrapQuery(ctx, args.sitterId);
  },
  returns: scheduleBootstrapViewValidator,
});

export const ensureDefaultServices = internalMutation({
  args: {
    now: v.number(),
    sitterId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await ensureDefaultServicesTx(ctx, args.sitterId, args.now);
  },
  returns: v.array(sitterServiceRateViewValidator),
});

export const saveServiceRates = internalMutation({
  args: {
    now: v.number(),
    services: v.array(serviceRateInputValidator),
    sitterId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await saveServiceRatesTx(ctx, args);
  },
  returns: v.object({
    services: v.array(sitterServiceRateViewValidator),
  }),
});

export const createClient = internalMutation({
  args: {
    accessCode: v.optional(v.string()),
    accessHint: v.optional(v.string()),
    compound: v.optional(v.string()),
    defaultChecklist: v.optional(v.array(v.string())),
    defaultRateFen: v.optional(v.number()),
    lastService: v.optional(v.string()),
    latitude: v.optional(v.nullable(v.number())),
    longitude: v.optional(v.nullable(v.number())),
    now: v.number(),
    owner: v.string(),
    pets: v.array(clientPetInputValidator),
    phone: v.optional(v.string()),
    photoPath: v.optional(v.nullable(v.string())),
    sitterId: v.id("users"),
    unit: v.optional(v.string()),
    vet: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    return await createClientTx(ctx, args);
  },
  returns: sitterClientViewValidator,
});

export const updateClient = internalMutation({
  args: {
    accessCode: v.optional(v.string()),
    accessHint: v.optional(v.string()),
    compound: v.optional(v.string()),
    defaultChecklist: v.optional(v.array(v.string())),
    defaultRateFen: v.optional(v.number()),
    lastService: v.optional(v.string()),
    latitude: v.optional(v.nullable(v.number())),
    longitude: v.optional(v.nullable(v.number())),
    now: v.number(),
    owner: v.optional(v.string()),
    pets: v.optional(v.array(clientPetInputValidator)),
    phone: v.optional(v.string()),
    photoPath: v.optional(v.nullable(v.string())),
    rawClientId: v.string(),
    sitterId: v.id("users"),
    unit: v.optional(v.string()),
    vet: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    return await updateClientTx(ctx, args);
  },
  returns: clientUpdateResultValidator,
});

export const deleteClient = internalMutation({
  args: {
    now: v.number(),
    rawClientId: v.string(),
    sitterId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await deleteClientTx(ctx, args);
  },
  returns: clientDeleteResultValidator,
});

export const restoreClient = internalMutation({
  args: {
    now: v.number(),
    rawClientId: v.string(),
    sitterId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await restoreClientTx(ctx, args);
  },
  returns: clientRestoreResultValidator,
});

export const revealClientAccess = internalQuery({
  args: {
    rawClientId: v.string(),
    sitterId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await revealClientAccessQuery(ctx, args);
  },
  returns: accessRevealViewValidator,
});

export const createBatchVisits = internalMutation({
  args: {
    clientId: v.string(),
    dates: v.array(v.string()),
    note: v.optional(v.string()),
    now: v.number(),
    paid: v.boolean(),
    petIds: v.array(v.string()),
    rateFen: v.number(),
    service: v.string(),
    sitterId: v.id("users"),
    slots: v.array(visitSlotInputValidator),
  },
  handler: async (ctx, args) => {
    return await createBatchVisitsTx(ctx, args);
  },
  returns: batchVisitsCreateResultValidator,
});

export const undoBatch = internalMutation({
  args: {
    batchId: v.string(),
    now: v.number(),
    sitterId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await undoBatchTx(ctx, args);
  },
  returns: batchUndoResultValidator,
});

export const updateVisit = internalMutation({
  args: {
    checklist: v.optional(v.array(sitterChecklistItemValidator)),
    date: v.optional(v.string()),
    note: v.optional(v.string()),
    now: v.number(),
    paid: v.optional(v.boolean()),
    photoPaths: v.optional(v.array(v.string())),
    rateFen: v.optional(v.number()),
    rawVisitId: v.string(),
    sitterId: v.id("users"),
    start: v.optional(v.string()),
    status: v.optional(sitterVisitStatusValidator),
  },
  handler: async (ctx, args) => {
    return await updateVisitTx(ctx, args);
  },
  returns: visitUpdateResultValidator,
});

export const deleteVisit = internalMutation({
  args: {
    now: v.number(),
    rawVisitId: v.string(),
    sitterId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await deleteVisitTx(ctx, args);
  },
  returns: visitDeleteResultValidator,
});

export const revealVisitAccess = internalQuery({
  args: {
    rawVisitId: v.string(),
    sitterId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await revealVisitAccessQuery(ctx, args);
  },
  returns: accessRevealViewValidator,
});

export const setTripPaid = internalMutation({
  args: {
    now: v.number(),
    paid: v.boolean(),
    rawTripId: v.string(),
    sitterId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await setTripPaidTx(ctx, args);
  },
  returns: tripPaidResultValidator,
});

export const createOfflineInvoice = internalMutation({
  args: {
    clientId: v.string(),
    endDate: v.optional(v.nullable(v.string())),
    items: v.array(offlineInvoiceItemInputValidator),
    note: v.optional(v.string()),
    now: v.number(),
    paid: v.optional(v.boolean()),
    petIds: v.optional(v.array(v.string())),
    serviceDate: v.string(),
    sitterId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await createOfflineInvoiceTx(ctx, args);
  },
  returns: sitterOfflineInvoiceViewValidator,
});

export const updateOfflineInvoice = internalMutation({
  args: {
    endDate: v.optional(v.nullable(v.string())),
    items: v.optional(v.array(offlineInvoiceItemInputValidator)),
    note: v.optional(v.string()),
    now: v.number(),
    paid: v.optional(v.boolean()),
    petIds: v.optional(v.array(v.string())),
    rawInvoiceId: v.string(),
    serviceDate: v.optional(v.string()),
    sitterId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await updateOfflineInvoiceTx(ctx, args);
  },
  returns: sitterOfflineInvoiceViewValidator,
});

export const deleteOfflineInvoice = internalMutation({
  args: {
    now: v.number(),
    rawInvoiceId: v.string(),
    sitterId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await deleteOfflineInvoiceTx(ctx, args);
  },
  returns: offlineInvoiceDeleteResultValidator,
});

export const restoreOfflineInvoice = internalMutation({
  args: {
    now: v.number(),
    rawInvoiceId: v.string(),
    sitterId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await restoreOfflineInvoiceTx(ctx, args);
  },
  returns: sitterOfflineInvoiceViewValidator,
});

export const createVisitReport = internalMutation({
  args: {
    now: v.number(),
    rawVisitId: v.string(),
    sitterId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await createVisitReportTx(ctx, args);
  },
  returns: visitReportResultValidator,
});

export const createIntakeInvite = internalMutation({
  args: {
    now: v.number(),
    sitterId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await createIntakeInviteTx(ctx, args);
  },
  returns: intakeInviteCreateResultValidator,
});

export const getPublicIntake = internalQuery({
  args: {
    code: v.string(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    return await getPublicIntakeQuery(ctx, args);
  },
  returns: publicIntakeInfoViewValidator,
});

export const submitPublicIntake = internalMutation({
  args: {
    accessCode: v.optional(v.string()),
    accessHint: v.optional(v.string()),
    code: v.string(),
    compound: v.optional(v.string()),
    defaultChecklist: v.optional(v.array(v.string())),
    latitude: v.optional(v.nullable(v.number())),
    longitude: v.optional(v.nullable(v.number())),
    now: v.number(),
    owner: v.string(),
    pets: v.array(clientPetInputValidator),
    phone: v.optional(v.string()),
    photoPath: v.optional(v.nullable(v.string())),
    unit: v.optional(v.string()),
    vet: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    return await submitPublicIntakeTx(ctx, args);
  },
  returns: publicIntakeSubmitResultValidator,
});

export const getPublicInvoice = internalQuery({
  args: {
    code: v.string(),
  },
  handler: async (ctx, args) => {
    return await getPublicInvoiceQuery(ctx, args.code);
  },
  returns: publicInvoiceViewValidator,
});
