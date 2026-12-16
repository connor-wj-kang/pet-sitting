import { afterEach, describe, expect, test, vi } from "vitest";

import { parseAppError } from "./errors";
import {
  callTencentGetDetectResult,
  callTencentStartDetectAuth,
  DEFAULT_FACEID_API_VERSION,
  DEFAULT_FACEID_ENDPOINT,
  DEFAULT_FACEID_MP_APP_ID,
  DEFAULT_FACEID_REGION,
  getEnvFaceIdConfig,
  getTencentFaceIdDetectResult,
  parseTencentFaceIdConfig,
  signTencentTc3,
  startTencentFaceIdDetectAuth,
} from "./tencentFaceId";

describe("lib/tencentFaceId", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  test("parses FaceID config with defaults, env vars, and rejects missing credentials", () => {
    expect(parseTencentFaceIdConfig({})).toBeNull();
    expect(getEnvFaceIdConfig()).toBeNull();
    expect(
      parseTencentFaceIdConfig({
        ruleId: "r1",
        secretId: "AKID",
        secretKey: "",
      }),
    ).toBeNull();

    const cfg = parseTencentFaceIdConfig({
      ruleId: "rule_01",
      secretId: "AKID_TEST",
      secretKey: "SECRET_TEST",
    });

    expect(cfg).toEqual({
      endpoint: DEFAULT_FACEID_ENDPOINT,
      mpAppId: DEFAULT_FACEID_MP_APP_ID,
      redirectUrl: "",
      region: DEFAULT_FACEID_REGION,
      ruleId: "rule_01",
      secretId: "AKID_TEST",
      secretKey: "SECRET_TEST",
    });

    vi.stubEnv("TENCENT_FACEID_SECRET_ID", "AKID_ENV");
    vi.stubEnv("TENCENT_FACEID_SECRET_KEY", "SECRET_ENV");
    vi.stubEnv("TENCENT_FACEID_RULE_ID", "rule_env");
    vi.stubEnv("TENCENT_FACEID_MP_APP_ID", "wx_custom_app");

    expect(getEnvFaceIdConfig()).toEqual({
      endpoint: DEFAULT_FACEID_ENDPOINT,
      mpAppId: "wx_custom_app",
      redirectUrl: "",
      region: DEFAULT_FACEID_REGION,
      ruleId: "rule_env",
      secretId: "AKID_ENV",
      secretKey: "SECRET_ENV",
    });
  });

  test("generates TC3-HMAC-SHA256 signatures matching the canonical reference vector", async () => {
    const nowMs = Date.UTC(2026, 11, 5, 7, 0, 0);
    const payload = JSON.stringify({
      IdCard: "11010519900307123X",
      Name: "张三",
      RuleId: "rule_01",
    });

    const signed = await signTencentTc3({
      host: "faceid.tencentcloudapi.com",
      nowMs,
      payload,
      secretId: "AKID_TEST",
      secretKey: "SECRET_TEST",
    });

    expect(signed.timestamp).toBe("1796454000");
    expect(signed.authorization).toBe(
      "TC3-HMAC-SHA256 Credential=AKID_TEST/2026-12-05/faceid/tc3_request, SignedHeaders=content-type;host, Signature=54fddd236873c15ffc9f9781bb6153d4f5305045cebb9184b461d77959135065",
    );
  });

  test("executes StartDetectAuth and GetDetectResult across pass, fail, pending, and error states", async () => {
    const config = parseTencentFaceIdConfig({
      redirectUrl: "https://example.test/callback",
      ruleId: "rule_01",
      secretId: "AKID_TEST",
      secretKey: "SECRET_TEST",
    });
    expect(config).not.toBeNull();

    if (config === null) {
      return;
    }

    const nowMs = Date.UTC(2026, 11, 5, 7, 0, 0);
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockImplementation(async (_url, init) => {
        const headers = new Headers(init?.headers);
        expect(headers.get("Authorization")).toMatch(
          /^TC3-HMAC-SHA256 Credential=AKID_TEST\/2026-12-05\/faceid\/tc3_request, SignedHeaders=content-type;host, Signature=[0-9a-f]{64}$/,
        );
        expect(headers.get("X-TC-Version")).toBe(DEFAULT_FACEID_API_VERSION);

        const action = headers.get("X-TC-Action");
        const reqBody = JSON.parse(
          typeof init?.body === "string" ? init.body : "{}",
        ) as Record<string, string>;

        if (action === "DetectAuth") {
          if (reqBody.Name === "ERR") {
            return new Response(
              JSON.stringify({
                Response: {
                  Error: { Code: "InvalidParameter", Message: "bad" },
                },
              }),
              { status: 200 },
            );
          }

          if (reqBody.Name === "EMPTY") {
            return new Response(JSON.stringify({ Response: {} }), {
              status: 200,
            });
          }

          if (reqBody.Name === "BAD_SCHEMA") {
            return new Response(JSON.stringify({ invalid: true }), {
              status: 200,
            });
          }

          if (reqBody.Name === "BAD_JSON") {
            return new Response("{not-json", { status: 200 });
          }

          return new Response(
            JSON.stringify({
              Response: {
                BizToken: "biz_abc123",
                RequestId: "req_1",
                Url: "https://open.weixin.qq.com/faceid/mock",
              },
            }),
            { status: 200 },
          );
        }

        switch (reqBody.BizToken ?? "") {
          case "biz_abc123": {
            return new Response(
              JSON.stringify({
                Response: {
                  Text: {
                    Comparemsg: "Success",
                    Comparestatus: 0,
                    ErrCode: 0,
                    ErrMsg: "Success",
                    IdCard: "11010519900307123X",
                    Livemsg: "Success",
                    Livestatus: 0,
                    Name: "张三",
                    Sim: "96.5",
                  },
                },
              }),
              { status: 200 },
            );
          }
          case "biz_bad_schema": {
            return new Response(JSON.stringify({ invalid: true }), {
              status: 200,
            });
          }
          case "biz_fail": {
            return new Response(
              JSON.stringify({
                Response: {
                  Text: {
                    Comparemsg: "人脸比对相似度过低",
                    Comparestatus: -1,
                    ErrCode: 1001,
                    ErrMsg: "Failed",
                    Livemsg: "活体失败",
                    Livestatus: -1,
                    Sim: "41.2",
                  },
                },
              }),
              { status: 200 },
            );
          }
          case "biz_fail_default": {
            return new Response(
              JSON.stringify({
                Response: {
                  Text: {
                    Comparestatus: -1,
                    ErrCode: 1002,
                    Livestatus: 0,
                    Sim: "not-a-number",
                  },
                },
              }),
              { status: 200 },
            );
          }
          case "biz_fail_errmsg": {
            return new Response(
              JSON.stringify({
                Response: {
                  Text: {
                    ErrMsg: "证件号校验失败",
                  },
                },
              }),
              { status: 200 },
            );
          }
          case "biz_http_500": {
            return new Response("upstream error", { status: 500 });
          }
          case "biz_null_text": {
            return new Response(JSON.stringify({ Response: { Text: null } }), {
              status: 200,
            });
          }
          case "biz_pending": {
            return new Response(
              JSON.stringify({
                Response: {
                  Error: {
                    Code: "FailedOperation.UnFinished",
                    Message: "not finished",
                  },
                },
              }),
              { status: 200 },
            );
          }
          default: {
            return new Response(
              JSON.stringify({
                Response: {
                  Error: { Code: "InternalError", Message: "boom" },
                },
              }),
              { status: 200 },
            );
          }
        }
      });

    const started = await callTencentStartDetectAuth({
      config,
      fetchFn: mockFetch,
      idNumber: "11010519900307123X",
      nowMs,
      realName: "张三",
      userId: "u_1",
    });
    expect(started.bizToken).toBe("biz_abc123");
    expect(started.verifyUrl).toBe("https://open.weixin.qq.com/faceid/mock");

    await expect(
      callTencentStartDetectAuth({
        config,
        fetchFn: mockFetch,
        idNumber: "11010519900307123X",
        nowMs,
        realName: "ERR",
        userId: "u_1",
      }),
    ).rejects.toThrow("InvalidParameter");

    await expect(
      callTencentStartDetectAuth({
        config,
        fetchFn: mockFetch,
        idNumber: "11010519900307123X",
        nowMs,
        realName: "EMPTY",
        userId: "u_1",
      }),
    ).rejects.toThrow("empty BizToken");

    await expect(
      callTencentStartDetectAuth({
        config,
        fetchFn: mockFetch,
        idNumber: "11010519900307123X",
        nowMs,
        realName: "BAD_SCHEMA",
        userId: "u_1",
      }),
    ).rejects.toThrow("decode DetectAuth response failed");

    await expect(
      callTencentStartDetectAuth({
        config,
        fetchFn: mockFetch,
        idNumber: "11010519900307123X",
        nowMs,
        realName: "BAD_JSON",
        userId: "u_1",
      }),
    ).rejects.toThrow("decode DetectAuth response failed");

    const passed = await callTencentGetDetectResult({
      bizToken: "biz_abc123",
      config,
      fetchFn: mockFetch,
      nowMs,
    });
    expect(passed.passed).toBe(true);
    expect(passed.pending).toBe(false);
    expect(passed.similarity).toBe(96.5);

    const failed = await callTencentGetDetectResult({
      bizToken: "biz_fail",
      config,
      fetchFn: mockFetch,
      nowMs,
    });
    expect(failed.passed).toBe(false);
    expect(failed.reason).toContain("活体失败");
    expect(failed.reason).toContain("相似度过低");

    const failedDefault = await callTencentGetDetectResult({
      bizToken: "biz_fail_default",
      config,
      fetchFn: mockFetch,
      nowMs,
    });
    expect(failedDefault.similarity).toBe(0);
    expect(failedDefault.reason).toContain("光线充足");

    const failedErrMsg = await callTencentGetDetectResult({
      bizToken: "biz_fail_errmsg",
      config,
      fetchFn: mockFetch,
      nowMs,
    });
    expect(failedErrMsg.reason).toBe("证件号校验失败");

    const pendingErr = await callTencentGetDetectResult({
      bizToken: "biz_pending",
      config,
      fetchFn: mockFetch,
      nowMs,
    });
    expect(pendingErr.pending).toBe(true);

    const pendingNull = await callTencentGetDetectResult({
      bizToken: "biz_null_text",
      config,
      fetchFn: mockFetch,
      nowMs,
    });
    expect(pendingNull.pending).toBe(true);

    await expect(
      callTencentGetDetectResult({
        bizToken: "biz_bad_schema",
        config,
        fetchFn: mockFetch,
        nowMs,
      }),
    ).rejects.toThrow("decode GetDetectInfoEnhanced response failed");

    await expect(
      callTencentGetDetectResult({
        bizToken: "biz_http_500",
        config,
        fetchFn: mockFetch,
        nowMs,
      }),
    ).rejects.toThrow("HTTP 500");

    await expect(
      callTencentGetDetectResult({
        bizToken: "biz_other",
        config,
        fetchFn: mockFetch,
        nowMs,
      }),
    ).rejects.toThrow("InternalError");

    await expect(
      callTencentGetDetectResult({
        bizToken: "   ",
        config,
        fetchFn: mockFetch,
        nowMs,
      }),
    ).rejects.toThrow("bizToken is required");

    const httpEndpointCfg = parseTencentFaceIdConfig({
      endpoint: "http://mock-faceid.local",
      ruleId: "rule_01",
      secretId: "AKID",
      secretKey: "SECRET",
    });
    const httpsEndpointCfg = parseTencentFaceIdConfig({
      endpoint: "https://mock-faceid.local",
      ruleId: "rule_01",
      secretId: "AKID",
      secretKey: "SECRET",
    });
    expect(httpEndpointCfg).not.toBeNull();
    expect(httpsEndpointCfg).not.toBeNull();

    if (httpEndpointCfg !== null && httpsEndpointCfg !== null) {
      const okEndpointFetch = vi.fn<typeof fetch>().mockImplementation(
        async () =>
          new Response(
            JSON.stringify({
              Response: {
                BizToken: "biz_ep",
              },
            }),
            { status: 200 },
          ),
      );

      expect(
        (
          await startTencentFaceIdDetectAuth({
            config: httpEndpointCfg,
            fetchFn: okEndpointFetch,
            idNumber: "11010519900307123X",
            nowMs,
            realName: "张三",
            userId: "",
          })
        ).bizToken,
      ).toBe("biz_ep");

      expect(
        (
          await callTencentStartDetectAuth({
            config: httpsEndpointCfg,
            fetchFn: okEndpointFetch,
            idNumber: "11010519900307123X",
            nowMs,
            realName: "张三",
            userId: "u_1",
          })
        ).bizToken,
      ).toBe("biz_ep");
    }

    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failingFetch = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new Error("network down"));

    await expect(
      startTencentFaceIdDetectAuth({
        config,
        fetchFn: failingFetch,
        idNumber: "11010519900307123X",
        nowMs,
        realName: "张三",
        userId: "u_1",
      }),
    ).rejects.toSatisfy(
      (error: unknown) => parseAppError(error)?.code === "FACEID_START_FAILED",
    );

    await expect(
      getTencentFaceIdDetectResult({
        bizToken: "biz_abc123",
        config,
        fetchFn: failingFetch,
        nowMs,
      }),
    ).rejects.toSatisfy(
      (error: unknown) => parseAppError(error)?.code === "FACEID_QUERY_FAILED",
    );
  });
});
