import { z } from "zod";

import { createAppError } from "../../lib/errors";
import { isValidCoord } from "../../lib/geo";
import { normalizeTrimmed } from "../../lib/text";

export type AmapPlaceCandidate = {
  acceptsLargeDog: boolean;
  adcode: string;
  address: string;
  amapPoiId: string;
  amapTypeCode: string;
  businessArea: string;
  category: "GROOMING" | "PARK" | "VET";
  catFriendly: boolean;
  city: string;
  costText: string;
  district: string;
  hasSelfWash: boolean;
  latitude: null | number;
  longitude: null | number;
  name: string;
  openTime: string;
  phone: string;
  rating: null | number;
  source: "AMAP";
};

export type BeijingDistrictInfo = {
  adcode: string;
  name: string;
};

export const BEIJING_CITY_NAME = "北京市";

export const BEIJING_DISTRICTS: readonly BeijingDistrictInfo[] = [
  { adcode: "110108", name: "海淀区" },
  { adcode: "110105", name: "朝阳区" },
  { adcode: "110114", name: "昌平区" },
  { adcode: "110102", name: "西城区" },
  { adcode: "110101", name: "东城区" },
  { adcode: "110106", name: "丰台区" },
  { adcode: "110107", name: "石景山区" },
  { adcode: "110112", name: "通州区" },
  { adcode: "110113", name: "顺义区" },
  { adcode: "110115", name: "大兴区" },
  { adcode: "110111", name: "房山区" },
  { adcode: "110109", name: "门头沟区" },
  { adcode: "110117", name: "平谷区" },
  { adcode: "110116", name: "怀柔区" },
  { adcode: "110118", name: "密云区" },
  { adcode: "110119", name: "延庆区" },
];

const AMAP_PLACE_TEXT_URL = "https://restapi.amap.com/v5/place/text";
const AMAP_GEOCODE_URL = "https://restapi.amap.com/v3/geocode/geo";
const AMAP_TIMEOUT_MS = 10_000;
const AMAP_PAGE_SIZE = 25;
const MAX_AMAP_PAGES = 8;
const AMAP_MIN_INTERVAL_MS = 450;
const AMAP_QPS_RETRY_BASE_MS = 900;
const AMAP_MAX_QPS_RETRIES = 3;

const defaultSleep = async (ms: number): Promise<void> => {
  if (ms <= 0) {
    return;
  }

  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
};

const isAmapQpsLimit = (info: string, infocode: string): boolean => {
  return (
    infocode === "10021" ||
    info.toUpperCase().includes("CUQPS_HAS_EXCEEDED_THE_LIMIT")
  );
};

const amapStringOrEmptyArray = z
  .union([z.string(), z.array(z.string()), z.null(), z.undefined()])
  .optional()
  .transform((value) => {
    if (typeof value === "string") {
      return value.trim();
    }

    if (Array.isArray(value)) {
      return value
        .map((item) => item.trim())
        .filter((item) => item.length > 0)
        .join(" / ");
    }

    return "";
  });

const amapBusinessSchema = z
  .object({
    business_area: amapStringOrEmptyArray,
    cost: amapStringOrEmptyArray,
    opentime_today: amapStringOrEmptyArray,
    rating: amapStringOrEmptyArray,
    tel: amapStringOrEmptyArray,
  })
  .partial();

const amapPoiSchema = z.object({
  adcode: amapStringOrEmptyArray,
  address: amapStringOrEmptyArray,
  adname: amapStringOrEmptyArray,
  business: amapBusinessSchema.optional(),
  cityname: amapStringOrEmptyArray,
  id: z.string().min(1),
  location: amapStringOrEmptyArray,
  name: z.string().min(1),
  typecode: amapStringOrEmptyArray,
});

const amapPlaceResponseSchema = z.object({
  count: amapStringOrEmptyArray,
  info: amapStringOrEmptyArray,
  infocode: amapStringOrEmptyArray,
  pois: z.array(amapPoiSchema).optional().default([]),
  status: z.string(),
});

const amapGeocodeResponseSchema = z.object({
  geocodes: z
    .array(
      z.object({
        adcode: amapStringOrEmptyArray,
        district: amapStringOrEmptyArray,
        location: amapStringOrEmptyArray,
      }),
    )
    .optional()
    .default([]),
  info: amapStringOrEmptyArray,
  infocode: amapStringOrEmptyArray,
  status: z.string(),
});

const DISTRICT_BY_ADCODE = new Map(
  BEIJING_DISTRICTS.map((item) => [item.adcode, item]),
);

const DISTRICT_BY_SHORT_NAME = new Map(
  BEIJING_DISTRICTS.flatMap((item) => [
    [item.name, item],
    [item.name.replace(/区$/, ""), item],
  ]),
);

export const resolveBeijingDistrict = (
  rawDistrict: string | undefined,
  rawAdcode?: string | undefined,
): BeijingDistrictInfo | null => {
  const adcode = normalizeTrimmed(rawAdcode);

  if (adcode.length > 0) {
    const byCode = DISTRICT_BY_ADCODE.get(adcode);

    if (byCode !== undefined) {
      return byCode;
    }
  }

  const trimmed = normalizeTrimmed(rawDistrict);

  if (trimmed.length === 0) {
    return null;
  }

  const exact = DISTRICT_BY_SHORT_NAME.get(trimmed);

  if (exact !== undefined) {
    return exact;
  }

  for (const item of BEIJING_DISTRICTS) {
    const shortName = item.name.replace(/区$/, "");

    if (trimmed.includes(item.name) || trimmed.includes(shortName)) {
      return item;
    }
  }

  return null;
};

export const parseAmapLocation = (
  rawLocation: string,
): null | { latitude: number; longitude: number } => {
  const parts = rawLocation.split(",");

  if (parts.length !== 2) {
    return null;
  }

  const longitude = Number(parts[0]?.trim());
  const latitude = Number(parts[1]?.trim());

  if (!isValidCoord(latitude, longitude)) {
    return null;
  }

  return { latitude, longitude };
};

const parseNullableRating = (rawRating: string): null | number => {
  if (rawRating.length === 0) {
    return null;
  }

  const parsed = Number(rawRating);

  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 5) {
    return null;
  }

  return Math.round(parsed * 10) / 10;
};

const normalizeMaxPages = (rawMaxPages: number | undefined): number => {
  if (rawMaxPages === undefined || !Number.isFinite(rawMaxPages)) {
    return 3;
  }

  return Math.max(1, Math.min(MAX_AMAP_PAGES, Math.floor(rawMaxPages)));
};

type AmapQueryPlan = {
  category: "GROOMING" | "PARK" | "VET";
  keywords?: string;
  types: string;
};

const buildQueryPlans = (
  category: "ALL" | "GROOMING" | "PARK" | "VET",
): AmapQueryPlan[] => {
  const plans: AmapQueryPlan[] = [];

  if (category === "ALL" || category === "PARK") {
    plans.push({
      category: "PARK",
      types: "110101",
    });
  }

  if (category === "ALL" || category === "GROOMING") {
    plans.push(
      {
        category: "GROOMING",
        keywords: "宠物洗浴",
        types: "070000|061211|060501",
      },
      {
        category: "GROOMING",
        keywords: "宠物美容",
        types: "070000|061211|060501",
      },
    );
  }

  if (category === "ALL" || category === "VET") {
    plans.push({
      category: "VET",
      types: "090700|090701|090702",
    });
  }

  return plans;
};

const isCatFriendlyName = (name: string): boolean =>
  /猫|洗护|精洗|低应激/.test(name);

const isSelfWashName = (name: string): boolean => /自助洗|24小时洗/.test(name);

const isLargeDogName = (name: string): boolean => /大型犬|中大型/.test(name);

export const fetchAmapPlaces = async (params: {
  apiKey: string;
  category: "ALL" | "GROOMING" | "PARK" | "VET";
  districtAdcode: string;
  fetchFn?: typeof fetch;
  maxPages?: number;
  requestIntervalMs?: number;
  sleepFn?: (ms: number) => Promise<void>;
}): Promise<{
  district: BeijingDistrictInfo;
  places: AmapPlaceCandidate[];
  requestsMade: number;
}> => {
  const apiKey = params.apiKey.trim();

  if (apiKey.length === 0) {
    throw createAppError(
      "AMAP_NOT_CONFIGURED",
      "尚未配置高德 Web 服务 Key（AMAP_WEB_SERVICE_KEY）",
    );
  }

  const district = resolveBeijingDistrict(undefined, params.districtAdcode);

  if (district === null) {
    throw createAppError("VALIDATION_ERROR", "请选择有效的北京市行政区");
  }

  const fetchImpl = params.fetchFn ?? fetch;
  const sleepImpl = params.sleepFn ?? defaultSleep;
  const intervalMs = params.requestIntervalMs ?? AMAP_MIN_INTERVAL_MS;
  const maxPages = normalizeMaxPages(params.maxPages);
  const plans = buildQueryPlans(params.category);
  const byPoiId = new Map<string, AmapPlaceCandidate>();
  let requestsMade = 0;

  for (const plan of plans) {
    for (let pageNum = 1; pageNum <= maxPages; pageNum += 1) {
      const searchParams = new URLSearchParams({
        city_limit: "true",
        key: apiKey,
        output: "JSON",
        page_num: String(pageNum),
        page_size: String(AMAP_PAGE_SIZE),
        region: district.adcode,
        show_fields: "business",
        types: plan.types,
      });

      if (plan.keywords !== undefined && plan.keywords.length > 0) {
        searchParams.set("keywords", plan.keywords);
      }

      let parsedData: null | z.infer<typeof amapPlaceResponseSchema> = null;

      for (let attempt = 0; attempt <= AMAP_MAX_QPS_RETRIES; attempt += 1) {
        if (requestsMade > 0 && attempt === 0) {
          await sleepImpl(intervalMs);
        }

        let response: Response;

        try {
          response = await fetchImpl(
            `${AMAP_PLACE_TEXT_URL}?${searchParams.toString()}`,
            {
              method: "GET",
              signal: AbortSignal.timeout(AMAP_TIMEOUT_MS),
            },
          );
        } catch {
          throw createAppError(
            "AMAP_REQUEST_FAILED",
            "请求高德 POI 接口超时或失败",
          );
        }

        requestsMade += 1;

        if (!response.ok) {
          throw createAppError(
            "AMAP_REQUEST_FAILED",
            `高德 POI 接口返回异常状态（HTTP ${String(response.status)}）`,
          );
        }

        let rawJson: unknown;

        try {
          rawJson = await response.json();
        } catch {
          throw createAppError(
            "AMAP_REQUEST_FAILED",
            "高德 POI 响应不是有效 JSON",
          );
        }

        const parsed = amapPlaceResponseSchema.safeParse(rawJson);

        if (!parsed.success) {
          throw createAppError("AMAP_REQUEST_FAILED", "高德 POI 响应格式异常");
        }

        if (parsed.data.status === "1" && parsed.data.infocode === "10000") {
          parsedData = parsed.data;
          break;
        }

        if (
          isAmapQpsLimit(parsed.data.info, parsed.data.infocode) &&
          attempt < AMAP_MAX_QPS_RETRIES
        ) {
          await sleepImpl(AMAP_QPS_RETRY_BASE_MS * (attempt + 1));
          continue;
        }

        throw createAppError(
          "AMAP_REQUEST_FAILED",
          `高德接口拒绝请求：${parsed.data.info || parsed.data.infocode || "未知错误"}`,
        );
      }

      const pois = parsedData?.pois ?? [];

      for (const poi of pois) {
        const name = normalizeTrimmed(poi.name);

        if (name.length === 0 || byPoiId.has(poi.id)) {
          continue;
        }

        const coords = parseAmapLocation(poi.location);
        const resolvedDistrict =
          resolveBeijingDistrict(poi.adname, poi.adcode) ?? district;
        const business = poi.business;

        byPoiId.set(poi.id, {
          acceptsLargeDog:
            plan.category === "GROOMING" ? isLargeDogName(name) : false,
          adcode: resolvedDistrict.adcode,
          address: poi.address,
          amapPoiId: poi.id,
          amapTypeCode: poi.typecode,
          businessArea: business?.business_area ?? "",
          category: plan.category,
          catFriendly:
            plan.category === "GROOMING" ? isCatFriendlyName(name) : false,
          city: poi.cityname || BEIJING_CITY_NAME,
          costText: business?.cost ?? "",
          district: resolvedDistrict.name,
          hasSelfWash:
            plan.category === "GROOMING" ? isSelfWashName(name) : false,
          latitude: coords?.latitude ?? null,
          longitude: coords?.longitude ?? null,
          name,
          openTime: business?.opentime_today ?? "",
          phone: business?.tel ?? "",
          rating: parseNullableRating(business?.rating ?? ""),
          source: "AMAP",
        });
      }

      if (pois.length < AMAP_PAGE_SIZE) {
        break;
      }
    }
  }

  return {
    district,
    places: [...byPoiId.values()],
    requestsMade,
  };
};

export const geocodeBeijingPlace = async (params: {
  address: string;
  apiKey: string;
  district: string;
  fetchFn?: typeof fetch;
  name: string;
  sleepFn?: (ms: number) => Promise<void>;
}): Promise<null | {
  adcode: string;
  district: string;
  latitude: number;
  longitude: number;
}> => {
  const apiKey = params.apiKey.trim();

  if (apiKey.length === 0) {
    return null;
  }

  const queryAddress = [
    BEIJING_CITY_NAME,
    normalizeTrimmed(params.district),
    normalizeTrimmed(params.address) || normalizeTrimmed(params.name),
  ]
    .filter((segment) => segment.length > 0)
    .join("");

  if (queryAddress.length === 0) {
    return null;
  }

  const fetchImpl = params.fetchFn ?? fetch;
  const sleepImpl = params.sleepFn ?? defaultSleep;
  const searchParams = new URLSearchParams({
    address: queryAddress,
    city: BEIJING_CITY_NAME,
    key: apiKey,
    output: "JSON",
  });

  for (let attempt = 0; attempt <= 2; attempt += 1) {
    try {
      const response = await fetchImpl(
        `${AMAP_GEOCODE_URL}?${searchParams.toString()}`,
        {
          method: "GET",
          signal: AbortSignal.timeout(AMAP_TIMEOUT_MS),
        },
      );

      if (!response.ok) {
        return null;
      }

      const rawJson: unknown = await response.json();
      const parsed = amapGeocodeResponseSchema.safeParse(rawJson);

      if (!parsed.success) {
        return null;
      }

      if (parsed.data.status !== "1") {
        if (
          isAmapQpsLimit(parsed.data.info, parsed.data.infocode) &&
          attempt < 2
        ) {
          await sleepImpl(AMAP_QPS_RETRY_BASE_MS * (attempt + 1));
          continue;
        }

        return null;
      }

      const first = parsed.data.geocodes[0];

      if (first === undefined) {
        return null;
      }

      const coords = parseAmapLocation(first.location);

      if (coords === null) {
        return null;
      }

      const resolvedDistrict = resolveBeijingDistrict(
        first.district,
        first.adcode,
      );

      return {
        adcode: resolvedDistrict?.adcode ?? first.adcode,
        district: resolvedDistrict?.name ?? params.district,
        latitude: coords.latitude,
        longitude: coords.longitude,
      };
    } catch {
      return null;
    }
  }

  return null;
};
