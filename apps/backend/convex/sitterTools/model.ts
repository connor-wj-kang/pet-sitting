import type { Infer } from "convex/values";

import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { ServiceCategory, SitterPersona } from "../users/model/validators";

import { createAppError } from "../lib/errors";
import { MAX_DISPATCH_RADIUS_KM } from "../lib/geo";
import { charLength, normalizeTrimmed } from "../lib/text";
import { getShanghaiDateString, toIsoString } from "../lib/time";
import { serviceCategoryValidator } from "../lib/validators";
import {
  resolveMediaUrl,
  resolveMediaUrls,
  resolveOwnedStorageId,
  resolveOwnedStorageIds,
} from "../uploads/model";
import {
  computeSitterBadges,
  getUserOrThrow,
  isStudentVerificationActive,
  normalizeOptionalCommunity,
  normalizeOptionalSitterPersona,
} from "../users/model";
import { MAX_WALK_DOG_WEIGHT_KG } from "../users/model/validators";
import { sitterPersonaValidator } from "../users/schema";
import { standaloneReportPetTypeValidator } from "./schema";

export type PublicReportView = Infer<typeof publicReportViewValidator>;
export type PublicSitterCardView = Infer<typeof publicSitterCardViewValidator>;
export type SitterCardView = Infer<typeof sitterCardViewValidator>;
export type StandaloneReportPetType = Infer<
  typeof standaloneReportPetTypeValidator
>;
export type StandaloneReportView = Infer<typeof standaloneReportViewValidator>;

const DEFAULT_EXTRA_PET_PRICE_FEN = 1000;
const DEFAULT_FEED_BASE_PRICE_FEN = 3900;
const DEFAULT_HOLIDAY_PRICE_FEN = 5900;
const DEFAULT_WALK_BASE_PRICE_FEN = 4900;
const DOOR_PASSWORD_PATTERN =
  /(?:门锁|密码锁|开锁|门禁|入户|大门)\s*(?:密码)?\s*[:：是为]?\s*\d{4,12}/;
const MAX_CHECK_ITEM_CHARS = 20;
const MAX_CHECK_ITEMS = 10;
const MAX_COMMUNITY_LABEL_CHARS = 40;
const MAX_DURATION_MINUTES = 240;
const MAX_INTRO_CHARS = 200;
const MAX_INTRO_VIDEO_DURATION_SEC = 30;
const MAX_LOCATION_LABEL_CHARS = 60;
const MAX_OWNER_LABEL_CHARS = 32;
const MAX_PET_NAME_CHARS = 24;
const MAX_PRICE_FEN = 200_000;
const MAX_REPORT_NOTE_CHARS = 300;
const MAX_REPORT_PHOTOS = 4;
const MAX_REPORTS_LIST_LIMIT = 50;
const MAX_SITTER_TAG_CHARS = 16;
const MAX_SITTER_TAGS = 6;
const MAX_VISIT_TIME_LABEL_CHARS = 24;
const MIN_DURATION_MINUTES = 5;
const MIN_PRICE_FEN = 1000;
const PROTECTION_NOTICE =
  "平台下单享微信资金托管、GPS打卡存证与入户意外保障（仅限小程序下单生效）";
const SHARE_CODE_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz";
const SHARE_CODE_LENGTH = 12;
const VISIT_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const PERSONA_LABELS: Record<SitterPersona, string> = {
  HOMEMAKER: "全职宝妈",
  NEIGHBOR: "同小区邻居",
  PRO_SITTER: "资深宠护师",
  STUDENT: "高校宠护师",
};

export const standaloneReportViewValidator = v.object({
  checkItems: v.array(v.string()),
  communityLabel: v.string(),
  createdAt: v.string(),
  durationMinutes: v.number(),
  id: v.id("standaloneVisitReports"),
  locationLabel: v.string(),
  note: v.string(),
  ownerLabel: v.string(),
  petName: v.string(),
  petType: standaloneReportPetTypeValidator,
  photoUrls: v.array(v.string()),
  publicVisible: v.boolean(),
  shareCode: v.string(),
  sitterId: v.id("users"),
  visitDate: v.string(),
  visitTimeLabel: v.string(),
});

export const publicSitterSummaryValidator = v.object({
  avatar: v.string(),
  badges: v.array(v.string()),
  doneCount: v.number(),
  earlyBird: v.boolean(),
  feedBasePriceFen: v.number(),
  id: v.id("users"),
  name: v.string(),
  persona: sitterPersonaValidator,
  personaLabel: v.string(),
  rating: v.number(),
  school: v.string(),
  serviceCommunity: v.string(),
  studentVerified: v.boolean(),
  verified: v.boolean(),
  walkBasePriceFen: v.number(),
});

export const sitterCardViewValidator = v.object({
  acceptedCategories: v.array(serviceCategoryValidator),
  avatar: v.string(),
  badges: v.array(v.string()),
  doneCount: v.number(),
  earlyBird: v.boolean(),
  extraPetPriceFen: v.number(),
  feedBasePriceFen: v.number(),
  holidayPriceFen: v.number(),
  id: v.id("users"),
  intro: v.string(),
  introVideoDurationSec: v.number(),
  introVideoPath: v.string(),
  introVideoUrl: v.string(),
  maxDogWeightKg: v.number(),
  name: v.string(),
  persona: sitterPersonaValidator,
  personaLabel: v.string(),
  rating: v.number(),
  school: v.string(),
  serviceCommunity: v.string(),
  serviceRadiusKm: v.number(),
  sitterTags: v.array(v.string()),
  studentVerified: v.boolean(),
  verified: v.boolean(),
  walkBasePriceFen: v.number(),
});

export const publicSitterCardViewValidator = v.object({
  acceptedCategories: v.array(serviceCategoryValidator),
  avatar: v.string(),
  badges: v.array(v.string()),
  doneCount: v.number(),
  earlyBird: v.boolean(),
  extraPetPriceFen: v.number(),
  feedBasePriceFen: v.number(),
  holidayPriceFen: v.number(),
  id: v.id("users"),
  intro: v.string(),
  introVideoDurationSec: v.number(),
  introVideoUrl: v.string(),
  maxDogWeightKg: v.number(),
  name: v.string(),
  persona: sitterPersonaValidator,
  personaLabel: v.string(),
  protectionNotice: v.string(),
  rating: v.number(),
  recentReports: v.array(standaloneReportViewValidator),
  school: v.string(),
  serviceCommunity: v.string(),
  serviceRadiusKm: v.number(),
  sitterTags: v.array(v.string()),
  studentVerified: v.boolean(),
  verified: v.boolean(),
  walkBasePriceFen: v.number(),
});

export const publicReportViewValidator = v.object({
  protectionNotice: v.string(),
  report: standaloneReportViewValidator,
  sitter: publicSitterSummaryValidator,
});

const generateShareCode = (): string => {
  const bytes = new Uint8Array(SHARE_CODE_LENGTH);
  crypto.getRandomValues(bytes);
  let output = "";

  for (const byte of bytes) {
    output += SHARE_CODE_ALPHABET[byte % SHARE_CODE_ALPHABET.length] ?? "a";
  }

  return output;
};

const resolveEffectivePersona = (
  user: Pick<Doc<"users">, "sitterPersona" | "studentVerified">,
): SitterPersona => {
  if (user.sitterPersona !== undefined) {
    return user.sitterPersona;
  }

  return user.studentVerified ? "STUDENT" : "NEIGHBOR";
};

const normalizeOptionalPriceFen = (
  raw: number | undefined,
  label: string,
  minFen = MIN_PRICE_FEN,
): number | undefined => {
  if (raw === undefined) {
    return undefined;
  }

  if (!Number.isInteger(raw) || raw < minFen || raw > MAX_PRICE_FEN) {
    throw createAppError(
      "VALIDATION_ERROR",
      `${label}需为 ${String(minFen / 100)}–${String(MAX_PRICE_FEN / 100)} 元之间的整数`,
    );
  }

  return raw;
};

const normalizeAcceptedCategories = (
  raw: readonly string[] | undefined,
  fallback: readonly ServiceCategory[],
): ServiceCategory[] => {
  if (raw === undefined) {
    return fallback.length > 0 ? [...fallback] : ["FEEDING", "WALKING"];
  }

  const out: ServiceCategory[] = [];
  const seen = new Set<ServiceCategory>();

  for (const item of raw) {
    const normalized = item.trim().toUpperCase();

    if (normalized === "FEEDING" || normalized === "WALKING") {
      if (!seen.has(normalized)) {
        seen.add(normalized);
        out.push(normalized);
      }
    } else if (normalized.length > 0) {
      throw createAppError("VALIDATION_ERROR", `不支持的服务品类：${item}`);
    }
  }

  if (out.length === 0) {
    throw createAppError("VALIDATION_ERROR", "请至少选择一项服务品类");
  }

  return out;
};

const normalizeStringList = (
  items: readonly string[],
  options: {
    label: string;
    maxChars: number;
    maxCount: number;
  },
): string[] => {
  const out: string[] = [];
  const seen = new Set<string>();

  for (const raw of items) {
    const trimmed = raw.trim();

    if (trimmed.length === 0 || seen.has(trimmed)) {
      continue;
    }

    if (charLength(trimmed) > options.maxChars) {
      throw createAppError(
        "VALIDATION_ERROR",
        `${options.label}每项不能超过 ${String(options.maxChars)} 字`,
      );
    }

    seen.add(trimmed);
    out.push(trimmed);

    if (out.length > options.maxCount) {
      throw createAppError(
        "VALIDATION_ERROR",
        `${options.label}最多选择 ${String(options.maxCount)} 项`,
      );
    }
  }

  return out;
};

const normalizePetType = (raw: string | undefined): StandaloneReportPetType => {
  const normalized = (raw ?? "CAT").trim().toUpperCase();

  if (normalized === "CAT" || normalized === "DOG" || normalized === "OTHER") {
    return normalized;
  }

  throw createAppError("VALIDATION_ERROR", "宠物类型无效");
};

const buildStandaloneReportView = async (
  ctx: MutationCtx | QueryCtx,
  doc: Doc<"standaloneVisitReports">,
): Promise<StandaloneReportView> => {
  const photoUrls = await resolveMediaUrls(ctx, doc.photoStorageIds);

  return {
    checkItems: doc.checkItems,
    communityLabel: doc.communityLabel,
    createdAt: toIsoString(doc.createdAt),
    durationMinutes: doc.durationMinutes,
    id: doc._id,
    locationLabel: doc.locationLabel,
    note: doc.note,
    ownerLabel: doc.ownerLabel,
    petName: doc.petName,
    petType: doc.petType,
    photoUrls,
    publicVisible: doc.publicVisible,
    shareCode: doc.shareCode,
    sitterId: doc.sitterId,
    visitDate: doc.visitDate,
    visitTimeLabel: doc.visitTimeLabel,
  };
};

const buildPublicSitterSummary = async (
  ctx: MutationCtx | QueryCtx,
  user: Doc<"users">,
  now: number,
) => {
  const avatar = await resolveMediaUrl(
    ctx,
    user.avatarStorageId,
    user.avatarUrl,
  );
  const persona = resolveEffectivePersona(user);

  return {
    avatar,
    badges: computeSitterBadges(user, now),
    doneCount: user.doneCount,
    earlyBird: user.earlyBird && user.earlyBirdUsed < user.earlyBirdQuota,
    feedBasePriceFen: user.feedBasePriceFen ?? DEFAULT_FEED_BASE_PRICE_FEN,
    id: user._id,
    name: user.name,
    persona,
    personaLabel: PERSONA_LABELS[persona],
    rating: user.rating,
    school: user.school,
    serviceCommunity: user.serviceCommunity ?? "",
    studentVerified: isStudentVerificationActive(user, now),
    verified: user.ownerVerified,
    walkBasePriceFen: user.walkBasePriceFen ?? DEFAULT_WALK_BASE_PRICE_FEN,
  };
};

export const getSitterCardForUser = async (
  ctx: MutationCtx | QueryCtx,
  userId: Id<"users">,
  now: number,
): Promise<SitterCardView> => {
  const user = await getUserOrThrow(ctx, userId);
  const [avatar, introVideoUrl] = await Promise.all([
    resolveMediaUrl(ctx, user.avatarStorageId, user.avatarUrl),
    resolveMediaUrl(ctx, user.introVideoStorageId ?? null),
  ]);
  const persona = resolveEffectivePersona(user);

  return {
    acceptedCategories:
      user.acceptedCategories.length > 0
        ? user.acceptedCategories
        : ["FEEDING", "WALKING"],
    avatar,
    badges: computeSitterBadges(user, now),
    doneCount: user.doneCount,
    earlyBird: user.earlyBird && user.earlyBirdUsed < user.earlyBirdQuota,
    extraPetPriceFen: user.extraPetPriceFen ?? DEFAULT_EXTRA_PET_PRICE_FEN,
    feedBasePriceFen: user.feedBasePriceFen ?? DEFAULT_FEED_BASE_PRICE_FEN,
    holidayPriceFen: user.holidayPriceFen ?? DEFAULT_HOLIDAY_PRICE_FEN,
    id: user._id,
    intro: user.intro,
    introVideoDurationSec: user.introVideoDurationSec ?? 0,
    introVideoPath:
      user.introVideoStorageId !== undefined &&
      user.introVideoStorageId !== null
        ? `storage:${user.introVideoStorageId}`
        : "",
    introVideoUrl,
    maxDogWeightKg:
      user.maxDogWeightKg > 0 ? user.maxDogWeightKg : MAX_WALK_DOG_WEIGHT_KG,
    name: user.name,
    persona,
    personaLabel: PERSONA_LABELS[persona],
    rating: user.rating,
    school: user.school,
    serviceCommunity: user.serviceCommunity ?? "",
    serviceRadiusKm: user.serviceRadiusKm,
    sitterTags: user.sitterTags ?? [],
    studentVerified: isStudentVerificationActive(user, now),
    verified: user.ownerVerified,
    walkBasePriceFen: user.walkBasePriceFen ?? DEFAULT_WALK_BASE_PRICE_FEN,
  };
};

export const updateSitterCardTx = async (
  ctx: MutationCtx,
  params: {
    acceptedCategories?: string[];
    extraPetPriceFen?: number;
    feedBasePriceFen?: number;
    holidayPriceFen?: number;
    intro?: string;
    introVideo?: string;
    introVideoDurationSec?: number;
    maxDogWeightKg?: number;
    now: number;
    serviceCommunity?: string;
    serviceRadiusKm?: number;
    sitterPersona?: string;
    sitterTags?: string[];
    userId: Id<"users">;
    walkBasePriceFen?: number;
  },
): Promise<SitterCardView> => {
  const user = await getUserOrThrow(ctx, params.userId);
  const intro = (params.intro ?? user.intro).trim();

  if (charLength(intro) > MAX_INTRO_CHARS) {
    throw createAppError("VALIDATION_ERROR", "个人简介不能超过 200 字");
  }

  const acceptedCategories = normalizeAcceptedCategories(
    params.acceptedCategories,
    user.acceptedCategories,
  );
  const rawWeight = params.maxDogWeightKg ?? user.maxDogWeightKg;
  const maxDogWeightKg = rawWeight <= 0 ? MAX_WALK_DOG_WEIGHT_KG : rawWeight;

  if (maxDogWeightKg > MAX_WALK_DOG_WEIGHT_KG) {
    throw createAppError(
      "VALIDATION_ERROR",
      "首期上门遛狗仅支持 15kg 以下中小型犬",
    );
  }

  let serviceRadiusKm = user.serviceRadiusKm;

  if (params.serviceRadiusKm !== undefined) {
    if (
      !Number.isFinite(params.serviceRadiusKm) ||
      params.serviceRadiusKm < 1 ||
      params.serviceRadiusKm > MAX_DISPATCH_RADIUS_KM
    ) {
      throw createAppError("VALIDATION_ERROR", "接单范围必须在 1–20 公里之间");
    }

    serviceRadiusKm = Math.round(params.serviceRadiusKm);
  }

  const serviceCommunity = normalizeOptionalCommunity(params.serviceCommunity);
  const sitterPersona = normalizeOptionalSitterPersona(params.sitterPersona);
  const feedBasePriceFen = normalizeOptionalPriceFen(
    params.feedBasePriceFen,
    "上门喂养基础价",
  );
  const walkBasePriceFen = normalizeOptionalPriceFen(
    params.walkBasePriceFen,
    "上门遛狗基础价",
  );
  const extraPetPriceFen = normalizeOptionalPriceFen(
    params.extraPetPriceFen,
    "多宠加价",
    0,
  );
  const holidayPriceFen = normalizeOptionalPriceFen(
    params.holidayPriceFen,
    "节假日价格",
  );
  const sitterTags =
    params.sitterTags !== undefined
      ? normalizeStringList(params.sitterTags, {
          label: "特色标签",
          maxChars: MAX_SITTER_TAG_CHARS,
          maxCount: MAX_SITTER_TAGS,
        })
      : undefined;

  let introVideoStorageId = user.introVideoStorageId ?? null;
  let introVideoDurationSec = user.introVideoDurationSec ?? 0;

  if (params.introVideo !== undefined) {
    const trimmedVideo = params.introVideo.trim();

    if (trimmedVideo.length === 0) {
      introVideoStorageId = null;
      introVideoDurationSec = 0;
    } else {
      const resolved = await resolveOwnedStorageId(ctx, trimmedVideo, user._id);
      introVideoStorageId = resolved.storageId;
      const rawDuration = params.introVideoDurationSec ?? 15;

      if (
        !Number.isFinite(rawDuration) ||
        rawDuration < 1 ||
        rawDuration > MAX_INTRO_VIDEO_DURATION_SEC
      ) {
        throw createAppError(
          "VALIDATION_ERROR",
          "真人介绍视频时长须在 30 秒以内",
        );
      }

      introVideoDurationSec = Math.round(rawDuration);
    }
  }

  const patch = {
    acceptedCategories,
    ...(extraPetPriceFen !== undefined ? { extraPetPriceFen } : {}),
    ...(feedBasePriceFen !== undefined ? { feedBasePriceFen } : {}),
    ...(holidayPriceFen !== undefined ? { holidayPriceFen } : {}),
    intro,
    introVideoDurationSec,
    introVideoStorageId,
    isSitter: true,
    maxDogWeightKg,
    ...(serviceCommunity !== undefined ? { serviceCommunity } : {}),
    serviceRadiusKm,
    ...(sitterPersona !== undefined ? { sitterPersona } : {}),
    sitterRegisteredAt: user.sitterRegisteredAt ?? params.now,
    ...(sitterTags !== undefined ? { sitterTags } : {}),
    updatedAt: params.now,
    ...(walkBasePriceFen !== undefined ? { walkBasePriceFen } : {}),
  };

  await ctx.db.patch("users", user._id, patch);

  return await getSitterCardForUser(ctx, user._id, params.now);
};

export const getPublicSitterCard = async (
  ctx: QueryCtx,
  rawSitterId: string,
  now: number,
): Promise<PublicSitterCardView> => {
  const sitterId = ctx.db.normalizeId("users", rawSitterId.trim());

  if (sitterId === null) {
    throw createAppError("NOT_FOUND", "宠护师名片不存在");
  }

  const user = await ctx.db.get("users", sitterId);

  if (user === null || user.accountStatus !== "ACTIVE") {
    throw createAppError("NOT_FOUND", "宠护师名片不存在");
  }

  const [card, rawReports] = await Promise.all([
    getSitterCardForUser(ctx, user._id, now),
    ctx.db
      .query("standaloneVisitReports")
      .withIndex("by_sitter_id", (q) => q.eq("sitterId", user._id))
      .order("desc")
      .take(10),
  ]);

  const visibleReports = rawReports
    .filter((report) => report.publicVisible)
    .slice(0, 3);
  const recentReports = await Promise.all(
    visibleReports.map(
      async (report) => await buildStandaloneReportView(ctx, report),
    ),
  );

  return {
    acceptedCategories: card.acceptedCategories,
    avatar: card.avatar,
    badges: card.badges,
    doneCount: card.doneCount,
    earlyBird: card.earlyBird,
    extraPetPriceFen: card.extraPetPriceFen,
    feedBasePriceFen: card.feedBasePriceFen,
    holidayPriceFen: card.holidayPriceFen,
    id: card.id,
    intro: card.intro,
    introVideoDurationSec: card.introVideoDurationSec,
    introVideoUrl: card.introVideoUrl,
    maxDogWeightKg: card.maxDogWeightKg,
    name: card.name,
    persona: card.persona,
    personaLabel: card.personaLabel,
    protectionNotice: PROTECTION_NOTICE,
    rating: card.rating,
    recentReports,
    school: card.school,
    serviceCommunity: card.serviceCommunity,
    serviceRadiusKm: card.serviceRadiusKm,
    sitterTags: card.sitterTags,
    studentVerified: card.studentVerified,
    verified: card.verified,
    walkBasePriceFen: card.walkBasePriceFen,
  };
};

export const listStandaloneReportsForSitter = async (
  ctx: QueryCtx,
  sitterId: Id<"users">,
  limit: number,
): Promise<StandaloneReportView[]> => {
  await getUserOrThrow(ctx, sitterId);
  const safeLimit =
    limit <= 0 || limit > MAX_REPORTS_LIST_LIMIT ? 20 : Math.trunc(limit);
  const docs = await ctx.db
    .query("standaloneVisitReports")
    .withIndex("by_sitter_id", (q) => q.eq("sitterId", sitterId))
    .order("desc")
    .take(safeLimit);

  return await Promise.all(
    docs.map(async (doc) => await buildStandaloneReportView(ctx, doc)),
  );
};

export const createStandaloneReportTx = async (
  ctx: MutationCtx,
  params: {
    checkItems: readonly string[];
    communityLabel?: string;
    durationMinutes?: number;
    locationLabel?: string;
    note?: string;
    now: number;
    ownerLabel?: string;
    petName: string;
    petType?: string;
    photos?: readonly string[];
    publicVisible?: boolean;
    sitterId: Id<"users">;
    visitDate?: string;
    visitTimeLabel?: string;
  },
): Promise<StandaloneReportView> => {
  const sitter = await getUserOrThrow(ctx, params.sitterId);
  const petName = normalizeTrimmed(params.petName);

  if (petName.length === 0 || charLength(petName) > MAX_PET_NAME_CHARS) {
    throw createAppError("VALIDATION_ERROR", "请填写 1–24 字的毛孩子名字");
  }

  const petType = normalizePetType(params.petType);
  const ownerLabel = normalizeTrimmed(params.ownerLabel);

  if (charLength(ownerLabel) > MAX_OWNER_LABEL_CHARS) {
    throw createAppError("VALIDATION_ERROR", "宠主备注不能超过 32 字");
  }

  const communityLabel =
    normalizeTrimmed(params.communityLabel) || sitter.serviceCommunity || "";

  if (charLength(communityLabel) > MAX_COMMUNITY_LABEL_CHARS) {
    throw createAppError("VALIDATION_ERROR", "所在小区或片区不能超过 40 字");
  }

  const locationLabel = normalizeTrimmed(params.locationLabel);

  if (charLength(locationLabel) > MAX_LOCATION_LABEL_CHARS) {
    throw createAppError("VALIDATION_ERROR", "定位水印不能超过 60 字");
  }

  const note = normalizeTrimmed(params.note);

  if (charLength(note) > MAX_REPORT_NOTE_CHARS) {
    throw createAppError("VALIDATION_ERROR", "照护记录不能超过 300 字");
  }

  if (
    DOOR_PASSWORD_PATTERN.test(note) ||
    DOOR_PASSWORD_PATTERN.test(ownerLabel)
  ) {
    throw createAppError(
      "VALIDATION_ERROR",
      "出于入户安全规范，请勿在报告中记录门锁密码，仅记录交接与照护状态",
    );
  }

  const checkItems = normalizeStringList(params.checkItems, {
    label: "照护打卡项",
    maxChars: MAX_CHECK_ITEM_CHARS,
    maxCount: MAX_CHECK_ITEMS,
  });

  if (checkItems.length === 0) {
    throw createAppError(
      "VALIDATION_ERROR",
      "请至少勾选一项已完成的上门照护项",
    );
  }

  const rawDuration = params.durationMinutes ?? 30;

  if (
    !Number.isFinite(rawDuration) ||
    rawDuration < MIN_DURATION_MINUTES ||
    rawDuration > MAX_DURATION_MINUTES
  ) {
    throw createAppError("VALIDATION_ERROR", "服务时长需在 5–240 分钟之间");
  }

  const rawVisitDate = normalizeTrimmed(params.visitDate);
  const visitDate =
    rawVisitDate.length > 0 ? rawVisitDate : getShanghaiDateString(params.now);

  if (!VISIT_DATE_PATTERN.test(visitDate)) {
    throw createAppError(
      "VALIDATION_ERROR",
      "服务日期格式无效，需为 YYYY-MM-DD",
    );
  }

  const visitTimeLabel = normalizeTrimmed(params.visitTimeLabel);

  if (charLength(visitTimeLabel) > MAX_VISIT_TIME_LABEL_CHARS) {
    throw createAppError("VALIDATION_ERROR", "服务时段不能超过 24 字");
  }

  const rawPhotos = params.photos ?? [];

  if (rawPhotos.length > MAX_REPORT_PHOTOS) {
    throw createAppError("VALIDATION_ERROR", "单份上门报告最多上传 4 张照片");
  }

  const resolvedPhotos = await resolveOwnedStorageIds(
    ctx,
    rawPhotos,
    params.sitterId,
  );
  let shareCode = generateShareCode();
  const collision = await ctx.db
    .query("standaloneVisitReports")
    .withIndex("by_share_code", (q) => q.eq("shareCode", shareCode))
    .unique();

  if (collision !== null) {
    shareCode = generateShareCode();
  }

  const docData = {
    checkItems,
    communityLabel,
    createdAt: params.now,
    durationMinutes: Math.round(rawDuration),
    locationLabel,
    note,
    ownerLabel,
    petName,
    petType,
    photoStorageIds: resolvedPhotos.imageStorageIds,
    publicVisible: params.publicVisible ?? true,
    shareCode,
    sitterId: params.sitterId,
    updatedAt: params.now,
    visitDate,
    visitTimeLabel,
  };
  const reportId = await ctx.db.insert("standaloneVisitReports", docData);
  const inserted = await ctx.db.get("standaloneVisitReports", reportId);

  if (inserted === null) {
    throw createAppError("INTERNAL_ERROR", "创建上门报告失败");
  }

  return await buildStandaloneReportView(ctx, inserted);
};

export const deleteStandaloneReportTx = async (
  ctx: MutationCtx,
  params: {
    rawReportId: string;
    sitterId: Id<"users">;
  },
): Promise<{ deleted: boolean }> => {
  const reportId = ctx.db.normalizeId(
    "standaloneVisitReports",
    params.rawReportId.trim(),
  );

  if (reportId === null) {
    throw createAppError("NOT_FOUND", "上门报告不存在");
  }

  const report = await ctx.db.get("standaloneVisitReports", reportId);

  if (report === null) {
    throw createAppError("NOT_FOUND", "上门报告不存在");
  }

  if (report.sitterId !== params.sitterId) {
    throw createAppError("FORBIDDEN", "无权删除他人的上门报告");
  }

  await ctx.db.delete("standaloneVisitReports", reportId);

  return { deleted: true };
};

export const getPublicStandaloneReport = async (
  ctx: QueryCtx,
  rawShareCode: string,
  now: number,
): Promise<PublicReportView> => {
  const shareCode = rawShareCode.trim().toLowerCase();

  if (shareCode.length === 0) {
    throw createAppError("NOT_FOUND", "上门报告不存在");
  }

  const report = await ctx.db
    .query("standaloneVisitReports")
    .withIndex("by_share_code", (q) => q.eq("shareCode", shareCode))
    .unique();

  if (report === null || !report.publicVisible) {
    throw createAppError("NOT_FOUND", "上门报告不存在或已设为私密");
  }

  const sitter = await ctx.db.get("users", report.sitterId);

  if (sitter === null || sitter.accountStatus !== "ACTIVE") {
    throw createAppError("NOT_FOUND", "上门报告不存在");
  }

  const [reportView, sitterSummary] = await Promise.all([
    buildStandaloneReportView(ctx, report),
    buildPublicSitterSummary(ctx, sitter, now),
  ]);

  return {
    protectionNotice: PROTECTION_NOTICE,
    report: reportView,
    sitter: sitterSummary,
  };
};
