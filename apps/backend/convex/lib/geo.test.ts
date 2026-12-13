import { describe, expect, test } from "vitest";

import {
  DEFAULT_DISPATCH_RADIUS_KM,
  DEFAULT_GEOHASH_PRECISION,
  EARTH_RADIUS_KM,
  encodeGeohash,
  getGeohashNeighbors,
  getGeohashSearchPrefixes,
  haversineDistanceKm,
  haversineDistanceM,
  isValidCoord,
  MAX_DISPATCH_RADIUS_KM,
  roundKm,
} from "./geo";

const destinationPoint = (
  lat: number,
  lng: number,
  distanceKm: number,
  bearingDeg: number,
): { lat: number; lng: number } => {
  const angularDistance = distanceKm / EARTH_RADIUS_KM;
  const bearingRad = (bearingDeg * Math.PI) / 180;
  const lat1 = (lat * Math.PI) / 180;
  const lng1 = (lng * Math.PI) / 180;

  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(angularDistance) +
      Math.cos(lat1) * Math.sin(angularDistance) * Math.cos(bearingRad),
  );
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(bearingRad) * Math.sin(angularDistance) * Math.cos(lat1),
      Math.cos(angularDistance) - Math.sin(lat1) * Math.sin(lat2),
    );

  const normalizedLng =
    (((((lng2 * 180) / Math.PI + 180) % 360) + 360) % 360) - 180;

  return {
    lat: (lat2 * 180) / Math.PI,
    lng: normalizedLng,
  };
};

describe("lib/geo", () => {
  test("validates latitude and longitude coordinates", () => {
    expect(EARTH_RADIUS_KM).toBe(6371.0088);
    expect(DEFAULT_DISPATCH_RADIUS_KM).toBe(5);
    expect(MAX_DISPATCH_RADIUS_KM).toBe(20);
    expect(DEFAULT_GEOHASH_PRECISION).toBe(7);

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

  test("encodes standard base32 geohashes accurately and validates inputs", () => {
    expect(encodeGeohash(57.64911, 10.40744, 11)).toBe("u4pruydqqvj");
    expect(encodeGeohash(39.9929, 116.3059)).toHaveLength(
      DEFAULT_GEOHASH_PRECISION,
    );
    expect(encodeGeohash(39.9929, 116.3059, 5)).toBe("wx4ew");
    expect(encodeGeohash(-90, -180, 4)).toBe("0000");
    expect(encodeGeohash(90, 180, 4)).toBe("zzzz");

    expect(() => encodeGeohash(91, 0, 5)).toThrow(RangeError);
    expect(() => encodeGeohash(-91, 0, 5)).toThrow(RangeError);
    expect(() => encodeGeohash(0, 181, 5)).toThrow(RangeError);
    expect(() => encodeGeohash(0, -181, 5)).toThrow(RangeError);
    expect(() => encodeGeohash(Number.NaN, 0, 5)).toThrow(RangeError);
    expect(() => encodeGeohash(0, 0, 0)).toThrow(RangeError);
    expect(() => encodeGeohash(0, 0, 13)).toThrow(RangeError);
    expect(() => encodeGeohash(0, 0, 5.5)).toThrow(RangeError);
  });

  test("computes 8 neighbors normally, wraps across the antimeridian, and clips at poles", () => {
    const beijingNeighbors = getGeohashNeighbors("wx4eq");
    expect(beijingNeighbors).toHaveLength(8);
    expect(beijingNeighbors).not.toContain("wx4eq");
    expect(beijingNeighbors).toEqual([...beijingNeighbors].sort());

    const upperCaseNeighbors = getGeohashNeighbors("  WX4EQ  ");
    expect(upperCaseNeighbors).toEqual(beijingNeighbors);

    const antimeridianHash = encodeGeohash(10, 179.99, 5);
    const antimeridianNeighbors = getGeohashNeighbors(antimeridianHash);
    expect(antimeridianNeighbors).toHaveLength(8);
    const acrossDatelineHash = encodeGeohash(10, -179.99, 5);
    expect(antimeridianNeighbors).toContain(acrossDatelineHash);

    const northPoleNeighbors = getGeohashNeighbors("zzzz");
    expect(northPoleNeighbors).toHaveLength(5);

    const southPoleNeighbors = getGeohashNeighbors("0000");
    expect(southPoleNeighbors).toHaveLength(5);

    expect(() => getGeohashNeighbors("")).toThrow(RangeError);
    expect(() => getGeohashNeighbors("a".repeat(13))).toThrow(RangeError);
    expect(() => getGeohashNeighbors("wx4a!")).toThrow(RangeError);
  });

  test("covers 100% of points within 1km, 5km, 10km, and 30km radii across latitudes and antimeridian", () => {
    const centers: readonly [number, number][] = [
      [39.9929, 116.3059],
      [31.2304, 121.4737],
      [45.8038, 126.5349],
      [0.01, 100.01],
      [10, 179.99],
    ];
    const radii: readonly [number, number][] = [
      [1, 6],
      [5, 5],
      [10, 4],
      [30, 3],
    ];

    for (const [lat, lng] of centers) {
      for (const [radiusKm, expectedPrecision] of radii) {
        const prefixes = getGeohashSearchPrefixes(lat, lng, radiusKm);
        expect(prefixes.length).toBeGreaterThan(0);

        for (const prefix of prefixes) {
          expect(prefix).toHaveLength(expectedPrecision);
        }

        const prefixSet = new Set(prefixes);

        for (let bearing = 0; bearing < 360; bearing += 15) {
          for (const fraction of [0.25, 0.5, 0.9, 1]) {
            const point = destinationPoint(
              lat,
              lng,
              radiusKm * fraction,
              bearing,
            );
            const fullHash = encodeGeohash(point.lat, point.lng, 7);
            const prefix = fullHash.slice(0, expectedPrecision);

            expect(prefixSet.has(prefix)).toBe(true);
          }
        }
      }
    }

    expect(getGeohashSearchPrefixes(39.9929, 116.3059, 0)).toEqual(["wx4ew8"]);

    const nearNorthPole = getGeohashSearchPrefixes(89.8, 0, 50);
    expect(nearNorthPole.length).toBeGreaterThan(0);
    expect(nearNorthPole).toContain(encodeGeohash(89.8, 0, 3));

    const insideSingleCell = getGeohashSearchPrefixes(39.993, 116.306, 0.001);
    expect(insideSingleCell).toEqual([encodeGeohash(39.993, 116.306, 6)]);

    expect(() => getGeohashSearchPrefixes(39.99, 116.31, -1)).toThrow(
      RangeError,
    );
    expect(() =>
      getGeohashSearchPrefixes(39.99, 116.31, Number.POSITIVE_INFINITY),
    ).toThrow(RangeError);
  });
});
