import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import type {
  OfflineInvoiceDeleteResult,
  OfflineInvoiceItemInput,
  SitterClientPet,
  SitterOfflineInvoiceItem,
  SitterOfflineInvoiceView,
} from "./validators";

import { createAppError } from "../../lib/errors";
import { getActiveUserOrThrow } from "../../users/model";
import { MAX_NOTE_CHARS } from "./constants";
import {
  buildOfflineInvoiceView,
  generateUniqueInvoiceShareCode,
  loadOwnedClientOrThrow,
  loadOwnedOfflineInvoiceOrThrow,
  normalizeOfflineInvoiceDateRange,
  normalizeOfflineInvoiceItems,
  validateMaxLength,
} from "./helpers";

export type CreateOfflineInvoiceParams = {
  clientId: string;
  endDate?: null | string;
  items: readonly OfflineInvoiceItemInput[];
  note?: string;
  now: number;
  paid?: boolean;
  petIds?: readonly string[];
  serviceDate: string;
  sitterId: Id<"users">;
};

export type UpdateOfflineInvoiceParams = {
  endDate?: null | string;
  items?: readonly OfflineInvoiceItemInput[];
  note?: string;
  now: number;
  paid?: boolean;
  petIds?: readonly string[];
  rawInvoiceId: string;
  serviceDate?: string;
  sitterId: Id<"users">;
};

const resolveChosenPets = (
  clientPets: readonly SitterClientPet[],
  requestedPetIds: readonly string[] | undefined,
): { pet: string; petIds: string[] } => {
  if (requestedPetIds === undefined) {
    if (clientPets.length === 0) {
      throw createAppError("VALIDATION_ERROR", "请至少选择一只宠物");
    }

    return {
      pet: clientPets.map((pet) => pet.name).join(" & "),
      petIds: clientPets.map((pet) => pet.id),
    };
  }

  const petsById = new Map(clientPets.map((pet) => [pet.id, pet]));
  const chosenPets: SitterClientPet[] = [];
  const chosenPetIds = new Set<string>();

  for (const rawPetId of requestedPetIds) {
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

  if (chosenPets.length === 0) {
    throw createAppError("VALIDATION_ERROR", "请至少选择一只宠物");
  }

  return {
    pet: chosenPets.map((pet) => pet.name).join(" & "),
    petIds: chosenPets.map((pet) => pet.id),
  };
};

const areStringArraysEqual = (
  left: readonly string[],
  right: readonly string[],
): boolean => {
  if (left.length !== right.length) {
    return false;
  }

  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) {
      return false;
    }
  }

  return true;
};

const areInvoiceItemsEqual = (
  left: readonly SitterOfflineInvoiceItem[],
  right: readonly SitterOfflineInvoiceItem[],
): boolean => {
  if (left.length !== right.length) {
    return false;
  }

  for (let index = 0; index < left.length; index += 1) {
    const leftItem = left[index];
    const rightItem = right[index];

    if (
      leftItem === undefined ||
      rightItem === undefined ||
      leftItem.id !== rightItem.id ||
      leftItem.name !== rightItem.name ||
      leftItem.quantity !== rightItem.quantity ||
      leftItem.unitRateFen !== rightItem.unitRateFen
    ) {
      return false;
    }
  }

  return true;
};

export const createOfflineInvoiceTx = async (
  ctx: MutationCtx,
  params: CreateOfflineInvoiceParams,
): Promise<SitterOfflineInvoiceView> => {
  await getActiveUserOrThrow(ctx, params.sitterId);
  const client = await loadOwnedClientOrThrow(
    ctx,
    params.clientId,
    params.sitterId,
  );
  const { pet, petIds } = resolveChosenPets(client.pets, params.petIds);
  const { endDate, serviceDate } = normalizeOfflineInvoiceDateRange(
    params.serviceDate,
    params.endDate,
  );
  const { items, service, totalFen } = normalizeOfflineInvoiceItems(
    params.items,
  );
  const note = validateMaxLength(params.note ?? "", MAX_NOTE_CHARS, "备注");
  const paid = params.paid ?? false;
  const paidAt = paid ? params.now : null;
  const invoiceShareCode = await generateUniqueInvoiceShareCode(ctx);

  const record = {
    clientId: client._id,
    createdAt: params.now,
    deletedAt: null,
    endDate,
    invoiceShareCode,
    items,
    note,
    owner: client.owner,
    paid,
    paidAt,
    pet,
    petIds,
    service,
    serviceDate,
    sitterId: params.sitterId,
    totalFen,
    updatedAt: params.now,
  };
  const invoiceId = await ctx.db.insert("sitterOfflineInvoices", record);

  return buildOfflineInvoiceView({
    _creationTime: params.now,
    _id: invoiceId,
    ...record,
  });
};

export const updateOfflineInvoiceTx = async (
  ctx: MutationCtx,
  params: UpdateOfflineInvoiceParams,
): Promise<SitterOfflineInvoiceView> => {
  await getActiveUserOrThrow(ctx, params.sitterId);
  const existing = await loadOwnedOfflineInvoiceOrThrow(
    ctx,
    params.rawInvoiceId,
    params.sitterId,
  );

  let nextPet = existing.pet;
  let nextPetIds = existing.petIds;

  if (params.petIds !== undefined) {
    const client = await loadOwnedClientOrThrow(
      ctx,
      existing.clientId,
      params.sitterId,
      { includeDeleted: true },
    );
    const chosen = resolveChosenPets(client.pets, params.petIds);
    nextPet = chosen.pet;
    nextPetIds = chosen.petIds;
  }

  const dateChanged =
    params.serviceDate !== undefined || params.endDate !== undefined;
  const { endDate: nextEndDate, serviceDate: nextServiceDate } = dateChanged
    ? normalizeOfflineInvoiceDateRange(
        params.serviceDate ?? existing.serviceDate,
        params.endDate !== undefined ? params.endDate : existing.endDate,
      )
    : { endDate: existing.endDate, serviceDate: existing.serviceDate };

  const normalizedItems =
    params.items !== undefined
      ? normalizeOfflineInvoiceItems(params.items)
      : {
          items: existing.items,
          service: existing.service,
          totalFen: existing.totalFen,
        };
  const nextNote =
    params.note !== undefined
      ? validateMaxLength(params.note, MAX_NOTE_CHARS, "备注")
      : existing.note;
  const nextPaid = params.paid ?? existing.paid;
  const nextPaidAt =
    nextPaid !== existing.paid
      ? nextPaid
        ? params.now
        : null
      : existing.paidAt;

  const hasChanges =
    nextEndDate !== existing.endDate ||
    nextServiceDate !== existing.serviceDate ||
    nextNote !== existing.note ||
    nextPaid !== existing.paid ||
    nextPaidAt !== existing.paidAt ||
    nextPet !== existing.pet ||
    !areStringArraysEqual(nextPetIds, existing.petIds) ||
    normalizedItems.service !== existing.service ||
    normalizedItems.totalFen !== existing.totalFen ||
    !areInvoiceItemsEqual(normalizedItems.items, existing.items);

  if (!hasChanges) {
    return buildOfflineInvoiceView(existing);
  }

  const patch = {
    endDate: nextEndDate,
    items: normalizedItems.items,
    note: nextNote,
    paid: nextPaid,
    paidAt: nextPaidAt,
    pet: nextPet,
    petIds: nextPetIds,
    service: normalizedItems.service,
    serviceDate: nextServiceDate,
    totalFen: normalizedItems.totalFen,
    updatedAt: params.now,
  };

  await ctx.db.patch("sitterOfflineInvoices", existing._id, patch);

  return buildOfflineInvoiceView({
    ...existing,
    ...patch,
  });
};

export const deleteOfflineInvoiceTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    rawInvoiceId: string;
    sitterId: Id<"users">;
  },
): Promise<OfflineInvoiceDeleteResult> => {
  await getActiveUserOrThrow(ctx, params.sitterId);
  const existing = await loadOwnedOfflineInvoiceOrThrow(
    ctx,
    params.rawInvoiceId,
    params.sitterId,
  );

  await ctx.db.patch("sitterOfflineInvoices", existing._id, {
    deletedAt: params.now,
    updatedAt: params.now,
  });

  return {
    deletedInvoiceId: existing._id,
  };
};

export const restoreOfflineInvoiceTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    rawInvoiceId: string;
    sitterId: Id<"users">;
  },
): Promise<SitterOfflineInvoiceView> => {
  await getActiveUserOrThrow(ctx, params.sitterId);
  const existing = await loadOwnedOfflineInvoiceOrThrow(
    ctx,
    params.rawInvoiceId,
    params.sitterId,
    { includeDeleted: true },
  );

  if (existing.deletedAt === null) {
    throw createAppError("STATE_CONFLICT", "线下账单未处于已删除状态");
  }

  await ctx.db.patch("sitterOfflineInvoices", existing._id, {
    deletedAt: null,
    updatedAt: params.now,
  });

  return buildOfflineInvoiceView({
    ...existing,
    deletedAt: null,
    updatedAt: params.now,
  });
};
