import { env } from "../_generated/server";

export type AmapClientConfig = {
  apiBaseUrl: string;
  key: string;
};

export type AmapFetchLike = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

export type AmapPoiSample = {
  address: string;
  distanceM: number;
  name: string;
};

export type AmapZonePoiSummary = {
  officeCount: number;
  parkCount: number;
  petHospitalCount: number;
  petShopCount: number;
  residentialCount: number;
  sampleCommunities: AmapPoiSample[];
  sampleParks: AmapPoiSample[];
  samplePetHospitals: AmapPoiSample[];
  samplePetShops: AmapPoiSample[];
  subwayStationCount: number;
};

export type FetchZoneAmapOptions = {
  fetchFn?: AmapFetchLike;
  maxPages?: number;
  radiusM?: number;
  requestDelayMs?: number;
  retryDelayMs?: number;
  timeoutMs?: number;
};

type AmapParsedPoi = {
  address: string;
  distanceM: number;
  id: string;
  name: string;
};

type AmapSearchPageResult = {
  pois: AmapParsedPoi[];
  reportedCount: number;
};

type CategoryQuerySpec = {
  dedupeByStationName?: boolean;
  keywords?: string;
  sampleLimit: number;
  types: string;
};

const AMAP_DEFAULT_API_BASE_URL = "https://restapi.amap.com/v5/place/around";
const AMAP_BEIJING_ADCODE = "110000";
const AMAP_PAGE_SIZE = 25;
const AMAP_QPS_INFOCODE = "10021";
const DEFAULT_HTTP_TIMEOUT_MS = 12_000;
const DEFAULT_MAX_PAGES = 3;
const DEFAULT_RADIUS_M = 3000;
const DEFAULT_REQUEST_DELAY_MS = 380;
const DEFAULT_RETRY_DELAY_MS = 1100;

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

const readTrimmedString = (value: unknown): string => {
  if (typeof value === "string") {
    return value.trim();
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }

  return "";
};

const parseNonNegativeInt = (value: unknown): number => {
  const parsed = Number.parseInt(readTrimmedString(value), 10);

  if (!Number.isFinite(parsed) || parsed < 0) {
    return 0;
  }

  return parsed;
};

const sleepMs = async (ms: number): Promise<void> => {
  if (ms <= 0) {
    return;
  }

  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
};

const normalizeStationName = (name: string): string => {
  return name
    .replace(/[（(][^）)]*[）)]/g, "")
    .replace(/地铁站$/u, "")
    .trim();
};

const fetchWithTimeout = async (
  fetchFn: AmapFetchLike,
  url: string,
  timeoutMs: number,
): Promise<Response> => {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    return await fetchFn(url, {
      method: "GET",
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
};

export const isAmapConfigured = (): boolean => {
  return (env.AMAP_WEB_SERVICE_KEY ?? "").trim().length > 0;
};

export const getAmapClientConfigFromEnv = (): AmapClientConfig | null => {
  const key = (env.AMAP_WEB_SERVICE_KEY ?? "").trim();

  if (key.length === 0) {
    return null;
  }

  const apiBaseUrl = (env.AMAP_API_BASE_URL ?? "").trim();

  return {
    apiBaseUrl: apiBaseUrl.length > 0 ? apiBaseUrl : AMAP_DEFAULT_API_BASE_URL,
    key,
  };
};

const buildAroundUrl = (
  config: AmapClientConfig,
  params: {
    keywords?: string;
    lat: number;
    lng: number;
    pageNum: number;
    radiusM: number;
    types: string;
  },
): string => {
  const url = new URL(config.apiBaseUrl);

  url.searchParams.set("key", config.key);
  url.searchParams.set(
    "location",
    `${params.lng.toFixed(6)},${params.lat.toFixed(6)}`,
  );
  url.searchParams.set("radius", String(params.radiusM));
  url.searchParams.set("types", params.types);
  url.searchParams.set("region", AMAP_BEIJING_ADCODE);
  url.searchParams.set("city_limit", "true");
  url.searchParams.set("page_size", String(AMAP_PAGE_SIZE));
  url.searchParams.set("page_num", String(params.pageNum));

  if (params.keywords && params.keywords.trim().length > 0) {
    url.searchParams.set("keywords", params.keywords.trim());
  }

  return url.toString();
};

const parsePoiList = (rawPois: unknown): AmapParsedPoi[] => {
  if (!Array.isArray(rawPois)) {
    return [];
  }

  const parsed: AmapParsedPoi[] = [];

  for (const item of rawPois) {
    if (!isRecord(item)) {
      continue;
    }

    const name = readTrimmedString(item.name);

    if (name.length === 0) {
      continue;
    }

    const id = readTrimmedString(item.id) || `${name}-${String(parsed.length)}`;
    const address =
      readTrimmedString(item.address) || readTrimmedString(item.adname);
    const distanceM = parseNonNegativeInt(item.distance);

    parsed.push({
      address,
      distanceM,
      id,
      name,
    });
  }

  return parsed;
};

const fetchAmapAroundPage = async (
  config: AmapClientConfig,
  params: {
    keywords?: string;
    lat: number;
    lng: number;
    pageNum: number;
    radiusM: number;
    types: string;
  },
  fetchFn: AmapFetchLike,
  timeoutMs: number,
  retryDelayMs: number,
): Promise<AmapSearchPageResult> => {
  const url = buildAroundUrl(config, params);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await fetchWithTimeout(fetchFn, url, timeoutMs);
    const rawText = await response.text();
    let payload: unknown;

    try {
      payload = JSON.parse(rawText);
    } catch {
      throw new Error(
        `AMap HTTP ${String(response.status)} returned invalid JSON`,
      );
    }

    if (!isRecord(payload)) {
      throw new Error(
        `AMap HTTP ${String(response.status)} returned non-object payload`,
      );
    }

    const status = readTrimmedString(payload.status);
    const infocode = readTrimmedString(payload.infocode);
    const info = readTrimmedString(payload.info);

    if (response.ok && status === "1" && infocode === "10000") {
      return {
        pois: parsePoiList(payload.pois),
        reportedCount: parseNonNegativeInt(payload.count),
      };
    }

    if (infocode === AMAP_QPS_INFOCODE && attempt === 0) {
      await sleepMs(retryDelayMs);
      continue;
    }

    throw new Error(
      `AMap API error (${String(response.status)}/${infocode || "unknown"}): ${info || "request failed"}`,
    );
  }

  throw new Error("AMap API error: exhausted retry attempts");
};

const searchCategorySummary = async (
  config: AmapClientConfig,
  coord: { lat: number; lng: number },
  spec: CategoryQuerySpec,
  options: {
    fetchFn: AmapFetchLike;
    maxPages: number;
    radiusM: number;
    requestDelayMs: number;
    retryDelayMs: number;
    timeoutMs: number;
  },
): Promise<{ count: number; samples: AmapPoiSample[] }> => {
  const seenKeys = new Set<string>();
  const collected: AmapParsedPoi[] = [];

  const appendUnique = (pois: readonly AmapParsedPoi[]): void => {
    for (const poi of pois) {
      const key = spec.dedupeByStationName
        ? normalizeStationName(poi.name) || poi.id
        : poi.id;

      if (seenKeys.has(key)) {
        continue;
      }

      seenKeys.add(key);
      collected.push(poi);
    }
  };

  const firstPage = await fetchAmapAroundPage(
    config,
    {
      keywords: spec.keywords,
      lat: coord.lat,
      lng: coord.lng,
      pageNum: 1,
      radiusM: options.radiusM,
      types: spec.types,
    },
    options.fetchFn,
    options.timeoutMs,
    options.retryDelayMs,
  );

  appendUnique(firstPage.pois);

  let finalCount = seenKeys.size;

  // WHY: AMap v5 returns total matched count on some accounts/endpoints and page count (<=25) on others.
  if (
    !spec.dedupeByStationName &&
    firstPage.reportedCount > firstPage.pois.length
  ) {
    finalCount = firstPage.reportedCount;
  } else if (firstPage.pois.length >= AMAP_PAGE_SIZE && options.maxPages > 1) {
    for (let pageNum = 2; pageNum <= options.maxPages; pageNum += 1) {
      await sleepMs(options.requestDelayMs);
      const nextPage = await fetchAmapAroundPage(
        config,
        {
          keywords: spec.keywords,
          lat: coord.lat,
          lng: coord.lng,
          pageNum,
          radiusM: options.radiusM,
          types: spec.types,
        },
        options.fetchFn,
        options.timeoutMs,
        options.retryDelayMs,
      );

      appendUnique(nextPage.pois);

      if (nextPage.pois.length < AMAP_PAGE_SIZE) {
        break;
      }
    }

    finalCount = seenKeys.size;
  }

  const samples = collected
    .slice()
    .sort((left, right) => left.distanceM - right.distanceM)
    .slice(0, spec.sampleLimit)
    .map((poi) => ({
      address: poi.address,
      distanceM: poi.distanceM,
      name: poi.name,
    }));

  return {
    count: finalCount,
    samples,
  };
};

const ZONE_CATEGORY_SPECS: Record<
  "office" | "park" | "petHospital" | "petShop" | "residential" | "subway",
  CategoryQuerySpec
> = {
  office: {
    sampleLimit: 0,
    types: "120201|120203",
  },
  park: {
    sampleLimit: 4,
    types: "110101|110105",
  },
  petHospital: {
    sampleLimit: 6,
    types: "090701|090702",
  },
  petShop: {
    keywords: "宠物",
    sampleLimit: 6,
    types: "061211|060503|070000",
  },
  residential: {
    sampleLimit: 4,
    types: "120302|120300",
  },
  subway: {
    dedupeByStationName: true,
    sampleLimit: 0,
    types: "150500",
  },
};

export const fetchZoneAmapPoiSummary = async (
  config: AmapClientConfig,
  coord: { lat: number; lng: number },
  options?: FetchZoneAmapOptions,
): Promise<AmapZonePoiSummary> => {
  const resolved = {
    fetchFn: options?.fetchFn ?? fetch,
    maxPages: options?.maxPages ?? DEFAULT_MAX_PAGES,
    radiusM: options?.radiusM ?? DEFAULT_RADIUS_M,
    requestDelayMs: options?.requestDelayMs ?? DEFAULT_REQUEST_DELAY_MS,
    retryDelayMs: options?.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS,
    timeoutMs: options?.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS,
  };

  const petHospital = await searchCategorySummary(
    config,
    coord,
    ZONE_CATEGORY_SPECS.petHospital,
    resolved,
  );

  await sleepMs(resolved.requestDelayMs);
  const petShop = await searchCategorySummary(
    config,
    coord,
    ZONE_CATEGORY_SPECS.petShop,
    resolved,
  );

  await sleepMs(resolved.requestDelayMs);
  const park = await searchCategorySummary(
    config,
    coord,
    ZONE_CATEGORY_SPECS.park,
    resolved,
  );

  await sleepMs(resolved.requestDelayMs);
  const residential = await searchCategorySummary(
    config,
    coord,
    ZONE_CATEGORY_SPECS.residential,
    resolved,
  );

  await sleepMs(resolved.requestDelayMs);
  const office = await searchCategorySummary(
    config,
    coord,
    ZONE_CATEGORY_SPECS.office,
    resolved,
  );

  await sleepMs(resolved.requestDelayMs);
  const subway = await searchCategorySummary(
    config,
    coord,
    ZONE_CATEGORY_SPECS.subway,
    resolved,
  );

  return {
    officeCount: office.count,
    parkCount: park.count,
    petHospitalCount: petHospital.count,
    petShopCount: petShop.count,
    residentialCount: residential.count,
    sampleCommunities: residential.samples,
    sampleParks: park.samples,
    samplePetHospitals: petHospital.samples,
    samplePetShops: petShop.samples,
    subwayStationCount: subway.count,
  };
};
