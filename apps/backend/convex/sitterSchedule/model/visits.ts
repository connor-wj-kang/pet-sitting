import type { Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type {
  AccessRevealView,
  BatchUndoResult,
  BatchVisitsCreateResult,
  SitterChecklistItem,
  SitterTripView,
  SitterVisitStatus,
  SitterVisitView,
  TripPaidResult,
  VisitDeleteResult,
  VisitReportResult,
  VisitSlotInput,
  VisitUpdateResult,
} from "./validators";

import { createAppError } from "../../lib/errors";
import {
  decryptPii,
  encryptPiiValue,
  getConfiguredPiiKeySet,
  requireConfiguredPiiKeySet,
} from "../../lib/piiCrypto";
import { truncateChars } from "../../lib/text";
import { resolveOwnedStorageIds } from "../../uploads/model";
import { getActiveUserOrThrow } from "../../users/model";
import {
  DEFAULT_SERVICE_RATES,
  DEFAULT_VISIT_DURATION_MINUTES,
  DOOR_PASSWORD_PATTERN,
  MAX_BATCH_DATES,
  MAX_BATCH_SLOTS,
  MAX_BATCH_VISITS,
  MAX_NOTE_CHARS,
  MAX_REPORT_CHECK_ITEM_CHARS,
  MAX_REPORT_CHECK_ITEMS,
  MAX_REPORT_COMMUNITY_CHARS,
  MAX_REPORT_DURATION_MINUTES,
  MAX_REPORT_LOCATION_CHARS,
  MAX_REPORT_NOTE_CHARS,
  MAX_REPORT_OWNER_CHARS,
  MAX_REPORT_PET_CHARS,
  MAX_REPORT_PHOTOS,
  MAX_SERVICE_NAME_CHARS,
  MAX_SERVICES_PER_SITTER,
  MAX_TRIPS_TAKE,
  MAX_VISIT_PHOTOS,
  MAX_VISITS_TAKE,
  MIN_DURATION_MINUTES,
  PII_SCOPE_CLIENT_ACCESS_CODE,
  PII_SCOPE_CLIENT_ACCESS_HINT,
  PII_SCOPE_CLIENT_UNIT,
  PII_SCOPE_VISIT_ACCESS_CODE,
  PII_SCOPE_VISIT_ACCESS_HINT,
  PII_SCOPE_VISIT_ADDRESS,
} from "./constants";
import {
  buildTripView,
  buildVisitView,
  compareVisitsChronologically,
  computeVisitTags,
  formatFullAddress,
  generateRandomCode,
  generateUniqueInvoiceShareCode,
  generateUniqueReportShareCode,
  loadOwnedClientOrThrow,
  loadOwnedTripOrThrow,
  loadOwnedVisitOrThrow,
  normalizeVisitChecklist,
  recalculateTripTx,
  validateDateIso,
  validateMaxLength,
  validateRateFen,
  validateStartTime,
} from "./helpers";

const BATCH_ID_CODE_LENGTH = 16;

const resolveDurationForService = async (
  ctx: MutationCtx,
  sitterId: Id<"users">,
  serviceName: string,
): Promise<number> => {
  const catalog = await ctx.db
    .query("sitterServiceRates")
    .withIndex("by_sitter_id_and_sort_order", (q) => q.eq("sitterId", sitterId))
    .take(MAX_SERVICES_PER_SITTER);

  const match = catalog.find((item) => item.name === serviceName);

  if (match !== undefined) {
    return match.durationMinutes;
  }

  const preset = DEFAULT_SERVICE_RATES.find(
    (item) => item.name === serviceName,
  );

  return preset?.durationMinutes ?? DEFAULT_VISIT_DURATION_MINUTES;
};

const sanitizePublicReportNote = (note: string, accessCode: string): string => {
  let sanitized = note.trim();

  if (accessCode.length >= 3) {
    sanitized = sanitized.replaceAll(accessCode, "[已隐藏]");
  }

  sanitized = sanitized.replace(DOOR_PASSWORD_PATTERN, "[门禁信息已隐藏]");

  return truncateChars(sanitized, MAX_REPORT_NOTE_CHARS);
};

export const createBatchVisitsTx = async (
  ctx: MutationCtx,
  params: {
    clientId: string;
    dates: readonly string[];
    note?: string;
    now: number;
    paid: boolean;
    petIds: readonly string[];
    rateFen: number;
    service: string;
    sitterId: Id<"users">;
    slots: readonly VisitSlotInput[];
  },
): Promise<BatchVisitsCreateResult> => {
  await getActiveUserOrThrow(ctx, params.sitterId);
  const client = await loadOwnedClientOrThrow(
    ctx,
    params.clientId,
    params.sitterId,
  );

  const petsById = new Map(client.pets.map((pet) => [pet.id, pet]));
  const chosenPets = [];
  const chosenPetIds = new Set<string>();

  for (const rawPetId of params.petIds) {
    const trimmedId = rawPetId.trim();

    if (trimmedId.length === 0 || chosenPetIds.has(trimmedId)) {
      continue;
    }

    const pet = petsById.get(trimmedId);

    if (pet === undefined) {
      throw createAppError("VALIDATION_ERROR", "所选宠物不属于该客户");
    }

    chosenPetIds.add(trimmedId);
    chosenPets.push(pet);
  }

  const primaryPet = chosenPets[0];

  if (primaryPet === undefined) {
    throw createAppError("VALIDATION_ERROR", "请至少选择一只宠物");
  }

  const service = validateMaxLength(
    params.service,
    MAX_SERVICE_NAME_CHARS,
    "服务项目",
  );

  if (service.length === 0) {
    throw createAppError("VALIDATION_ERROR", "请选择服务项目");
  }

  if (params.dates.length === 0) {
    throw createAppError("VALIDATION_ERROR", "请至少选择一个上门日期");
  }

  if (params.dates.length > MAX_BATCH_DATES) {
    throw createAppError(
      "VALIDATION_ERROR",
      `单次最多排单 ${String(MAX_BATCH_DATES)} 天`,
    );
  }

  const uniqueDates = [...new Set(params.dates.map(validateDateIso))].sort();

  if (params.slots.length === 0) {
    throw createAppError("VALIDATION_ERROR", "请至少选择一个上门时段");
  }

  if (params.slots.length > MAX_BATCH_SLOTS) {
    throw createAppError(
      "VALIDATION_ERROR",
      `单日最多选择 ${String(MAX_BATCH_SLOTS)} 个时段`,
    );
  }

  const uniqueStarts = [
    ...new Set(params.slots.map((slot) => validateStartTime(slot.start))),
  ].sort();

  const totalVisits = uniqueDates.length * uniqueStarts.length;

  if (totalVisits > MAX_BATCH_VISITS) {
    throw createAppError(
      "VALIDATION_ERROR",
      `单次最多创建 ${String(MAX_BATCH_VISITS)} 次上门`,
    );
  }

  const rateFen = validateRateFen(params.rateFen, "单次费用");
  const note = validateMaxLength(params.note ?? "", MAX_NOTE_CHARS, "备注");
  const durationMinutes = await resolveDurationForService(
    ctx,
    params.sitterId,
    service,
  );

  const piiKeys = await requireConfiguredPiiKeySet();
  const [plainUnit, plainHint, plainCode] = await Promise.all([
    decryptPii(PII_SCOPE_CLIENT_UNIT, client.unit, piiKeys),
    decryptPii(PII_SCOPE_CLIENT_ACCESS_HINT, client.accessHint, piiKeys),
    decryptPii(PII_SCOPE_CLIENT_ACCESS_CODE, client.accessCode, piiKeys),
  ]);
  const [encryptedAddress, encryptedHint, encryptedCode] = await Promise.all([
    encryptPiiValue(
      PII_SCOPE_VISIT_ADDRESS,
      formatFullAddress(client.compound, plainUnit),
      piiKeys,
    ),
    encryptPiiValue(PII_SCOPE_VISIT_ACCESS_HINT, plainHint, piiKeys),
    encryptPiiValue(PII_SCOPE_VISIT_ACCESS_CODE, plainCode, piiKeys),
  ]);

  const petLabel = chosenPets.map((pet) => pet.name).join(" & ");
  const petIds = chosenPets.map((pet) => pet.id);
  const species = primaryPet.species;
  const tags = computeVisitTags(note, species);
  const checklist: SitterChecklistItem[] = client.defaultChecklist.map(
    (text) => ({
      done: false,
      text,
    }),
  );
  const batchId = `batch_${generateRandomCode(BATCH_ID_CODE_LENGTH)}`;

  let tripId: Id<"sitterTrips"> | null = null;
  let tripDocData: null | {
    batchId: string;
    clientId: Id<"sitterClients">;
    createdAt: number;
    deletedAt: null;
    invoiceShareCode: string;
    owner: string;
    paid: boolean;
    pet: string;
    service: string;
    sitterId: Id<"users">;
    totalFen: number;
    updatedAt: number;
  } = null;

  if (totalVisits > 1) {
    const tripShareCode = await generateUniqueInvoiceShareCode(ctx);

    tripDocData = {
      batchId,
      clientId: client._id,
      createdAt: params.now,
      deletedAt: null,
      invoiceShareCode: tripShareCode,
      owner: client.owner,
      paid: params.paid,
      pet: petLabel,
      service,
      sitterId: params.sitterId,
      totalFen: totalVisits * rateFen,
      updatedAt: params.now,
    };
    tripId = await ctx.db.insert("sitterTrips", tripDocData);
  }

  const createdVisitIds: Id<"sitterVisits">[] = [];
  const createdVisits: SitterVisitView[] = [];

  for (const date of uniqueDates) {
    for (const start of uniqueStarts) {
      const invoiceShareCode = await generateUniqueInvoiceShareCode(ctx);
      const visitRecord = {
        accessCode: encryptedCode,
        accessHint: encryptedHint,
        address: encryptedAddress,
        area: client.compound,
        batchId,
        checklist,
        clientId: client._id,
        createdAt: params.now,
        date,
        deletedAt: null,
        durationMinutes,
        invoiceShareCode,
        latitude: client.latitude,
        longitude: client.longitude,
        note,
        owner: client.owner,
        paid: params.paid,
        pet: petLabel,
        petIds,
        photoStorageId: client.photoStorageId,
        photoStorageIds: [] as Id<"_storage">[],
        rateFen,
        reportShareCode: "",
        service,
        sitterId: params.sitterId,
        species,
        start,
        status: "upcoming" as const,
        tags,
        tripId,
        updatedAt: params.now,
        vet: client.vet,
      };
      const visitId = await ctx.db.insert("sitterVisits", visitRecord);

      createdVisitIds.push(visitId);
      createdVisits.push(
        await buildVisitView(
          ctx,
          {
            _creationTime: params.now,
            _id: visitId,
            ...visitRecord,
          },
          piiKeys,
        ),
      );
    }
  }

  await ctx.db.patch("sitterClients", client._id, {
    lastService: service,
    updatedAt: params.now,
  });

  const trip: null | SitterTripView =
    tripId !== null && tripDocData !== null
      ? buildTripView(
          {
            _creationTime: params.now,
            _id: tripId,
            ...tripDocData,
          },
          createdVisitIds,
        )
      : null;

  return {
    batchId,
    trip,
    visits: createdVisits,
  };
};

export const undoBatchTx = async (
  ctx: MutationCtx,
  params: {
    batchId: string;
    now: number;
    sitterId: Id<"users">;
  },
): Promise<BatchUndoResult> => {
  await getActiveUserOrThrow(ctx, params.sitterId);
  const batchId = params.batchId.trim();

  if (batchId.length === 0) {
    throw createAppError("VALIDATION_ERROR", "批次标识不能为空");
  }

  const [batchVisits, batchTrips] = await Promise.all([
    ctx.db
      .query("sitterVisits")
      .withIndex("by_batch_id", (q) => q.eq("batchId", batchId))
      .take(MAX_VISITS_TAKE),
    ctx.db
      .query("sitterTrips")
      .withIndex("by_batch_id", (q) => q.eq("batchId", batchId))
      .take(MAX_TRIPS_TAKE),
  ]);

  if (
    batchVisits.some((visit) => visit.sitterId !== params.sitterId) ||
    batchTrips.some((trip) => trip.sitterId !== params.sitterId)
  ) {
    throw createAppError("FORBIDDEN", "无权撤销他人的排单批次");
  }

  const activeVisits = batchVisits.filter((visit) => visit.deletedAt === null);
  const activeTrip = batchTrips.find((trip) => trip.deletedAt === null) ?? null;

  if (activeVisits.length === 0 && activeTrip === null) {
    throw createAppError("NOT_FOUND", "排单批次不存在或已撤销");
  }

  const removedVisitIds: Id<"sitterVisits">[] = [];

  for (const visit of activeVisits) {
    await ctx.db.patch("sitterVisits", visit._id, {
      deletedAt: params.now,
      updatedAt: params.now,
    });
    removedVisitIds.push(visit._id);
  }

  let removedTripId: Id<"sitterTrips"> | null = null;

  if (activeTrip !== null) {
    await ctx.db.patch("sitterTrips", activeTrip._id, {
      deletedAt: params.now,
      updatedAt: params.now,
    });
    removedTripId = activeTrip._id;
  }

  return {
    removedTripId,
    removedVisitIds,
  };
};

export const updateVisitTx = async (
  ctx: MutationCtx,
  params: {
    checklist?: readonly SitterChecklistItem[];
    date?: string;
    note?: string;
    now: number;
    paid?: boolean;
    photoPaths?: readonly string[];
    rateFen?: number;
    rawVisitId: string;
    sitterId: Id<"users">;
    start?: string;
    status?: SitterVisitStatus;
  },
): Promise<VisitUpdateResult> => {
  await getActiveUserOrThrow(ctx, params.sitterId);
  const visit = await loadOwnedVisitOrThrow(
    ctx,
    params.rawVisitId,
    params.sitterId,
  );

  const nextStatus = params.status ?? visit.status;
  const nextPaid = params.paid ?? visit.paid;
  const nextRateFen =
    params.rateFen !== undefined
      ? validateRateFen(params.rateFen, "单次费用")
      : visit.rateFen;
  const nextDate =
    params.date !== undefined ? validateDateIso(params.date) : visit.date;
  const nextStart =
    params.start !== undefined ? validateStartTime(params.start) : visit.start;
  const nextNote =
    params.note !== undefined
      ? validateMaxLength(params.note, MAX_NOTE_CHARS, "备注")
      : visit.note;
  const nextTags =
    params.note !== undefined
      ? computeVisitTags(nextNote, visit.species)
      : visit.tags;
  const nextChecklist =
    params.checklist !== undefined
      ? normalizeVisitChecklist(params.checklist)
      : visit.checklist;

  let nextPhotoStorageIds = visit.photoStorageIds;

  if (params.photoPaths !== undefined) {
    if (params.photoPaths.length > MAX_VISIT_PHOTOS) {
      throw createAppError(
        "VALIDATION_ERROR",
        `单次上门最多上传 ${String(MAX_VISIT_PHOTOS)} 张照片`,
      );
    }

    const resolved = await resolveOwnedStorageIds(
      ctx,
      params.photoPaths,
      params.sitterId,
      { now: params.now },
    );

    nextPhotoStorageIds = resolved.imageStorageIds;
  }

  const patch = {
    checklist: nextChecklist,
    date: nextDate,
    note: nextNote,
    paid: nextPaid,
    photoStorageIds: nextPhotoStorageIds,
    rateFen: nextRateFen,
    start: nextStart,
    status: nextStatus,
    tags: nextTags,
    updatedAt: params.now,
  };

  await ctx.db.patch("sitterVisits", visit._id, patch);

  const [piiKeys, updatedTrip] = await Promise.all([
    getConfiguredPiiKeySet(),
    visit.tripId !== null
      ? recalculateTripTx(ctx, visit.tripId, params.now)
      : Promise.resolve(null),
  ]);

  const visitView = await buildVisitView(
    ctx,
    {
      ...visit,
      ...patch,
    },
    piiKeys,
  );

  return {
    trip: updatedTrip,
    visit: visitView,
  };
};

export const deleteVisitTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    rawVisitId: string;
    sitterId: Id<"users">;
  },
): Promise<VisitDeleteResult> => {
  await getActiveUserOrThrow(ctx, params.sitterId);
  const visit = await loadOwnedVisitOrThrow(
    ctx,
    params.rawVisitId,
    params.sitterId,
  );

  await ctx.db.patch("sitterVisits", visit._id, {
    deletedAt: params.now,
    updatedAt: params.now,
  });

  const trip =
    visit.tripId !== null
      ? await recalculateTripTx(ctx, visit.tripId, params.now)
      : null;

  return {
    deletedVisitId: visit._id,
    trip,
  };
};

export const revealVisitAccessQuery = async (
  ctx: QueryCtx,
  params: {
    rawVisitId: string;
    sitterId: Id<"users">;
  },
): Promise<AccessRevealView> => {
  const [visit, piiKeys] = await Promise.all([
    loadOwnedVisitOrThrow(ctx, params.rawVisitId, params.sitterId),
    getConfiguredPiiKeySet(),
  ]);
  const [accessCode, accessHint] = await Promise.all([
    decryptPii(PII_SCOPE_VISIT_ACCESS_CODE, visit.accessCode, piiKeys),
    decryptPii(PII_SCOPE_VISIT_ACCESS_HINT, visit.accessHint, piiKeys),
  ]);

  return {
    accessCode,
    accessHint,
  };
};

export const setTripPaidTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    paid: boolean;
    rawTripId: string;
    sitterId: Id<"users">;
  },
): Promise<TripPaidResult> => {
  await getActiveUserOrThrow(ctx, params.sitterId);
  const trip = await loadOwnedTripOrThrow(
    ctx,
    params.rawTripId,
    params.sitterId,
  );

  if (trip.paid !== params.paid) {
    await ctx.db.patch("sitterTrips", trip._id, {
      paid: params.paid,
      updatedAt: params.now,
    });
  }

  const activeVisits = await ctx.db
    .query("sitterVisits")
    .withIndex("by_trip_id_and_deleted_at", (q) =>
      q.eq("tripId", trip._id).eq("deletedAt", null),
    )
    .take(MAX_VISITS_TAKE);

  activeVisits.sort(compareVisitsChronologically);

  const visitIds: Id<"sitterVisits">[] = [];

  for (const visit of activeVisits) {
    visitIds.push(visit._id);

    if (visit.paid !== params.paid) {
      await ctx.db.patch("sitterVisits", visit._id, {
        paid: params.paid,
        updatedAt: params.now,
      });
    }
  }

  return {
    trip: buildTripView(
      {
        ...trip,
        paid: params.paid,
        updatedAt: trip.paid !== params.paid ? params.now : trip.updatedAt,
      },
      visitIds,
    ),
    visitIds,
  };
};

export const createVisitReportTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    rawVisitId: string;
    sitterId: Id<"users">;
  },
): Promise<VisitReportResult> => {
  const sitter = await getActiveUserOrThrow(ctx, params.sitterId);
  const visit = await loadOwnedVisitOrThrow(
    ctx,
    params.rawVisitId,
    params.sitterId,
  );
  const piiKeys = await getConfiguredPiiKeySet();
  const plainAccessCode = await decryptPii(
    PII_SCOPE_VISIT_ACCESS_CODE,
    visit.accessCode,
    piiKeys,
  );

  const doneItems = visit.checklist
    .filter((item) => item.done)
    .map((item) => item.text);
  const sourceItems =
    doneItems.length > 0
      ? doneItems
      : visit.checklist.length > 0
        ? visit.checklist.map((item) => item.text)
        : [visit.service];
  const checkItems = [
    ...new Set(
      sourceItems
        .map((item) => truncateChars(item.trim(), MAX_REPORT_CHECK_ITEM_CHARS))
        .filter((item) => item.length > 0),
    ),
  ].slice(0, MAX_REPORT_CHECK_ITEMS);

  const durationMinutes = Math.min(
    MAX_REPORT_DURATION_MINUTES,
    Math.max(MIN_DURATION_MINUTES, Math.round(visit.durationMinutes)),
  );
  const communityLabel = truncateChars(
    visit.area || sitter.serviceCommunity || "",
    MAX_REPORT_COMMUNITY_CHARS,
  );
  const locationLabel = truncateChars(visit.area, MAX_REPORT_LOCATION_CHARS);
  const note = sanitizePublicReportNote(visit.note, plainAccessCode);
  const shareCode = await generateUniqueReportShareCode(ctx);

  const reportId = await ctx.db.insert("standaloneVisitReports", {
    checkItems: checkItems.length > 0 ? checkItems : ["已完成上门照护"],
    communityLabel,
    createdAt: params.now,
    durationMinutes,
    locationLabel,
    note,
    ownerLabel: truncateChars(visit.owner, MAX_REPORT_OWNER_CHARS),
    petName: truncateChars(visit.pet, MAX_REPORT_PET_CHARS),
    petType: visit.species === "cat" ? "CAT" : "DOG",
    photoStorageIds: visit.photoStorageIds.slice(0, MAX_REPORT_PHOTOS),
    publicVisible: true,
    shareCode,
    sitterId: params.sitterId,
    updatedAt: params.now,
    visitDate: visit.date,
    visitTimeLabel: visit.start,
  });

  await ctx.db.patch("sitterVisits", visit._id, {
    reportShareCode: shareCode,
    updatedAt: params.now,
  });

  return {
    reportId,
    shareCode,
  };
};
