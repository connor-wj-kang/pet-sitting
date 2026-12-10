import { describe, expect, test } from "vitest";

import {
  buildFallbackDailyPetTips,
  deterministicDailyWeather,
} from "./dailyTips";

describe("lib/dailyTips", () => {
  test("produces deterministic seasonal weather samples across winter, summer, and mild months", () => {
    const winterMs = Date.UTC(2026, 0, 15, 4, 0, 0);
    const summerMs = Date.UTC(2026, 6, 15, 4, 0, 0);
    const springMs = Date.UTC(2026, 3, 15, 4, 0, 0);

    const w1 = deterministicDailyWeather(null, winterMs);
    const w2 = deterministicDailyWeather(
      { latitude: 39.99, longitude: 116.31 },
      winterMs,
    );
    expect(w1).toEqual(deterministicDailyWeather(undefined, winterMs));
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

  test("builds cat, dog, and empty-pet fallback tips across weather regimes", () => {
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
