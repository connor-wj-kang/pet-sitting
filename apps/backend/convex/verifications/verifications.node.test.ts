import { createHash, createHmac } from "node:crypto";
import { describe, expect, test, vi } from "vitest";

import {
  callTencentGetDetectResult,
  callTencentStartDetectAuth,
  DEFAULT_FACEID_API_VERSION,
  DEFAULT_FACEID_ENDPOINT,
  DEFAULT_FACEID_MP_APP_ID,
  DEFAULT_FACEID_REGION,
  parseTencentFaceIdConfig,
  signTencentTc3,
} from "./node";

describe("verifications/node Tencent FaceID", () => {
  test("parses FaceID config with defaults and rejects missing credentials", () => {
    expect(parseTencentFaceIdConfig({})).toBeNull();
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
  });

  test("generates TC3-HMAC-SHA256 signatures matching Node crypto reference", async () => {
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

    const date = "2026-12-05";
    const ts = String(Math.floor(nowMs / 1000));
    const hashedPayload = createHash("sha256").update(payload).digest("hex");
    const canonicalRequest = [
      "POST",
      "/",
      "",
      "content-type:application/json; charset=utf-8\nhost:faceid.tencentcloudapi.com\n",
      "content-type;host",
      hashedPayload,
    ].join("\n");
    const scope = `${date}/faceid/tc3_request`;
    const stringToSign = [
      "TC3-HMAC-SHA256",
      ts,
      scope,
      createHash("sha256").update(canonicalRequest).digest("hex"),
    ].join("\n");
    const kDate = createHmac("sha256", "TC3SECRET_TEST").update(date).digest();
    const kService = createHmac("sha256", kDate).update("faceid").digest();
    const kSigning = createHmac("sha256", kService)
      .update("tc3_request")
      .digest();
    const expectedSig = createHmac("sha256", kSigning)
      .update(stringToSign)
      .digest("hex");

    expect(signed.timestamp).toBe(ts);
    expect(signed.authorization).toBe(
      `TC3-HMAC-SHA256 Credential=AKID_TEST/${scope}, SignedHeaders=content-type;host, Signature=${expectedSig}`,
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
    expect(failedDefault.reason).toContain("光线充足");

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
                RequestId: "req_ep",
                Url: "https://faceid.test/ep",
              },
            }),
            { status: 200 },
          ),
      );

      expect(
        (
          await callTencentStartDetectAuth({
            config: httpEndpointCfg,
            fetchFn: okEndpointFetch,
            idNumber: "11010519900307123X",
            nowMs,
            realName: "张三",
            userId: "u_1",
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
  });
});
