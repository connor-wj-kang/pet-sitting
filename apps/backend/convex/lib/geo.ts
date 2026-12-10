export const EARTH_RADIUS_KM = 6371.0088;
export const DEFAULT_DISPATCH_RADIUS_KM = 5;
export const MAX_DISPATCH_RADIUS_KM = 5;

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
