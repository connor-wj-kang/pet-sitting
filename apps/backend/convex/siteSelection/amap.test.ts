import { afterEach, describe, expect, test, vi } from "vitest";

import type { AmapFetchLike } from "./amap";

import {
  fetchZoneAmapPoiSummary,
  getAmapClientConfigFromEnv,
  isAmapConfigured,
  sanitizeAmapErrorMessage,
} from "./amap";

describe("siteSelection/amap", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test("reads AMap configuration from environment variables", () => {
    vi.stubEnv("AMAP_WEB_SERVICE_KEY", "");
    vi.stubEnv("AMAP_API_BASE_URL", "");

    expect(isAmapConfigured()).toBe(false);
    expect(getAmapClientConfigFromEnv()).toBeNull();

    vi.stubEnv("AMAP_WEB_SERVICE_KEY", "  test-amap-key  ");

    expect(isAmapConfigured()).toBe(true);
    expect(getAmapClientConfigFromEnv()).toEqual({
      apiBaseUrl: "https://restapi.amap.com/v5/place/around",
      key: "test-amap-key",
    });

    vi.stubEnv("AMAP_API_BASE_URL", " https://proxy.example.com/amap/around ");

    expect(getAmapClientConfigFromEnv()).toEqual({
      apiBaseUrl: "https://proxy.example.com/amap/around",
      key: "test-amap-key",
    });
  });

  test("fetches all 6 POI categories, deduplicates subway exits, and uses reported total count", async () => {
    const requestedUrls: string[] = [];
    const fetchFn: AmapFetchLike = async (input) => {
      const urlString = typeof input === "string" ? input : input.toString();

      requestedUrls.push(urlString);
      const parsedUrl = new URL(urlString);
      const types = parsedUrl.searchParams.get("types") ?? "";

      if (types === "090701|090702") {
        return Response.json({
          count: "32",
          info: "OK",
          infocode: "10000",
          pois: [
            {
              address: "阜通东大街12号",
              distance: "620",
              id: "h2",
              name: "芭比堂动物医院",
            },
            {
              address: "",
              adname: "朝阳区",
              distance: 280,
              id: "h1",
              name: "瑞鹏宠物医院(望京店)",
            },
            {
              address: "重复项",
              distance: "280",
              id: "h1",
              name: "瑞鹏宠物医院(望京店)",
            },
            null,
            { address: "无名项", id: "h-empty", name: "   " },
          ],
          status: "1",
        });
      }

      if (types === "061211|060503|070000") {
        expect(parsedUrl.searchParams.get("keywords")).toBe("宠物");
        return Response.json({
          count: "18",
          info: "OK",
          infocode: "10000",
          pois: [
            {
              address: "望京SOHO塔1",
              distance: "410",
              id: "",
              name: "萌爪宠物洗护",
            },
          ],
          status: "1",
        });
      }

      if (types === "110101|110105") {
        return Response.json({
          count: "6",
          info: "OK",
          infocode: "10000",
          pois: [
            {
              address: "望京西路",
              distance: "900",
              id: "p1",
              name: "望和公园",
            },
          ],
          status: "1",
        });
      }

      if (types === "120302|120300") {
        return Response.json({
          count: "88",
          info: "OK",
          infocode: "10000",
          pois: [
            {
              address: "望京北路",
              distance: "350",
              id: "c1",
              name: "融科橄榄城",
            },
          ],
          status: "1",
        });
      }

      if (types === "120201|120203") {
        return Response.json({
          count: "45",
          info: "OK",
          infocode: "10000",
          pois: [],
          status: "1",
        });
      }

      return Response.json({
        count: "5",
        info: "OK",
        infocode: "10000",
        pois: [
          {
            address: "地铁14号线",
            distance: "300",
            id: "m1",
            name: "望京(地铁站)",
          },
          {
            address: "地铁15号线",
            distance: "310",
            id: "m2",
            name: "望京（地铁站）",
          },
          {
            address: "地铁14号线",
            distance: "600",
            id: "m3",
            name: "阜通地铁站",
          },
          { address: "地铁14号线", distance: "900", id: "m4", name: "望京南" },
          { address: "地铁站出口", distance: "950", id: "m5", name: "地铁站" },
        ],
        status: "1",
      });
    };

    const summary = await fetchZoneAmapPoiSummary(
      {
        apiBaseUrl: "https://restapi.amap.com/v5/place/around",
        key: "k-demo",
      },
      { lat: 39.9968, lng: 116.4706 },
      { fetchFn, requestDelayMs: 0, retryDelayMs: 0 },
    );

    expect(requestedUrls).toHaveLength(6);
    expect(summary).toEqual({
      officeCount: 45,
      parkCount: 6,
      petHospitalCount: 32,
      petShopCount: 18,
      residentialCount: 88,
      sampleCommunities: [
        { address: "望京北路", distanceM: 350, name: "融科橄榄城" },
      ],
      sampleParks: [{ address: "望京西路", distanceM: 900, name: "望和公园" }],
      samplePetHospitals: [
        { address: "朝阳区", distanceM: 280, name: "瑞鹏宠物医院(望京店)" },
        { address: "阜通东大街12号", distanceM: 620, name: "芭比堂动物医院" },
      ],
      samplePetShops: [
        { address: "望京SOHO塔1", distanceM: 410, name: "萌爪宠物洗护" },
      ],
      subwayStationCount: 4,
    });
  });

  test("paginates up to maxPages when pages fill page_size without a higher reported total and retries once on QPS limit", async () => {
    let hospitalPage1Attempts = 0;

    const makeBatch = (prefix: string, count: number, baseDistance = 0) =>
      Array.from({ length: count }, (_, idx) => ({
        address: `${prefix}-addr-${String(idx)}`,
        distance: String(baseDistance + (idx + 1) * 50),
        id: `${prefix}-${String(idx)}`,
        name: `${prefix}-${String(idx)}`,
      }));

    const fetchFn: AmapFetchLike = async (input) => {
      const url = new URL(typeof input === "string" ? input : input.toString());
      const types = url.searchParams.get("types") ?? "";
      const pageNum = url.searchParams.get("page_num") ?? "1";

      if (types === "090701|090702" && pageNum === "1") {
        hospitalPage1Attempts += 1;

        if (hospitalPage1Attempts === 1) {
          return Response.json({
            info: "CUQPS_HAS_EXCEEDED_THE_LIMIT",
            infocode: "10021",
            status: "0",
          });
        }

        return Response.json({
          count: "25",
          info: "OK",
          infocode: "10000",
          pois: makeBatch("hosp-p1", 25, 100),
          status: "1",
        });
      }

      if (types === "090701|090702" && pageNum === "2") {
        return Response.json({
          count: "10",
          info: "OK",
          infocode: "10000",
          pois: makeBatch("hosp-p2", 10, 0),
          status: "1",
        });
      }

      if (types === "110101|110105") {
        return Response.json({
          count: "25",
          info: "OK",
          infocode: "10000",
          pois: makeBatch(`park-p${pageNum}`, 25),
          status: "1",
        });
      }

      return Response.json({
        count: "invalid",
        info: "OK",
        infocode: "10000",
        pois: "not-an-array",
        status: "1",
      });
    };

    const summary = await fetchZoneAmapPoiSummary(
      {
        apiBaseUrl: "https://restapi.amap.com/v5/place/around",
        key: "k-demo",
      },
      { lat: 39.99, lng: 116.47 },
      { fetchFn, maxPages: 3, requestDelayMs: 1, retryDelayMs: 1 },
    );

    expect(hospitalPage1Attempts).toBe(2);
    expect(summary.petHospitalCount).toBe(35);
    expect(summary.samplePetHospitals).toHaveLength(6);
    expect(summary.samplePetHospitals[0]?.name).toBe("hosp-p2-0");
    expect(summary.parkCount).toBe(75);
    expect(summary.sampleParks).toHaveLength(4);
    expect(summary.petShopCount).toBe(0);
  });

  test("throws clear errors for invalid JSON, non-object payloads, and AMap API errors", async () => {
    const config = {
      apiBaseUrl: "https://restapi.amap.com/v5/place/around",
      key: "k-demo",
    };

    await expect(
      fetchZoneAmapPoiSummary(
        config,
        { lat: 39.99, lng: 116.47 },
        {
          fetchFn: async () => new Response("not-json", { status: 502 }),
          requestDelayMs: 0,
          retryDelayMs: 0,
        },
      ),
    ).rejects.toThrow("returned invalid JSON");

    await expect(
      fetchZoneAmapPoiSummary(
        config,
        { lat: 39.99, lng: 116.47 },
        {
          fetchFn: async () => Response.json(["unexpected"], { status: 200 }),
          requestDelayMs: 0,
          retryDelayMs: 0,
        },
      ),
    ).rejects.toThrow("returned non-object payload");

    await expect(
      fetchZoneAmapPoiSummary(
        config,
        { lat: 39.99, lng: 116.47 },
        {
          fetchFn: async () =>
            Response.json({
              info: "INVALID_USER_KEY",
              infocode: "10001",
              status: "0",
            }),
          requestDelayMs: 0,
          retryDelayMs: 0,
        },
      ),
    ).rejects.toThrow("AMap API error (200/10001): INVALID_USER_KEY");

    await expect(
      fetchZoneAmapPoiSummary(
        config,
        { lat: 39.99, lng: 116.47 },
        {
          fetchFn: async () =>
            Response.json({
              status: "0",
            }),
          requestDelayMs: 0,
          retryDelayMs: 0,
        },
      ),
    ).rejects.toThrow("AMap API error (200/unknown): request failed");

    await expect(
      fetchZoneAmapPoiSummary(
        config,
        { lat: 39.99, lng: 116.47 },
        {
          fetchFn: async () =>
            Response.json({
              info: "CUQPS_HAS_EXCEEDED_THE_LIMIT",
              infocode: "10021",
              status: "0",
            }),
          requestDelayMs: 0,
          retryDelayMs: 0,
        },
      ),
    ).rejects.toThrow("AMap API error (200/10021)");

    await expect(
      fetchZoneAmapPoiSummary(
        {
          apiBaseUrl: "https://restapi.amap.com/v5/place/around",
          key: "secret-amap-key-999",
        },
        { lat: 39.99, lng: 116.47 },
        {
          fetchFn: async (url) => {
            throw new Error(`network fail for ${String(url)}`);
          },
          requestDelayMs: 0,
          retryDelayMs: 0,
        },
      ),
    ).rejects.toThrow("network fail for [AMAP_URL]");

    expect(
      sanitizeAmapErrorMessage(
        new Error(
          "bad key=super-secret-123 at https://restapi.amap.com?key=super-secret-123",
        ),
        "super-secret-123",
      ),
    ).not.toContain("super-secret-123");
    expect(sanitizeAmapErrorMessage("plain error", "   ")).toBe("plain error");
    expect(sanitizeAmapErrorMessage("  ")).toBe("高德接口请求失败");
    expect(sanitizeAmapErrorMessage(null)).toBe("高德接口请求失败");
    expect(
      sanitizeAmapErrorMessage(
        "https://restapi.amap.com/v5/place/around?key=abc&location=1,2",
      ),
    ).toBe("[AMAP_URL]");
  });
});
