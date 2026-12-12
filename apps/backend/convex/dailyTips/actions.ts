import { v } from "convex/values";

import type { ZhipuClientConfig, ZhipuFetchLike } from "../lib/zhipu";

import { internal } from "../_generated/api";
import { internalAction } from "../_generated/server";
import {
  callZhipuChat,
  extractModelJson,
  getZhipuClientConfigFromEnv,
  readZhipuStringField,
} from "../lib/zhipu";
import { buildFallbackDailyPetTips } from "./model";

export type DailyTipPromptInput = {
  age: string;
  breed: string;
  date: string;
  flags: readonly string[];
  humidityPct: number;
  note: string;
  petName: string;
  species: string;
  temperatureC: number;
  weather: string;
};

export type ZhipuDailyTipResult = {
  model: string;
  tags: string[];
  tip: string;
  title: string;
};

export const DAILY_PET_TIP_SYSTEM_PROMPT = `你是「喂宠到家」的宠物日常照护顾问，风格温暖、轻松、懂猫懂狗，像靠谱的养宠邻居。
你的任务是根据「今日天气、气温、湿度」以及「单只毛孩子的档案」，为宠物主人生成 1 条今日专属照护小贴士。

写作原则：
1. 必须紧扣今日的天气、气温与湿度，并针对猫或狗的生理习惯给出今天立刻能做的具体动作（例如：猫重点看饮水、湿度防潮防静电、保暖避风、纱窗安全；狗重点看遛弯时段、肉垫防烫或擦干防趾间炎、饮水与保暖）。
2. 如果档案里提供了品种、年龄（如幼宠/老年）、性格标签（如怕生/护食/需喂药）或备注，请自然融入 1 个贴心细节，不要生硬罗列字段。
3. 严禁涉及医疗诊断、开药或替代兽医建议；严禁使用焦虑恐吓口吻、广告推销或客服套话。
4. 只返回严格合法的 JSON 对象，不要包含任何 Markdown 代码块或额外解释。

返回 JSON 格式：
{
  "title": "10-16个汉字，温和亲切的一句话标题，不带书名号或感叹号堆砌",
  "tip": "48-88个汉字，包含今日温湿度背景与1-2个可执行的具体照护小动作，读起来像朋友叮嘱",
  "tags": ["2-4字关键词1", "2-4字关键词2"]
}`;

const nonEmptyOr = (value: string, fallback: string): string => {
  const trimmed = value.trim();

  return trimmed.length > 0 ? trimmed : fallback;
};

export const buildDailyPetTipUserPrompt = (
  input: DailyTipPromptInput,
): string => {
  const breed = nonEmptyOr(input.breed, "未填写品种");
  const age = nonEmptyOr(input.age, "未填写年龄");
  const flags = input.flags.length > 0 ? input.flags.join("、") : "无特殊标签";
  const note = nonEmptyOr(input.note, "无额外备注");

  return [
    `日期：${input.date}`,
    `今日天气：${input.weather}，气温 ${String(input.temperatureC)}°C，相对湿度 ${String(input.humidityPct)}%`,
    `毛孩子信息：名字「${input.petName}」，物种「${input.species}」，品种「${breed}」，年龄「${age}」，性格标签「${flags}」，主人备注「${note}」`,
    "请按要求输出今日照护小贴士 JSON。",
  ].join("\n");
};

export const generateDailyPetTipWithZhipu = async (
  config: ZhipuClientConfig,
  input: DailyTipPromptInput,
  fetchFn: ZhipuFetchLike = fetch,
): Promise<ZhipuDailyTipResult> => {
  const raw = await callZhipuChat(
    config,
    {
      max_tokens: 320,
      messages: [
        { content: DAILY_PET_TIP_SYSTEM_PROMPT, role: "system" },
        { content: buildDailyPetTipUserPrompt(input), role: "user" },
      ],
      model: config.textModel,
      temperature: 0.65,
    },
    fetchFn,
  );
  const parsed = extractModelJson(raw);
  const title = readZhipuStringField(parsed, ["title"]);
  const tip = readZhipuStringField(parsed, ["tip"]);

  if (title.length === 0 || tip.length === 0) {
    throw new Error("model returned empty title or tip");
  }

  const rawTags = Array.isArray(parsed.tags) ? parsed.tags : [];
  const cleanTags: string[] = [];

  for (const tag of rawTags) {
    if (typeof tag !== "string") {
      continue;
    }

    const cleaned = tag.trim().replace(/^#/, "").trim();

    if (cleaned.length > 0 && cleanTags.length < 3) {
      cleanTags.push(cleaned);
    }
  }

  return {
    model: config.textModel,
    tags: cleanTags.length > 0 ? cleanTags : ["今日贴士", "安心照护"],
    tip,
    title,
  };
};

export const generateDailyPetTipForPet = internalAction({
  args: {
    age: v.string(),
    breed: v.string(),
    flags: v.array(v.string()),
    humidityPct: v.number(),
    latitude: v.optional(v.number()),
    longitude: v.optional(v.number()),
    note: v.string(),
    now: v.number(),
    ownerId: v.id("users"),
    petId: v.id("pets"),
    petName: v.string(),
    species: v.string(),
    temperatureC: v.number(),
    tipDate: v.string(),
    weather: v.string(),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    model: string;
    source: "ai" | "fallback";
    tipDate: string;
    title: string;
  }> => {
    const { now } = args;
    const config = getZhipuClientConfigFromEnv();
    let title = "";
    let tip = "";
    let tags: string[] = [];
    let model = "fallback";
    let source: "ai" | "fallback" = "fallback";

    if (config !== null) {
      try {
        const generated = await generateDailyPetTipWithZhipu(config, {
          age: args.age,
          breed: args.breed,
          date: args.tipDate,
          flags: args.flags,
          humidityPct: args.humidityPct,
          note: args.note,
          petName: args.petName,
          species: args.species,
          temperatureC: args.temperatureC,
          weather: args.weather,
        });

        title = generated.title;
        tip = generated.tip;
        tags = generated.tags;
        model = generated.model;
        source = "ai";
      } catch (error) {
        console.warn("ZhipuAI daily pet tip failed, using fallback:", error);
      }
    }

    if (source === "fallback") {
      const coord =
        args.latitude !== undefined && args.longitude !== undefined
          ? { latitude: args.latitude, longitude: args.longitude }
          : null;
      const fallback = buildFallbackDailyPetTips(
        coord,
        [
          {
            id: args.petId,
            name: args.petName,
            species: args.species,
          },
        ],
        now,
      ).first;

      title = fallback.title;
      tip = fallback.tip;
      tags = fallback.tags;
    }

    await ctx.runMutation(internal.dailyTips.ops.upsertDailyPetTip, {
      humidityPct: args.humidityPct,
      model,
      now,
      ownerId: args.ownerId,
      petId: args.petId,
      petName: args.petName,
      species: args.species,
      tags,
      temperatureC: args.temperatureC,
      tip,
      tipDate: args.tipDate,
      title,
      weather: args.weather,
    });

    return {
      model,
      source,
      tipDate: args.tipDate,
      title,
    };
  },
  returns: v.object({
    model: v.string(),
    source: v.union(v.literal("ai"), v.literal("fallback")),
    tipDate: v.string(),
    title: v.string(),
  }),
});
