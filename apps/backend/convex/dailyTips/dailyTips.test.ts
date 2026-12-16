import type { WorkId } from "@convex-dev/workpool";

import { afterEach, describe, expect, test, vi } from "vitest";

import { internal } from "../_generated/api";
import { cancelAllWorkpools } from "../lib/workpool";
import {
  createTestConvex,
  createTestUserSession,
  expectConvexError,
} from "../test.setup";
import {
  buildDailyPetTipUserPrompt,
  generateDailyPetTipWithZhipu,
} from "./actions";
import {
  buildFallbackDailyPetTips,
  clampDailyTipsBatchSize,
  DEFAULT_DAILY_TIPS_BATCH_SIZE,
  deterministicDailyWeather,
  MAX_DAILY_TIPS_BATCH_SIZE,
} from "./model";

const MOCK_WORK_ID = "work_tip_1" as WorkId;

const readRequestBody = (init?: RequestInit): string => {
  if (typeof init?.body !== "string") {
    throw new Error("Expected string request body");
  }

  return init.body;
};

describe("dailyTips/model deterministic weather and fallback tips", () => {
  test("clamps batch sizes and produces deterministic seasonal weather", () => {
    expect(clampDailyTipsBatchSize(undefined)).toBe(
      DEFAULT_DAILY_TIPS_BATCH_SIZE,
    );
    expect(clampDailyTipsBatchSize(0)).toBe(DEFAULT_DAILY_TIPS_BATCH_SIZE);
    expect(clampDailyTipsBatchSize(Number.NaN)).toBe(
      DEFAULT_DAILY_TIPS_BATCH_SIZE,
    );
    expect(clampDailyTipsBatchSize(999)).toBe(MAX_DAILY_TIPS_BATCH_SIZE);
    expect(clampDailyTipsBatchSize(12.9)).toBe(12);

    const winterMs = Date.UTC(2026, 0, 15, 4, 0, 0);
    const summerMs = Date.UTC(2026, 6, 15, 4, 0, 0);
    const springMs = Date.UTC(2026, 3, 15, 4, 0, 0);

    const w1 = deterministicDailyWeather(null, winterMs);
    const w2 = deterministicDailyWeather(
      { latitude: 39.99, longitude: 116.31 },
      winterMs,
    );

    expect(w1).toEqual(deterministicDailyWeather(undefined, winterMs));
    expect(w1).toEqual(
      deterministicDailyWeather({ latitude: 0, longitude: 0 }, winterMs),
    );
    expect(w2.temperatureC).toBeLessThanOrEqual(6);

    const summer = deterministicDailyWeather(
      { latitude: 31.23, longitude: 121.47 },
      summerMs,
    );

    expect(summer.temperatureC).toBeGreaterThanOrEqual(26);

    const spring = deterministicDailyWeather(
      { latitude: 39.9, longitude: 116.4 },
      springMs,
    );

    expect(spring.temperatureC).toBeGreaterThanOrEqual(16);
    expect(spring.temperatureC).toBeLessThanOrEqual(22);
  });

  test("builds cat, dog, and empty-pet fallback tips across all weather regimes", () => {
    const empty = buildFallbackDailyPetTips(null, [], Date.UTC(2026, 0, 15, 4));

    expect(empty.tips).toHaveLength(1);
    expect(empty.first.petName).toBe("毛孩子");
    expect(empty.first.species).toBe("猫");

    const seenCatTitles = new Set<string>();
    const seenDogTitles = new Set<string>();

    for (const month of [0, 3, 6, 9]) {
      for (let day = 1; day <= 12; day += 1) {
        const ms = Date.UTC(2026, month, day, 4, 0, 0);
        const result = buildFallbackDailyPetTips(
          { latitude: 39.9 + day * 0.1, longitude: 116.3 },
          [
            { id: "pet_cat", name: "糯米", species: "英短蓝猫" },
            { id: "pet_dog", name: "豆豆", species: "柯基犬狗" },
          ],
          ms,
        );

        expect(result.tips).toHaveLength(2);
        expect(result.first.petId).toBe("pet_cat");
        seenCatTitles.add(result.tips[0]?.title ?? "");
        seenDogTitles.add(result.tips[1]?.title ?? "");
      }
    }

    expect(seenCatTitles.size).toBeGreaterThanOrEqual(4);
    expect(seenDogTitles.size).toBeGreaterThanOrEqual(4);
  });
});

describe("dailyTips/actions ZhipuAI prompt and generation helpers", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  test("builds prompts, cleans tags, and handles empty model output", async () => {
    const emptyPrompt = buildDailyPetTipUserPrompt({
      age: "",
      breed: "",
      date: "2026-12-10",
      flags: [],
      humidityPct: 40,
      note: "",
      petName: "年糕",
      species: "猫",
      temperatureC: 5,
      weather: "晴朗",
    });

    expect(emptyPrompt).toContain("未填写品种");
    expect(emptyPrompt).toContain("无特殊标签");

    const fullPrompt = buildDailyPetTipUserPrompt({
      age: "2岁",
      breed: "英短",
      date: "2026-12-10",
      flags: ["怕生", "爱吃冻干"],
      humidityPct: 35,
      note: "喜欢温水",
      petName: "年糕",
      species: "猫",
      temperatureC: 4,
      weather: "晴朗微风",
    });

    expect(fullPrompt).toContain("怕生、爱吃冻干");
    expect(fullPrompt).toContain("喜欢温水");

    const zhipuConfig = {
      apiKey: "k",
      endpoint: "https://zhipu.test/chat",
      textModel: "glm-4-flash",
      visionModel: "glm-4v-flash",
    };

    const tipOut = await generateDailyPetTipWithZhipu(
      zhipuConfig,
      {
        age: "2岁",
        breed: "英短",
        date: "2026-12-10",
        flags: [],
        humidityPct: 35,
        note: "",
        petName: "年糕",
        species: "猫",
        temperatureC: 4,
        weather: "晴朗",
      },
      async (_url, init) => {
        const body = JSON.parse(readRequestBody(init)) as { model: string };

        expect(body.model).toBe("glm-4-flash");

        return Response.json({
          choices: [
            {
              message: {
                content:
                  '```json\n{"title":"天气偏干记得补水","tip":"今天偏干，记得多给年糕换温水并轻柔梳毛。","tags":["#补水","#防静电","护理","多余标签",123]}\n```',
              },
            },
          ],
        });
      },
    );

    expect(tipOut).toEqual({
      model: "glm-4-flash",
      tags: ["补水", "防静电", "护理"],
      tip: "今天偏干，记得多给年糕换温水并轻柔梳毛。",
      title: "天气偏干记得补水",
    });

    const defaultTagsTip = await generateDailyPetTipWithZhipu(
      zhipuConfig,
      {
        age: "",
        breed: "",
        date: "2026-12-10",
        flags: [],
        humidityPct: 50,
        note: "",
        petName: "球球",
        species: "狗",
        temperatureC: 18,
        weather: "多云",
      },
      async () =>
        Response.json({
          choices: [
            {
              message: {
                content: '{"title":"舒适天气","tip":"适合出门遛弯。"}',
              },
            },
          ],
        }),
    );

    expect(defaultTagsTip.tags).toEqual(["今日贴士", "安心照护"]);

    await expect(
      generateDailyPetTipWithZhipu(
        zhipuConfig,
        {
          age: "",
          breed: "",
          date: "2026-12-10",
          flags: [],
          humidityPct: 50,
          note: "",
          petName: "球球",
          species: "狗",
          temperatureC: 18,
          weather: "多云",
        },
        async () =>
          Response.json({
            choices: [{ message: { content: '{"title":"","tip":""}' } }],
          }),
      ),
    ).rejects.toThrow(/empty title or tip/);
  });

  test("executes upsertDailyPetTip, enqueueDailyPetTips, transient retry throwing, and onDailyPetTipComplete fallback", async () => {
    const nowMs = Date.UTC(2026, 11, 10, 4, 0, 0);

    vi.setSystemTime(nowMs);
    const t = createTestConvex();
    const activeOwner = await createTestUserSession(t, { now: nowMs });
    const disabledOwner = await createTestUserSession(t, {
      now: nowMs,
      user: { accountStatus: "DISABLED" },
    });
    const warnSpy = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);

    const { petActiveId } = await t.run(async (ctx) => {
      await ctx.db.insert("ownerAddresses", {
        community: "朗润园",
        detail: "1号楼",
        latitude: 40.02,
        locationName: "朗润园",
        longitude: 116.29,
        ownerId: activeOwner.userId,
        updatedAt: nowMs,
      });
      const pActive = await ctx.db.insert("pets", {
        age: "2岁",
        breed: "英短",
        flags: ["怕生"],
        name: "年糕",
        note: "爱吃冻干",
        ownerId: activeOwner.userId,
        species: "猫",
        updatedAt: nowMs,
      });

      await ctx.db.insert("pets", {
        age: "1岁",
        breed: "美短",
        name: "汤圆",
        note: "",
        ownerId: activeOwner.userId,
        species: "猫",
        updatedAt: nowMs,
      });
      await ctx.db.insert("pets", {
        age: "3岁",
        breed: "柴犬",
        name: "豆豆",
        note: "",
        ownerId: disabledOwner.userId,
        species: "狗",
        updatedAt: nowMs,
      });

      return { petActiveId: pActive };
    });

    vi.stubEnv("ZHIPU_API_KEY", "");
    expect(
      await t.mutation(internal.dailyTips.ops.enqueueDailyPetTips, {}),
    ).toEqual({ enqueuedCount: 0, hasMore: false, skippedUnconfigured: true });

    await expectConvexError(
      t.mutation(internal.dailyTips.ops.upsertDailyPetTip, {
        humidityPct: 40,
        model: "glm-4-flash",
        now: nowMs,
        ownerId: activeOwner.userId,
        petId: petActiveId,
        petName: "年糕",
        species: "猫",
        tags: ["补水"],
        temperatureC: 5,
        tip: "多喝水",
        tipDate: "  ",
        title: "今日贴士",
        weather: "晴",
      }),
      { code: "VALIDATION_ERROR", message: "tipDate 不能为空" },
    );

    const fallbackTip = await t.action(
      internal.dailyTips.actions.generateDailyPetTipForPet,
      {
        age: "2岁",
        breed: "英短",
        flags: ["怕生"],
        humidityPct: 32,
        latitude: 40.02,
        longitude: 116.29,
        note: "爱吃冻干",
        now: nowMs,
        ownerId: activeOwner.userId,
        petId: petActiveId,
        petName: "年糕",
        species: "猫",
        temperatureC: 4,
        tipDate: "2026-12-10",
        weather: "晴朗微风",
      },
    );

    expect(fallbackTip.source).toBe("fallback");
    expect(fallbackTip.model).toBe("fallback");

    vi.stubEnv("ZHIPU_API_KEY", "test-zhipu-key");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          choices: [
            {
              message: {
                content:
                  '{"title":"AI专属：给年糕换碗温水","tip":"今日气温偏低偏干，记得帮英短年糕准备温凉新鲜饮水，轻柔梳毛减少静电。","tags":["温水补水","冬日护毛"]}',
              },
            },
          ],
        }),
      ),
    );

    const aiTip = await t.action(
      internal.dailyTips.actions.generateDailyPetTipForPet,
      {
        age: "2岁",
        breed: "英短",
        flags: ["怕生"],
        humidityPct: 32,
        note: "爱吃冻干",
        now: nowMs,
        ownerId: activeOwner.userId,
        petId: petActiveId,
        petName: "年糕",
        species: "猫",
        temperatureC: 4,
        tipDate: "2026-12-10",
        weather: "晴朗微风",
      },
    );

    expect(aiTip).toEqual({
      model: "glm-4-flash",
      source: "ai",
      tipDate: "2026-12-10",
      title: "AI专属：给年糕换碗温水",
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("upstream down", { status: 503 })),
    );
    await expect(
      t.action(internal.dailyTips.actions.generateDailyPetTipForPet, {
        age: "2岁",
        breed: "英短",
        flags: [],
        humidityPct: 32,
        note: "",
        now: nowMs,
        ownerId: activeOwner.userId,
        petId: petActiveId,
        petName: "年糕",
        species: "猫",
        temperatureC: 4,
        tipDate: "2026-12-11",
        weather: "晴朗微风",
      }),
    ).rejects.toThrow(/503/);

    const missingBeforeFallback = await t.run(async (ctx) => {
      return await ctx.db
        .query("petDailyTips")
        .withIndex("by_pet_id_and_tip_date", (q) =>
          q.eq("petId", petActiveId).eq("tipDate", "2026-12-11"),
        )
        .unique();
    });

    expect(missingBeforeFallback).toBeNull();

    const fallbackContext = {
      humidityPct: 32,
      latitude: 40.02,
      longitude: 116.29,
      now: nowMs,
      ownerId: activeOwner.userId,
      petId: petActiveId,
      petName: "年糕",
      species: "猫",
      temperatureC: 4,
      tipDate: "2026-12-11",
      weather: "晴朗微风",
    };

    await t.mutation(internal.dailyTips.ops.onDailyPetTipComplete, {
      context: fallbackContext,
      result: { kind: "success", returnValue: aiTip },
      workId: MOCK_WORK_ID,
    });
    await t.mutation(internal.dailyTips.ops.onDailyPetTipComplete, {
      context: fallbackContext,
      result: { kind: "canceled" },
      workId: MOCK_WORK_ID,
    });

    const stillMissing = await t.run(async (ctx) => {
      return await ctx.db
        .query("petDailyTips")
        .withIndex("by_pet_id_and_tip_date", (q) =>
          q.eq("petId", petActiveId).eq("tipDate", "2026-12-11"),
        )
        .unique();
    });

    expect(stillMissing).toBeNull();

    await t.mutation(internal.dailyTips.ops.onDailyPetTipComplete, {
      context: fallbackContext,
      result: { error: "zhipu status 503", kind: "failed" },
      workId: MOCK_WORK_ID,
    });

    const persistedFallback = await t.run(async (ctx) => {
      return await ctx.db
        .query("petDailyTips")
        .withIndex("by_pet_id_and_tip_date", (q) =>
          q.eq("petId", petActiveId).eq("tipDate", "2026-12-11"),
        )
        .unique();
    });

    expect(persistedFallback).toMatchObject({
      model: "fallback",
      petId: petActiveId,
      tipDate: "2026-12-11",
    });
    expect(warnSpy).toHaveBeenCalled();

    const storedTips = await t.run(async (ctx) => {
      return await ctx.db
        .query("petDailyTips")
        .withIndex("by_owner_id_and_tip_date", (q) =>
          q.eq("ownerId", activeOwner.userId).eq("tipDate", "2026-12-10"),
        )
        .take(5);
    });

    expect(storedTips).toHaveLength(1);
    expect(storedTips[0]?.title).toBe("AI专属：给年糕换碗温水");
    expect(storedTips[0]?.model).toBe("glm-4-flash");

    vi.useFakeTimers();
    vi.setSystemTime(nowMs);

    const tipsBatch1 = await t.mutation(
      internal.dailyTips.ops.enqueueDailyPetTips,
      { batchSize: 1, tipDate: "2026-12-10" },
    );

    expect(tipsBatch1).toEqual({
      enqueuedCount: 0,
      hasMore: true,
      skippedUnconfigured: false,
    });

    const tipsFullSkipCached = await t.mutation(
      internal.dailyTips.ops.enqueueDailyPetTips,
      { tipDate: "2026-12-10" },
    );

    expect(tipsFullSkipCached).toEqual({
      enqueuedCount: 1,
      hasMore: false,
      skippedUnconfigured: false,
    });

    const tipsForced = await t.mutation(
      internal.dailyTips.ops.enqueueDailyPetTips,
      { force: true },
    );

    expect(tipsForced).toEqual({
      enqueuedCount: 2,
      hasMore: false,
      skippedUnconfigured: false,
    });

    await t.run(async (ctx) => {
      await cancelAllWorkpools(ctx);
    });
    vi.clearAllTimers();
  });

  test("retries transient Zhipu failures via aiWorkpool and falls back via onDailyPetTipComplete when exhausted", async () => {
    vi.useFakeTimers();
    const nowMs = Date.UTC(2026, 11, 15, 4, 0, 0);

    vi.setSystemTime(nowMs);
    const t = createTestConvex();
    const activeOwner = await createTestUserSession(t, { now: nowMs });
    const disabledOwner = await createTestUserSession(t, {
      now: nowMs,
      user: { accountStatus: "DISABLED" },
    });

    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const { petExhaustedId, petRetryOkId } = await t.run(async (ctx) => {
      const p1 = await ctx.db.insert("pets", {
        age: "2岁",
        breed: "英短",
        name: "布丁",
        note: "",
        ownerId: activeOwner.userId,
        species: "猫",
        updatedAt: nowMs,
      });
      const p2 = await ctx.db.insert("pets", {
        age: "3岁",
        breed: "柯基",
        name: "可乐",
        note: "",
        ownerId: activeOwner.userId,
        species: "狗",
        updatedAt: nowMs,
      });

      await ctx.db.insert("pets", {
        age: "1岁",
        breed: "泰迪",
        name: "跳过宠物",
        note: "",
        ownerId: disabledOwner.userId,
        species: "狗",
        updatedAt: nowMs,
      });

      return { petExhaustedId: p2, petRetryOkId: p1 };
    });

    const attemptsByPet = new Map<string, number>();

    vi.stubEnv("ZHIPU_API_KEY", "retry-key");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string | URL, init?: RequestInit) => {
        const body = readRequestBody(init);
        const key = body.includes("布丁")
          ? "布丁"
          : body.includes("可乐")
            ? "可乐"
            : "unknown";
        const attempt = (attemptsByPet.get(key) ?? 0) + 1;

        attemptsByPet.set(key, attempt);

        if (key === "布丁" && attempt >= 2) {
          return Response.json({
            choices: [
              {
                message: {
                  content:
                    '{"title":"重试成功：布丁今日饮水","tip":"第二次尝试生成成功，记得给布丁换温水。","tags":["重试成功"]}',
                },
              },
            ],
          });
        }

        return new Response("temporary 503", { status: 503 });
      }),
    );

    const enqueued = await t.mutation(
      internal.dailyTips.ops.enqueueDailyPetTips,
      { batchSize: 10, tipDate: "2026-12-15" },
    );

    expect(enqueued).toEqual({
      enqueuedCount: 2,
      hasMore: false,
      skippedUnconfigured: false,
    });

    await t.finishAllScheduledFunctions(() => {
      vi.advanceTimersToNextTimer();
    });

    expect(attemptsByPet.get("布丁")).toBe(2);
    expect(attemptsByPet.get("可乐")).toBe(3);

    const [puddingTip, colaTip] = await t.run(async (ctx) => {
      return await Promise.all([
        ctx.db
          .query("petDailyTips")
          .withIndex("by_pet_id_and_tip_date", (q) =>
            q.eq("petId", petRetryOkId).eq("tipDate", "2026-12-15"),
          )
          .unique(),
        ctx.db
          .query("petDailyTips")
          .withIndex("by_pet_id_and_tip_date", (q) =>
            q.eq("petId", petExhaustedId).eq("tipDate", "2026-12-15"),
          )
          .unique(),
      ]);
    });

    expect(puddingTip).toMatchObject({
      model: "glm-4-flash",
      title: "重试成功：布丁今日饮水",
    });
    expect(colaTip).toMatchObject({
      model: "fallback",
      petName: "可乐",
    });
  });
});
