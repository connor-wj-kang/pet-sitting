import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

import { createAppError } from "../lib/errors";
import { getShanghaiDateParts, getShanghaiDateString } from "../lib/time";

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

export type DailyPetTipJobInput = {
  age: string;
  breed: string;
  flags: string[];
  humidityPct: number;
  latitude?: number;
  longitude?: number;
  note: string;
  now: number;
  ownerId: Id<"users">;
  petId: Id<"pets">;
  petName: string;
  species: string;
  temperatureC: number;
  tipDate: string;
  weather: string;
};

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

export const DEFAULT_DAILY_TIPS_BATCH_SIZE = 50;
export const MAX_DAILY_TIPS_BATCH_SIZE = 100;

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

export const clampDailyTipsBatchSize = (raw: number | undefined): number => {
  if (raw === undefined || !Number.isFinite(raw) || raw < 1) {
    return DEFAULT_DAILY_TIPS_BATCH_SIZE;
  }

  return Math.min(Math.floor(raw), MAX_DAILY_TIPS_BATCH_SIZE);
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

export const upsertDailyPetTipTx = async (
  ctx: MutationCtx,
  args: {
    humidityPct: number;
    model: string;
    now: number;
    ownerId: Id<"users">;
    petId: Id<"pets">;
    petName: string;
    species: string;
    tags: string[];
    temperatureC: number;
    tip: string;
    tipDate: string;
    title: string;
    weather: string;
  },
): Promise<{ tipId: Id<"petDailyTips"> }> => {
  const tipDate = args.tipDate.trim();

  if (tipDate.length === 0) {
    throw createAppError("VALIDATION_ERROR", "tipDate 不能为空");
  }

  const existing = await ctx.db
    .query("petDailyTips")
    .withIndex("by_pet_id_and_tip_date", (q) =>
      q.eq("petId", args.petId).eq("tipDate", tipDate),
    )
    .unique();

  const fields = {
    humidityPct: args.humidityPct,
    model: args.model.trim(),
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

    return { tipId: existing._id };
  }

  const tipId = await ctx.db.insert("petDailyTips", fields);

  return { tipId };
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

  const ownerCache = new Map<Id<"users">, Doc<"users"> | null>();
  const addressCache = new Map<Id<"users">, Doc<"ownerAddresses"> | null>();
  const items: DailyPetTipJobInput[] = [];

  for (const pet of pageResult.page) {
    let owner = ownerCache.get(pet.ownerId);

    if (owner === undefined) {
      owner = await ctx.db.get("users", pet.ownerId);
      ownerCache.set(pet.ownerId, owner);
    }

    if (!owner || owner.accountStatus !== "ACTIVE") {
      continue;
    }

    if (!params.force) {
      const cached = await ctx.db
        .query("petDailyTips")
        .withIndex("by_pet_id_and_tip_date", (q) =>
          q.eq("petId", pet._id).eq("tipDate", params.tipDate),
        )
        .unique();

      if (cached !== null) {
        continue;
      }
    }

    let address = addressCache.get(pet.ownerId);

    if (address === undefined) {
      address = await ctx.db
        .query("ownerAddresses")
        .withIndex("by_owner_id", (q) => q.eq("ownerId", pet.ownerId))
        .unique();
      addressCache.set(pet.ownerId, address);
    }

    const weather = deterministicDailyWeather(address, params.now);

    items.push({
      age: pet.age,
      breed: pet.breed,
      flags: pet.flags ?? [],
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
