export const EARTH_RADIUS_KM = 6371.0088;
export const DEFAULT_DISPATCH_RADIUS_KM = 5;
export const MAX_DISPATCH_RADIUS_KM = 20;
export const DEFAULT_GEOHASH_PRECISION = 7;

type GeohashBounds = {
  latCenter: number;
  latMax: number;
  latMin: number;
  lngCenter: number;
  lngMax: number;
  lngMin: number;
};

const GEOHASH_BASE32 = "0123456789bcdefghjkmnpqrstuvwxyz";
const GEOHASH_BASE32_MAP = new Map<string, number>(
  [...GEOHASH_BASE32].map((char, index) => [char, index]),
);
const MAX_GEOHASH_PRECISION = 12;
const MIN_GEOHASH_PRECISION = 1;

const wrapLongitude = (lng: number): number => {
  return ((((lng + 180) % 360) + 360) % 360) - 180;
};

const selectGeohashSearchPrecision = (radiusKm: number): number => {
  if (radiusKm <= 1) {
    return 6;
  }

  if (radiusKm <= 5) {
    return 5;
  }

  if (radiusKm <= 20) {
    return 4;
  }

  return 3;
};

const decodeGeohashBounds = (geohash: string): GeohashBounds => {
  const normalized = geohash.trim().toLowerCase();

  if (
    normalized.length < MIN_GEOHASH_PRECISION ||
    normalized.length > MAX_GEOHASH_PRECISION
  ) {
    throw new RangeError("Invalid geohash length");
  }

  let latMin = -90;
  let latMax = 90;
  let lngMin = -180;
  let lngMax = 180;
  let isLngBit = true;

  for (const char of normalized) {
    const charValue = GEOHASH_BASE32_MAP.get(char);

    if (charValue === undefined) {
      throw new RangeError(`Invalid geohash character: ${char}`);
    }

    for (let mask = 16; mask > 0; mask >>= 1) {
      const bit = (charValue & mask) !== 0;

      if (isLngBit) {
        const mid = (lngMin + lngMax) / 2;

        if (bit) {
          lngMin = mid;
        } else {
          lngMax = mid;
        }
      } else {
        const mid = (latMin + latMax) / 2;

        if (bit) {
          latMin = mid;
        } else {
          latMax = mid;
        }
      }

      isLngBit = !isLngBit;
    }
  }

  return {
    latCenter: (latMin + latMax) / 2,
    latMax,
    latMin,
    lngCenter: (lngMin + lngMax) / 2,
    lngMax,
    lngMin,
  };
};

export const isValidCoord = (lat: number, lng: number): boolean => {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return false;
  }

  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return false;
  }

  return !(lat === 0 && lng === 0);
};

export const haversineDistanceKm = (
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number => {
  const radLat1 = (lat1 * Math.PI) / 180;
  const radLat2 = (lat2 * Math.PI) / 180;
  const deltaLat = ((lat2 - lat1) * Math.PI) / 180;
  const deltaLng = ((lng2 - lng1) * Math.PI) / 180;

  const sinLat = Math.sin(deltaLat / 2);
  const sinLng = Math.sin(deltaLng / 2);
  const rawA =
    sinLat * sinLat + Math.cos(radLat1) * Math.cos(radLat2) * sinLng * sinLng;
  const a = Math.min(1, Math.max(0, rawA));

  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

export const haversineDistanceM = (
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number => {
  return Math.round(haversineDistanceKm(lat1, lng1, lat2, lng2) * 1000);
};

export const roundKm = (km: number): number => {
  return Math.round(km * 10) / 10;
};

export const encodeGeohash = (
  lat: number,
  lng: number,
  precision: number = DEFAULT_GEOHASH_PRECISION,
): string => {
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    throw new RangeError("Invalid coordinates for geohash encoding");
  }

  if (
    !Number.isInteger(precision) ||
    precision < MIN_GEOHASH_PRECISION ||
    precision > MAX_GEOHASH_PRECISION
  ) {
    throw new RangeError(
      "Geohash precision must be an integer between 1 and 12",
    );
  }

  let latMin = -90;
  let latMax = 90;
  let lngMin = -180;
  let lngMax = 180;
  let isLngBit = true;
  let bit = 0;
  let charValue = 0;
  let hash = "";

  while (hash.length < precision) {
    if (isLngBit) {
      const mid = (lngMin + lngMax) / 2;

      if (lng >= mid) {
        charValue = (charValue << 1) | 1;
        lngMin = mid;
      } else {
        charValue = charValue << 1;
        lngMax = mid;
      }
    } else {
      const mid = (latMin + latMax) / 2;

      if (lat >= mid) {
        charValue = (charValue << 1) | 1;
        latMin = mid;
      } else {
        charValue = charValue << 1;
        latMax = mid;
      }
    }

    isLngBit = !isLngBit;
    bit += 1;

    if (bit === 5) {
      hash += GEOHASH_BASE32.charAt(charValue);
      bit = 0;
      charValue = 0;
    }
  }

  return hash;
};

export const getGeohashNeighbors = (geohash: string): string[] => {
  const normalized = geohash.trim().toLowerCase();
  const bounds = decodeGeohashBounds(normalized);
  const precision = normalized.length;
  const latStep = bounds.latMax - bounds.latMin;
  const lngStep = bounds.lngMax - bounds.lngMin;
  const neighbors = new Set<string>();

  for (let dLat = -1; dLat <= 1; dLat += 1) {
    const neighborLat = bounds.latCenter + dLat * latStep;

    if (neighborLat < -90 || neighborLat > 90) {
      continue;
    }

    for (let dLng = -1; dLng <= 1; dLng += 1) {
      if (dLat === 0 && dLng === 0) {
        continue;
      }

      const neighborLng = wrapLongitude(bounds.lngCenter + dLng * lngStep);

      neighbors.add(encodeGeohash(neighborLat, neighborLng, precision));
    }
  }

  return [...neighbors].sort();
};

export const getGeohashSearchPrefixes = (
  lat: number,
  lng: number,
  radiusKm: number,
): string[] => {
  if (!Number.isFinite(radiusKm) || radiusKm < 0) {
    throw new RangeError("Search radius must be a finite non-negative number");
  }

  const precision = selectGeohashSearchPrecision(radiusKm);
  const centerHash = encodeGeohash(lat, lng, precision);

  if (radiusKm === 0) {
    return [centerHash];
  }

  const bounds = decodeGeohashBounds(centerHash);
  const latStep = bounds.latMax - bounds.latMin;
  const lngStep = bounds.lngMax - bounds.lngMin;
  const latDeltaDeg = (radiusKm / EARTH_RADIUS_KM) * (180 / Math.PI) + 1e-9;
  const minLat = Math.max(-90, lat - latDeltaDeg);
  const maxLat = Math.min(90, lat + latDeltaDeg);
  const maxAbsLatRad =
    (Math.max(Math.abs(minLat), Math.abs(maxLat)) * Math.PI) / 180;
  const cosLat = Math.cos(maxAbsLatRad);
  const lngDeltaDeg = cosLat < 1e-6 ? 180 : Math.min(180, latDeltaDeg / cosLat);

  const maxStepsSouth = Math.floor((bounds.latCenter + 90) / latStep);
  const maxStepsNorth = Math.floor((90 - bounds.latCenter) / latStep);
  const maxStepsLng = Math.ceil(180 / lngStep);

  const stepsSouth = Math.min(
    maxStepsSouth,
    minLat < bounds.latMin ? Math.ceil((bounds.latMin - minLat) / latStep) : 0,
  );
  const stepsNorth = Math.min(
    maxStepsNorth,
    maxLat > bounds.latMax ? Math.ceil((maxLat - bounds.latMax) / latStep) : 0,
  );
  const stepsWest = Math.min(
    maxStepsLng,
    lng - lngDeltaDeg < bounds.lngMin
      ? Math.ceil((bounds.lngMin - (lng - lngDeltaDeg)) / lngStep)
      : 0,
  );
  const stepsEast = Math.min(
    maxStepsLng,
    lng + lngDeltaDeg > bounds.lngMax
      ? Math.ceil((lng + lngDeltaDeg - bounds.lngMax) / lngStep)
      : 0,
  );

  const prefixes = new Set<string>([centerHash]);

  for (let dLat = -stepsSouth; dLat <= stepsNorth; dLat += 1) {
    const cellLat = bounds.latCenter + dLat * latStep;

    for (let dLng = -stepsWest; dLng <= stepsEast; dLng += 1) {
      const cellLng = wrapLongitude(bounds.lngCenter + dLng * lngStep);

      prefixes.add(encodeGeohash(cellLat, cellLng, precision));
    }
  }

  return [...prefixes].sort();
};
