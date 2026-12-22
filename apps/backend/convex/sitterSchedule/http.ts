import { z } from "zod";

import { internal } from "../_generated/api";
import {
  createDomainRouter,
  okData,
  parseJsonBody,
  requireUserMiddleware,
} from "../lib/http";

const petInputSchema = z
  .object({
    breed: z.string().optional(),
    id: z.string().optional(),
    name: z.string(),
    species: z.enum(["cat", "dog"]),
  })
  .strict();

const saveServicesRequestSchema = z
  .object({
    services: z
      .array(
        z
          .object({
            durationMinutes: z.number(),
            id: z.string().optional(),
            isCustom: z.boolean().optional(),
            name: z.string(),
            rateFen: z.number(),
          })
          .strict(),
      )
      .min(1, "至少保留一项服务价目"),
  })
  .strict();

const createClientRequestSchema = z
  .object({
    accessCode: z.string().optional(),
    accessHint: z.string().optional(),
    compound: z.string().optional(),
    defaultChecklist: z.array(z.string()).optional(),
    defaultRateFen: z.number().optional(),
    lastService: z.string().optional(),
    latitude: z.number().nullable().optional(),
    longitude: z.number().nullable().optional(),
    owner: z.string(),
    pets: z.array(petInputSchema).min(1, "请至少添加一只宠物"),
    phone: z.string().optional(),
    photoPath: z.string().nullable().optional(),
    unit: z.string().optional(),
    vet: z.string().optional(),
  })
  .strict();

const updateClientRequestSchema = z
  .object({
    accessCode: z.string().optional(),
    accessHint: z.string().optional(),
    compound: z.string().optional(),
    defaultChecklist: z.array(z.string()).optional(),
    defaultRateFen: z.number().optional(),
    lastService: z.string().optional(),
    latitude: z.number().nullable().optional(),
    longitude: z.number().nullable().optional(),
    owner: z.string().optional(),
    pets: z.array(petInputSchema).min(1, "请至少添加一只宠物").optional(),
    phone: z.string().optional(),
    photoPath: z.string().nullable().optional(),
    unit: z.string().optional(),
    vet: z.string().optional(),
  })
  .strict();

const createBatchVisitsRequestSchema = z
  .object({
    clientId: z.string(),
    dates: z.array(z.string()).min(1, "请至少选择一个上门日期"),
    note: z.string().optional(),
    paid: z.boolean(),
    petIds: z.array(z.string()).min(1, "请至少选择一只宠物"),
    rateFen: z.number(),
    service: z.string(),
    slots: z
      .array(
        z
          .object({
            start: z.string(),
          })
          .strict(),
      )
      .min(1, "请至少选择一个上门时段"),
  })
  .strict();

const updateVisitRequestSchema = z
  .object({
    checklist: z
      .array(
        z
          .object({
            done: z.boolean(),
            text: z.string(),
          })
          .strict(),
      )
      .optional(),
    date: z.string().optional(),
    note: z.string().optional(),
    paid: z.boolean().optional(),
    photoPaths: z.array(z.string()).optional(),
    rateFen: z.number().optional(),
    start: z.string().optional(),
    status: z.enum(["done", "live", "upcoming"]).optional(),
  })
  .strict();

const setTripPaidRequestSchema = z
  .object({
    paid: z.boolean(),
  })
  .strict();

const offlineInvoiceItemInputSchema = z
  .object({
    id: z.string().optional(),
    name: z.string(),
    quantity: z.number(),
    unitRateFen: z.number(),
  })
  .strict();

const createOfflineInvoiceRequestSchema = z
  .object({
    clientId: z.string(),
    endDate: z.string().nullable().optional(),
    items: z
      .array(offlineInvoiceItemInputSchema)
      .min(1, "请至少添加一项账单明细"),
    note: z.string().optional(),
    paid: z.boolean().optional(),
    petIds: z.array(z.string()).min(1, "请至少选择一只宠物").optional(),
    serviceDate: z.string(),
  })
  .strict();

const updateOfflineInvoiceRequestSchema = z
  .object({
    endDate: z.string().nullable().optional(),
    items: z
      .array(offlineInvoiceItemInputSchema)
      .min(1, "请至少添加一项账单明细")
      .optional(),
    note: z.string().optional(),
    paid: z.boolean().optional(),
    petIds: z.array(z.string()).min(1, "请至少选择一只宠物").optional(),
    serviceDate: z.string().optional(),
  })
  .strict();

const submitPublicIntakeRequestSchema = z
  .object({
    accessCode: z.string().optional(),
    accessHint: z.string().optional(),
    compound: z.string().optional(),
    defaultChecklist: z.array(z.string()).optional(),
    latitude: z.number().nullable().optional(),
    longitude: z.number().nullable().optional(),
    owner: z.string(),
    pets: z.array(petInputSchema).min(1, "请至少添加一只宠物"),
    phone: z.string().optional(),
    photoPath: z.string().nullable().optional(),
    unit: z.string().optional(),
    vet: z.string().optional(),
  })
  .strict();

export const sitterScheduleHttp = createDomainRouter();

sitterScheduleHttp.get(
  "/sitter/schedule/bootstrap",
  requireUserMiddleware,
  async (c) => {
    const user = c.var.currentUser;
    const bootstrap = await c.env.runQuery(
      internal.sitterSchedule.ops.getBootstrap,
      { sitterId: user._id },
    );

    if (bootstrap.services.length === 0) {
      const services = await c.env.runMutation(
        internal.sitterSchedule.ops.ensureDefaultServices,
        {
          now: Date.now(),
          sitterId: user._id,
        },
      );

      return okData(c, { ...bootstrap, services }, 200);
    }

    return okData(c, bootstrap, 200);
  },
);

sitterScheduleHttp.post(
  "/sitter/schedule/services",
  requireUserMiddleware,
  async (c) => {
    const user = c.var.currentUser;
    const body = await parseJsonBody(c, saveServicesRequestSchema);
    const result = await c.env.runMutation(
      internal.sitterSchedule.ops.saveServiceRates,
      {
        now: Date.now(),
        services: body.services.map((item) => ({
          durationMinutes: item.durationMinutes,
          ...(item.id !== undefined ? { id: item.id } : {}),
          isCustom: item.isCustom ?? item.id === undefined,
          name: item.name,
          rateFen: item.rateFen,
        })),
        sitterId: user._id,
      },
    );

    return okData(c, result, 200);
  },
);

sitterScheduleHttp.post(
  "/sitter/schedule/clients",
  requireUserMiddleware,
  async (c) => {
    const user = c.var.currentUser;
    const body = await parseJsonBody(c, createClientRequestSchema);
    const client = await c.env.runMutation(
      internal.sitterSchedule.ops.createClient,
      {
        ...(body.accessCode !== undefined
          ? { accessCode: body.accessCode }
          : {}),
        ...(body.accessHint !== undefined
          ? { accessHint: body.accessHint }
          : {}),
        ...(body.compound !== undefined ? { compound: body.compound } : {}),
        ...(body.defaultChecklist !== undefined
          ? { defaultChecklist: body.defaultChecklist }
          : {}),
        ...(body.defaultRateFen !== undefined
          ? { defaultRateFen: body.defaultRateFen }
          : {}),
        ...(body.lastService !== undefined
          ? { lastService: body.lastService }
          : {}),
        ...(body.latitude !== undefined ? { latitude: body.latitude } : {}),
        ...(body.longitude !== undefined ? { longitude: body.longitude } : {}),
        now: Date.now(),
        owner: body.owner,
        pets: body.pets.map((pet) => ({
          ...(pet.breed !== undefined ? { breed: pet.breed } : {}),
          ...(pet.id !== undefined ? { id: pet.id } : {}),
          name: pet.name,
          species: pet.species,
        })),
        ...(body.phone !== undefined ? { phone: body.phone } : {}),
        ...(body.photoPath !== undefined ? { photoPath: body.photoPath } : {}),
        sitterId: user._id,
        ...(body.unit !== undefined ? { unit: body.unit } : {}),
        ...(body.vet !== undefined ? { vet: body.vet } : {}),
      },
    );

    return okData(c, client, 201);
  },
);

sitterScheduleHttp.post(
  "/sitter/schedule/clients/:id/update",
  requireUserMiddleware,
  async (c) => {
    const user = c.var.currentUser;
    const body = await parseJsonBody(c, updateClientRequestSchema);
    const result = await c.env.runMutation(
      internal.sitterSchedule.ops.updateClient,
      {
        ...(body.accessCode !== undefined
          ? { accessCode: body.accessCode }
          : {}),
        ...(body.accessHint !== undefined
          ? { accessHint: body.accessHint }
          : {}),
        ...(body.compound !== undefined ? { compound: body.compound } : {}),
        ...(body.defaultChecklist !== undefined
          ? { defaultChecklist: body.defaultChecklist }
          : {}),
        ...(body.defaultRateFen !== undefined
          ? { defaultRateFen: body.defaultRateFen }
          : {}),
        ...(body.lastService !== undefined
          ? { lastService: body.lastService }
          : {}),
        ...(body.latitude !== undefined ? { latitude: body.latitude } : {}),
        ...(body.longitude !== undefined ? { longitude: body.longitude } : {}),
        now: Date.now(),
        ...(body.owner !== undefined ? { owner: body.owner } : {}),
        ...(body.pets !== undefined
          ? {
              pets: body.pets.map((pet) => ({
                ...(pet.breed !== undefined ? { breed: pet.breed } : {}),
                ...(pet.id !== undefined ? { id: pet.id } : {}),
                name: pet.name,
                species: pet.species,
              })),
            }
          : {}),
        ...(body.phone !== undefined ? { phone: body.phone } : {}),
        ...(body.photoPath !== undefined ? { photoPath: body.photoPath } : {}),
        rawClientId: c.req.param("id"),
        sitterId: user._id,
        ...(body.unit !== undefined ? { unit: body.unit } : {}),
        ...(body.vet !== undefined ? { vet: body.vet } : {}),
      },
    );

    return okData(c, result, 200);
  },
);

sitterScheduleHttp.post(
  "/sitter/schedule/clients/:id/delete",
  requireUserMiddleware,
  async (c) => {
    const user = c.var.currentUser;
    const result = await c.env.runMutation(
      internal.sitterSchedule.ops.deleteClient,
      {
        now: Date.now(),
        rawClientId: c.req.param("id"),
        sitterId: user._id,
      },
    );

    return okData(c, result, 200);
  },
);

sitterScheduleHttp.post(
  "/sitter/schedule/clients/:id/restore",
  requireUserMiddleware,
  async (c) => {
    const user = c.var.currentUser;
    const result = await c.env.runMutation(
      internal.sitterSchedule.ops.restoreClient,
      {
        now: Date.now(),
        rawClientId: c.req.param("id"),
        sitterId: user._id,
      },
    );

    return okData(c, result, 200);
  },
);

sitterScheduleHttp.get(
  "/sitter/schedule/clients/:id/access",
  requireUserMiddleware,
  async (c) => {
    const user = c.var.currentUser;
    const result = await c.env.runQuery(
      internal.sitterSchedule.ops.revealClientAccess,
      {
        rawClientId: c.req.param("id"),
        sitterId: user._id,
      },
    );

    c.header("Cache-Control", "no-store");

    return okData(c, result, 200);
  },
);

sitterScheduleHttp.post(
  "/sitter/schedule/visits/batch",
  requireUserMiddleware,
  async (c) => {
    const user = c.var.currentUser;
    const body = await parseJsonBody(c, createBatchVisitsRequestSchema);
    const result = await c.env.runMutation(
      internal.sitterSchedule.ops.createBatchVisits,
      {
        clientId: body.clientId,
        dates: body.dates,
        ...(body.note !== undefined ? { note: body.note } : {}),
        now: Date.now(),
        paid: body.paid,
        petIds: body.petIds,
        rateFen: body.rateFen,
        service: body.service,
        sitterId: user._id,
        slots: body.slots,
      },
    );

    return okData(c, result, 201);
  },
);

sitterScheduleHttp.post(
  "/sitter/schedule/batches/:batchId/undo",
  requireUserMiddleware,
  async (c) => {
    const user = c.var.currentUser;
    const result = await c.env.runMutation(
      internal.sitterSchedule.ops.undoBatch,
      {
        batchId: c.req.param("batchId"),
        now: Date.now(),
        sitterId: user._id,
      },
    );

    return okData(c, result, 200);
  },
);

sitterScheduleHttp.post(
  "/sitter/schedule/visits/:id/update",
  requireUserMiddleware,
  async (c) => {
    const user = c.var.currentUser;
    const body = await parseJsonBody(c, updateVisitRequestSchema);
    const result = await c.env.runMutation(
      internal.sitterSchedule.ops.updateVisit,
      {
        ...(body.checklist !== undefined ? { checklist: body.checklist } : {}),
        ...(body.date !== undefined ? { date: body.date } : {}),
        ...(body.note !== undefined ? { note: body.note } : {}),
        now: Date.now(),
        ...(body.paid !== undefined ? { paid: body.paid } : {}),
        ...(body.photoPaths !== undefined
          ? { photoPaths: body.photoPaths }
          : {}),
        ...(body.rateFen !== undefined ? { rateFen: body.rateFen } : {}),
        rawVisitId: c.req.param("id"),
        sitterId: user._id,
        ...(body.start !== undefined ? { start: body.start } : {}),
        ...(body.status !== undefined ? { status: body.status } : {}),
      },
    );

    return okData(c, result, 200);
  },
);

sitterScheduleHttp.post(
  "/sitter/schedule/visits/:id/delete",
  requireUserMiddleware,
  async (c) => {
    const user = c.var.currentUser;
    const result = await c.env.runMutation(
      internal.sitterSchedule.ops.deleteVisit,
      {
        now: Date.now(),
        rawVisitId: c.req.param("id"),
        sitterId: user._id,
      },
    );

    return okData(c, result, 200);
  },
);

sitterScheduleHttp.get(
  "/sitter/schedule/visits/:id/access",
  requireUserMiddleware,
  async (c) => {
    const user = c.var.currentUser;
    const result = await c.env.runQuery(
      internal.sitterSchedule.ops.revealVisitAccess,
      {
        rawVisitId: c.req.param("id"),
        sitterId: user._id,
      },
    );

    c.header("Cache-Control", "no-store");

    return okData(c, result, 200);
  },
);

sitterScheduleHttp.post(
  "/sitter/schedule/trips/:id/paid",
  requireUserMiddleware,
  async (c) => {
    const user = c.var.currentUser;
    const body = await parseJsonBody(c, setTripPaidRequestSchema);
    const result = await c.env.runMutation(
      internal.sitterSchedule.ops.setTripPaid,
      {
        now: Date.now(),
        paid: body.paid,
        rawTripId: c.req.param("id"),
        sitterId: user._id,
      },
    );

    return okData(c, result, 200);
  },
);

sitterScheduleHttp.post(
  "/sitter/schedule/offline-invoices",
  requireUserMiddleware,
  async (c) => {
    const user = c.var.currentUser;
    const body = await parseJsonBody(c, createOfflineInvoiceRequestSchema);
    const invoice = await c.env.runMutation(
      internal.sitterSchedule.ops.createOfflineInvoice,
      {
        clientId: body.clientId,
        ...(body.endDate !== undefined ? { endDate: body.endDate } : {}),
        items: body.items.map((item) => ({
          ...(item.id !== undefined ? { id: item.id } : {}),
          name: item.name,
          quantity: item.quantity,
          unitRateFen: item.unitRateFen,
        })),
        ...(body.note !== undefined ? { note: body.note } : {}),
        now: Date.now(),
        ...(body.paid !== undefined ? { paid: body.paid } : {}),
        ...(body.petIds !== undefined ? { petIds: body.petIds } : {}),
        serviceDate: body.serviceDate,
        sitterId: user._id,
      },
    );

    return okData(c, invoice, 201);
  },
);

sitterScheduleHttp.post(
  "/sitter/schedule/offline-invoices/:id/update",
  requireUserMiddleware,
  async (c) => {
    const user = c.var.currentUser;
    const body = await parseJsonBody(c, updateOfflineInvoiceRequestSchema);
    const invoice = await c.env.runMutation(
      internal.sitterSchedule.ops.updateOfflineInvoice,
      {
        ...(body.endDate !== undefined ? { endDate: body.endDate } : {}),
        ...(body.items !== undefined
          ? {
              items: body.items.map((item) => ({
                ...(item.id !== undefined ? { id: item.id } : {}),
                name: item.name,
                quantity: item.quantity,
                unitRateFen: item.unitRateFen,
              })),
            }
          : {}),
        ...(body.note !== undefined ? { note: body.note } : {}),
        now: Date.now(),
        ...(body.paid !== undefined ? { paid: body.paid } : {}),
        ...(body.petIds !== undefined ? { petIds: body.petIds } : {}),
        rawInvoiceId: c.req.param("id"),
        ...(body.serviceDate !== undefined
          ? { serviceDate: body.serviceDate }
          : {}),
        sitterId: user._id,
      },
    );

    return okData(c, invoice, 200);
  },
);

sitterScheduleHttp.post(
  "/sitter/schedule/offline-invoices/:id/delete",
  requireUserMiddleware,
  async (c) => {
    const user = c.var.currentUser;
    const result = await c.env.runMutation(
      internal.sitterSchedule.ops.deleteOfflineInvoice,
      {
        now: Date.now(),
        rawInvoiceId: c.req.param("id"),
        sitterId: user._id,
      },
    );

    return okData(c, result, 200);
  },
);

sitterScheduleHttp.post(
  "/sitter/schedule/offline-invoices/:id/restore",
  requireUserMiddleware,
  async (c) => {
    const user = c.var.currentUser;
    const invoice = await c.env.runMutation(
      internal.sitterSchedule.ops.restoreOfflineInvoice,
      {
        now: Date.now(),
        rawInvoiceId: c.req.param("id"),
        sitterId: user._id,
      },
    );

    return okData(c, invoice, 200);
  },
);

sitterScheduleHttp.post(
  "/sitter/schedule/visits/:id/report",
  requireUserMiddleware,
  async (c) => {
    const user = c.var.currentUser;
    const result = await c.env.runMutation(
      internal.sitterSchedule.ops.createVisitReport,
      {
        now: Date.now(),
        rawVisitId: c.req.param("id"),
        sitterId: user._id,
      },
    );

    return okData(c, result, 201);
  },
);

sitterScheduleHttp.post(
  "/sitter/schedule/intake-invites",
  requireUserMiddleware,
  async (c) => {
    const user = c.var.currentUser;
    const result = await c.env.runMutation(
      internal.sitterSchedule.ops.createIntakeInvite,
      {
        now: Date.now(),
        sitterId: user._id,
      },
    );

    return okData(c, result, 201);
  },
);

sitterScheduleHttp.get("/public/intake/:code", async (c) => {
  const result = await c.env.runQuery(
    internal.sitterSchedule.ops.getPublicIntake,
    {
      code: c.req.param("code"),
      now: Date.now(),
    },
  );

  c.header("Cache-Control", "no-store");

  return okData(c, result, 200);
});

sitterScheduleHttp.post("/public/intake/:code", async (c) => {
  const body = await parseJsonBody(c, submitPublicIntakeRequestSchema);
  const result = await c.env.runMutation(
    internal.sitterSchedule.ops.submitPublicIntake,
    {
      ...(body.accessCode !== undefined ? { accessCode: body.accessCode } : {}),
      ...(body.accessHint !== undefined ? { accessHint: body.accessHint } : {}),
      code: c.req.param("code"),
      ...(body.compound !== undefined ? { compound: body.compound } : {}),
      ...(body.defaultChecklist !== undefined
        ? { defaultChecklist: body.defaultChecklist }
        : {}),
      ...(body.latitude !== undefined ? { latitude: body.latitude } : {}),
      ...(body.longitude !== undefined ? { longitude: body.longitude } : {}),
      now: Date.now(),
      owner: body.owner,
      pets: body.pets.map((pet) => ({
        ...(pet.breed !== undefined ? { breed: pet.breed } : {}),
        ...(pet.id !== undefined ? { id: pet.id } : {}),
        name: pet.name,
        species: pet.species,
      })),
      ...(body.phone !== undefined ? { phone: body.phone } : {}),
      ...(body.photoPath !== undefined ? { photoPath: body.photoPath } : {}),
      ...(body.unit !== undefined ? { unit: body.unit } : {}),
      ...(body.vet !== undefined ? { vet: body.vet } : {}),
    },
  );

  return okData(c, result, 201);
});

sitterScheduleHttp.get("/public/invoices/:code", async (c) => {
  const result = await c.env.runQuery(
    internal.sitterSchedule.ops.getPublicInvoice,
    {
      code: c.req.param("code"),
    },
  );

  c.header("Cache-Control", "no-store");

  return okData(c, result, 200);
});
