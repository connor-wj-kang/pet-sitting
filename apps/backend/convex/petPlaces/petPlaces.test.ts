import { ConvexError } from "convex/values";
import { afterEach, describe, expect, test, vi } from "vitest";

import { api } from "../_generated/api";
import { parseAppError } from "../lib/errors";
import { createTestConvex, signUpTestAdmin } from "../test.setup";
import {
  fetchAmapPlaces,
  geocodeBeijingPlace,
  normalizePlaceNameKey,
  parseAmapLocation,
  parseBeijingOpenDataPayload,
  resolveBeijingDistrict,
} from "./model";

const expectAppError = async (
  promise: Promise<unknown>,
  code: string,
  messageSubstring?: string,
): Promise<void> => {
  try {
    await promise;
    expect.unreachable(`Expected ConvexError(${code}) to be thrown`);
  } catch (error) {
    const parsed = parseAppError(error);
    expect(parsed).not.toBeNull();
    expect(parsed?.code).toBe(code);

    if (messageSubstring !== undefined) {
      expect(parsed?.message).toContain(messageSubstring);
    }
  }
};

const toRequestUrl = (input: RequestInfo | URL): string => {
  if (typeof input === "string") {
    return input;
  }

  if (input instanceof URL) {
    return input.toString();
  }

  return input.url;
};

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
    status,
  });

describe("petPlaces domain", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  test("resolves Beijing districts, Amap coordinates, and normalized dedupe keys", () => {
    expect(resolveBeijingDistrict("海淀")).toEqual({
      adcode: "110108",
      name: "海淀区",
    });
    expect(resolveBeijingDistrict("北京市朝阳区望京")).toEqual({
      adcode: "110105",
      name: "朝阳区",
    });
    expect(resolveBeijingDistrict(undefined, "110114")).toEqual({
      adcode: "110114",
      name: "昌平区",
    });
    expect(resolveBeijingDistrict("上海市")).toBeNull();

    expect(parseAmapLocation("116.29845,39.95933")).toEqual({
      latitude: 39.95933,
      longitude: 116.29845,
    });
    expect(parseAmapLocation("0,0")).toBeNull();
    expect(parseAmapLocation("bad")).toBeNull();

    expect(normalizePlaceNameKey("海淀区", "中关村森林公园 (西区)")).toBe(
      "海淀区::中关村森林公园西区",
    );
  });

  test("fetches and deduplicates Amap POI 2.0 parks, grooming shops, and vets with error handling", async () => {
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const url = toRequestUrl(input);

      if (url.includes("types=110101")) {
        return Promise.resolve(
          jsonResponse({
            count: "1",
            info: "OK",
            infocode: "10000",
            pois: [
              {
                adcode: "110108",
                address: "海淀区西北旺镇唐家岭路",
                adname: "海淀区",
                business: {
                  business_area: "西北旺",
                  opentime_today: "06:00-21:00",
                  rating: "4.7",
                  tel: "010-62881234",
                },
                cityname: "北京市",
                id: "B0PARK001",
                location: "116.2698,40.0685",
                name: "中关村森林公园",
                typecode: "110101",
              },
            ],
            status: "1",
          }),
        );
      }

      if (url.includes("090700")) {
        return Promise.resolve(
          jsonResponse({
            count: "1",
            info: "OK",
            infocode: "10000",
            pois: [
              {
                adcode: "110108",
                address: "海淀区永丰路88号",
                adname: "海淀区",
                business: {
                  business_area: "永丰",
                  cost: "180",
                  tel: "010-62889999",
                },
                cityname: "北京市",
                id: "B0VET001",
                location: "116.2512,40.0744",
                name: "瑞派永丰宠物医院",
                typecode: "090701",
              },
            ],
            status: "1",
          }),
        );
      }

      return Promise.resolve(
        jsonResponse({
          count: "2",
          info: "OK",
          infocode: "10000",
          pois: [
            {
              adcode: "110108",
              address: "海淀区西北旺德政路12号",
              adname: "海淀区",
              business: {
                business_area: "西北旺",
                cost: "98",
                opentime_today: "10:00-20:00",
                rating: "4.9",
                tel: ["010-82401111", "13800138000"],
              },
              cityname: "北京市",
              id: "B0SHOP001",
              location: "116.2621,40.0591",
              name: "爪爪猫洗护自助洗狗馆",
              typecode: "070000",
            },
          ],
          status: "1",
        }),
      );
    });

    const result = await fetchAmapPlaces({
      apiKey: "test-amap-key",
      category: "ALL",
      districtAdcode: "110108",
      fetchFn: fetchMock,
      maxPages: 2,
      requestIntervalMs: 0,
    });

    expect(result.district.name).toBe("海淀区");
    expect(result.places).toHaveLength(3);
    expect(result.requestsMade).toBe(4);

    const shop = result.places.find((item) => item.amapPoiId === "B0SHOP001");
    expect(shop).toMatchObject({
      businessArea: "西北旺",
      category: "GROOMING",
      catFriendly: true,
      costText: "98",
      hasSelfWash: true,
      phone: "010-82401111 / 13800138000",
      rating: 4.9,
    });

    await expectAppError(
      fetchAmapPlaces({
        apiKey: "",
        category: "PARK",
        districtAdcode: "110108",
        fetchFn: fetchMock,
      }),
      "AMAP_NOT_CONFIGURED",
    );

    await expectAppError(
      fetchAmapPlaces({
        apiKey: "test-key",
        category: "PARK",
        districtAdcode: "999999",
        fetchFn: fetchMock,
      }),
      "VALIDATION_ERROR",
      "行政区",
    );

    await expectAppError(
      fetchAmapPlaces({
        apiKey: "test-key",
        category: "PARK",
        districtAdcode: "110108",
        fetchFn: vi.fn<typeof fetch>(() =>
          Promise.resolve(
            jsonResponse({
              info: "INVALID_USER_KEY",
              infocode: "10001",
              status: "0",
            }),
          ),
        ),
      }),
      "AMAP_REQUEST_FAILED",
      "INVALID_USER_KEY",
    );

    const geo = await geocodeBeijingPlace({
      address: "海淀区唐家岭路",
      apiKey: "test-key",
      district: "海淀区",
      fetchFn: vi.fn<typeof fetch>(() =>
        Promise.resolve(
          jsonResponse({
            geocodes: [
              {
                adcode: "110108",
                district: "海淀区",
                location: "116.2698,40.0685",
              },
            ],
            info: "OK",
            infocode: "10000",
            status: "1",
          }),
        ),
      ),
      name: "中关村森林公园",
    });
    expect(geo).toEqual({
      adcode: "110108",
      district: "海淀区",
      latitude: 40.0685,
      longitude: 116.2698,
    });
  });

  test("parses Beijing Open Data CSV and JSON payloads with flexible Chinese headers", () => {
    const csv = [
      "\uFEFF公园名称,所在区,地址,公园类别,主管单位,联系电话,开放时间,遛狗政策,经度,纬度",
      '中关村森林公园,海淀,"海淀区西北旺镇,唐家岭路",郊野公园,海淀区园林绿化局,010-62881234,06:00-21:00,可牵绳入内,116.2698,40.0685',
      "颐和园,海淀区,新建宫门路19号,历史名园,北京市公园管理中心,010-62881144,06:30-19:00,禁止入内,,",
    ].join("\n");

    const parsedCsv = parseBeijingOpenDataPayload(csv);
    expect(parsedCsv).toHaveLength(2);
    expect(parsedCsv[0]).toMatchObject({
      adcode: "110108",
      address: "海淀区西北旺镇,唐家岭路",
      category: "PARK",
      district: "海淀区",
      dogPolicy: "LEASH_ONLY",
      latitude: 40.0685,
      longitude: 116.2698,
      name: "中关村森林公园",
      openDataAuthority: "海淀区园林绿化局",
      openDataParkLevel: "郊野公园",
    });
    expect(parsedCsv[1]).toMatchObject({
      district: "海淀区",
      dogPolicy: "FORBIDDEN",
      latitude: null,
      longitude: null,
      name: "颐和园",
    });

    const jsonPayload = JSON.stringify({
      data: {
        records: [
          {
            district: "朝阳",
            name: "将府公园",
            park_type: "郊野公园",
          },
        ],
      },
    });
    const parsedJson = parseBeijingOpenDataPayload(jsonPayload);
    expect(parsedJson).toHaveLength(1);
    expect(parsedJson[0]?.district).toBe("朝阳区");

    expect(() => parseBeijingOpenDataPayload("   ")).toThrow(ConvexError);
    expect(() => parseBeijingOpenDataPayload("{invalid")).toThrow(ConvexError);
  });

  test("exercises admin sync, open-data merge preserving curated policy, manual CRUD, map points, and auth guards", async () => {
    const t = createTestConvex();

    await expectAppError(
      t.query(api.petPlaces.admin.getStats, {}),
      "UNAUTHORIZED",
    );

    const admin = await signUpTestAdmin(t, { username: "places_admin" });

    vi.stubEnv("AMAP_WEB_SERVICE_KEY", "");
    const initialStats = await admin.asAdmin.query(
      api.petPlaces.admin.getStats,
      {},
    );
    expect(initialStats.amapConfigured).toBe(false);
    expect(initialStats.totalCount).toBe(0);

    await expectAppError(
      admin.asAdmin.action(api.petPlaces.admin.syncFromAmap, {
        category: "PARK",
        districtAdcode: "110108",
      }),
      "AMAP_NOT_CONFIGURED",
    );

    vi.stubEnv("AMAP_WEB_SERVICE_KEY", "live-amap-key");
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = toRequestUrl(input);

      if (url.includes("/v3/geocode/geo")) {
        return Promise.resolve(
          jsonResponse({
            geocodes: [
              {
                adcode: "110108",
                district: "海淀区",
                location: "116.2755,39.9999",
              },
            ],
            info: "OK",
            infocode: "10000",
            status: "1",
          }),
        );
      }

      return Promise.resolve(
        jsonResponse({
          count: "1",
          info: "OK",
          infocode: "10000",
          pois: [
            {
              adcode: "110108",
              address: "唐家岭路",
              adname: "海淀区",
              business: {
                business_area: "西北旺",
                opentime_today: "06:00-21:00",
                rating: "4.6",
              },
              cityname: "北京市",
              id: "B0HAIDIAN01",
              location: "116.2698,40.0685",
              name: "中关村森林公园",
              typecode: "110101",
            },
          ],
          status: "1",
        }),
      );
    });

    const synced = await admin.asAdmin.action(
      api.petPlaces.admin.syncFromAmap,
      {
        category: "PARK",
        districtAdcode: "110108",
        maxPages: 1,
      },
    );
    expect(synced).toEqual({
      created: 1,
      district: "海淀区",
      fetched: 1,
      requestsMade: 1,
      skipped: 0,
      updated: 0,
    });

    const pageAfterSync = await admin.asAdmin.query(api.petPlaces.admin.list, {
      district: "海淀区",
      paginationOpts: { cursor: null, numItems: 20 },
    });
    expect(pageAfterSync.page).toHaveLength(1);
    const parkId = pageAfterSync.page[0]?._id;
    expect(parkId).toBeDefined();

    if (parkId === undefined) {
      expect.unreachable("Expected synced park id");
    }

    const curated = await admin.asAdmin.mutation(
      api.petPlaces.admin.updatePlace,
      {
        dogPolicy: "FRIENDLY",
        hasOffLeashArea: true,
        hasWasteBag: true,
        id: parkId,
        operatorNote: "东门草坪可牵绳遛狗，周末早9点狗友最多",
        parkingNote: "南门停车场每小时6元",
        partnerStatus: "TARGET",
      },
    );
    expect(curated.dogPolicy).toBe("FRIENDLY");
    expect(curated.verifiedAt).not.toBeNull();

    const imported = await admin.asAdmin.action(
      api.petPlaces.admin.importOpenData,
      {
        geocodeMissing: true,
        rawText: [
          "公园名称,所在区,地址,公园类别,主管单位,遛狗政策",
          "中关村森林公园,海淀区,唐家岭路,郊野公园,海淀区园林绿化局,待核实",
          "颐和园,海淀区,新建宫门路19号,历史名园,北京市公园管理中心,禁止入内",
        ].join("\n"),
      },
    );
    expect(imported).toEqual({
      created: 1,
      geocoded: 2,
      parsed: 2,
      skipped: 0,
      updated: 1,
    });

    const afterMerge = await admin.asAdmin.query(api.petPlaces.admin.list, {
      category: "PARK",
      paginationOpts: { cursor: null, numItems: 20 },
      search: "中关村森林公园",
    });
    expect(afterMerge.page).toHaveLength(1);
    expect(afterMerge.page[0]?.dogPolicy).toBe("FRIENDLY");
    expect(afterMerge.page[0]?.openDataParkLevel).toBe("郊野公园");
    expect(afterMerge.page[0]?.sources).toEqual(["AMAP", "BEIJING_OPEN_DATA"]);

    const manualShop = await admin.asAdmin.mutation(
      api.petPlaces.admin.createPlace,
      {
        acceptsLargeDog: true,
        address: "永丰屯路8号底商",
        businessArea: "永丰",
        category: "GROOMING",
        catFriendly: true,
        costText: "88",
        district: "海淀区",
        dogPolicy: "FRIENDLY",
        hasSelfWash: true,
        latitude: 40.0721,
        longitude: 116.2564,
        name: "永丰小爪洗护馆",
        openTime: "09:30-21:00",
        operatorNote: "老板愿意放小程序地推物料",
        partnerStatus: "PARTNERED",
        phone: "13800138888",
      },
    );
    expect(manualShop.category).toBe("GROOMING");

    const mapPoints = await admin.asAdmin.query(
      api.petPlaces.admin.listMapPoints,
      { district: "海淀区" },
    );
    expect(mapPoints).toHaveLength(3);

    const stats = await admin.asAdmin.query(api.petPlaces.admin.getStats, {});
    expect(stats).toMatchObject({
      amapConfigured: true,
      contactedOrPartneredCount: 1,
      dogFriendlyCount: 2,
      forbiddenCount: 1,
      geocodedCount: 3,
      groomingCount: 1,
      openDataCount: 2,
      parkCount: 2,
      totalCount: 3,
    });

    const deleted = await admin.asAdmin.mutation(
      api.petPlaces.admin.deletePlace,
      { id: manualShop._id },
    );
    expect(deleted.deleted).toBe(true);

    await expectAppError(
      admin.asAdmin.mutation(api.petPlaces.admin.deletePlace, {
        id: manualShop._id,
      }),
      "NOT_FOUND",
    );
    await expectAppError(
      admin.asAdmin.mutation(api.petPlaces.admin.updatePlace, {
        dogPolicy: "FRIENDLY",
        id: manualShop._id,
      }),
      "NOT_FOUND",
    );
  });

  test("covers Amap and Open Data edge cases, error handling, and category/policy inference", async () => {
    await expectAppError(
      fetchAmapPlaces({
        apiKey: "k",
        category: "PARK",
        districtAdcode: "110108",
        fetchFn: vi.fn<typeof fetch>(() =>
          Promise.reject(new Error("network down")),
        ),
      }),
      "AMAP_REQUEST_FAILED",
      "超时或失败",
    );

    await expectAppError(
      fetchAmapPlaces({
        apiKey: "k",
        category: "PARK",
        districtAdcode: "110108",
        fetchFn: vi.fn<typeof fetch>(() =>
          Promise.resolve(new Response("err", { status: 503 })),
        ),
      }),
      "AMAP_REQUEST_FAILED",
      "503",
    );

    await expectAppError(
      fetchAmapPlaces({
        apiKey: "k",
        category: "PARK",
        districtAdcode: "110108",
        fetchFn: vi.fn<typeof fetch>(() =>
          Promise.resolve(new Response("not-json", { status: 200 })),
        ),
      }),
      "AMAP_REQUEST_FAILED",
      "JSON",
    );

    await expectAppError(
      fetchAmapPlaces({
        apiKey: "k",
        category: "PARK",
        districtAdcode: "110108",
        fetchFn: vi.fn<typeof fetch>(() =>
          Promise.resolve(jsonResponse({ invalid: true })),
        ),
      }),
      "AMAP_REQUEST_FAILED",
      "格式异常",
    );

    let pageCalls = 0;
    const pagedResult = await fetchAmapPlaces({
      apiKey: "k",
      category: "GROOMING",
      districtAdcode: "110108",
      fetchFn: vi.fn<typeof fetch>(() => {
        pageCalls += 1;
        const pois =
          pageCalls === 1
            ? Array.from({ length: 25 }, (_, index) => ({
                adcode: "110108",
                address: "",
                adname: "",
                business: {
                  cost: [],
                  rating: index === 0 ? "9.9" : "abc",
                  tel: [],
                },
                cityname: "",
                id: `B0FULL_${String(index)}`,
                location: "116.26,40.06",
                name: index === 0 ? "大型犬精洗馆" : `洗浴店 ${String(index)}`,
                typecode: "070000",
              }))
            : [];

        return Promise.resolve(
          jsonResponse({
            count: String(pois.length),
            info: "OK",
            infocode: "10000",
            pois,
            status: "1",
          }),
        );
      }),
      maxPages: 99,
      requestIntervalMs: 0,
    });
    expect(pagedResult.places).toHaveLength(25);
    expect(pagedResult.places[0]?.acceptsLargeDog).toBe(true);
    expect(pagedResult.places[0]?.rating).toBeNull();

    let qpsAttempts = 0;
    const retried = await fetchAmapPlaces({
      apiKey: "k",
      category: "PARK",
      districtAdcode: "110108",
      fetchFn: vi.fn<typeof fetch>(() => {
        qpsAttempts += 1;

        if (qpsAttempts === 1) {
          return Promise.resolve(
            jsonResponse({
              info: "CUQPS_HAS_EXCEEDED_THE_LIMIT",
              infocode: "10021",
              status: "0",
            }),
          );
        }

        return Promise.resolve(
          jsonResponse({
            count: "1",
            info: "OK",
            infocode: "10000",
            pois: [
              {
                adcode: "110108",
                address: "海淀区测试路",
                adname: "海淀区",
                cityname: "北京市",
                id: "B0QPS01",
                location: "116.26,40.06",
                name: "重试成功公园",
                typecode: "110101",
              },
            ],
            status: "1",
          }),
        );
      }),
      maxPages: 1,
      requestIntervalMs: 0,
      sleepFn: () => Promise.resolve(),
    });
    expect(retried.requestsMade).toBe(2);
    expect(retried.places).toHaveLength(1);

    expect(
      await geocodeBeijingPlace({
        address: "唐家岭路",
        apiKey: "",
        district: "海淀区",
        name: "公园",
      }),
    ).toBeNull();
    expect(
      await geocodeBeijingPlace({
        address: "唐家岭路",
        apiKey: "k",
        district: "海淀区",
        fetchFn: vi.fn<typeof fetch>(() =>
          Promise.resolve(new Response("err", { status: 500 })),
        ),
        name: "公园",
      }),
    ).toBeNull();
    expect(
      await geocodeBeijingPlace({
        address: "唐家岭路",
        apiKey: "k",
        district: "海淀区",
        fetchFn: vi.fn<typeof fetch>(() =>
          Promise.resolve(jsonResponse({ geocodes: [], status: "1" })),
        ),
        name: "公园",
      }),
    ).toBeNull();
    expect(
      await geocodeBeijingPlace({
        address: "唐家岭路",
        apiKey: "k",
        district: "海淀区",
        fetchFn: vi.fn<typeof fetch>(() =>
          Promise.resolve(
            jsonResponse({
              geocodes: [
                { adcode: "110108", district: "海淀区", location: "bad" },
              ],
              status: "1",
            }),
          ),
        ),
        name: "公园",
      }),
    ).toBeNull();
    expect(
      await geocodeBeijingPlace({
        address: "唐家岭路",
        apiKey: "k",
        district: "海淀区",
        fetchFn: vi.fn<typeof fetch>(() => Promise.reject(new Error("boom"))),
        name: "公园",
      }),
    ).toBeNull();

    const csvComplex = [
      "名称,所在区,地址,点位分类,遛狗政策,经度,纬度,备注",
      '"A""B公园",海淀区,唐家岭路,公园,友好撒欢,116.26,40.06,备注1',
      "外围绿道公园,朝阳区,将台路,,外围绿道,999,999,",
      "社区洗浴店,海淀区,永丰路,洗浴美容,牵绳可入,,",
      "爱宠医院,昌平区,回龙观,宠物医院,未知文案,,",
      ",海淀区,无名称跳过,,,,,",
    ].join("\r\n");

    const parsedComplex = parseBeijingOpenDataPayload(csvComplex);
    expect(parsedComplex).toHaveLength(4);
    expect(parsedComplex[0]).toMatchObject({
      category: "PARK",
      dogPolicy: "FRIENDLY",
      name: 'A"B公园',
    });
    expect(parsedComplex[1]).toMatchObject({
      dogPolicy: "OUTER_ONLY",
      latitude: null,
      longitude: null,
    });
    expect(parsedComplex[2]?.category).toBe("GROOMING");
    expect(parsedComplex[3]?.category).toBe("VET");
    expect(parsedComplex[3]?.dogPolicy).toBeUndefined();

    const parsedArray = parseBeijingOpenDataPayload(
      JSON.stringify([
        { district: "丰台区", name: "丰台宠物洗浴中心" },
        { district: "大兴区", name: "大兴宠物医院" },
        { district: "通州区", name: "通州郊野绿地" },
      ]),
      "PARK",
    );
    expect(parsedArray.map((item) => item.category)).toEqual([
      "GROOMING",
      "VET",
      "PARK",
    ]);

    const parsedItems = parseBeijingOpenDataPayload(
      JSON.stringify({ items: [{ district: "西城区", name: "西城公园" }] }),
    );
    expect(parsedItems).toHaveLength(1);

    expect(() => parseBeijingOpenDataPayload("公园名称,所在区\n")).toThrow(
      ConvexError,
    );
    expect(() => parseBeijingOpenDataPayload(JSON.stringify({}))).toThrow(
      ConvexError,
    );
  });

  test("covers all petPlaces filter branches, validation guards, and upsert updates", async () => {
    const t = createTestConvex();
    const admin = await signUpTestAdmin(t, { username: "places_filter_admin" });

    await expectAppError(
      admin.asAdmin.mutation(api.petPlaces.admin.createPlace, {
        address: "地址",
        category: "PARK",
        district: "海淀区",
        dogPolicy: "FRIENDLY",
        latitude: null,
        longitude: null,
        name: "   ",
      }),
      "VALIDATION_ERROR",
    );

    await expectAppError(
      admin.asAdmin.mutation(api.petPlaces.admin.createPlace, {
        address: "a".repeat(165),
        category: "PARK",
        district: "海淀区",
        dogPolicy: "FRIENDLY",
        latitude: null,
        longitude: null,
        name: "超长地址公园",
      }),
      "VALIDATION_ERROR",
    );

    await expectAppError(
      admin.asAdmin.mutation(api.petPlaces.admin.createPlace, {
        address: "地址",
        category: "PARK",
        district: "海淀区",
        dogPolicy: "FRIENDLY",
        latitude: null,
        longitude: null,
        name: "超长备注公园",
        operatorNote: "x".repeat(505),
      }),
      "VALIDATION_ERROR",
    );

    await expectAppError(
      admin.asAdmin.mutation(api.petPlaces.admin.createPlace, {
        address: "地址",
        category: "PARK",
        district: "上海市",
        dogPolicy: "FRIENDLY",
        latitude: null,
        longitude: null,
        name: "非北京公园",
      }),
      "VALIDATION_ERROR",
    );

    const createdA = await admin.asAdmin.mutation(
      api.petPlaces.admin.createPlace,
      {
        address: "海淀区永丰路 1 号",
        businessArea: "永丰",
        category: "PARK",
        district: "海淀区",
        dogPolicy: "LEASH_ONLY",
        latitude: 40.071,
        longitude: 116.255,
        name: "永丰公园",
        partnerStatus: "TARGET",
      },
    );

    await expectAppError(
      admin.asAdmin.mutation(api.petPlaces.admin.createPlace, {
        address: "重复",
        category: "PARK",
        district: "海淀区",
        dogPolicy: "LEASH_ONLY",
        latitude: null,
        longitude: null,
        name: "永丰公园",
      }),
      "CONFLICT",
    );

    const createdB = await admin.asAdmin.mutation(
      api.petPlaces.admin.createPlace,
      {
        address: "朝阳区望京街 2 号",
        businessArea: "望京",
        category: "GROOMING",
        catFriendly: true,
        district: "朝阳区",
        dogPolicy: "FRIENDLY",
        hasSelfWash: true,
        latitude: null,
        longitude: null,
        name: "望京洗浴馆",
        partnerStatus: "PARTNERED",
      },
    );

    const byPolicy = await admin.asAdmin.query(api.petPlaces.admin.list, {
      dogPolicy: "FRIENDLY",
      paginationOpts: { cursor: null, numItems: 20 },
    });
    expect(byPolicy.page.map((p) => p._id)).toEqual([createdB._id]);

    const byPartner = await admin.asAdmin.query(api.petPlaces.admin.list, {
      paginationOpts: { cursor: null, numItems: 20 },
      partnerStatus: "TARGET",
    });
    expect(byPartner.page.map((p) => p._id)).toEqual([createdA._id]);

    const bySource = await admin.asAdmin.query(api.petPlaces.admin.list, {
      paginationOpts: { cursor: null, numItems: 20 },
      source: "MANUAL",
    });
    expect(bySource.page).toHaveLength(2);

    const noMatchCombined = await admin.asAdmin.query(
      api.petPlaces.admin.list,
      {
        category: "PARK",
        district: "朝阳区",
        dogPolicy: "FORBIDDEN",
        paginationOpts: { cursor: null, numItems: 20 },
        partnerStatus: "CONTACTED",
        search: "不存在",
        source: "AMAP",
      },
    );
    expect(noMatchCombined.page).toHaveLength(0);

    await expectAppError(
      admin.asAdmin.mutation(api.petPlaces.admin.updatePlace, {
        address: "a".repeat(165),
        id: createdA._id,
      }),
      "VALIDATION_ERROR",
    );
    await expectAppError(
      admin.asAdmin.mutation(api.petPlaces.admin.updatePlace, {
        id: createdA._id,
        operatorNote: "x".repeat(505),
      }),
      "VALIDATION_ERROR",
    );
    await expectAppError(
      admin.asAdmin.mutation(api.petPlaces.admin.updatePlace, {
        id: createdA._id,
        parkingNote: "y".repeat(505),
      }),
      "VALIDATION_ERROR",
    );

    const updatedB = await admin.asAdmin.mutation(
      api.petPlaces.admin.updatePlace,
      {
        acceptsLargeDog: true,
        address: "朝阳区望京街 3 号",
        businessArea: "望京SOHO",
        catFriendly: false,
        costText: "120",
        hasOffLeashArea: true,
        hasSelfWash: false,
        hasWasteBag: true,
        id: createdB._id,
        latitude: 39.996,
        longitude: 116.48,
        openTime: "10:00-22:00",
        operatorNote: "新备注",
        parkingNote: "地库免费2小时",
        partnerStatus: "CONTACTED",
        phone: "010-64701234",
      },
    );
    expect(updatedB.latitude).toBe(39.996);
    expect(updatedB.geohash5).toBeDefined();

    const clearedCoords = await admin.asAdmin.mutation(
      api.petPlaces.admin.updatePlace,
      {
        id: createdB._id,
        latitude: null,
        longitude: null,
      },
    );
    expect(clearedCoords.latitude).toBeNull();
    expect(clearedCoords.geohash4).toBeUndefined();
  });
});
