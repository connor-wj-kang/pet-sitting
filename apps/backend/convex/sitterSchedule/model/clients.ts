import type { Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type {
  AccessRevealView,
  ClientDeleteResult,
  ClientPetInput,
  ClientRestoreResult,
  ClientUpdateResult,
  SitterClientView,
} from "./validators";

import { createAppError } from "../../lib/errors";
import {
  decryptPii,
  encryptPiiValue,
  getConfiguredPiiKeySet,
  requireConfiguredPiiKeySet,
} from "../../lib/piiCrypto";
import { resolveOwnedStorageId } from "../../uploads/model";
import { getActiveUserOrThrow } from "../../users/model";
import {
  DEFAULT_CAT_RATE_FEN,
  DEFAULT_CAT_SERVICE,
  DEFAULT_DOG_RATE_FEN,
  DEFAULT_DOG_SERVICE,
  MAX_ACCESS_CODE_CHARS,
  MAX_ACCESS_HINT_CHARS,
  MAX_COMPOUND_CHARS,
  MAX_OWNER_CHARS,
  MAX_PHONE_CHARS,
  MAX_SERVICE_NAME_CHARS,
  MAX_TRIPS_TAKE,
  MAX_UNIT_CHARS,
  MAX_VET_CHARS,
  MAX_VISITS_TAKE,
  PII_SCOPE_CLIENT_ACCESS_CODE,
  PII_SCOPE_CLIENT_ACCESS_HINT,
  PII_SCOPE_CLIENT_PHONE,
  PII_SCOPE_CLIENT_UNIT,
  PII_SCOPE_VISIT_ACCESS_CODE,
  PII_SCOPE_VISIT_ACCESS_HINT,
  PII_SCOPE_VISIT_ADDRESS,
} from "./constants";
import {
  buildClientView,
  computeVisitTags,
  formatFullAddress,
  formatStoragePath,
  loadOwnedClientOrThrow,
  normalizeClientPets,
  normalizeCoordinates,
  normalizeDefaultChecklist,
  recalculateTripTx,
  validateMaxLength,
  validateRateFen,
} from "./helpers";

export type CreateClientParams = {
  accessCode?: string;
  accessHint?: string;
  compound?: string;
  defaultChecklist?: readonly string[];
  defaultRateFen?: number;
  lastService?: string;
  latitude?: null | number;
  longitude?: null | number;
  now: number;
  owner: string;
  pets: readonly ClientPetInput[];
  phone?: string;
  photoPath?: null | string;
  sitterId: Id<"users">;
  unit?: string;
  vet?: string;
};

export type UpdateClientParams = {
  accessCode?: string;
  accessHint?: string;
  compound?: string;
  defaultChecklist?: readonly string[];
  defaultRateFen?: number;
  lastService?: string;
  latitude?: null | number;
  longitude?: null | number;
  now: number;
  owner?: string;
  pets?: readonly ClientPetInput[];
  phone?: string;
  photoPath?: null | string;
  rawClientId: string;
  sitterId: Id<"users">;
  unit?: string;
  vet?: string;
};

export const createClientTx = async (
  ctx: MutationCtx,
  params: CreateClientParams,
): Promise<SitterClientView> => {
  await getActiveUserOrThrow(ctx, params.sitterId);

  const owner = validateMaxLength(params.owner, MAX_OWNER_CHARS, "家长称呼");

  if (owner.length === 0) {
    throw createAppError("VALIDATION_ERROR", "家长称呼不能为空");
  }

  const pets = normalizeClientPets(params.pets);
  const primarySpecies = pets[0]?.species ?? "cat";
  const phone = validateMaxLength(
    params.phone ?? "",
    MAX_PHONE_CHARS,
    "联系方式",
  );
  const compound = validateMaxLength(
    params.compound ?? "",
    MAX_COMPOUND_CHARS,
    "小区名称",
  );
  const unit = validateMaxLength(params.unit ?? "", MAX_UNIT_CHARS, "门牌号");
  const coords = normalizeCoordinates(params.latitude, params.longitude);
  const vet = validateMaxLength(params.vet ?? "", MAX_VET_CHARS, "宠物医院");
  const accessHint = validateMaxLength(
    params.accessHint ?? "",
    MAX_ACCESS_HINT_CHARS,
    "门禁说明",
  );
  const accessCode = validateMaxLength(
    params.accessCode ?? "",
    MAX_ACCESS_CODE_CHARS,
    "门禁密码",
  );
  const lastServiceInput = validateMaxLength(
    params.lastService ?? "",
    MAX_SERVICE_NAME_CHARS,
    "常用服务",
  );
  const lastService =
    lastServiceInput.length > 0
      ? lastServiceInput
      : primarySpecies === "cat"
        ? DEFAULT_CAT_SERVICE
        : DEFAULT_DOG_SERVICE;
  const defaultRateFen =
    params.defaultRateFen !== undefined
      ? validateRateFen(params.defaultRateFen, "默认单价")
      : primarySpecies === "cat"
        ? DEFAULT_CAT_RATE_FEN
        : DEFAULT_DOG_RATE_FEN;
  const defaultChecklist = normalizeDefaultChecklist(
    params.defaultChecklist,
    primarySpecies,
  );

  let photoStorageId: Id<"_storage"> | null = null;
  const trimmedPhoto = (params.photoPath ?? "").trim();

  if (trimmedPhoto.length > 0) {
    const resolved = await resolveOwnedStorageId(
      ctx,
      trimmedPhoto,
      params.sitterId,
      { now: params.now },
    );

    photoStorageId = resolved.storageId;
  }

  const piiKeys = await requireConfiguredPiiKeySet();
  const [encryptedPhone, encryptedUnit, encryptedHint, encryptedCode] =
    await Promise.all([
      encryptPiiValue(PII_SCOPE_CLIENT_PHONE, phone, piiKeys),
      encryptPiiValue(PII_SCOPE_CLIENT_UNIT, unit, piiKeys),
      encryptPiiValue(PII_SCOPE_CLIENT_ACCESS_HINT, accessHint, piiKeys),
      encryptPiiValue(PII_SCOPE_CLIENT_ACCESS_CODE, accessCode, piiKeys),
    ]);

  const record = {
    accessCode: encryptedCode,
    accessHint: encryptedHint,
    compound,
    createdAt: params.now,
    defaultChecklist,
    defaultRateFen,
    deletedAt: null,
    lastService,
    latitude: coords.latitude,
    longitude: coords.longitude,
    owner,
    pets,
    phone: encryptedPhone,
    photoStorageId,
    sitterId: params.sitterId,
    unit: encryptedUnit,
    updatedAt: params.now,
    vet,
  };
  const clientId = await ctx.db.insert("sitterClients", record);

  return await buildClientView(
    ctx,
    {
      _creationTime: params.now,
      _id: clientId,
      ...record,
    },
    piiKeys,
  );
};

export const updateClientTx = async (
  ctx: MutationCtx,
  params: UpdateClientParams,
): Promise<ClientUpdateResult> => {
  await getActiveUserOrThrow(ctx, params.sitterId);
  const existing = await loadOwnedClientOrThrow(
    ctx,
    params.rawClientId,
    params.sitterId,
  );

  const owner =
    params.owner !== undefined
      ? validateMaxLength(params.owner, MAX_OWNER_CHARS, "家长称呼")
      : existing.owner;

  if (owner.length === 0) {
    throw createAppError("VALIDATION_ERROR", "家长称呼不能为空");
  }

  const pets =
    params.pets !== undefined
      ? normalizeClientPets(params.pets)
      : existing.pets;
  const primarySpecies = pets[0]?.species ?? "cat";
  const compound =
    params.compound !== undefined
      ? validateMaxLength(params.compound, MAX_COMPOUND_CHARS, "小区名称")
      : existing.compound;
  const vet =
    params.vet !== undefined
      ? validateMaxLength(params.vet, MAX_VET_CHARS, "宠物医院")
      : existing.vet;
  const lastService =
    params.lastService !== undefined
      ? validateMaxLength(
          params.lastService,
          MAX_SERVICE_NAME_CHARS,
          "常用服务",
        ) || existing.lastService
      : existing.lastService;
  const defaultRateFen =
    params.defaultRateFen !== undefined
      ? validateRateFen(params.defaultRateFen, "默认单价")
      : existing.defaultRateFen;
  const defaultChecklist =
    params.defaultChecklist !== undefined
      ? normalizeDefaultChecklist(params.defaultChecklist, primarySpecies)
      : existing.defaultChecklist;

  const coordsChanged =
    params.latitude !== undefined || params.longitude !== undefined;
  const coords = coordsChanged
    ? normalizeCoordinates(
        params.latitude !== undefined ? params.latitude : existing.latitude,
        params.longitude !== undefined ? params.longitude : existing.longitude,
      )
    : { latitude: existing.latitude, longitude: existing.longitude };

  let photoStorageId = existing.photoStorageId;

  if (params.photoPath !== undefined) {
    const trimmedPhoto = (params.photoPath ?? "").trim();

    if (trimmedPhoto.length === 0) {
      photoStorageId = null;
    } else if (trimmedPhoto !== formatStoragePath(existing.photoStorageId)) {
      const resolved = await resolveOwnedStorageId(
        ctx,
        trimmedPhoto,
        params.sitterId,
        { now: params.now },
      );

      photoStorageId = resolved.storageId;
    }
  }

  const piiKeys = await requireConfiguredPiiKeySet();
  const encryptedPhone =
    params.phone !== undefined
      ? await encryptPiiValue(
          PII_SCOPE_CLIENT_PHONE,
          validateMaxLength(params.phone, MAX_PHONE_CHARS, "联系方式"),
          piiKeys,
        )
      : existing.phone;

  const nextPlainUnit =
    params.unit !== undefined
      ? validateMaxLength(params.unit, MAX_UNIT_CHARS, "门牌号")
      : await decryptPii(PII_SCOPE_CLIENT_UNIT, existing.unit, piiKeys);
  const encryptedUnit =
    params.unit !== undefined
      ? await encryptPiiValue(PII_SCOPE_CLIENT_UNIT, nextPlainUnit, piiKeys)
      : existing.unit;

  const nextPlainHint =
    params.accessHint !== undefined
      ? validateMaxLength(params.accessHint, MAX_ACCESS_HINT_CHARS, "门禁说明")
      : undefined;
  const encryptedHint =
    nextPlainHint !== undefined
      ? await encryptPiiValue(
          PII_SCOPE_CLIENT_ACCESS_HINT,
          nextPlainHint,
          piiKeys,
        )
      : existing.accessHint;

  const nextPlainCode =
    params.accessCode !== undefined
      ? validateMaxLength(params.accessCode, MAX_ACCESS_CODE_CHARS, "门禁密码")
      : undefined;
  const encryptedCode =
    nextPlainCode !== undefined
      ? await encryptPiiValue(
          PII_SCOPE_CLIENT_ACCESS_CODE,
          nextPlainCode,
          piiKeys,
        )
      : existing.accessCode;

  const clientPatch = {
    accessCode: encryptedCode,
    accessHint: encryptedHint,
    compound,
    defaultChecklist,
    defaultRateFen,
    lastService,
    latitude: coords.latitude,
    longitude: coords.longitude,
    owner,
    pets,
    phone: encryptedPhone,
    photoStorageId,
    unit: encryptedUnit,
    updatedAt: params.now,
    vet,
  };

  await ctx.db.patch("sitterClients", existing._id, clientPatch);

  const shouldPropagateVisits =
    params.owner !== undefined ||
    params.compound !== undefined ||
    params.unit !== undefined ||
    coordsChanged ||
    params.vet !== undefined ||
    nextPlainHint !== undefined ||
    nextPlainCode !== undefined ||
    params.pets !== undefined ||
    params.photoPath !== undefined;

  const updatedVisitIds: Id<"sitterVisits">[] = [];

  if (shouldPropagateVisits) {
    const clientVisits = await ctx.db
      .query("sitterVisits")
      .withIndex("by_client_id_and_deleted_at", (q) =>
        q.eq("clientId", existing._id).eq("deletedAt", null),
      )
      .take(MAX_VISITS_TAKE);
    const activeNonDoneVisits = clientVisits.filter(
      (visit) => visit.status !== "done",
    );

    if (activeNonDoneVisits.length > 0) {
      const addressUpdated =
        params.compound !== undefined || params.unit !== undefined;
      const [visitEncryptedAddress, visitEncryptedHint, visitEncryptedCode] =
        await Promise.all([
          addressUpdated
            ? encryptPiiValue(
                PII_SCOPE_VISIT_ADDRESS,
                formatFullAddress(compound, nextPlainUnit),
                piiKeys,
              )
            : Promise.resolve(undefined),
          nextPlainHint !== undefined
            ? encryptPiiValue(
                PII_SCOPE_VISIT_ACCESS_HINT,
                nextPlainHint,
                piiKeys,
              )
            : Promise.resolve(undefined),
          nextPlainCode !== undefined
            ? encryptPiiValue(
                PII_SCOPE_VISIT_ACCESS_CODE,
                nextPlainCode,
                piiKeys,
              )
            : Promise.resolve(undefined),
        ]);

      const petsById = new Map(pets.map((pet) => [pet.id, pet]));
      const touchedTripIds = new Set<Id<"sitterTrips">>();

      for (const visit of activeNonDoneVisits) {
        let nextPet = visit.pet;
        let nextPetIds = visit.petIds;
        let nextSpecies = visit.species;
        let nextTags = visit.tags;

        if (params.pets !== undefined) {
          const matchedPets = visit.petIds
            .map((petId) => petsById.get(petId))
            .filter((pet) => pet !== undefined);
          const resolvedPets = matchedPets.length > 0 ? matchedPets : pets;
          nextPet = resolvedPets.map((pet) => pet.name).join(" & ");
          nextPetIds = resolvedPets.map((pet) => pet.id);
          nextSpecies = resolvedPets[0]?.species ?? primarySpecies;
          nextTags = computeVisitTags(visit.note, nextSpecies);
        }

        await ctx.db.patch("sitterVisits", visit._id, {
          ...(visitEncryptedCode !== undefined
            ? { accessCode: visitEncryptedCode }
            : {}),
          ...(visitEncryptedHint !== undefined
            ? { accessHint: visitEncryptedHint }
            : {}),
          ...(visitEncryptedAddress !== undefined
            ? { address: visitEncryptedAddress }
            : {}),
          area: compound,
          latitude: coords.latitude,
          longitude: coords.longitude,
          owner,
          pet: nextPet,
          petIds: nextPetIds,
          photoStorageId,
          species: nextSpecies,
          tags: nextTags,
          updatedAt: params.now,
          vet,
        });

        updatedVisitIds.push(visit._id);

        if (visit.tripId !== null) {
          touchedTripIds.add(visit.tripId);
        }
      }

      if (params.owner !== undefined && touchedTripIds.size > 0) {
        for (const tripId of touchedTripIds) {
          const trip = await ctx.db.get("sitterTrips", tripId);

          if (
            trip !== null &&
            trip.deletedAt === null &&
            trip.owner !== owner
          ) {
            await ctx.db.patch("sitterTrips", tripId, {
              owner,
              updatedAt: params.now,
            });
          }
        }
      }
    }
  }

  const clientView = await buildClientView(
    ctx,
    {
      ...existing,
      ...clientPatch,
    },
    piiKeys,
  );

  return {
    client: clientView,
    updatedVisitIds,
  };
};

export const deleteClientTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    rawClientId: string;
    sitterId: Id<"users">;
  },
): Promise<ClientDeleteResult> => {
  await getActiveUserOrThrow(ctx, params.sitterId);
  const client = await loadOwnedClientOrThrow(
    ctx,
    params.rawClientId,
    params.sitterId,
  );

  await ctx.db.patch("sitterClients", client._id, {
    deletedAt: params.now,
    updatedAt: params.now,
  });

  const activeVisits = await ctx.db
    .query("sitterVisits")
    .withIndex("by_client_id_and_deleted_at", (q) =>
      q.eq("clientId", client._id).eq("deletedAt", null),
    )
    .take(MAX_VISITS_TAKE);

  const removedVisitIds: Id<"sitterVisits">[] = [];
  const affectedTripIds = new Set<Id<"sitterTrips">>();

  for (const visit of activeVisits) {
    if (visit.status === "done") {
      continue;
    }

    await ctx.db.patch("sitterVisits", visit._id, {
      deletedAt: params.now,
      updatedAt: params.now,
    });
    removedVisitIds.push(visit._id);

    if (visit.tripId !== null) {
      affectedTripIds.add(visit.tripId);
    }
  }

  const removedTripIds: Id<"sitterTrips">[] = [];

  for (const tripId of affectedTripIds) {
    const updatedTrip = await recalculateTripTx(ctx, tripId, params.now, {
      softDeleteTimestamp: params.now,
    });

    if (updatedTrip === null) {
      removedTripIds.push(tripId);
    }
  }

  return {
    deletedClientId: client._id,
    removedTripIds,
    removedVisitIds,
  };
};

export const restoreClientTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    rawClientId: string;
    sitterId: Id<"users">;
  },
): Promise<ClientRestoreResult> => {
  await getActiveUserOrThrow(ctx, params.sitterId);
  const client = await loadOwnedClientOrThrow(
    ctx,
    params.rawClientId,
    params.sitterId,
    { includeDeleted: true },
  );

  if (client.deletedAt === null) {
    throw createAppError("STATE_CONFLICT", "客户未处于已删除状态");
  }

  const targetDeletedAt = client.deletedAt;

  await ctx.db.patch("sitterClients", client._id, {
    deletedAt: null,
    updatedAt: params.now,
  });

  const [deletedVisits, deletedTrips, piiKeys] = await Promise.all([
    ctx.db
      .query("sitterVisits")
      .withIndex("by_client_id_and_deleted_at", (q) =>
        q.eq("clientId", client._id).eq("deletedAt", targetDeletedAt),
      )
      .take(MAX_VISITS_TAKE),
    ctx.db
      .query("sitterTrips")
      .withIndex("by_client_id_and_deleted_at", (q) =>
        q.eq("clientId", client._id).eq("deletedAt", targetDeletedAt),
      )
      .take(MAX_TRIPS_TAKE),
    getConfiguredPiiKeySet(),
  ]);

  const restoredVisitIds: Id<"sitterVisits">[] = [];
  const affectedTripIds = new Set<Id<"sitterTrips">>();

  for (const visit of deletedVisits) {
    await ctx.db.patch("sitterVisits", visit._id, {
      deletedAt: null,
      updatedAt: params.now,
    });
    restoredVisitIds.push(visit._id);

    if (visit.tripId !== null) {
      affectedTripIds.add(visit.tripId);
    }
  }

  const restoredTripIds: Id<"sitterTrips">[] = [];

  for (const trip of deletedTrips) {
    await ctx.db.patch("sitterTrips", trip._id, {
      deletedAt: null,
      updatedAt: params.now,
    });
    restoredTripIds.push(trip._id);
    affectedTripIds.add(trip._id);
  }

  for (const tripId of affectedTripIds) {
    await recalculateTripTx(ctx, tripId, params.now);
  }

  const clientView = await buildClientView(
    ctx,
    {
      ...client,
      deletedAt: null,
      updatedAt: params.now,
    },
    piiKeys,
  );

  return {
    client: clientView,
    restoredTripIds,
    restoredVisitIds,
  };
};

export const revealClientAccessQuery = async (
  ctx: QueryCtx,
  params: {
    rawClientId: string;
    sitterId: Id<"users">;
  },
): Promise<AccessRevealView> => {
  const [client, piiKeys] = await Promise.all([
    loadOwnedClientOrThrow(ctx, params.rawClientId, params.sitterId),
    getConfiguredPiiKeySet(),
  ]);
  const [accessCode, accessHint] = await Promise.all([
    decryptPii(PII_SCOPE_CLIENT_ACCESS_CODE, client.accessCode, piiKeys),
    decryptPii(PII_SCOPE_CLIENT_ACCESS_HINT, client.accessHint, piiKeys),
  ]);

  return {
    accessCode,
    accessHint,
  };
};
