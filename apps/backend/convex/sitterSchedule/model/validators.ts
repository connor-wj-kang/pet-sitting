import type { Infer } from "convex/values";

import { literals } from "convex-helpers/validators";
import { v } from "convex/values";

import {
  sitterChecklistItemValidator,
  sitterClientPetValidator,
  sitterIntakeStatusValidator,
  sitterPetSpeciesValidator,
  sitterVisitStatusValidator,
} from "../schema";

export type AccessRevealView = Infer<typeof accessRevealViewValidator>;
export type BatchUndoResult = Infer<typeof batchUndoResultValidator>;
export type BatchVisitsCreateResult = Infer<
  typeof batchVisitsCreateResultValidator
>;
export type ClientDeleteResult = Infer<typeof clientDeleteResultValidator>;
export type ClientPetInput = Infer<typeof clientPetInputValidator>;
export type ClientRestoreResult = Infer<typeof clientRestoreResultValidator>;
export type ClientUpdateResult = Infer<typeof clientUpdateResultValidator>;
export type IntakeInviteCreateResult = Infer<
  typeof intakeInviteCreateResultValidator
>;
export type PublicIntakeInfoView = Infer<typeof publicIntakeInfoViewValidator>;
export type PublicIntakeSubmitResult = Infer<
  typeof publicIntakeSubmitResultValidator
>;
export type PublicInvoiceView = Infer<typeof publicInvoiceViewValidator>;
export type ScheduleBootstrapView = Infer<
  typeof scheduleBootstrapViewValidator
>;
export type ServiceRateInput = Infer<typeof serviceRateInputValidator>;
export type SitterChecklistItem = Infer<typeof sitterChecklistItemValidator>;
export type SitterClientPet = Infer<typeof sitterClientPetValidator>;
export type SitterClientView = Infer<typeof sitterClientViewValidator>;
export type SitterIntakeStatus = Infer<typeof sitterIntakeStatusValidator>;
export type SitterPetSpecies = Infer<typeof sitterPetSpeciesValidator>;
export type SitterScheduleProfileView = Infer<
  typeof sitterScheduleProfileValidator
>;
export type SitterServiceRateView = Infer<
  typeof sitterServiceRateViewValidator
>;
export type SitterTripView = Infer<typeof sitterTripViewValidator>;
export type SitterVisitStatus = Infer<typeof sitterVisitStatusValidator>;
export type SitterVisitView = Infer<typeof sitterVisitViewValidator>;
export type TripPaidResult = Infer<typeof tripPaidResultValidator>;
export type VisitDeleteResult = Infer<typeof visitDeleteResultValidator>;
export type VisitReportResult = Infer<typeof visitReportResultValidator>;
export type VisitSlotInput = Infer<typeof visitSlotInputValidator>;
export type VisitUpdateResult = Infer<typeof visitUpdateResultValidator>;

export const serviceRateInputValidator = v.object({
  durationMinutes: v.number(),
  id: v.optional(v.string()),
  isCustom: v.boolean(),
  name: v.string(),
  rateFen: v.number(),
});

export const clientPetInputValidator = v.object({
  breed: v.optional(v.string()),
  id: v.optional(v.string()),
  name: v.string(),
  species: sitterPetSpeciesValidator,
});

export const visitSlotInputValidator = v.object({
  start: v.string(),
});

export const sitterScheduleProfileValidator = v.object({
  avatar: v.string(),
  id: v.id("users"),
  name: v.string(),
  verified: v.boolean(),
});

export const sitterServiceRateViewValidator = v.object({
  durationMinutes: v.number(),
  id: v.id("sitterServiceRates"),
  isCustom: v.boolean(),
  name: v.string(),
  rateFen: v.number(),
  sortOrder: v.number(),
});

export const sitterClientViewValidator = v.object({
  accessHint: v.string(),
  compound: v.string(),
  createdAt: v.number(),
  defaultChecklist: v.array(v.string()),
  defaultRateFen: v.number(),
  hasAccessCode: v.boolean(),
  id: v.id("sitterClients"),
  lastService: v.string(),
  latitude: v.nullable(v.number()),
  longitude: v.nullable(v.number()),
  owner: v.string(),
  pets: v.array(sitterClientPetValidator),
  phone: v.string(),
  photoPath: v.string(),
  photoUrl: v.string(),
  unit: v.string(),
  updatedAt: v.number(),
  vet: v.string(),
});

export const sitterTripViewValidator = v.object({
  batchId: v.nullable(v.string()),
  clientId: v.id("sitterClients"),
  createdAt: v.number(),
  id: v.id("sitterTrips"),
  invoiceShareCode: v.string(),
  owner: v.string(),
  paid: v.boolean(),
  pet: v.string(),
  service: v.string(),
  totalFen: v.number(),
  updatedAt: v.number(),
  visitIds: v.array(v.id("sitterVisits")),
});

export const sitterVisitViewValidator = v.object({
  accessHint: v.string(),
  address: v.string(),
  area: v.string(),
  batchId: v.nullable(v.string()),
  checklist: v.array(sitterChecklistItemValidator),
  clientId: v.id("sitterClients"),
  createdAt: v.number(),
  date: v.string(),
  durationMinutes: v.number(),
  hasAccessCode: v.boolean(),
  id: v.id("sitterVisits"),
  invoiceShareCode: v.string(),
  latitude: v.nullable(v.number()),
  longitude: v.nullable(v.number()),
  note: v.string(),
  owner: v.string(),
  paid: v.boolean(),
  pet: v.string(),
  petIds: v.array(v.string()),
  photoPath: v.string(),
  photoPaths: v.array(v.string()),
  photoUrl: v.string(),
  photoUrls: v.array(v.string()),
  rateFen: v.number(),
  reportShareCode: v.string(),
  service: v.string(),
  species: sitterPetSpeciesValidator,
  start: v.string(),
  status: sitterVisitStatusValidator,
  tags: v.array(v.string()),
  tripId: v.nullable(v.id("sitterTrips")),
  updatedAt: v.number(),
  vet: v.string(),
});

export const scheduleBootstrapViewValidator = v.object({
  clients: v.array(sitterClientViewValidator),
  services: v.array(sitterServiceRateViewValidator),
  sitter: sitterScheduleProfileValidator,
  trips: v.array(sitterTripViewValidator),
  visits: v.array(sitterVisitViewValidator),
});

export const accessRevealViewValidator = v.object({
  accessCode: v.string(),
  accessHint: v.string(),
});

export const clientUpdateResultValidator = v.object({
  client: sitterClientViewValidator,
  updatedVisitIds: v.array(v.id("sitterVisits")),
});

export const clientDeleteResultValidator = v.object({
  deletedClientId: v.id("sitterClients"),
  removedTripIds: v.array(v.id("sitterTrips")),
  removedVisitIds: v.array(v.id("sitterVisits")),
});

export const clientRestoreResultValidator = v.object({
  client: sitterClientViewValidator,
  restoredTripIds: v.array(v.id("sitterTrips")),
  restoredVisitIds: v.array(v.id("sitterVisits")),
});

export const batchVisitsCreateResultValidator = v.object({
  batchId: v.string(),
  trip: v.nullable(sitterTripViewValidator),
  visits: v.array(sitterVisitViewValidator),
});

export const batchUndoResultValidator = v.object({
  removedTripId: v.nullable(v.id("sitterTrips")),
  removedVisitIds: v.array(v.id("sitterVisits")),
});

export const visitUpdateResultValidator = v.object({
  trip: v.nullable(sitterTripViewValidator),
  visit: sitterVisitViewValidator,
});

export const visitDeleteResultValidator = v.object({
  deletedVisitId: v.id("sitterVisits"),
  trip: v.nullable(sitterTripViewValidator),
});

export const tripPaidResultValidator = v.object({
  trip: sitterTripViewValidator,
  visitIds: v.array(v.id("sitterVisits")),
});

export const visitReportResultValidator = v.object({
  reportId: v.id("standaloneVisitReports"),
  shareCode: v.string(),
});

export const intakeInviteCreateResultValidator = v.object({
  code: v.string(),
  expiresAt: v.number(),
  sitterName: v.string(),
});

export const publicIntakeInfoViewValidator = v.object({
  expiresAt: v.number(),
  sitterAvatar: v.string(),
  sitterName: v.string(),
  status: sitterIntakeStatusValidator,
});

export const publicIntakeSubmitResultValidator = v.object({
  ok: v.literal(true),
  status: v.literal("SUBMITTED"),
});

export const publicInvoiceItemValidator = v.object({
  date: v.string(),
  durationMinutes: v.number(),
  rateFen: v.number(),
  start: v.string(),
  status: sitterVisitStatusValidator,
});

export const publicInvoiceViewValidator = v.object({
  items: v.array(publicInvoiceItemValidator),
  kind: literals("trip", "visit"),
  ownerName: v.string(),
  paid: v.boolean(),
  petNames: v.string(),
  service: v.string(),
  shareCode: v.string(),
  sitterAvatar: v.string(),
  sitterName: v.string(),
  totalFen: v.number(),
});
