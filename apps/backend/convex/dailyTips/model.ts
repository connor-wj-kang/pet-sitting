import type { Infer } from "convex/values";

import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

import { batchGetById, clampInt } from "../lib/db";
import { createAppError } from "../lib/errors";
import {
  getShanghaiDateParts,
  getShanghaiDateString,
  parseShanghaiDateStartMs,
} from "../lib/time";
import schema from "../schema";

const petDailyTipDocValidator = schema.doc("petDailyTips");

export const dailyPetTipUpsertArgsValidator = petDailyTipDocValidator
  .omit("_id", "_creationTime", "updatedAt")
  .extend({
    now: v.number(),
  });

export const dailyPetTipFallbackContextValidator = petDailyTipDocValidator
  .pick(
    "humidityPct",
    "ownerId",
    "petId",
    "petName",
    "species",
    "temperatureC",
    "tipDate",
    "weather",
  )
  .extend({
    latitude: v.optional(v.number()),
    longitude: v.optional(v.number()),
    now: v.number(),
  });

export const dailyPetTipJobValidator =
  dailyPetTipFallbackContextValidator.extend({
    age: v.string(),
    breed: v.string(),
    flags: v.array(v.string()),
    force: v.optional(v.boolean()),
    note: v.string(),
  });

export const dailyPetTipViewValidator = petDailyTipDocValidator
  .pick(
    "humidityPct",
    "species",
    "tags",
    "temperatureC",
    "tip",
    "title",
    "weather",
  )
  .extend({
    date: v.string(),
    petId: v.optional(v.string()),
    petName: v.optional(v.string()),
  });

export const petTipGenerationStateValidator = v.object({
  existingAiTip: v.union(
    v.object({
      model: v.string(),
      title: v.string(),
    }),
    v.null(),
  ),
  petExists: v.boolean(),
});

export type DailyPetTipDraft = {
  date: string;
  humidityPct: number;
  petId: string;
  petName: string;
  species: string;
  tags: string[];
  temperatureC: number;
  tip: string;
  title: string;
  weather: string;
};

export type DailyPetTipFallbackContext = Infer<
  typeof dailyPetTipFallbackContextValidator
>;

export type DailyPetTipJobInput = Infer<typeof dailyPetTipJobValidator>;

export type DailyPetTipUpsertArgs = Infer<
  typeof dailyPetTipUpsertArgsValidator
>;

export type DailyPetTipView = Infer<typeof dailyPetTipViewValidator>;

export type DailyTipPetInput = {
  id: string;
  name: string;
  species: string;
};

export type DailyWeatherCoord = {
  latitude: number;
  longitude: number;
};

export type DailyWeatherSample = {
  humidityPct: number;
  temperatureC: number;
  weather: string;
};

export type PetTipGenerationState = Infer<
  typeof petTipGenerationStateValidator
>;

export const DAILY_TIPS_RETENTION_DAYS = 14;
export const DEFAULT_DAILY_TIPS_BATCH_SIZE = 25;
export const MAX_DAILY_TIPS_BATCH_SIZE = 25;
export const DEFAULT_PRUNE_DAILY_TIPS_BATCH_SIZE = 100;
export const MAX_PRUNE_DAILY_TIPS_BATCH_SIZE = 200;

const DAY_MS = 24 * 60 * 60 * 1000;
const FNV_OFFSET_BASIS_32 = 2_166_136_261;
const FNV_PRIME_32 = 16_777_619;
const TEXT_ENCODER = new TextEncoder();

const WINTER_PRESETS: readonly DailyWeatherSample[] = [
  { humidityPct: 32, temperatureC: 4, weather: "晴朗微风" },
  { humidityPct: 38, temperatureC: 2, weather: "多云偏干" },
  { humidityPct: 40, temperatureC: 6, weather: "晴间多云" },
  { humidityPct: 68, temperatureC: 1, weather: "阴有小雨夹雪" },
];

const SUMMER_PRESETS: readonly DailyWeatherSample[] = [
  { humidityPct: 54, temperatureC: 31, weather: "晴热阳光" },
  { humidityPct: 74, temperatureC: 29, weather: "多云闷热" },
  { humidityPct: 78, temperatureC: 26, weather: "阵雨转晴" },
  { humidityPct: 48, temperatureC: 30, weather: "晴间多云" },
];

const MILD_PRESETS: readonly DailyWeatherSample[] = [
  { humidityPct: 44, temperatureC: 19, weather: "晴转多云" },
  { humidityPct: 42, temperatureC: 22, weather: "温暖晴朗" },
  { humidityPct: 73, temperatureC: 16, weather: "微雨清凉" },
  { humidityPct: 52, temperatureC: 20, weather: "多云舒适" },
];

const fnv1a32 = (value: string): number => {
  const bytes = TEXT_ENCODER.encode(value);
  let hash = FNV_OFFSET_BASIS_32;

  for (const byte of bytes) {
    hash ^= byte;
    hash = Math.imul(hash, FNV_PRIME_32) >>> 0;
  }

  return hash >>> 0;
};

export const isAiDailyTip = (
  tip: null | Pick<Doc<"petDailyTips">, "model"> | undefined,
): boolean => {
  if (tip === null || tip === undefined) {
    return false;
  }

  const normalizedModel = tip.model.trim();

  return normalizedModel.length > 0 && normalizedModel !== "fallback";
};

export const resolveTipDateWeatherMs = (
  tipDate: string,
  fallbackNow: number,
): number => {
  return parseShanghaiDateStartMs(tipDate) ?? fallbackNow;
};

export const clampDailyTipsBatchSize = (raw: number | undefined): number => {
  return clampInt(raw, {
    defaultValue: DEFAULT_DAILY_TIPS_BATCH_SIZE,
    max: MAX_DAILY_TIPS_BATCH_SIZE,
    min: 1,
  });
};

export const deterministicDailyWeather = (
  address: DailyWeatherCoord | null | undefined,
  nowMs: number,
): DailyWeatherSample => {
  const dateKey = getShanghaiDateString(nowMs);
  let latBucket = 400;
  let lngBucket = 1163;

  if (
    address !== null &&
    address !== undefined &&
    address.latitude !== 0 &&
    address.longitude !== 0
  ) {
    latBucket = Math.round(address.latitude * 10);
    lngBucket = Math.round(address.longitude * 10);
  }

  const seed = fnv1a32(`${dateKey}:${String(latBucket)}:${String(lngBucket)}`);
  const { month } = getShanghaiDateParts(nowMs);

  let presets = MILD_PRESETS;

  if (month === 12 || month === 1 || month === 2) {
    presets = WINTER_PRESETS;
  } else if (month >= 6 && month <= 8) {
    presets = SUMMER_PRESETS;
  }

  const fallback: DailyWeatherSample = {
    humidityPct: 44,
    temperatureC: 19,
    weather: "晴转多云",
  };

  return presets[seed % presets.length] ?? fallback;
};

const makeCatTip = (
  weather: DailyWeatherSample,
): { tags: string[]; tip: string; title: string } => {
  const summary = `今天${weather.weather} ${String(weather.temperatureC)}°C、湿度 ${String(weather.humidityPct)}%`;

  if (weather.humidityPct <= 42) {
    return {
      tags: ["补水提醒", "防静电梳毛"],
      tip: `${summary} 偏干，猫咪容易口渴和起静电。建议多换一次温凉流动水、适当加一点主食罐头，梳毛时可轻喷去静电水。`,
      title: "今日干燥，记得多帮喵星人补水",
    };
  }

  if (weather.humidityPct >= 68) {
    return {
      tags: ["猫砂防潮", "皮肤护理"],
      tip: `${summary}，猫砂易结块返潮、猫咪容易闷出猫癣。建议及时清理猫砂并保持室内微通风，让小猫睡在干燥软垫上。`,
      title: "空气偏潮，留意猫砂盆与毛发干爽",
    };
  }

  if (weather.temperatureC >= 28) {
    return {
      tags: ["防暑降温", "充足饮水"],
      tip: `${summary}，猫咪汗腺少怕闷热。出门前把室内空调保持在 26°C 左右、拉半边窗帘，并准备两碗新鲜凉白开。`,
      title: "气温偏高，帮猫咪留好凉爽角落",
    };
  }

  if (weather.temperatureC <= 10) {
    return {
      tags: ["暖窝避风", "温水护胃"],
      tip: `${summary}，降温容易引起猫咪肠胃着凉。可以把猫窝挪到能晒太阳且避风的位置，饮水换成接近室温的温水更贴心。`,
      title: "天气偏凉，给猫咪留个暖呼呼的小窝",
    };
  }

  return {
    tags: ["纱窗安全", "轻松互动"],
    tip: `${summary} 非常舒服，记得检查好纱窗锁扣，让毛孩子安心晒太阳，顺手逗猫互动 15 分钟消耗精力。`,
    title: "气候舒爽，很适合开窗晒晒太阳",
  };
};

const makeDogTip = (
  weather: DailyWeatherSample,
): { tags: string[]; tip: string; title: string } => {
  const summary = `今天${weather.weather} ${String(weather.temperatureC)}°C、湿度 ${String(weather.humidityPct)}%`;

  if (weather.humidityPct >= 68) {
    return {
      tags: ["擦干爪缝", "防趾间炎"],
      tip: `${summary}，地面偏潮。遛狗回家后用干毛巾彻底擦干爪缝和肚皮，防止趾间炎，也可以在家多玩 10 分钟嗅闻游戏。`,
      title: "湿润天气遛弯，回家记得擦干小脚垫",
    };
  }

  if (weather.temperatureC >= 28) {
    return {
      tags: ["早晚遛弯", "肉垫防烫"],
      tip: `${summary}，正午柏油路容易烫伤肉垫。建议选早晚凉爽时段牵绳散步，随身带便携水壶帮狗狗少量多次补水。`,
      title: "地面升温快，建议错开正午遛狗",
    };
  }

  if (weather.temperatureC <= 10) {
    return {
      tags: ["出门保暖", "护爪保湿"],
      tip: `${summary} 偏冷，短毛或小型犬出门可穿上轻便小衣服，遛弯时长控制在 20–30 分钟，回家及时清理爪垫防干裂。`,
      title: "气温偏低，中小型犬出门注意保暖",
    };
  }

  if (weather.humidityPct <= 42) {
    return {
      tags: ["随身补水", "护爪润泽"],
      tip: `${summary}，干燥天气狗狗跑动后容易口渴。散步时带上小水杯，回家顺手擦拭鼻头和爪垫保持润泽。`,
      title: "天气清爽偏干，遛弯别忘带饮水",
    };
  }

  return {
    tags: ["舒适遛狗", "牵绳出行"],
    tip: `${summary} 体感很舒适，牵好牵引绳带狗狗去小区步道慢走 30 分钟，顺便补充温水与小零食奖励。`,
    title: "天气刚刚好，最适合出门撒欢散步",
  };
};

export const buildFallbackDailyPetTips = (
  address: DailyWeatherCoord | null | undefined,
  pets: readonly DailyTipPetInput[],
  nowMs: number,
): { first: DailyPetTipDraft; tips: DailyPetTipDraft[] } => {
  const weather = deterministicDailyWeather(address, nowMs);
  const date = getShanghaiDateString(nowMs);

  const makeTip = (pet: DailyTipPetInput): DailyPetTipDraft => {
    const isDog =
      pet.species.includes("狗") || pet.species.toLowerCase().includes("dog");
    const kind = isDog ? "狗" : "猫";
    const detail = isDog ? makeDogTip(weather) : makeCatTip(weather);

    return {
      date,
      humidityPct: weather.humidityPct,
      petId: pet.id,
      petName: pet.name,
      species: kind,
      tags: detail.tags,
      temperatureC: weather.temperatureC,
      tip: detail.tip,
      title: detail.title,
      weather: weather.weather,
    };
  };

  if (pets.length === 0) {
    const fallback = makeTip({ id: "", name: "毛孩子", species: "猫" });

    return { first: fallback, tips: [fallback] };
  }

  const tips = pets.map(makeTip);
  const first = tips[0] ?? makeTip({ id: "", name: "毛孩子", species: "猫" });

  return { first, tips };
};

export const buildFallbackTipUpsertArgs = (
  context: DailyPetTipFallbackContext,
): DailyPetTipUpsertArgs => {
  const coord =
    context.latitude !== undefined && context.longitude !== undefined
      ? { latitude: context.latitude, longitude: context.longitude }
      : null;
  const weatherMs = resolveTipDateWeatherMs(context.tipDate, context.now);
  const fallback = buildFallbackDailyPetTips(
    coord,
    [
      {
        id: context.petId,
        name: context.petName,
        species: context.species,
      },
    ],
    weatherMs,
  ).first;

  return {
    humidityPct: context.humidityPct,
    model: "fallback",
    now: context.now,
    ownerId: context.ownerId,
    petId: context.petId,
    petName: context.petName,
    species: context.species,
    tags: fallback.tags,
    temperatureC: context.temperatureC,
    tip: fallback.tip,
    tipDate: context.tipDate,
    title: fallback.title,
    weather: context.weather,
  };
};

export const getDailyPetTipsForOwner = async (
  ctx: Pick<QueryCtx, "db">,
  params: {
    address: DailyWeatherCoord | null | undefined;
    now: number;
    ownerId: Id<"users">;
    pets: readonly DailyTipPetInput[];
  },
): Promise<DailyPetTipView[]> => {
  const today = getShanghaiDateString(params.now);
  const cachedTipDocs = await ctx.db
    .query("petDailyTips")
    .withIndex("by_owner_id_and_tip_date", (q) =>
      q.eq("ownerId", params.ownerId).eq("tipDate", today),
    )
    .take(100);
  const fallbackTips = buildFallbackDailyPetTips(
    params.address,
    params.pets,
    params.now,
  );
  const cachedByPetId = new Map<string, DailyPetTipView>();

  for (const row of cachedTipDocs) {
    if (!isAiDailyTip(row)) {
      continue;
    }

    cachedByPetId.set(row.petId, {
      date: row.tipDate,
      humidityPct: row.humidityPct,
      petId: row.petId,
      petName: row.petName,
      species: row.species,
      tags: [...row.tags],
      temperatureC: row.temperatureC,
      tip: row.tip,
      title: row.title,
      weather: row.weather,
    });
  }

  return fallbackTips.tips.map((item) => {
    const cached = cachedByPetId.get(item.petId);

    if (cached !== undefined) {
      return cached;
    }

    const mapped: DailyPetTipView = {
      date: item.date,
      humidityPct: item.humidityPct,
      species: item.species,
      tags: [...item.tags],
      temperatureC: item.temperatureC,
      tip: item.tip,
      title: item.title,
      weather: item.weather,
    };

    if (item.petId.trim().length > 0) {
      mapped.petId = item.petId.trim();
    }

    if (item.petName.trim().length > 0) {
      mapped.petName = item.petName.trim();
    }

    return mapped;
  });
};

export const getPetTipGenerationStateQuery = async (
  ctx: Pick<QueryCtx, "db">,
  args: {
    petId: Id<"pets">;
    tipDate: string;
  },
): Promise<PetTipGenerationState> => {
  const pet = await ctx.db.get("pets", args.petId);

  if (pet === null) {
    return {
      existingAiTip: null,
      petExists: false,
    };
  }

  const tipDate = args.tipDate.trim();
  const existing =
    tipDate.length > 0
      ? await ctx.db
          .query("petDailyTips")
          .withIndex("by_pet_id_and_tip_date", (q) =>
            q.eq("petId", args.petId).eq("tipDate", tipDate),
          )
          .unique()
      : null;

  return {
    existingAiTip:
      existing !== null && isAiDailyTip(existing)
        ? {
            model: existing.model,
            title: existing.title,
          }
        : null,
    petExists: true,
  };
};

export const upsertDailyPetTipTx = async (
  ctx: MutationCtx,
  args: DailyPetTipUpsertArgs,
): Promise<{ skipped: boolean; tipId: Id<"petDailyTips"> | null }> => {
  const tipDate = args.tipDate.trim();

  if (tipDate.length === 0) {
    throw createAppError("VALIDATION_ERROR", "tipDate 不能为空");
  }

  const pet = await ctx.db.get("pets", args.petId);

  if (pet === null || pet.ownerId !== args.ownerId) {
    return { skipped: true, tipId: null };
  }

  const existing = await ctx.db
    .query("petDailyTips")
    .withIndex("by_pet_id_and_tip_date", (q) =>
      q.eq("petId", args.petId).eq("tipDate", tipDate),
    )
    .unique();

  const normalizedModel = args.model.trim();

  if (
    existing !== null &&
    isAiDailyTip(existing) &&
    normalizedModel === "fallback"
  ) {
    return { skipped: true, tipId: existing._id };
  }

  const fields = {
    humidityPct: args.humidityPct,
    model: normalizedModel,
    ownerId: args.ownerId,
    petId: args.petId,
    petName: args.petName,
    species: args.species,
    tags: args.tags,
    temperatureC: args.temperatureC,
    tip: args.tip,
    tipDate,
    title: args.title,
    updatedAt: args.now,
    weather: args.weather,
  };

  if (existing !== null) {
    await ctx.db.patch("petDailyTips", existing._id, fields);

    return { skipped: false, tipId: existing._id };
  }

  const tipId = await ctx.db.insert("petDailyTips", fields);

  return { skipped: false, tipId };
};

export const prepareDailyPetTipsBatchTx = async (
  ctx: MutationCtx,
  params: {
    batchSize: number;
    cursor: null | string;
    force: boolean;
    now: number;
    tipDate: string;
  },
): Promise<{
  hasMore: boolean;
  items: DailyPetTipJobInput[];
  nextCursor: string;
}> => {
  const pageResult = await ctx.db.query("pets").paginate({
    cursor: params.cursor,
    numItems: params.batchSize,
  });

  const ownersById = await batchGetById(
    ctx.db,
    "users",
    pageResult.page.map((pet) => pet.ownerId),
  );
  const activePets = pageResult.page.filter(
    (pet) => ownersById.get(pet.ownerId)?.accountStatus === "ACTIVE",
  );

  if (activePets.length === 0) {
    return {
      hasMore: !pageResult.isDone,
      items: [],
      nextCursor: pageResult.continueCursor,
    };
  }

  const uniqueOwnerIds = [...new Set(activePets.map((pet) => pet.ownerId))];
  const [cachedTips, addressEntries] = await Promise.all([
    params.force
      ? Promise.resolve(activePets.map(() => null))
      : Promise.all(
          activePets.map(
            async (pet) =>
              await ctx.db
                .query("petDailyTips")
                .withIndex("by_pet_id_and_tip_date", (q) =>
                  q.eq("petId", pet._id).eq("tipDate", params.tipDate),
                )
                .unique(),
          ),
        ),
    Promise.all(
      uniqueOwnerIds.map(async (ownerId) => {
        const address = await ctx.db
          .query("ownerAddresses")
          .withIndex("by_owner_id", (q) => q.eq("ownerId", ownerId))
          .unique();

        return [ownerId, address] as const;
      }),
    ),
  ]);
  const addressByOwnerId = new Map(addressEntries);
  const weatherMs = resolveTipDateWeatherMs(params.tipDate, params.now);
  const items: DailyPetTipJobInput[] = [];

  for (const [index, pet] of activePets.entries()) {
    if (isAiDailyTip(cachedTips[index])) {
      continue;
    }

    const address = addressByOwnerId.get(pet.ownerId) ?? null;
    const weather = deterministicDailyWeather(address, weatherMs);

    items.push({
      age: pet.age,
      breed: pet.breed,
      flags: pet.flags ?? [],
      force: params.force,
      humidityPct: weather.humidityPct,
      latitude: address?.latitude,
      longitude: address?.longitude,
      note: pet.note,
      now: params.now,
      ownerId: pet.ownerId,
      petId: pet._id,
      petName: pet.name,
      species: pet.species,
      temperatureC: weather.temperatureC,
      tipDate: params.tipDate,
      weather: weather.weather,
    });
  }

  return {
    hasMore: !pageResult.isDone,
    items,
    nextCursor: pageResult.continueCursor,
  };
};

export const pruneExpiredDailyTipsTx = async (
  ctx: MutationCtx,
  args: {
    batchSize?: number;
    now: number;
  },
): Promise<{ batchSize: number; deleted: number; hasMore: boolean }> => {
  const batchSize = clampInt(args.batchSize, {
    defaultValue: DEFAULT_PRUNE_DAILY_TIPS_BATCH_SIZE,
    max: MAX_PRUNE_DAILY_TIPS_BATCH_SIZE,
    min: 1,
  });
  const cutoffDate = getShanghaiDateString(
    args.now - DAILY_TIPS_RETENTION_DAYS * DAY_MS,
  );
  const expired = await ctx.db
    .query("petDailyTips")
    .withIndex("by_tip_date", (q) => q.lt("tipDate", cutoffDate))
    .take(batchSize + 1);
  const hasMore = expired.length > batchSize;
  const batch = hasMore ? expired.slice(0, batchSize) : expired;

  for (const row of batch) {
    await ctx.db.delete("petDailyTips", row._id);
  }

  return {
    batchSize,
    deleted: batch.length,
    hasMore,
  };
};
