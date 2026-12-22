import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { PiiKeySet } from "../../lib/piiCrypto";
import type {
  ClientPetInput,
  OfflineInvoiceItemInput,
  SitterChecklistItem,
  SitterClientPet,
  SitterClientView,
  SitterOfflineInvoiceItem,
  SitterOfflineInvoiceView,
  SitterPetSpecies,
  SitterServiceRateView,
  SitterTripView,
  SitterVisitView,
} from "./validators";

import { createAppError } from "../../lib/errors";
import { isValidCoord } from "../../lib/geo";
import { STORAGE_REF_PREFIX } from "../../lib/media";
import { decryptPii } from "../../lib/piiCrypto";
import { charLength, normalizeTrimmed, truncateChars } from "../../lib/text";
import { parseShanghaiDateStartMs } from "../../lib/time";
import { resolveMediaUrl, resolveMediaUrls } from "../../uploads/model";
import {
  DEFAULT_CAT_CHECKLIST,
  DEFAULT_DOG_CHECKLIST,
  DOOR_PASSWORD_PATTERN,
  MAX_CHECKLIST_ITEM_CHARS,
  MAX_CHECKLIST_ITEMS,
  MAX_DURATION_MINUTES,
  MAX_NOTE_CHARS,
  MAX_OFFLINE_INVOICE_ITEM_NAME_CHARS,
  MAX_OFFLINE_INVOICE_ITEM_QUANTITY,
  MAX_OFFLINE_INVOICE_ITEMS,
  MAX_OFFLINE_INVOICE_TOTAL_FEN,
  MAX_PET_BREED_CHARS,
  MAX_PET_NAME_CHARS,
  MAX_PETS_PER_CLIENT,
  MAX_RATE_FEN,
  MAX_VISITS_TAKE,
  MEDS_TAG_PATTERN,
  MIN_DURATION_MINUTES,
  MIN_OFFLINE_INVOICE_ITEM_QUANTITY,
  MIN_RATE_FEN,
  PII_SCOPE_CLIENT_ACCESS_HINT,
  PII_SCOPE_CLIENT_PHONE,
  PII_SCOPE_CLIENT_UNIT,
  PII_SCOPE_VISIT_ACCESS_HINT,
  PII_SCOPE_VISIT_ADDRESS,
  SHARE_CODE_ALPHABET,
  SHARE_CODE_LENGTH,
  START_TIME_PATTERN,
} from "./constants";

const INVOICE_ITEM_ID_SUFFIX_LENGTH = 8;
const PET_ID_SUFFIX_LENGTH = 8;

export const generateRandomCode = (length = SHARE_CODE_LENGTH): string => {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let output = "";

  for (const byte of bytes) {
    output += SHARE_CODE_ALPHABET[byte % SHARE_CODE_ALPHABET.length] ?? "a";
  }

  return output;
};

export const generateUniqueInvoiceShareCode = async (
  ctx: MutationCtx,
): Promise<string> => {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate = generateRandomCode();
    const [tripCollision, visitCollision, offlineInvoiceCollision] =
      await Promise.all([
        ctx.db
          .query("sitterTrips")
          .withIndex("by_invoice_share_code", (q) =>
            q.eq("invoiceShareCode", candidate),
          )
          .unique(),
        ctx.db
          .query("sitterVisits")
          .withIndex("by_invoice_share_code", (q) =>
            q.eq("invoiceShareCode", candidate),
          )
          .unique(),
        ctx.db
          .query("sitterOfflineInvoices")
          .withIndex("by_invoice_share_code", (q) =>
            q.eq("invoiceShareCode", candidate),
          )
          .unique(),
      ]);

    if (
      tripCollision === null &&
      visitCollision === null &&
      offlineInvoiceCollision === null
    ) {
      return candidate;
    }
  }

  return `${generateRandomCode()}${generateRandomCode(4)}`;
};

export const generateUniqueIntakeCode = async (
  ctx: MutationCtx,
): Promise<string> => {
  const candidate = generateRandomCode();
  const collision = await ctx.db
    .query("sitterClientIntakeInvites")
    .withIndex("by_code", (q) => q.eq("code", candidate))
    .unique();

  return collision === null ? candidate : generateRandomCode(16);
};

export const generateUniqueReportShareCode = async (
  ctx: MutationCtx,
): Promise<string> => {
  const candidate = generateRandomCode();
  const collision = await ctx.db
    .query("standaloneVisitReports")
    .withIndex("by_share_code", (q) => q.eq("shareCode", candidate))
    .unique();

  return collision === null ? candidate : generateRandomCode(16);
};

export const formatFullAddress = (compound: string, unit: string): string => {
  return [compound.trim(), unit.trim()]
    .filter((part) => part.length > 0)
    .join(" ");
};

export const formatStoragePath = (storageId: Id<"_storage"> | null): string => {
  return storageId !== null ? `${STORAGE_REF_PREFIX}${storageId}` : "";
};

export const computeVisitTags = (
  note: string,
  species: SitterPetSpecies,
): string[] => {
  const tags: string[] = [];

  if (MEDS_TAG_PATTERN.test(note)) {
    tags.push("meds");
  }

  if (species === "cat") {
    tags.push("cat");
  }

  return tags;
};

export const validateMaxLength = (
  value: string,
  maxChars: number,
  label: string,
): string => {
  const trimmed = value.trim();

  if (charLength(trimmed) > maxChars) {
    throw createAppError(
      "VALIDATION_ERROR",
      `${label}不能超过 ${String(maxChars)} 字`,
    );
  }

  return trimmed;
};

export const validateRateFen = (value: number, label: string): number => {
  if (
    !Number.isInteger(value) ||
    value < MIN_RATE_FEN ||
    value > MAX_RATE_FEN
  ) {
    throw createAppError(
      "VALIDATION_ERROR",
      `${label}需为 ${String(MIN_RATE_FEN / 100)}–${String(MAX_RATE_FEN / 100)} 元之间的整数分`,
    );
  }

  return value;
};

export const validateDurationMinutes = (value: number): number => {
  if (
    !Number.isInteger(value) ||
    value < MIN_DURATION_MINUTES ||
    value > MAX_DURATION_MINUTES
  ) {
    throw createAppError(
      "VALIDATION_ERROR",
      `服务时长需为 ${String(MIN_DURATION_MINUTES)}–${String(MAX_DURATION_MINUTES)} 分钟之间的整数`,
    );
  }

  return value;
};

export const validateDateIso = (raw: string): string => {
  const trimmed = raw.trim();

  if (parseShanghaiDateStartMs(trimmed) === null) {
    throw createAppError("VALIDATION_ERROR", "日期格式无效，需为 YYYY-MM-DD");
  }

  return trimmed;
};

export const validateStartTime = (raw: string): string => {
  const trimmed = raw.trim();

  if (!START_TIME_PATTERN.test(trimmed)) {
    throw createAppError("VALIDATION_ERROR", "时间格式无效，需为 HH:mm");
  }

  return trimmed;
};

export const normalizeCoordinates = (
  latitude: null | number | undefined,
  longitude: null | number | undefined,
): { latitude: null | number; longitude: null | number } => {
  const lat = latitude ?? null;
  const lng = longitude ?? null;

  if (lat === null && lng === null) {
    return { latitude: null, longitude: null };
  }

  if (lat === null || lng === null || !isValidCoord(lat, lng)) {
    throw createAppError("VALIDATION_ERROR", "地图坐标无效");
  }

  return { latitude: lat, longitude: lng };
};

export const normalizeClientPets = (
  rawPets: readonly ClientPetInput[],
): SitterClientPet[] => {
  if (rawPets.length === 0) {
    throw createAppError("VALIDATION_ERROR", "请至少添加一只宠物");
  }

  if (rawPets.length > MAX_PETS_PER_CLIENT) {
    throw createAppError(
      "VALIDATION_ERROR",
      `单个客户最多添加 ${String(MAX_PETS_PER_CLIENT)} 只宠物`,
    );
  }

  const seenIds = new Set<string>();
  const pets: SitterClientPet[] = [];

  for (const rawPet of rawPets) {
    const name = validateMaxLength(rawPet.name, MAX_PET_NAME_CHARS, "宠物名字");

    if (name.length === 0) {
      throw createAppError("VALIDATION_ERROR", "宠物名字不能为空");
    }

    const breed = validateMaxLength(
      rawPet.breed ?? "",
      MAX_PET_BREED_CHARS,
      "宠物品种",
    );
    const requestedId = normalizeTrimmed(rawPet.id);
    const id =
      requestedId.length > 0 && !seenIds.has(requestedId)
        ? requestedId
        : `pet_${generateRandomCode(PET_ID_SUFFIX_LENGTH)}`;

    seenIds.add(id);
    pets.push({
      breed,
      id,
      name,
      species: rawPet.species,
    });
  }

  return pets;
};

export const normalizeDefaultChecklist = (
  rawItems: readonly string[] | undefined,
  primarySpecies: SitterPetSpecies,
): string[] => {
  if (rawItems === undefined) {
    return primarySpecies === "cat"
      ? [...DEFAULT_CAT_CHECKLIST]
      : [...DEFAULT_DOG_CHECKLIST];
  }

  const seen = new Set<string>();
  const items: string[] = [];

  for (const rawItem of rawItems) {
    const trimmed = validateMaxLength(
      rawItem,
      MAX_CHECKLIST_ITEM_CHARS,
      "护理清单项",
    );

    if (trimmed.length === 0 || seen.has(trimmed)) {
      continue;
    }

    seen.add(trimmed);
    items.push(trimmed);

    if (items.length > MAX_CHECKLIST_ITEMS) {
      throw createAppError(
        "VALIDATION_ERROR",
        `护理清单最多 ${String(MAX_CHECKLIST_ITEMS)} 项`,
      );
    }
  }

  return items;
};

export const normalizeVisitChecklist = (
  rawItems: readonly SitterChecklistItem[],
): SitterChecklistItem[] => {
  if (rawItems.length > MAX_CHECKLIST_ITEMS) {
    throw createAppError(
      "VALIDATION_ERROR",
      `护理清单最多 ${String(MAX_CHECKLIST_ITEMS)} 项`,
    );
  }

  const items: SitterChecklistItem[] = [];

  for (const item of rawItems) {
    const text = validateMaxLength(
      item.text,
      MAX_CHECKLIST_ITEM_CHARS,
      "护理清单项",
    );

    if (text.length === 0) {
      continue;
    }

    items.push({
      done: item.done,
      text,
    });
  }

  return items;
};

export const sanitizePublicNote = (note: string): string => {
  const sanitized = note
    .trim()
    .replace(DOOR_PASSWORD_PATTERN, "[门禁信息已隐藏]");

  return truncateChars(sanitized, MAX_NOTE_CHARS);
};

export const summarizeOfflineInvoiceService = (
  items: readonly SitterOfflineInvoiceItem[],
): string => {
  const first = items[0];

  if (first === undefined) {
    return "";
  }

  return items.length > 1
    ? `${first.name} 等${String(items.length)}项`
    : first.name;
};

export const normalizeOfflineInvoiceItems = (
  rawItems: readonly OfflineInvoiceItemInput[],
): {
  items: SitterOfflineInvoiceItem[];
  service: string;
  totalFen: number;
} => {
  if (rawItems.length === 0) {
    throw createAppError("VALIDATION_ERROR", "请至少添加一项账单明细");
  }

  if (rawItems.length > MAX_OFFLINE_INVOICE_ITEMS) {
    throw createAppError(
      "VALIDATION_ERROR",
      `单张账单最多添加 ${String(MAX_OFFLINE_INVOICE_ITEMS)} 项明细`,
    );
  }

  const seenIds = new Set<string>();
  const items: SitterOfflineInvoiceItem[] = [];
  let totalFen = 0;

  for (const rawItem of rawItems) {
    const name = validateMaxLength(
      rawItem.name,
      MAX_OFFLINE_INVOICE_ITEM_NAME_CHARS,
      "项目名称",
    );

    if (name.length === 0) {
      throw createAppError("VALIDATION_ERROR", "项目名称不能为空");
    }

    if (
      !Number.isInteger(rawItem.quantity) ||
      rawItem.quantity < MIN_OFFLINE_INVOICE_ITEM_QUANTITY ||
      rawItem.quantity > MAX_OFFLINE_INVOICE_ITEM_QUANTITY
    ) {
      throw createAppError(
        "VALIDATION_ERROR",
        `数量需为 ${String(MIN_OFFLINE_INVOICE_ITEM_QUANTITY)}–${String(MAX_OFFLINE_INVOICE_ITEM_QUANTITY)} 之间的整数`,
      );
    }

    const unitRateFen = validateRateFen(rawItem.unitRateFen, "项目单价");
    const requestedId = normalizeTrimmed(rawItem.id);
    const id =
      requestedId.length > 0 && !seenIds.has(requestedId)
        ? requestedId
        : `item_${generateRandomCode(INVOICE_ITEM_ID_SUFFIX_LENGTH)}`;

    seenIds.add(id);
    items.push({
      id,
      name,
      quantity: rawItem.quantity,
      unitRateFen,
    });
    totalFen += rawItem.quantity * unitRateFen;
  }

  if (totalFen > MAX_OFFLINE_INVOICE_TOTAL_FEN) {
    throw createAppError(
      "VALIDATION_ERROR",
      `账单合计不能超过 ${String(MAX_OFFLINE_INVOICE_TOTAL_FEN / 100)} 元`,
    );
  }

  return {
    items,
    service: summarizeOfflineInvoiceService(items),
    totalFen,
  };
};

export const normalizeOfflineInvoiceDateRange = (
  rawServiceDate: string,
  rawEndDate: null | string | undefined,
): { endDate: null | string; serviceDate: string } => {
  const serviceDate = validateDateIso(rawServiceDate);

  if (
    rawEndDate === null ||
    rawEndDate === undefined ||
    rawEndDate.trim().length === 0
  ) {
    return { endDate: null, serviceDate };
  }

  const endDate = validateDateIso(rawEndDate);

  if (endDate < serviceDate) {
    throw createAppError("VALIDATION_ERROR", "结束日期不能早于服务日期");
  }

  return {
    endDate: endDate === serviceDate ? null : endDate,
    serviceDate,
  };
};

export const compareVisitsChronologically = (
  left: Pick<Doc<"sitterVisits">, "createdAt" | "date" | "start">,
  right: Pick<Doc<"sitterVisits">, "createdAt" | "date" | "start">,
): number => {
  return (
    left.date.localeCompare(right.date) ||
    left.start.localeCompare(right.start) ||
    left.createdAt - right.createdAt
  );
};

export const buildServiceRateView = (
  doc: Doc<"sitterServiceRates">,
): SitterServiceRateView => {
  return {
    durationMinutes: doc.durationMinutes,
    id: doc._id,
    isCustom: doc.isCustom,
    name: doc.name,
    rateFen: doc.rateFen,
    sortOrder: doc.sortOrder,
  };
};

export const buildClientView = async (
  ctx: Pick<QueryCtx, "storage">,
  doc: Doc<"sitterClients">,
  piiKeys: null | PiiKeySet,
): Promise<SitterClientView> => {
  const [phone, unit, accessHint, photoUrl] = await Promise.all([
    decryptPii(PII_SCOPE_CLIENT_PHONE, doc.phone, piiKeys),
    decryptPii(PII_SCOPE_CLIENT_UNIT, doc.unit, piiKeys),
    decryptPii(PII_SCOPE_CLIENT_ACCESS_HINT, doc.accessHint, piiKeys),
    resolveMediaUrl(ctx, doc.photoStorageId),
  ]);

  return {
    accessHint,
    compound: doc.compound,
    createdAt: doc.createdAt,
    defaultChecklist: doc.defaultChecklist,
    defaultRateFen: doc.defaultRateFen,
    hasAccessCode: doc.accessCode.length > 0,
    id: doc._id,
    lastService: doc.lastService,
    latitude: doc.latitude,
    longitude: doc.longitude,
    owner: doc.owner,
    pets: doc.pets,
    phone,
    photoPath: formatStoragePath(doc.photoStorageId),
    photoUrl,
    unit,
    updatedAt: doc.updatedAt,
    vet: doc.vet,
  };
};

export const buildVisitView = async (
  ctx: Pick<QueryCtx, "storage">,
  doc: Doc<"sitterVisits">,
  piiKeys: null | PiiKeySet,
): Promise<SitterVisitView> => {
  const [address, accessHint, photoUrl, photoUrls] = await Promise.all([
    decryptPii(PII_SCOPE_VISIT_ADDRESS, doc.address, piiKeys),
    decryptPii(PII_SCOPE_VISIT_ACCESS_HINT, doc.accessHint, piiKeys),
    resolveMediaUrl(ctx, doc.photoStorageId),
    resolveMediaUrls(ctx, doc.photoStorageIds),
  ]);

  return {
    accessHint,
    address,
    area: doc.area,
    batchId: doc.batchId,
    checklist: doc.checklist,
    clientId: doc.clientId,
    createdAt: doc.createdAt,
    date: doc.date,
    durationMinutes: doc.durationMinutes,
    hasAccessCode: doc.accessCode.length > 0,
    id: doc._id,
    invoiceShareCode: doc.invoiceShareCode,
    latitude: doc.latitude,
    longitude: doc.longitude,
    note: doc.note,
    owner: doc.owner,
    paid: doc.paid,
    pet: doc.pet,
    petIds: doc.petIds,
    photoPath: formatStoragePath(doc.photoStorageId),
    photoPaths: doc.photoStorageIds.map((storageId) =>
      formatStoragePath(storageId),
    ),
    photoUrl,
    photoUrls,
    rateFen: doc.rateFen,
    reportShareCode: doc.reportShareCode,
    service: doc.service,
    species: doc.species,
    start: doc.start,
    status: doc.status,
    tags: doc.tags,
    tripId: doc.tripId,
    updatedAt: doc.updatedAt,
    vet: doc.vet,
  };
};

export const buildTripView = (
  doc: Doc<"sitterTrips">,
  visitIds: Id<"sitterVisits">[],
): SitterTripView => {
  return {
    batchId: doc.batchId,
    clientId: doc.clientId,
    createdAt: doc.createdAt,
    id: doc._id,
    invoiceShareCode: doc.invoiceShareCode,
    owner: doc.owner,
    paid: doc.paid,
    pet: doc.pet,
    service: doc.service,
    totalFen: doc.totalFen,
    updatedAt: doc.updatedAt,
    visitIds,
  };
};

export const buildOfflineInvoiceView = (
  doc: Doc<"sitterOfflineInvoices">,
): SitterOfflineInvoiceView => {
  return {
    clientId: doc.clientId,
    createdAt: doc.createdAt,
    endDate: doc.endDate,
    id: doc._id,
    invoiceShareCode: doc.invoiceShareCode,
    items: doc.items,
    note: doc.note,
    owner: doc.owner,
    paid: doc.paid,
    paidAt: doc.paidAt,
    pet: doc.pet,
    petIds: doc.petIds,
    service: doc.service,
    serviceDate: doc.serviceDate,
    totalFen: doc.totalFen,
    updatedAt: doc.updatedAt,
  };
};

export const loadOwnedClientOrThrow = async (
  ctx: Pick<QueryCtx, "db">,
  rawClientId: string,
  sitterId: Id<"users">,
  options?: { includeDeleted?: boolean },
): Promise<Doc<"sitterClients">> => {
  const clientId = ctx.db.normalizeId("sitterClients", rawClientId.trim());

  if (clientId === null) {
    throw createAppError("NOT_FOUND", "客户不存在");
  }

  const client = await ctx.db.get("sitterClients", clientId);

  if (client === null) {
    throw createAppError("NOT_FOUND", "客户不存在");
  }

  if (client.sitterId !== sitterId) {
    throw createAppError("FORBIDDEN", "无权访问他人客户档案");
  }

  if (options?.includeDeleted !== true && client.deletedAt !== null) {
    throw createAppError("NOT_FOUND", "客户不存在或已删除");
  }

  return client;
};

export const loadOwnedVisitOrThrow = async (
  ctx: Pick<QueryCtx, "db">,
  rawVisitId: string,
  sitterId: Id<"users">,
): Promise<Doc<"sitterVisits">> => {
  const visitId = ctx.db.normalizeId("sitterVisits", rawVisitId.trim());

  if (visitId === null) {
    throw createAppError("NOT_FOUND", "上门记录不存在");
  }

  const visit = await ctx.db.get("sitterVisits", visitId);

  if (visit === null) {
    throw createAppError("NOT_FOUND", "上门记录不存在");
  }

  if (visit.sitterId !== sitterId) {
    throw createAppError("FORBIDDEN", "无权访问他人上门记录");
  }

  if (visit.deletedAt !== null) {
    throw createAppError("NOT_FOUND", "上门记录不存在");
  }

  return visit;
};

export const loadOwnedTripOrThrow = async (
  ctx: Pick<QueryCtx, "db">,
  rawTripId: string,
  sitterId: Id<"users">,
): Promise<Doc<"sitterTrips">> => {
  const tripId = ctx.db.normalizeId("sitterTrips", rawTripId.trim());

  if (tripId === null) {
    throw createAppError("NOT_FOUND", "行程账单不存在");
  }

  const trip = await ctx.db.get("sitterTrips", tripId);

  if (trip === null) {
    throw createAppError("NOT_FOUND", "行程账单不存在");
  }

  if (trip.sitterId !== sitterId) {
    throw createAppError("FORBIDDEN", "无权访问他人行程账单");
  }

  if (trip.deletedAt !== null) {
    throw createAppError("NOT_FOUND", "行程账单不存在");
  }

  return trip;
};

export const loadOwnedOfflineInvoiceOrThrow = async (
  ctx: Pick<QueryCtx, "db">,
  rawInvoiceId: string,
  sitterId: Id<"users">,
  options?: { includeDeleted?: boolean },
): Promise<Doc<"sitterOfflineInvoices">> => {
  const invoiceId = ctx.db.normalizeId(
    "sitterOfflineInvoices",
    rawInvoiceId.trim(),
  );

  if (invoiceId === null) {
    throw createAppError("NOT_FOUND", "线下账单不存在");
  }

  const invoice = await ctx.db.get("sitterOfflineInvoices", invoiceId);

  if (invoice === null) {
    throw createAppError("NOT_FOUND", "线下账单不存在");
  }

  if (invoice.sitterId !== sitterId) {
    throw createAppError("FORBIDDEN", "无权访问他人线下账单");
  }

  if (options?.includeDeleted !== true && invoice.deletedAt !== null) {
    throw createAppError("NOT_FOUND", "线下账单不存在");
  }

  return invoice;
};

export const recalculateTripTx = async (
  ctx: MutationCtx,
  tripId: Id<"sitterTrips">,
  now: number,
  options?: { softDeleteTimestamp?: number },
): Promise<null | SitterTripView> => {
  const trip = await ctx.db.get("sitterTrips", tripId);

  if (trip === null || trip.deletedAt !== null) {
    return null;
  }

  const activeVisits = await ctx.db
    .query("sitterVisits")
    .withIndex("by_trip_id_and_deleted_at", (q) =>
      q.eq("tripId", tripId).eq("deletedAt", null),
    )
    .take(MAX_VISITS_TAKE);

  if (activeVisits.length === 0) {
    const deleteAt = options?.softDeleteTimestamp ?? now;
    await ctx.db.patch("sitterTrips", tripId, {
      deletedAt: deleteAt,
      updatedAt: now,
    });

    return null;
  }

  activeVisits.sort(compareVisitsChronologically);

  const totalFen = activeVisits.reduce((sum, visit) => sum + visit.rateFen, 0);
  const paid = activeVisits.every((visit) => visit.paid);
  const visitIds = activeVisits.map((visit) => visit._id);

  if (trip.totalFen !== totalFen || trip.paid !== paid) {
    await ctx.db.patch("sitterTrips", tripId, {
      paid,
      totalFen,
      updatedAt: now,
    });

    return buildTripView(
      {
        ...trip,
        paid,
        totalFen,
        updatedAt: now,
      },
      visitIds,
    );
  }

  return buildTripView(trip, visitIds);
};
