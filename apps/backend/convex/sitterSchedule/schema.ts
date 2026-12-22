import { literals } from "convex-helpers/validators";
import { defineTable } from "convex/server";
import { v } from "convex/values";

export const sitterPetSpeciesValidator = literals("cat", "dog");

export const sitterVisitStatusValidator = literals("done", "live", "upcoming");

export const sitterIntakeStatusValidator = literals(
  "EXPIRED",
  "OPEN",
  "SUBMITTED",
);

export const sitterClientPetValidator = v.object({
  breed: v.string(),
  id: v.string(),
  name: v.string(),
  species: sitterPetSpeciesValidator,
});

export const sitterChecklistItemValidator = v.object({
  done: v.boolean(),
  text: v.string(),
});

export const sitterOfflineInvoiceItemValidator = v.object({
  id: v.string(),
  name: v.string(),
  quantity: v.number(),
  unitRateFen: v.number(),
});

export const sitterServiceRatesTable = defineTable({
  createdAt: v.number(),
  durationMinutes: v.number(),
  isCustom: v.boolean(),
  name: v.string(),
  rateFen: v.number(),
  sitterId: v.id("users"),
  sortOrder: v.number(),
  updatedAt: v.number(),
}).index("by_sitter_id_and_sort_order", ["sitterId", "sortOrder"]);

export const sitterClientsTable = defineTable({
  accessCode: v.string(),
  accessHint: v.string(),
  compound: v.string(),
  createdAt: v.number(),
  defaultChecklist: v.array(v.string()),
  defaultRateFen: v.number(),
  deletedAt: v.nullable(v.number()),
  lastService: v.string(),
  latitude: v.nullable(v.number()),
  longitude: v.nullable(v.number()),
  owner: v.string(),
  pets: v.array(sitterClientPetValidator),
  phone: v.string(),
  photoStorageId: v.nullable(v.id("_storage")),
  sitterId: v.id("users"),
  unit: v.string(),
  updatedAt: v.number(),
  vet: v.string(),
}).index("by_sitter_id_and_deleted_at", ["sitterId", "deletedAt"]);

export const sitterTripsTable = defineTable({
  batchId: v.nullable(v.string()),
  clientId: v.id("sitterClients"),
  createdAt: v.number(),
  deletedAt: v.nullable(v.number()),
  invoiceShareCode: v.string(),
  owner: v.string(),
  paid: v.boolean(),
  pet: v.string(),
  service: v.string(),
  sitterId: v.id("users"),
  totalFen: v.number(),
  updatedAt: v.number(),
})
  .index("by_batch_id", ["batchId"])
  .index("by_client_id_and_deleted_at", ["clientId", "deletedAt"])
  .index("by_invoice_share_code", ["invoiceShareCode"])
  .index("by_sitter_id_and_batch_id", ["sitterId", "batchId"])
  .index("by_sitter_id_and_deleted_at", ["sitterId", "deletedAt"]);

export const sitterVisitsTable = defineTable({
  accessCode: v.string(),
  accessHint: v.string(),
  address: v.string(),
  area: v.string(),
  batchId: v.nullable(v.string()),
  checklist: v.array(sitterChecklistItemValidator),
  clientId: v.id("sitterClients"),
  createdAt: v.number(),
  date: v.string(),
  deletedAt: v.nullable(v.number()),
  durationMinutes: v.number(),
  invoiceShareCode: v.string(),
  latitude: v.nullable(v.number()),
  longitude: v.nullable(v.number()),
  note: v.string(),
  owner: v.string(),
  paid: v.boolean(),
  pet: v.string(),
  petIds: v.array(v.string()),
  photoStorageId: v.nullable(v.id("_storage")),
  photoStorageIds: v.array(v.id("_storage")),
  rateFen: v.number(),
  reportShareCode: v.string(),
  service: v.string(),
  sitterId: v.id("users"),
  species: sitterPetSpeciesValidator,
  start: v.string(),
  status: sitterVisitStatusValidator,
  tags: v.array(v.string()),
  tripId: v.nullable(v.id("sitterTrips")),
  updatedAt: v.number(),
  vet: v.string(),
})
  .index("by_batch_id", ["batchId"])
  .index("by_client_id_and_deleted_at", ["clientId", "deletedAt"])
  .index("by_invoice_share_code", ["invoiceShareCode"])
  .index("by_sitter_id_and_batch_id", ["sitterId", "batchId"])
  .index("by_sitter_id_and_date", ["sitterId", "date"])
  .index("by_sitter_id_and_deleted_at", ["sitterId", "deletedAt"])
  .index("by_trip_id_and_deleted_at", ["tripId", "deletedAt"]);

export const sitterClientIntakeInvitesTable = defineTable({
  clientId: v.nullable(v.id("sitterClients")),
  code: v.string(),
  createdAt: v.number(),
  expiresAt: v.number(),
  sitterId: v.id("users"),
  status: sitterIntakeStatusValidator,
  submittedAt: v.nullable(v.number()),
  updatedAt: v.number(),
})
  .index("by_code", ["code"])
  .index("by_sitter_id", ["sitterId"]);

export const sitterOfflineInvoicesTable = defineTable({
  clientId: v.id("sitterClients"),
  createdAt: v.number(),
  deletedAt: v.nullable(v.number()),
  endDate: v.nullable(v.string()),
  invoiceShareCode: v.string(),
  items: v.array(sitterOfflineInvoiceItemValidator),
  note: v.string(),
  owner: v.string(),
  paid: v.boolean(),
  paidAt: v.nullable(v.number()),
  pet: v.string(),
  petIds: v.array(v.string()),
  service: v.string(),
  serviceDate: v.string(),
  sitterId: v.id("users"),
  totalFen: v.number(),
  updatedAt: v.number(),
})
  .index("by_client_id_and_deleted_at", ["clientId", "deletedAt"])
  .index("by_invoice_share_code", ["invoiceShareCode"])
  .index("by_sitter_id_and_deleted_at", ["sitterId", "deletedAt"]);
