import { describe, expect, test } from "vitest";

import {
  DEFAULT_DISPATCH_RADIUS_KM,
  EARTH_RADIUS_KM,
  haversineDistanceKm,
  haversineDistanceM,
  isValidCoord,
  MAX_DISPATCH_RADIUS_KM,
  roundKm,
} from "./geo";

describe("lib/geo", () => {
  test("validates latitude and longitude coordinates", () => {
    expect(EARTH_RADIUS_KM).toBe(6371.0088);
    expect(DEFAULT_DISPATCH_RADIUS_KM).toBe(5);
    expect(MAX_DISPATCH_RADIUS_KM).toBe(5);

    expect(isValidCoord(39.9929, 116.3059)).toBe(true);
    expect(isValidCoord(0, 116.3)).toBe(true);
    expect(isValidCoord(0, 0)).toBe(false);
    expect(isValidCoord(91, 116)).toBe(false);
    expect(isValidCoord(-91, 116)).toBe(false);
    expect(isValidCoord(39, 181)).toBe(false);
    expect(isValidCoord(39, -181)).toBe(false);
    expect(isValidCoord(Number.NaN, 116)).toBe(false);
    expect(isValidCoord(39, Number.POSITIVE_INFINITY)).toBe(false);
  });

  test("calculates Haversine distances and rounding", () => {
    expect(haversineDistanceKm(39.9929, 116.3059, 39.9929, 116.3059)).toBe(0);

    const km = haversineDistanceKm(39.9929, 116.3059, 40.001, 116.326);
    expect(km).toBeGreaterThan(1.5);
    expect(km).toBeLessThan(2.5);
    expect(haversineDistanceM(39.9929, 116.3059, 40.001, 116.326)).toBe(
      Math.round(km * 1000),
    );
    expect(roundKm(1.94)).toBe(1.9);
    expect(roundKm(1.96)).toBe(2);
  });
});
