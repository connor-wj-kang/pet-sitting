import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import type { PiiKeySet } from "../../lib/piiCrypto";
import type { ServiceCategory } from "./constants";
import type { TaskView } from "./validators";

import {
  AGREEMENT_ROLE_OWNER,
  validateAgreementAcceptance,
} from "../../legal/model";
import { batchGetById } from "../../lib/db";
import { createAppError } from "../../lib/errors";
import { encodeGeohash, isValidCoord } from "../../lib/geo";
import { requireConfiguredPiiKeySet } from "../../lib/piiCrypto";
import { charLength, normalizeTrimmed } from "../../lib/text";
import {
  formatShanghaiDateOption,
  getShanghaiDateString,
  parseShanghaiDateStartMs,
  parseShanghaiDateTimeMs,
} from "../../lib/time";
import {
  effectiveAcceptedCategories,
  effectiveMaxDogWeight,
  getActiveUserOrThrow,
  loadDecryptedOwnerAddressDetail,
  MAX_WALK_DOG_WEIGHT_KG,
  upsertOwnerAddressRecordTx,
} from "../../users/model";
import { upsertAgreementAcceptanceTx } from "./agreements";
import {
  ALLOWED_BID_DURATIONS,
  BUDGET_MAX_FEN,
  BUDGET_MIN_FEN,
  DAY_MS,
  encryptField,
  FEEDING_SERVICE_TYPES,
  HOUR_MS,
  isServiceCategory,
  isTaskMode,
  MAX_ADDRESS_CHARS,
  MAX_ADVANCE_DAYS,
  MAX_NOTE_CHARS,
  MAX_PETS_PER_TASK,
  MAX_SERVICE_DATE_TEXT_CHARS,
  MAX_VISIT_DAYS,
  MIN_ADVANCE_HOURS,
  MINUTE_MS,
  nonEmptyStrings,
  normalizeServiceCategory,
  PII_SCOPE_TASK_ADDRESS,
  PII_SCOPE_TASK_LOCATION,
  TIME_WINDOW_SET,
  WALKING_SERVICE_TYPES,
} from "./constants";
import { buildTaskView } from "./views";

export type PublishTaskParams = {
  addressDetail?: string;
  agreementAccepted: boolean;
  agreementItems: readonly string[];
  agreementVersion: string;
  bidDurationMinutes?: number;
  budgetFen: number;
  clientIp: string;
  community?: string;
  dogWeightKg?: number;
  latitude: number;
  locationName?: string;
  longitude: number;
  mode: string;
  note?: string;
  now: number;
  ownerId: Id<"users">;
  petId?: string;
  petIds?: readonly string[];
  safetyConfirmed: boolean;
  serviceCategory?: string;
  serviceDate: string;
  serviceDateText?: string;
  services: readonly string[];
  targetSitterId?: string;
  timeWindow: string;
  userAgent: string;
  visitDays?: number;
  walkDurationMinutes?: number;
};

type StoredPetSnapshot = NonNullable<Doc<"tasks">["petSnapshotObj"]>;

const loadValidatedTaskPets = async (
  ctx: MutationCtx,
  ownerId: Id<"users">,
  rawPetId: string | undefined,
  rawPetIdsInput: readonly string[] | undefined,
): Promise<{
  hasDog: boolean;
  petIds: Id<"pets">[];
  petSnapshots: StoredPetSnapshot[];
  primaryPet: StoredPetSnapshot;
}> => {
  const rawPetIds = nonEmptyStrings(rawPetIdsInput);

  if (rawPetIds.length === 0) {
    const trimmedSingle = normalizeTrimmed(rawPetId);

    if (trimmedSingle.length > 0) {
      rawPetIds.push(trimmedSingle);
    }
  }

  const uniqueRawPetIds = [...new Set(rawPetIds)];

  if (uniqueRawPetIds.length === 0) {
    throw createAppError("VALIDATION_ERROR", "请选择有效的宠物");
  }

  if (uniqueRawPetIds.length > MAX_PETS_PER_TASK) {
    throw createAppError(
      "VALIDATION_ERROR",
      "单次任务最多选择 3 只宠物，超出请联系客服",
    );
  }

  const normalizedPetIds: Id<"pets">[] = [];

  for (const idStr of uniqueRawPetIds) {
    const normalized = ctx.db.normalizeId("pets", idStr);

    if (normalized === null) {
      throw createAppError("VALIDATION_ERROR", "请选择有效的宠物");
    }

    normalizedPetIds.push(normalized);
  }

  const petsById = await batchGetById(ctx.db, "pets", normalizedPetIds);
  const petIds: Id<"pets">[] = [];
  const petSnapshots: StoredPetSnapshot[] = [];
  let hasDog = false;

  for (const petId of normalizedPetIds) {
    const petDoc = petsById.get(petId);

    if (petDoc === undefined || petDoc.ownerId !== ownerId) {
      throw createAppError("VALIDATION_ERROR", "请选择有效的宠物");
    }

    if (petDoc.species === "狗") {
      hasDog = true;
    }

    petIds.push(petDoc._id);
    petSnapshots.push({
      age: petDoc.age,
      breed: petDoc.breed,
      flags: [...(petDoc.flags ?? [])],
      id: petDoc._id,
      imageStorageId: petDoc.imageStorageId ?? null,
      imageUrl: petDoc.imageUrl ?? "",
      name: petDoc.name,
      note: petDoc.note,
      species: petDoc.species,
    });
  }

  const primaryPet = petSnapshots[0];

  if (primaryPet === undefined) {
    throw createAppError("VALIDATION_ERROR", "请选择有效的宠物");
  }

  return { hasDog, petIds, petSnapshots, primaryPet };
};

const validateWalkingOptions = (
  category: ServiceCategory,
  hasDog: boolean,
  rawDogWeightKg: number | undefined,
  rawWalkDurationMinutes: number | undefined,
): { dogWeightKg: null | number; walkDurationMin: null | number } => {
  if (category !== "WALKING") {
    return { dogWeightKg: null, walkDurationMin: null };
  }

  if (!hasDog) {
    throw createAppError("VALIDATION_ERROR", "上门遛狗服务需选择狗狗宠物档案");
  }

  if (
    rawDogWeightKg === undefined ||
    !Number.isFinite(rawDogWeightKg) ||
    rawDogWeightKg <= 0
  ) {
    throw createAppError("VALIDATION_ERROR", "请填写有效的狗狗体重（0–15kg）");
  }

  if (rawDogWeightKg > MAX_WALK_DOG_WEIGHT_KG) {
    throw createAppError(
      "VALIDATION_ERROR",
      "首期上门遛狗仅支持 15kg 及以下温顺中小型犬",
    );
  }

  const duration =
    rawWalkDurationMinutes === undefined || rawWalkDurationMinutes === 0
      ? 30
      : rawWalkDurationMinutes;

  if (duration !== 30 && duration !== 45 && duration !== 60) {
    throw createAppError(
      "VALIDATION_ERROR",
      "遛狗时长仅支持 30 / 45 / 60 分钟",
    );
  }

  return { dogWeightKg: rawDogWeightKg, walkDurationMin: duration };
};

const validateDirectTargetSitter = async (
  ctx: MutationCtx,
  ownerId: Id<"users">,
  category: ServiceCategory,
  dogWeightKg: null | number,
  rawTargetSitterId: string | undefined,
): Promise<Id<"users">> => {
  const trimmedTargetSitter = normalizeTrimmed(rawTargetSitterId);

  if (trimmedTargetSitter.length === 0) {
    throw createAppError("VALIDATION_ERROR", "指定直约模式必须选择宠护师");
  }

  if (trimmedTargetSitter === ownerId) {
    throw createAppError("VALIDATION_ERROR", "不能指定自己作为宠护师");
  }

  const normalizedTarget = ctx.db.normalizeId("users", trimmedTargetSitter);

  if (normalizedTarget === null) {
    throw createAppError("VALIDATION_ERROR", "指定的宠护师不存在");
  }

  const sitter = await ctx.db.get("users", normalizedTarget);

  if (sitter === null) {
    throw createAppError("VALIDATION_ERROR", "指定的宠护师不存在");
  }

  if (sitter.accountStatus === "DISABLED") {
    throw createAppError("CONFLICT", "该宠护师账号状态异常");
  }

  if (!sitter.ownerVerified) {
    throw createAppError("CONFLICT", "该宠护师尚未完成实名认证");
  }

  if (!effectiveAcceptedCategories(sitter).includes(category)) {
    throw createAppError("CONFLICT", "该宠护师暂未开启该服务品类");
  }

  if (
    category === "WALKING" &&
    dogWeightKg !== null &&
    dogWeightKg > effectiveMaxDogWeight(sitter)
  ) {
    throw createAppError("CONFLICT", "狗狗体重超出该宠护师可接上限");
  }

  return sitter._id;
};

const resolvePublishAddress = async (
  ctx: MutationCtx,
  params: Pick<
    PublishTaskParams,
    | "addressDetail"
    | "community"
    | "latitude"
    | "locationName"
    | "longitude"
    | "ownerId"
  >,
  piiKeys: null | PiiKeySet,
): Promise<{
  addressDetail: string;
  community: string;
  locationName: string;
}> => {
  const community =
    normalizeTrimmed(params.community) || normalizeTrimmed(params.locationName);

  if (community.length === 0) {
    throw createAppError("VALIDATION_ERROR", "请先选择所在小区或地图位置");
  }

  if (charLength(community) > MAX_ADDRESS_CHARS) {
    throw createAppError("VALIDATION_ERROR", "小区名称不能超过 120 字");
  }

  if (!isValidCoord(params.latitude, params.longitude)) {
    throw createAppError("VALIDATION_ERROR", "请在地图中选择服务地址位置");
  }

  const locationName = normalizeTrimmed(params.locationName) || community;

  if (charLength(locationName) > MAX_ADDRESS_CHARS) {
    throw createAppError("VALIDATION_ERROR", "地址位置名称不能超过 120 字");
  }

  let addressDetail = normalizeTrimmed(params.addressDetail);

  if (addressDetail.length === 0) {
    const savedDetail = await loadDecryptedOwnerAddressDetail(
      ctx,
      params.ownerId,
      piiKeys,
    );

    if (savedDetail !== null) {
      addressDetail = savedDetail.trim();
    }
  }

  if (
    addressDetail.length === 0 ||
    charLength(addressDetail) > MAX_ADDRESS_CHARS
  ) {
    throw createAppError("VALIDATION_ERROR", "请填写有效门牌地址，最多 120 字");
  }

  return { addressDetail, community, locationName };
};

const validatePublishSchedule = (
  params: Pick<
    PublishTaskParams,
    | "bidDurationMinutes"
    | "now"
    | "serviceDate"
    | "serviceDateText"
    | "timeWindow"
    | "visitDays"
  >,
): {
  bidDeadlineAt: number;
  serviceDateText: string;
  startAt: number;
  startDateMs: number;
  visitDays: number;
} => {
  const visitDays =
    params.visitDays === undefined || params.visitDays === 0
      ? 1
      : params.visitDays;

  if (
    !Number.isInteger(visitDays) ||
    visitDays < 1 ||
    visitDays > MAX_VISIT_DAYS
  ) {
    throw createAppError("VALIDATION_ERROR", "连续预约天数需在 1–7 天之间");
  }

  const startDateMs = parseShanghaiDateStartMs(params.serviceDate);

  if (startDateMs === null) {
    throw createAppError("VALIDATION_ERROR", "服务日期格式不正确");
  }

  const startAt = parseShanghaiDateTimeMs(
    params.serviceDate,
    params.timeWindow,
  );

  if (startAt === null) {
    throw createAppError("VALIDATION_ERROR", "服务时段格式不正确");
  }

  if (
    startAt < params.now + MIN_ADVANCE_HOURS * HOUR_MS ||
    startAt > params.now + MAX_ADVANCE_DAYS * DAY_MS
  ) {
    throw createAppError(
      "VALIDATION_ERROR",
      "预约需至少提前 6 小时，且在 14 天内",
    );
  }

  const bidDurationMin =
    params.bidDurationMinutes === undefined || params.bidDurationMinutes === 0
      ? 60
      : params.bidDurationMinutes;

  if (!ALLOWED_BID_DURATIONS.has(bidDurationMin)) {
    throw createAppError("VALIDATION_ERROR", "竞价时长无效");
  }

  const bidDeadlineAt = params.now + bidDurationMin * MINUTE_MS;

  if (bidDeadlineAt >= startAt) {
    throw createAppError(
      "VALIDATION_ERROR",
      "竞价截止时间必须早于服务开始时间",
    );
  }

  const rawServiceDateText = normalizeTrimmed(params.serviceDateText);

  if (charLength(rawServiceDateText) > MAX_SERVICE_DATE_TEXT_CHARS) {
    throw createAppError("VALIDATION_ERROR", "服务日期文案不能超过 40 字");
  }

  const dateOption = formatShanghaiDateOption(startDateMs);
  const serviceDateText =
    rawServiceDateText || `${dateOption.label} ${dateOption.weekday}`;

  return { bidDeadlineAt, serviceDateText, startAt, startDateMs, visitDays };
};

export const publishTaskTx = async (
  ctx: MutationCtx,
  params: PublishTaskParams,
): Promise<TaskView> => {
  const owner = await getActiveUserOrThrow(ctx, params.ownerId);

  if (!owner.ownerVerified) {
    throw createAppError("FORBIDDEN", "请先完成 18+ 实名认证后再发布任务");
  }

  const normalizedCategory = normalizeServiceCategory(params.serviceCategory);

  if (!isServiceCategory(normalizedCategory)) {
    throw createAppError(
      "VALIDATION_ERROR",
      `不支持的服务品类：${params.serviceCategory ?? ""}`,
    );
  }

  const { hasDog, petIds, petSnapshots, primaryPet } =
    await loadValidatedTaskPets(
      ctx,
      params.ownerId,
      params.petId,
      params.petIds,
    );
  const { dogWeightKg, walkDurationMin } = validateWalkingOptions(
    normalizedCategory,
    hasDog,
    params.dogWeightKg,
    params.walkDurationMinutes,
  );

  const services = [...new Set(nonEmptyStrings(params.services))];

  if (services.length === 0) {
    throw createAppError("VALIDATION_ERROR", "请至少选择一项服务");
  }

  const allowedServices: readonly string[] =
    normalizedCategory === "WALKING"
      ? WALKING_SERVICE_TYPES
      : FEEDING_SERVICE_TYPES;

  for (const service of services) {
    if (!allowedServices.includes(service)) {
      throw createAppError(
        "VALIDATION_ERROR",
        `包含不支持的服务项目：${service}`,
      );
    }
  }

  if (!TIME_WINDOW_SET.has(params.timeWindow)) {
    throw createAppError("VALIDATION_ERROR", "请选择有效的服务时段");
  }

  if (!isTaskMode(params.mode)) {
    throw createAppError(
      "VALIDATION_ERROR",
      "请选择竞价、一口价或指定直约模式",
    );
  }

  const schedule = validatePublishSchedule(params);
  const targetSitterId =
    params.mode === "direct"
      ? await validateDirectTargetSitter(
          ctx,
          params.ownerId,
          normalizedCategory,
          dogWeightKg,
          params.targetSitterId,
        )
      : null;

  if (
    !Number.isInteger(params.budgetFen) ||
    params.budgetFen < BUDGET_MIN_FEN ||
    params.budgetFen > BUDGET_MAX_FEN
  ) {
    throw createAppError(
      "VALIDATION_ERROR",
      `预算需在 ¥${String(BUDGET_MIN_FEN / 100)}–¥${String(BUDGET_MAX_FEN / 100)} 之间`,
    );
  }

  if (!params.safetyConfirmed || !params.agreementAccepted) {
    throw createAppError(
      "VALIDATION_ERROR",
      "请确认宠物安全情况并同意服务协议",
    );
  }

  validateAgreementAcceptance(
    AGREEMENT_ROLE_OWNER,
    params.agreementVersion,
    params.agreementItems,
  );

  const piiKeys = await requireConfiguredPiiKeySet();
  const { addressDetail, community, locationName } =
    await resolvePublishAddress(ctx, params, piiKeys);
  const note = normalizeTrimmed(params.note) || "请按清单完成照护并拍照反馈。";

  if (charLength(note) > MAX_NOTE_CHARS) {
    throw createAppError("VALIDATION_ERROR", "备注不能超过 300 字");
  }

  const [encryptedTaskLocation, encryptedTaskAddress] = await Promise.all([
    encryptField(PII_SCOPE_TASK_LOCATION, locationName, piiKeys),
    encryptField(PII_SCOPE_TASK_ADDRESS, addressDetail, piiKeys),
  ]);

  const taskId = await ctx.db.insert("tasks", {
    addressDetail: encryptedTaskAddress,
    addressMasked: `${community} · 门牌成交后可见`,
    bidDeadlineAt: schedule.bidDeadlineAt,
    budgetFen: params.budgetFen,
    checklist: [...services],
    community,
    dogWeightKg,
    geohash4: encodeGeohash(params.latitude, params.longitude, 4),
    geohash5: encodeGeohash(params.latitude, params.longitude, 5),
    latitude: params.latitude,
    locationName: encryptedTaskLocation,
    longitude: params.longitude,
    mode: params.mode,
    note,
    orderId: null,
    ownerId: params.ownerId,
    payDeadlineAt: null,
    petId: primaryPet.id,
    petIds,
    petSnapshot: primaryPet.name,
    petSnapshotObj: primaryPet,
    petsSnapshot: petSnapshots,
    photoStorageIds: [],
    photoUrls: [],
    priceFen: 0,
    rated: false,
    serviceCategory: normalizedCategory,
    serviceDate: params.serviceDate.trim(),
    serviceDateText: schedule.serviceDateText,
    services,
    startAt: schedule.startAt,
    status: "BIDDING",
    targetSitterId,
    timeWindow: params.timeWindow,
    visitDays: schedule.visitDays,
    walkDurationMin,
    winnerBidId: null,
  });

  for (let day = 1; day <= schedule.visitDays; day += 1) {
    await ctx.db.insert("taskVisits", {
      arriveDistanceM: 0,
      arrivePhotoStorageId: null,
      arrivePhotoUrl: "",
      checkInAt: null,
      checkInLat: 0,
      checkInLng: 0,
      checklistDone: [],
      completedAt: null,
      dayIndex: day,
      durationSeconds: 0,
      leaveDistanceM: 0,
      leaveLat: 0,
      leaveLng: 0,
      leavePhotoStorageId: null,
      leavePhotoUrl: "",
      notes: "",
      orderId: null,
      photoStorageIds: [],
      photoUrls: [],
      status: "PENDING",
      taskId,
      timeWindow: params.timeWindow,
      visitDate: getShanghaiDateString(
        schedule.startDateMs + (day - 1) * DAY_MS,
      ),
    });
  }

  await Promise.all([
    upsertOwnerAddressRecordTx(ctx, {
      community,
      detail: addressDetail,
      latitude: params.latitude,
      locationName,
      longitude: params.longitude,
      now: params.now,
      ownerId: params.ownerId,
      piiKeys,
    }),
    upsertAgreementAcceptanceTx(ctx, {
      accepted: params.agreementItems,
      bidId: null,
      clientIp: params.clientIp,
      now: params.now,
      role: AGREEMENT_ROLE_OWNER,
      taskId,
      userAgent: params.userAgent,
      userId: params.ownerId,
      version: params.agreementVersion,
    }),
  ]);

  const createdTask = await ctx.db.get("tasks", taskId);

  if (createdTask === null) {
    throw createAppError("INTERNAL_ERROR", "创建任务失败");
  }

  return await buildTaskView(ctx, createdTask, params.ownerId, {
    detail: true,
    now: params.now,
    ownerView: true,
    piiKeys,
  });
};
