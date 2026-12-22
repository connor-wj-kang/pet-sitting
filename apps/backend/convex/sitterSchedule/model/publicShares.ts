import type { Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type {
  ClientPetInput,
  IntakeInviteCreateResult,
  PublicIntakeInfoView,
  PublicIntakeSubmitResult,
  PublicInvoiceView,
  SitterIntakeStatus,
} from "./validators";

import { createAppError } from "../../lib/errors";
import { parseStorageRef } from "../../lib/media";
import {
  encryptPiiValue,
  requireConfiguredPiiKeySet,
} from "../../lib/piiCrypto";
import { resolveMediaUrl } from "../../uploads/model";
import { getActiveUserOrThrow } from "../../users/model";
import {
  DEFAULT_CAT_RATE_FEN,
  DEFAULT_CAT_SERVICE,
  DEFAULT_DOG_RATE_FEN,
  DEFAULT_DOG_SERVICE,
  INTAKE_INVITE_TTL_MS,
  MAX_ACCESS_CODE_CHARS,
  MAX_ACCESS_HINT_CHARS,
  MAX_COMPOUND_CHARS,
  MAX_OWNER_CHARS,
  MAX_PHONE_CHARS,
  MAX_SERVICES_PER_SITTER,
  MAX_UNIT_CHARS,
  MAX_VET_CHARS,
  MAX_VISITS_TAKE,
  PII_SCOPE_CLIENT_ACCESS_CODE,
  PII_SCOPE_CLIENT_ACCESS_HINT,
  PII_SCOPE_CLIENT_PHONE,
  PII_SCOPE_CLIENT_UNIT,
} from "./constants";
import {
  compareVisitsChronologically,
  generateUniqueIntakeCode,
  normalizeClientPets,
  normalizeCoordinates,
  normalizeDefaultChecklist,
  sanitizePublicNote,
  validateMaxLength,
} from "./helpers";

export const createIntakeInviteTx = async (
  ctx: MutationCtx,
  params: {
    now: number;
    sitterId: Id<"users">;
  },
): Promise<IntakeInviteCreateResult> => {
  const sitter = await getActiveUserOrThrow(ctx, params.sitterId);
  const code = await generateUniqueIntakeCode(ctx);
  const expiresAt = params.now + INTAKE_INVITE_TTL_MS;

  await ctx.db.insert("sitterClientIntakeInvites", {
    clientId: null,
    code,
    createdAt: params.now,
    expiresAt,
    sitterId: params.sitterId,
    status: "OPEN",
    submittedAt: null,
    updatedAt: params.now,
  });

  return {
    code,
    expiresAt,
    sitterName: sitter.name,
  };
};

export const getPublicIntakeQuery = async (
  ctx: QueryCtx,
  params: {
    code: string;
    now: number;
  },
): Promise<PublicIntakeInfoView> => {
  const code = params.code.trim().toLowerCase();

  if (code.length === 0) {
    throw createAppError("NOT_FOUND", "建档邀请链接不存在");
  }

  const invite = await ctx.db
    .query("sitterClientIntakeInvites")
    .withIndex("by_code", (q) => q.eq("code", code))
    .unique();

  if (invite === null) {
    throw createAppError("NOT_FOUND", "建档邀请链接不存在");
  }

  const sitter = await ctx.db.get("users", invite.sitterId);

  if (sitter === null || sitter.accountStatus !== "ACTIVE") {
    throw createAppError("NOT_FOUND", "建档邀请链接不存在");
  }

  const status: SitterIntakeStatus =
    invite.status === "SUBMITTED"
      ? "SUBMITTED"
      : invite.status === "EXPIRED" || params.now >= invite.expiresAt
        ? "EXPIRED"
        : "OPEN";
  const sitterAvatar = await resolveMediaUrl(
    ctx,
    sitter.avatarStorageId,
    sitter.avatarUrl,
  );

  return {
    expiresAt: invite.expiresAt,
    sitterAvatar,
    sitterName: sitter.name,
    status,
  };
};

const resolvePublicIntakePhotoTx = async (
  ctx: MutationCtx,
  rawPhotoPath: null | string | undefined,
  now: number,
): Promise<Id<"_storage"> | null> => {
  const trimmed = (rawPhotoPath ?? "").trim();

  if (trimmed.length === 0) {
    return null;
  }

  const storageRef = parseStorageRef(trimmed);
  const candidate = storageRef ?? trimmed;
  const storageId = ctx.db.system.normalizeId("_storage", candidate);

  if (storageId === null) {
    throw createAppError("VALIDATION_ERROR", "图片标识无效，请先上传图片");
  }

  const upload = await ctx.db
    .query("uploads")
    .withIndex("by_storage_id", (q) => q.eq("storageId", storageId))
    .unique();

  if (upload === null) {
    throw createAppError("FORBIDDEN", "无权使用该图片资源");
  }

  if (upload.linkedAt !== null) {
    throw createAppError("FORBIDDEN", "该图片已被使用，请重新上传");
  }

  if (!upload.mimeType.startsWith("image/")) {
    throw createAppError("VALIDATION_ERROR", "仅支持上传图片作为宠物头像");
  }

  const storageMeta = await ctx.db.system.get("_storage", storageId);

  if (storageMeta === null) {
    throw createAppError("VALIDATION_ERROR", "图片资源不存在或已失效");
  }

  await ctx.db.patch("uploads", upload._id, {
    linkedAt: now,
  });

  return storageId;
};

export const submitPublicIntakeTx = async (
  ctx: MutationCtx,
  params: {
    accessCode?: string;
    accessHint?: string;
    code: string;
    compound?: string;
    defaultChecklist?: readonly string[];
    latitude?: null | number;
    longitude?: null | number;
    now: number;
    owner: string;
    pets: readonly ClientPetInput[];
    phone?: string;
    photoPath?: null | string;
    unit?: string;
    vet?: string;
  },
): Promise<PublicIntakeSubmitResult> => {
  const code = params.code.trim().toLowerCase();

  if (code.length === 0) {
    throw createAppError("NOT_FOUND", "建档邀请链接不存在");
  }

  const invite = await ctx.db
    .query("sitterClientIntakeInvites")
    .withIndex("by_code", (q) => q.eq("code", code))
    .unique();

  if (invite === null) {
    throw createAppError("NOT_FOUND", "建档邀请链接不存在");
  }

  const sitter = await ctx.db.get("users", invite.sitterId);

  if (sitter === null || sitter.accountStatus !== "ACTIVE") {
    throw createAppError("NOT_FOUND", "建档邀请链接不存在");
  }

  if (invite.status === "SUBMITTED") {
    throw createAppError("CONFLICT", "该建档链接已提交，请勿重复填写");
  }

  if (invite.status === "EXPIRED" || params.now >= invite.expiresAt) {
    throw createAppError("CONFLICT", "该建档链接已过期，请联系宠护师重新获取");
  }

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
  const defaultChecklist = normalizeDefaultChecklist(
    params.defaultChecklist,
    primarySpecies,
  );
  const photoStorageId = await resolvePublicIntakePhotoTx(
    ctx,
    params.photoPath,
    params.now,
  );

  const defaultServiceName =
    primarySpecies === "cat" ? DEFAULT_CAT_SERVICE : DEFAULT_DOG_SERVICE;
  const fallbackRateFen =
    primarySpecies === "cat" ? DEFAULT_CAT_RATE_FEN : DEFAULT_DOG_RATE_FEN;
  const sitterServices = await ctx.db
    .query("sitterServiceRates")
    .withIndex("by_sitter_id_and_sort_order", (q) =>
      q.eq("sitterId", invite.sitterId),
    )
    .take(MAX_SERVICES_PER_SITTER);
  const matchedService = sitterServices.find(
    (service) => service.name === defaultServiceName,
  );
  const defaultRateFen = matchedService?.rateFen ?? fallbackRateFen;

  const piiKeys = await requireConfiguredPiiKeySet();
  const [encryptedPhone, encryptedUnit, encryptedHint, encryptedCode] =
    await Promise.all([
      encryptPiiValue(PII_SCOPE_CLIENT_PHONE, phone, piiKeys),
      encryptPiiValue(PII_SCOPE_CLIENT_UNIT, unit, piiKeys),
      encryptPiiValue(PII_SCOPE_CLIENT_ACCESS_HINT, accessHint, piiKeys),
      encryptPiiValue(PII_SCOPE_CLIENT_ACCESS_CODE, accessCode, piiKeys),
    ]);

  const clientId = await ctx.db.insert("sitterClients", {
    accessCode: encryptedCode,
    accessHint: encryptedHint,
    compound,
    createdAt: params.now,
    defaultChecklist,
    defaultRateFen,
    deletedAt: null,
    lastService: defaultServiceName,
    latitude: coords.latitude,
    longitude: coords.longitude,
    owner,
    pets,
    phone: encryptedPhone,
    photoStorageId,
    sitterId: invite.sitterId,
    unit: encryptedUnit,
    updatedAt: params.now,
    vet,
  });

  await ctx.db.patch("sitterClientIntakeInvites", invite._id, {
    clientId,
    status: "SUBMITTED",
    submittedAt: params.now,
    updatedAt: params.now,
  });

  return {
    ok: true,
    status: "SUBMITTED",
  };
};

export const getPublicInvoiceQuery = async (
  ctx: QueryCtx,
  rawCode: string,
): Promise<PublicInvoiceView> => {
  const code = rawCode.trim().toLowerCase();

  if (code.length === 0) {
    throw createAppError("NOT_FOUND", "账单不存在");
  }

  const trip = await ctx.db
    .query("sitterTrips")
    .withIndex("by_invoice_share_code", (q) => q.eq("invoiceShareCode", code))
    .unique();

  if (trip !== null) {
    if (trip.deletedAt !== null) {
      throw createAppError("NOT_FOUND", "账单不存在");
    }

    const sitter = await ctx.db.get("users", trip.sitterId);

    if (sitter === null || sitter.accountStatus !== "ACTIVE") {
      throw createAppError("NOT_FOUND", "账单不存在");
    }

    const activeVisits = await ctx.db
      .query("sitterVisits")
      .withIndex("by_trip_id_and_deleted_at", (q) =>
        q.eq("tripId", trip._id).eq("deletedAt", null),
      )
      .take(MAX_VISITS_TAKE);

    if (activeVisits.length === 0) {
      throw createAppError("NOT_FOUND", "账单不存在");
    }

    activeVisits.sort(compareVisitsChronologically);

    const sitterAvatar = await resolveMediaUrl(
      ctx,
      sitter.avatarStorageId,
      sitter.avatarUrl,
    );

    return {
      items: activeVisits.map((visit) => ({
        date: visit.date,
        durationMinutes: visit.durationMinutes,
        rateFen: visit.rateFen,
        start: visit.start,
        status: visit.status,
      })),
      kind: "trip",
      ownerName: trip.owner,
      paid: trip.paid,
      petNames: trip.pet,
      service: trip.service,
      shareCode: trip.invoiceShareCode,
      sitterAvatar,
      sitterName: sitter.name,
      totalFen: trip.totalFen,
    };
  }

  const visit = await ctx.db
    .query("sitterVisits")
    .withIndex("by_invoice_share_code", (q) => q.eq("invoiceShareCode", code))
    .unique();

  if (visit !== null) {
    if (visit.deletedAt !== null) {
      throw createAppError("NOT_FOUND", "账单不存在");
    }

    const sitter = await ctx.db.get("users", visit.sitterId);

    if (sitter === null || sitter.accountStatus !== "ACTIVE") {
      throw createAppError("NOT_FOUND", "账单不存在");
    }

    const sitterAvatar = await resolveMediaUrl(
      ctx,
      sitter.avatarStorageId,
      sitter.avatarUrl,
    );

    return {
      items: [
        {
          date: visit.date,
          durationMinutes: visit.durationMinutes,
          rateFen: visit.rateFen,
          start: visit.start,
          status: visit.status,
        },
      ],
      kind: "visit",
      ownerName: visit.owner,
      paid: visit.paid,
      petNames: visit.pet,
      service: visit.service,
      shareCode: visit.invoiceShareCode,
      sitterAvatar,
      sitterName: sitter.name,
      totalFen: visit.rateFen,
    };
  }

  const offlineInvoice = await ctx.db
    .query("sitterOfflineInvoices")
    .withIndex("by_invoice_share_code", (q) => q.eq("invoiceShareCode", code))
    .unique();

  if (offlineInvoice === null || offlineInvoice.deletedAt !== null) {
    throw createAppError("NOT_FOUND", "账单不存在");
  }

  const sitter = await ctx.db.get("users", offlineInvoice.sitterId);

  if (sitter === null || sitter.accountStatus !== "ACTIVE") {
    throw createAppError("NOT_FOUND", "账单不存在");
  }

  const sitterAvatar = await resolveMediaUrl(
    ctx,
    sitter.avatarStorageId,
    sitter.avatarUrl,
  );

  return {
    endDate: offlineInvoice.endDate,
    items: [],
    kind: "offline",
    lineItems: offlineInvoice.items.map((item) => ({
      amountFen: item.quantity * item.unitRateFen,
      name: item.name,
      quantity: item.quantity,
      unitRateFen: item.unitRateFen,
    })),
    note: sanitizePublicNote(offlineInvoice.note),
    ownerName: offlineInvoice.owner,
    paid: offlineInvoice.paid,
    petNames: offlineInvoice.pet,
    service: offlineInvoice.service,
    serviceDate: offlineInvoice.serviceDate,
    shareCode: offlineInvoice.invoiceShareCode,
    sitterAvatar,
    sitterName: sitter.name,
    totalFen: offlineInvoice.totalFen,
  };
};
