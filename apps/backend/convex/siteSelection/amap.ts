import { z } from "zod";

import { env } from "../_generated/server";

export type AmapFetchLike = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

type AmapClientConfig = {
  apiBaseUrl: string;
  key: string;
};

type AmapParsedPoi = {
  address: string;
  distanceM: number;
  id: string;
  name: string;
};

type AmapPoiSample = {
  address: string;
  distanceM: number;
  name: string;
};

type AmapSearchPageResult = {
  pois: AmapParsedPoi[];
  reportedCount: number;
};

type AmapZonePoiSummary = {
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

type CategoryQuerySpec = {
  dedupeByStationName?: boolean;
  key: ZoneCategoryKey;
  keywords?: string;
  sampleLimit: number;
  types: string;
};

type CategorySummary = {
  count: number;
  samples: AmapPoiSample[];
};

type FetchZoneAmapOptions = {
  fetchFn?: AmapFetchLike;
  maxPages?: number;
  radiusM?: number;
  requestDelayMs?: number;
  retryDelayMs?: number;
  timeoutMs?: number;
};

type ZoneCategoryKey =
  "office" | "park" | "petHospital" | "petShop" | "residential" | "subway";

const AMAP_DEFAULT_API_BASE_URL = "https://restapi.amap.com/v5/place/around";
const AMAP_BEIJING_ADCODE = "110000";
const AMAP_PAGE_SIZE = 25;
const AMAP_QPS_INFOCODE = "10021";
const DEFAULT_HTTP_TIMEOUT_MS = 12_000;
const DEFAULT_MAX_PAGES = 3;
const DEFAULT_RADIUS_M = 3000;
const DEFAULT_REQUEST_DELAY_MS = 380;
const DEFAULT_RETRY_DELAY_MS = 1100;

const trimmedStringSchema = z
  .union([z.string(), z.number().finite()])
  .transform((value) => String(value).trim())
  .catch("");

const nonNegativeIntSchema = trimmedStringSchema.transform((raw) => {
  const parsed = Number.parseInt(raw, 10);

  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
});

const amapPoiItemSchema = z.object({
  address: trimmedStringSchema,
  adname: trimmedStringSchema,
  distance: nonNegativeIntSchema,
  id: trimmedStringSchema,
  name: trimmedStringSchema,
});

const amapAroundResponseSchema = z.object({
  count: nonNegativeIntSchema,
  info: trimmedStringSchema,
  infocode: trimmedStringSchema,
  pois: z.array(z.unknown()).catch([]),
  status: trimmedStringSchema,
});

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

const parsePoiList = (rawPois: readonly unknown[]): AmapParsedPoi[] => {
  const parsed: AmapParsedPoi[] = [];

  for (const item of rawPois) {
    const result = amapPoiItemSchema.safeParse(item);

    if (!result.success || result.data.name.length === 0) {
      continue;
    }

    parsed.push({
      address: result.data.address || result.data.adname,
      distanceM: result.data.distance,
      id: result.data.id || `${result.data.name}-${String(parsed.length)}`,
      name: result.data.name,
    });
  }

  return parsed;
};

const AMAP_KEY_QUERY_PATTERN = /([?&]key=)[^&\s]+/gi;
const AMAP_URL_PATTERN = /https?:\/\/\S+/gi;

export const sanitizeAmapErrorMessage = (
  error: unknown,
  apiKey?: string,
): string => {
  let raw =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "高德接口请求失败";

  raw = raw.trim();

  if (raw.length === 0) {
    return "高德接口请求失败";
  }

  let sanitized = raw.replace(AMAP_KEY_QUERY_PATTERN, "$1[REDACTED]");

  if (apiKey !== undefined) {
    const trimmedKey = apiKey.trim();

    if (trimmedKey.length > 0) {
      sanitized = sanitized
        .split(trimmedKey)
        .join("[REDACTED]")
        .split(encodeURIComponent(trimmedKey))
        .join("[REDACTED]");
    }
  }

  sanitized = sanitized.replace(AMAP_URL_PATTERN, "[AMAP_URL]");

  return sanitized;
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

  for (let attempt = 0; ; attempt += 1) {
    let response: null | Response = null;
    let fetchErrorMessage = "高德接口请求失败";

    try {
      response = await fetchFn(url, {
        method: "GET",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      fetchErrorMessage = sanitizeAmapErrorMessage(error, config.key);
    }

    if (response === null) {
      throw new Error(fetchErrorMessage);
    }

    const rawText = await response.text();
    let payload: unknown;

    try {
      payload = JSON.parse(rawText);
    } catch {
      throw new Error(
        `AMap HTTP ${String(response.status)} returned invalid JSON`,
      );
    }

    const parsed = amapAroundResponseSchema.safeParse(payload);

    if (!parsed.success) {
      throw new Error(
        `AMap HTTP ${String(response.status)} returned non-object payload`,
      );
    }

    const { count, info, infocode, pois, status } = parsed.data;

    if (response.ok && status === "1" && infocode === "10000") {
      return {
        pois: parsePoiList(pois),
        reportedCount: count,
      };
    }

    if (infocode === AMAP_QPS_INFOCODE && attempt === 0) {
      await sleepMs(retryDelayMs);
      continue;
    }

    throw new Error(
      sanitizeAmapErrorMessage(
        `AMap API error (${String(response.status)}/${infocode || "unknown"}): ${info || "request failed"}`,
        config.key,
      ),
    );
  }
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
): Promise<CategorySummary> => {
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

      if (spec.sampleLimit > 0) {
        collected.push(poi);
      }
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

  const samples =
    spec.sampleLimit > 0
      ? collected
          .sort((left, right) => left.distanceM - right.distanceM)
          .slice(0, spec.sampleLimit)
          .map((poi) => ({
            address: poi.address,
            distanceM: poi.distanceM,
            name: poi.name,
          }))
      : [];

  return {
    count: finalCount,
    samples,
  };
};

const ZONE_CATEGORY_SPECS: readonly CategoryQuerySpec[] = [
  {
    key: "petHospital",
    sampleLimit: 6,
    types: "090701|090702",
  },
  {
    key: "petShop",
    keywords: "宠物",
    sampleLimit: 6,
    types: "061211|060503|070000",
  },
  {
    key: "park",
    sampleLimit: 4,
    types: "110101|110105",
  },
  {
    key: "residential",
    sampleLimit: 4,
    types: "120302|120300",
  },
  {
    key: "office",
    sampleLimit: 0,
    types: "120201|120203",
  },
  {
    dedupeByStationName: true,
    key: "subway",
    sampleLimit: 0,
    types: "150500",
  },
];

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
  const emptySummary: CategorySummary = { count: 0, samples: [] };
  const results: Record<ZoneCategoryKey, CategorySummary> = {
    office: emptySummary,
    park: emptySummary,
    petHospital: emptySummary,
    petShop: emptySummary,
    residential: emptySummary,
    subway: emptySummary,
  };

  for (const [index, spec] of ZONE_CATEGORY_SPECS.entries()) {
    if (index > 0) {
      await sleepMs(resolved.requestDelayMs);
    }

    results[spec.key] = await searchCategorySummary(
      config,
      coord,
      spec,
      resolved,
    );
  }

  return {
    officeCount: results.office.count,
    parkCount: results.park.count,
    petHospitalCount: results.petHospital.count,
    petShopCount: results.petShop.count,
    residentialCount: results.residential.count,
    sampleCommunities: results.residential.samples,
    sampleParks: results.park.samples,
    samplePetHospitals: results.petHospital.samples,
    samplePetShops: results.petShop.samples,
    subwayStationCount: results.subway.count,
  };
};
