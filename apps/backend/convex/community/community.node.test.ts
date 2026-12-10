import { createCipheriv } from "node:crypto";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import type { FetchLike } from "./node";

import { internal } from "../_generated/api";
import { createTestConvex, createTestUserSession } from "../test.setup";
import {
  buildDailyPetTipUserPrompt,
  buildMomentModerationUserPrompt,
  callWeChatSecurityApi,
  callZhipuChat,
  checkWeChatText,
  computeWeChatSignature,
  decodeWeChatAesKey,
  decryptWeChatCallbackPayload,
  extractModelJson,
  generateDailyPetTipWithZhipu,
  getWeChatAccessToken,
  getWeChatCallbackConfigFromEnv,
  getWeChatSecurityClientConfigFromEnv,
  getZhipuClientConfigFromEnv,
  moderateMomentWithZhipu,
  normalizeSuggest,
  parseCallbackBodyObject,
  submitWeChatImages,
  suggestToMachineVerdict,
  timingSafeEqualStrings,
  unpadWeChatPkcs7,
  verifyAndParseWeChatCallback,
  verifyWeChatCallbackUrl,
} from "./node";

const AES_KEY_RAW = Buffer.from("12345678901234567890123456789012", "utf8");
const ENCODING_AES_KEY = AES_KEY_RAW.toString("base64").replace(/=+$/, "");

const encryptWeChatMessage = (
  key: Buffer,
  message: string,
  appId: string,
  blockSize = 16,
): string => {
  const randomPrefix = Buffer.alloc(16, 0x7f);
  const messageBuf = Buffer.from(message, "utf8");
  const lenBuf = Buffer.alloc(4);

  lenBuf.writeUInt32BE(messageBuf.byteLength, 0);

  const appIdBuf = Buffer.from(appId, "utf8");
  const raw = Buffer.concat([randomPrefix, lenBuf, messageBuf, appIdBuf]);
  const padLen = blockSize - (raw.byteLength % blockSize);
  const padded = Buffer.concat([raw, Buffer.alloc(padLen, padLen)]);
  const cipher = createCipheriv("aes-256-cbc", key, key.subarray(0, 16));

  cipher.setAutoPadding(false);

  return Buffer.concat([cipher.update(padded), cipher.final()]).toString(
    "base64",
  );
};

const jsonResponse = (body: unknown, status = 200): Response => {
  return new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json" },
    status,
  });
};

describe("community/node pure helpers (WeChat crypto, XML/JSON, ZhipuAI)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  test("normalizes suggest values, machine verdicts, signatures, and timing-safe comparisons", () => {
    expect(normalizeSuggest("PASS")).toBe("pass");
    expect(normalizeSuggest(" review ")).toBe("review");
    expect(normalizeSuggest("Risky")).toBe("risky");
    expect(normalizeSuggest("other")).toBe("unknown");
    expect(normalizeSuggest(undefined)).toBe("unknown");

    expect(suggestToMachineVerdict("pass")).toBe("PASS");
    expect(suggestToMachineVerdict("review")).toBe("REVIEW");
    expect(suggestToMachineVerdict("risky")).toBe("RISKY");
    expect(suggestToMachineVerdict("unknown")).toBe("UNKNOWN");

    const sig = computeWeChatSignature("tok", "1800000000", "nonce1");

    expect(sig).toMatch(/^[0-9a-f]{40}$/);
    expect(timingSafeEqualStrings(sig, sig)).toBe(true);
    expect(timingSafeEqualStrings(sig, "0".repeat(40))).toBe(false);
    expect(timingSafeEqualStrings(sig, "short")).toBe(false);
    expect(timingSafeEqualStrings("", sig)).toBe(false);
    expect(timingSafeEqualStrings(sig, "")).toBe(false);
  });

  test("decodes AES key, unpads 16-byte and 32-byte PKCS#7, and rejects invalid crypto inputs", () => {
    expect(decodeWeChatAesKey(ENCODING_AES_KEY)).toEqual(AES_KEY_RAW);
    expect(() => decodeWeChatAesKey("   ")).toThrow();
    expect(() => decodeWeChatAesKey("too-short")).toThrow();
    expect(() => decodeWeChatAesKey(`${ENCODING_AES_KEY}=`)).toThrow(
      /43-character/,
    );
    expect(() =>
      decodeWeChatAesKey(`${ENCODING_AES_KEY.slice(0, 42)}!`),
    ).toThrow(/43-character/);
    expect(() =>
      decodeWeChatAesKey(`${ENCODING_AES_KEY.slice(0, 42)}-`),
    ).toThrow(/43-character/);

    const padded16 = Buffer.concat([
      Buffer.from("hello"),
      Buffer.alloc(11, 11),
    ]);

    expect(unpadWeChatPkcs7(padded16).toString("utf8")).toBe("hello");

    const padded32 = Buffer.concat([
      Buffer.from("123456789012"),
      Buffer.alloc(20, 20),
    ]);

    expect(unpadWeChatPkcs7(padded32).toString("utf8")).toBe("123456789012");

    expect(() => unpadWeChatPkcs7(Buffer.alloc(0))).toThrow();
    expect(() => unpadWeChatPkcs7(Buffer.alloc(15, 1))).toThrow();
    expect(() => unpadWeChatPkcs7(Buffer.alloc(16, 0))).toThrow();
    expect(() => unpadWeChatPkcs7(Buffer.alloc(16, 33))).toThrow();
    expect(() =>
      unpadWeChatPkcs7(
        Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 99, 2]),
      ),
    ).toThrow();

    expect(() => decryptWeChatCallbackPayload(AES_KEY_RAW, "")).toThrow();
    expect(() =>
      decryptWeChatCallbackPayload(
        AES_KEY_RAW,
        Buffer.alloc(10).toString("base64"),
      ),
    ).toThrow();

    const shortRaw = Buffer.alloc(12, 1);
    const shortPad = 16 - (shortRaw.byteLength % 16);
    const shortCipher = createCipheriv(
      "aes-256-cbc",
      AES_KEY_RAW,
      AES_KEY_RAW.subarray(0, 16),
    );

    shortCipher.setAutoPadding(false);
    const shortEnc = Buffer.concat([
      shortCipher.update(
        Buffer.concat([shortRaw, Buffer.alloc(shortPad, shortPad)]),
      ),
      shortCipher.final(),
    ]).toString("base64");

    expect(() => decryptWeChatCallbackPayload(AES_KEY_RAW, shortEnc)).toThrow(
      /too short/,
    );

    const badLenRaw = Buffer.alloc(24, 0);

    badLenRaw.writeUInt32BE(9999, 16);
    const badLenPad = 16 - (badLenRaw.byteLength % 16);
    const badLenCipher = createCipheriv(
      "aes-256-cbc",
      AES_KEY_RAW,
      AES_KEY_RAW.subarray(0, 16),
    );

    badLenCipher.setAutoPadding(false);
    const badLenEnc = Buffer.concat([
      badLenCipher.update(
        Buffer.concat([badLenRaw, Buffer.alloc(badLenPad, badLenPad)]),
      ),
      badLenCipher.final(),
    ]).toString("base64");

    expect(() => decryptWeChatCallbackPayload(AES_KEY_RAW, badLenEnc)).toThrow(
      /message length/,
    );
  });

  test("verifies URL handshake and parses plain/encrypted XML and JSON callbacks", () => {
    const nowSec = 1_800_000_000;
    const nowMs = nowSec * 1000;
    const config = {
      aesKey: AES_KEY_RAW,
      appId: "wx-test",
      maxAgeMs: 10 * 60 * 1000,
      token: "callback-token",
    };
    const timestamp = String(nowSec);
    const nonce = "nonce-1";
    const sig = computeWeChatSignature(config.token, timestamp, nonce);

    expect(
      verifyWeChatCallbackUrl(
        config,
        { echostr: "echo-ok", nonce, signature: sig, timestamp },
        nowMs,
      ),
    ).toBe("echo-ok");

    expect(() =>
      verifyWeChatCallbackUrl(
        config,
        { nonce, signature: sig, timestamp },
        nowMs,
      ),
    ).toThrow(/missing/);
    expect(() =>
      verifyWeChatCallbackUrl(
        config,
        { echostr: "echo", nonce, signature: "bad", timestamp },
        nowMs,
      ),
    ).toThrow(/signature/);
    expect(() =>
      verifyWeChatCallbackUrl(
        config,
        { echostr: "echo", nonce, signature: sig, timestamp: "not-a-number" },
        nowMs,
      ),
    ).toThrow(/timestamp/);
    expect(() =>
      verifyWeChatCallbackUrl(
        config,
        {
          echostr: "echo",
          nonce,
          signature: sig,
          timestamp: String(nowSec - 700),
        },
        nowMs,
      ),
    ).toThrow(/window/);

    const plainXml = `<xml>
      <MsgType><![CDATA[event]]></MsgType>
      <Event><![CDATA[wxa_media_check]]></Event>
      <appid><![CDATA[wx-test]]></appid>
      <trace_id><![CDATA[12345678901234567890]]></trace_id>
      <errcode>0</errcode>
      <errmsg><![CDATA[ok]]></errmsg>
      <result><suggest><![CDATA[pass]]></suggest><label>100</label></result>
    </xml>`;

    expect(
      verifyAndParseWeChatCallback(
        config,
        { nonce, signature: sig, timestamp },
        plainXml,
        nowMs,
      ),
    ).toEqual({
      appId: "wx-test",
      errcode: 0,
      errmsg: "ok",
      event: "wxa_media_check",
      label: 100,
      suggest: "pass",
      traceId: "12345678901234567890",
    });

    const plainJson = JSON.stringify({
      appid: "wx-test",
      errcode: 0,
      errmsg: "ok",
      Event: "wxa_media_check",
      MsgType: "event",
      result: { label: 20001, suggest: "review" },
      trace_id: "trace-json-1",
    });

    expect(
      verifyAndParseWeChatCallback(
        config,
        { nonce, signature: sig, timestamp },
        plainJson,
        nowMs,
      ),
    ).toMatchObject({
      label: 20001,
      suggest: "review",
      traceId: "trace-json-1",
    });

    const innerXml =
      "<xml><Event><![CDATA[wxa_media_check]]></Event><appid><![CDATA[wx-test]]></appid>" +
      "<trace_id><![CDATA[trace-aes-xml]]></trace_id><errcode>0</errcode>" +
      "<result><suggest><![CDATA[risky]]></suggest><label>20002</label></result></xml>";
    const encryptedXmlPayload = encryptWeChatMessage(
      AES_KEY_RAW,
      innerXml,
      "wx-test",
      32,
    );
    const msgSigXml = computeWeChatSignature(
      config.token,
      timestamp,
      nonce,
      encryptedXmlPayload,
    );

    expect(
      verifyAndParseWeChatCallback(
        config,
        {
          encryptType: "aes",
          msgSignature: msgSigXml,
          nonce,
          timestamp,
        },
        `<xml><Encrypt><![CDATA[${encryptedXmlPayload}]]></Encrypt></xml>`,
        nowMs,
      ),
    ).toMatchObject({
      label: 20002,
      suggest: "risky",
      traceId: "trace-aes-xml",
    });

    const innerJson = JSON.stringify({
      appid: "wx-test",
      errcode: 500,
      errmsg: "timeout",
      Event: "wxa_media_check",
      result: { label: 100, suggest: "pass" },
      trace_id: "trace-aes-json",
    });
    const encryptedJsonPayload = encryptWeChatMessage(
      AES_KEY_RAW,
      innerJson,
      "wx-test",
      16,
    );
    const msgSigJson = computeWeChatSignature(
      config.token,
      timestamp,
      nonce,
      encryptedJsonPayload,
    );

    expect(
      verifyAndParseWeChatCallback(
        config,
        {
          encryptType: "aes",
          msgSignature: msgSigJson,
          nonce,
          timestamp,
        },
        JSON.stringify({ Encrypt: encryptedJsonPayload }),
        nowMs,
      ),
    ).toMatchObject({
      errcode: 500,
      errmsg: "timeout",
      suggest: "unknown",
      traceId: "trace-aes-json",
    });

    expect(() => parseCallbackBodyObject("   ")).toThrow(/empty/);
    expect(() => parseCallbackBodyObject("[]")).toThrow(/object/);
    expect(() => parseCallbackBodyObject("<xml><broken>")).toThrow(/XML/);

    expect(() =>
      verifyAndParseWeChatCallback(config, { timestamp }, plainXml, nowMs),
    ).toThrow(/missing/);
    expect(() =>
      verifyAndParseWeChatCallback(
        { appId: "wx-test", maxAgeMs: 60_000, token: "callback-token" },
        { encryptType: "aes", msgSignature: msgSigXml, nonce, timestamp },
        `<xml><Encrypt>${encryptedXmlPayload}</Encrypt></xml>`,
        nowMs,
      ),
    ).toThrow(/EncodingAESKey/);
    expect(() =>
      verifyAndParseWeChatCallback(
        config,
        { encryptType: "aes", msgSignature: msgSigXml, nonce, timestamp },
        "<xml></xml>",
        nowMs,
      ),
    ).toThrow(/empty/);
    expect(() =>
      verifyAndParseWeChatCallback(
        config,
        { encryptType: "aes", msgSignature: "bad", nonce, timestamp },
        `<xml><Encrypt>${encryptedXmlPayload}</Encrypt></xml>`,
        nowMs,
      ),
    ).toThrow(/msg_signature/);
    expect(() =>
      verifyAndParseWeChatCallback(
        { ...config, appId: "wx-other" },
        { encryptType: "aes", msgSignature: msgSigXml, nonce, timestamp },
        `<xml><Encrypt>${encryptedXmlPayload}</Encrypt></xml>`,
        nowMs,
      ),
    ).toThrow(/appid/);
    expect(() =>
      verifyAndParseWeChatCallback(
        config,
        { nonce, signature: "bad", timestamp },
        plainXml,
        nowMs,
      ),
    ).toThrow(/signature/);
    expect(() =>
      verifyAndParseWeChatCallback(
        config,
        { nonce, signature: sig, timestamp },
        JSON.stringify({ MsgType: "text", trace_id: "t1" }),
        nowMs,
      ),
    ).toThrow(/not an event/);
    expect(() =>
      verifyAndParseWeChatCallback(
        config,
        { nonce, signature: sig, timestamp },
        JSON.stringify({ Event: "other_event", trace_id: "t1" }),
        nowMs,
      ),
    ).toThrow(/wxa_media_check/);
    expect(() =>
      verifyAndParseWeChatCallback(
        config,
        { nonce, signature: sig, timestamp },
        JSON.stringify({
          appid: "wx-wrong",
          Event: "wxa_media_check",
          trace_id: "t1",
        }),
        nowMs,
      ),
    ).toThrow(/appid/);
    expect(() =>
      verifyAndParseWeChatCallback(
        config,
        { nonce, signature: sig, timestamp },
        JSON.stringify({ Event: "wxa_media_check" }),
        nowMs,
      ),
    ).toThrow(/trace_id/);
  });

  test("reads env configs cleanly for WeChat and ZhipuAI", () => {
    vi.stubEnv("WECHAT_CONTENT_SECURITY_TOKEN", "");
    vi.stubEnv("WECHAT_APP_ID", "");
    vi.stubEnv("WECHAT_APP_SECRET", "");
    vi.stubEnv("ZHIPU_API_KEY", "");

    expect(getWeChatCallbackConfigFromEnv()).toBeNull();
    expect(getWeChatSecurityClientConfigFromEnv()).toBeNull();
    expect(getZhipuClientConfigFromEnv()).toBeNull();

    vi.stubEnv("WECHAT_CONTENT_SECURITY_TOKEN", "tok-1");
    vi.stubEnv("WECHAT_CONTENT_SECURITY_AES_KEY", ENCODING_AES_KEY);
    vi.stubEnv("WECHAT_APP_ID", "wx-app");
    vi.stubEnv("WECHAT_APP_SECRET", "wx-secret");
    vi.stubEnv(
      "WECHAT_CONTENT_SECURITY_API_BASE_URL",
      "https://mock.wechat.test///",
    );
    vi.stubEnv("ZHIPU_API_KEY", "zhipu-key");
    vi.stubEnv("ZHIPU_BASE_URL", "https://mock.zhipu.test/v4");
    vi.stubEnv("ZHIPU_TEXT_MODEL", "custom-text");
    vi.stubEnv("ZHIPU_VISION_MODEL", "custom-vision");

    expect(getWeChatCallbackConfigFromEnv()).toMatchObject({
      aesKey: AES_KEY_RAW,
      appId: "wx-app",
      token: "tok-1",
    });
    expect(getWeChatSecurityClientConfigFromEnv()).toEqual({
      apiBaseUrl: "https://mock.wechat.test",
      appId: "wx-app",
      appSecret: "wx-secret",
      scene: 3,
    });
    expect(getZhipuClientConfigFromEnv()).toEqual({
      apiKey: "zhipu-key",
      endpoint: "https://mock.zhipu.test/v4",
      textModel: "custom-text",
      visionModel: "custom-vision",
    });
  });

  test("builds prompts, parses ZhipuAI JSON (including fences), and validates errors", async () => {
    const emptyDailyPrompt = buildDailyPetTipUserPrompt({
      age: "",
      breed: "",
      date: "2026-12-10",
      flags: [],
      humidityPct: 40,
      note: "",
      petName: "年糕",
      species: "猫",
      temperatureC: 5,
      weather: "晴朗",
    });

    expect(emptyDailyPrompt).toContain("未填写品种");
    expect(emptyDailyPrompt).toContain("无特殊标签");

    const fullDailyPrompt = buildDailyPetTipUserPrompt({
      age: "2岁",
      breed: "英短",
      date: "2026-12-10",
      flags: ["怕生", "爱吃冻干"],
      humidityPct: 35,
      note: "喜欢温水",
      petName: "年糕",
      species: "猫",
      temperatureC: 4,
      weather: "晴朗微风",
    });

    expect(fullDailyPrompt).toContain("怕生、爱吃冻干");
    expect(fullDailyPrompt).toContain("喜欢温水");

    const emptyModPrompt = buildMomentModerationUserPrompt({
      content: "   ",
      imageCount: 1,
      milestoneText: "",
      mood: "DAILY",
      petName: "",
    });

    expect(emptyModPrompt).toContain("（无文字，纯图片分享）");
    expect(emptyModPrompt).toContain("未填写");

    expect(extractModelJson('```json\n{"title":"a","tip":"b"}\n```')).toEqual({
      tip: "b",
      title: "a",
    });
    expect(extractModelJson('说明：{"decision":"APPROVE"} 完毕')).toEqual({
      decision: "APPROVE",
    });
    expect(() => extractModelJson("[]")).toThrow(/not an object/);

    const zhipuConfig = {
      apiKey: "k",
      endpoint: "https://zhipu.test/chat",
      textModel: "glm-4-flash",
      visionModel: "glm-4v-flash",
    };

    const dailyTipFetch: FetchLike = async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { model: string };

      expect(body.model).toBe("glm-4-flash");

      return jsonResponse({
        choices: [
          {
            message: {
              content:
                '```json\n{"title":"天气偏干记得补水","tip":"今天偏干，记得多给年糕换温水并轻柔梳毛。","tags":["#补水","#防静电","护理","多余标签",123]}\n```',
            },
          },
        ],
      });
    };

    const tipOut = await generateDailyPetTipWithZhipu(
      zhipuConfig,
      {
        age: "2岁",
        breed: "英短",
        date: "2026-12-10",
        flags: [],
        humidityPct: 35,
        note: "",
        petName: "年糕",
        species: "猫",
        temperatureC: 4,
        weather: "晴朗",
      },
      dailyTipFetch,
    );

    expect(tipOut).toEqual({
      model: "glm-4-flash",
      tags: ["补水", "防静电", "护理"],
      tip: "今天偏干，记得多给年糕换温水并轻柔梳毛。",
      title: "天气偏干记得补水",
    });

    const defaultTagsTip = await generateDailyPetTipWithZhipu(
      zhipuConfig,
      {
        age: "",
        breed: "",
        date: "2026-12-10",
        flags: [],
        humidityPct: 50,
        note: "",
        petName: "球球",
        species: "狗",
        temperatureC: 18,
        weather: "多云",
      },
      async () =>
        jsonResponse({
          choices: [
            {
              message: {
                content: '{"title":"舒适天气","tip":"适合出门遛弯。"}',
              },
            },
          ],
        }),
    );

    expect(defaultTagsTip.tags).toEqual(["今日贴士", "安心照护"]);

    await expect(
      generateDailyPetTipWithZhipu(
        zhipuConfig,
        {
          age: "",
          breed: "",
          date: "2026-12-10",
          flags: [],
          humidityPct: 50,
          note: "",
          petName: "球球",
          species: "狗",
          temperatureC: 18,
          weather: "多云",
        },
        async () =>
          jsonResponse({
            choices: [{ message: { content: '{"title":"","tip":""}' } }],
          }),
      ),
    ).rejects.toThrow(/empty title or tip/);

    let capturedVisionContentLength = 0;
    const visionOut = await moderateMomentWithZhipu(
      zhipuConfig,
      {
        content: "年糕过生日啦",
        imageCount: 5,
        milestoneText: "2岁",
        mood: "BIRTHDAY",
        petName: "年糕",
      },
      [
        "https://img.test/1.jpg",
        "https://img.test/2.jpg",
        "https://img.test/3.jpg",
        "data:image/jpeg;base64,AAAA",
        "https://img.test/5.jpg",
        "/local/ignored.jpg",
      ],
      async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as {
          messages: { content: unknown }[];
          model: string;
        };
        const userContent = body.messages[1]?.content;

        capturedVisionContentLength = Array.isArray(userContent)
          ? userContent.length
          : 0;

        return jsonResponse({
          choices: [
            {
              message: {
                content:
                  '{"decision":"APPROVE","riskLevel":"LOW","reason":"正常生日记录","userFacingNote":""}',
              },
            },
          ],
        });
      },
    );

    expect(visionOut).toEqual({
      decision: "APPROVE",
      model: "glm-4v-flash",
      reason: "正常生日记录",
      riskLevel: "LOW",
      userFacingNote: "",
    });
    expect(capturedVisionContentLength).toBe(5);

    const textOnlyMod = await moderateMomentWithZhipu(
      zhipuConfig,
      {
        content: "可疑内容",
        imageCount: 0,
        milestoneText: "",
        mood: "DAILY",
        petName: "",
      },
      [],
      async () =>
        jsonResponse({
          choices: [
            {
              message: {
                content:
                  '{"decision":"UNKNOWN_VAL","riskLevel":"WEIRD","reason":"拿不准","userFacingNote":""}',
              },
            },
          ],
        }),
    );

    expect(textOnlyMod).toEqual({
      decision: "MANUAL_REVIEW",
      model: "glm-4-flash",
      reason: "拿不准",
      riskLevel: "MEDIUM",
      userFacingNote: "",
    });

    await expect(
      callZhipuChat(
        zhipuConfig,
        {},
        async () => new Response("not-json", { status: 500 }),
      ),
    ).rejects.toThrow(/invalid JSON/);
    await expect(
      callZhipuChat(zhipuConfig, {}, async () => jsonResponse("scalar", 200)),
    ).rejects.toThrow(/invalid payload/);
    await expect(
      callZhipuChat(zhipuConfig, {}, async () =>
        jsonResponse({ error: { message: "rate limited" } }, 429),
      ),
    ).rejects.toThrow(/rate limited/);
    await expect(
      callZhipuChat(zhipuConfig, {}, async () =>
        jsonResponse({ choices: [] }, 200),
      ),
    ).rejects.toThrow(/no choices/);
    await expect(
      callZhipuChat(zhipuConfig, {}, async () =>
        jsonResponse({ choices: [{ message: { content: "  " } }] }, 200),
      ),
    ).rejects.toThrow(/empty message content/);
  });

  test("handles WeChat token caching, 40001 invalidation retry, msg_sec_check, and media_check_async errors", async () => {
    let cachedToken: null | { accessToken: string; expiresAt: number } = null;
    const mockCtx: Pick<ActionCtx, "runMutation" | "runQuery"> = {
      runMutation: vi.fn(async (_ref, rawArgs) => {
        const args = rawArgs as Record<string, unknown>;

        if ("expiresAt" in args) {
          cachedToken = {
            accessToken: String(args.accessToken),
            expiresAt: Number(args.expiresAt),
          };
        } else if (
          cachedToken !== null &&
          cachedToken.accessToken === String(args.accessToken)
        ) {
          cachedToken = null;
        }

        return null;
      }) as ActionCtx["runMutation"],
      runQuery: vi.fn(async () => cachedToken),
    };
    const config = {
      apiBaseUrl: "https://wx.test",
      appId: "wx-id",
      appSecret: "wx-sec",
      scene: 3,
    };
    const now = 1_800_000_000_000;
    let tokenCalls = 0;
    let msgCalls = 0;

    const retryFetch: FetchLike = async (url) => {
      const target = String(url);

      if (target.includes("/cgi-bin/token")) {
        tokenCalls += 1;

        return jsonResponse({
          access_token: `tok-${String(tokenCalls)}`,
          expires_in: tokenCalls === 1 ? 0 : 7200,
        });
      }

      if (target.includes("/wxa/msg_sec_check")) {
        msgCalls += 1;

        if (msgCalls === 1) {
          return jsonResponse({ errcode: 40001, errmsg: "expired token" });
        }

        return jsonResponse({
          errcode: 87014,
          errmsg: "risky",
          trace_id: "trace-87014",
        });
      }

      return jsonResponse({ errcode: 0, trace_id: "trace-img-1" });
    };

    const textResult = await checkWeChatText(
      mockCtx,
      config,
      "openid-1",
      "测试内容",
      now,
      retryFetch,
    );

    expect(textResult).toEqual({
      label: 0,
      suggest: "risky",
      traceId: "trace-87014",
    });
    expect(tokenCalls).toBe(2);

    const imagesResult = await submitWeChatImages(
      mockCtx,
      config,
      "openid-1",
      ["https://cdn.test/a.jpg"],
      now,
      retryFetch,
    );

    expect(imagesResult).toEqual([
      { traceId: "trace-img-1", url: "https://cdn.test/a.jpg" },
    ]);
    expect(tokenCalls).toBe(2);

    await expect(
      submitWeChatImages(
        mockCtx,
        config,
        "openid-1",
        ["https://cdn.test/bad.jpg"],
        now,
        async () => jsonResponse({ errcode: 99, errmsg: "bad media" }),
      ),
    ).rejects.toThrow(/media_check_async: 99/);

    await expect(
      submitWeChatImages(
        mockCtx,
        config,
        "openid-1",
        ["https://cdn.test/empty.jpg"],
        now,
        async () => jsonResponse({ errcode: 0, trace_id: "" }),
      ),
    ).rejects.toThrow(/empty trace id/);

    await expect(
      checkWeChatText(mockCtx, config, "openid-1", "err", now, async () =>
        jsonResponse({ errcode: 50000, errmsg: "boom" }),
      ),
    ).rejects.toThrow(/msg_sec_check: 50000/);

    cachedToken = null;
    await expect(
      getWeChatAccessToken(
        mockCtx,
        config,
        now,
        async () => new Response("err", { status: 502 }),
      ),
    ).rejects.toThrow(/HTTP 502/);
    await expect(
      getWeChatAccessToken(mockCtx, config, now, async () =>
        jsonResponse("not-object"),
      ),
    ).rejects.toThrow(/not an object/);
    await expect(
      getWeChatAccessToken(mockCtx, config, now, async () =>
        jsonResponse({ errcode: 40013, errmsg: "invalid appid" }),
      ),
    ).rejects.toThrow(/40013/);

    cachedToken = { accessToken: "live", expiresAt: now + 3600_000 };
    await expect(
      callWeChatSecurityApi(
        mockCtx,
        config,
        "/wxa/msg_sec_check",
        {},
        now,
        async () => new Response("bad", { status: 503 }),
      ),
    ).rejects.toThrow(/HTTP 503/);
    await expect(
      callWeChatSecurityApi(
        mockCtx,
        config,
        "/wxa/msg_sec_check",
        {},
        now,
        async () => jsonResponse([]),
      ),
    ).rejects.toThrow(/not an object/);
  });
});

describe("community/node internalActions end-to-end with convex-test", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  test("executes verifyContentSecurityUrl and handleContentSecurityCallback actions", async () => {
    const t = createTestConvex();
    const { userId } = await createTestUserSession(t);
    const nowSec = 1_800_000_000;
    const nowMs = nowSec * 1000;
    const timestamp = String(nowSec);
    const nonce = "nonce-act";

    vi.stubEnv("WECHAT_CONTENT_SECURITY_TOKEN", "");
    expect(
      await t.action(internal.community.node.verifyContentSecurityUrl, {
        echostr: "hi",
        nonce,
        now: nowMs,
        signature: "any",
        timestamp,
      }),
    ).toEqual({ body: "Not Found", status: 404 });
    expect(
      await t.action(internal.community.node.handleContentSecurityCallback, {
        body: "<xml></xml>",
        encryptType: "",
        msgSignature: "",
        nonce,
        now: nowMs,
        signature: "any",
        timestamp,
      }),
    ).toEqual({ body: "Not Found", status: 404 });

    const warnSpy = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);
    const errorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);

    vi.stubEnv("WECHAT_CONTENT_SECURITY_TOKEN", "cb-token");
    vi.stubEnv("WECHAT_CONTENT_SECURITY_AES_KEY", "bad-aes-key");
    expect(
      await t.action(internal.community.node.verifyContentSecurityUrl, {
        echostr: "hi",
        nonce,
        now: nowMs,
        signature: "any",
        timestamp,
      }),
    ).toEqual({ body: "Not Found", status: 404 });
    expect(
      await t.action(internal.community.node.handleContentSecurityCallback, {
        body: "<xml></xml>",
        encryptType: "",
        msgSignature: "",
        nonce,
        now: nowMs,
        signature: "any",
        timestamp,
      }),
    ).toEqual({ body: "Not Found", status: 404 });

    vi.stubEnv("WECHAT_CONTENT_SECURITY_AES_KEY", ENCODING_AES_KEY);
    vi.stubEnv("WECHAT_APP_ID", "wx-test");

    const sig = computeWeChatSignature("cb-token", timestamp, nonce);

    expect(
      await t.action(internal.community.node.verifyContentSecurityUrl, {
        echostr: "ready-echo",
        nonce,
        now: nowMs,
        signature: sig,
        timestamp,
      }),
    ).toEqual({ body: "ready-echo", status: 200 });

    expect(
      await t.action(internal.community.node.verifyContentSecurityUrl, {
        echostr: "ready-echo",
        nonce,
        now: nowMs,
        signature: "wrong",
        timestamp,
      }),
    ).toEqual({ body: "fail", status: 403 });

    expect(
      await t.action(internal.community.node.handleContentSecurityCallback, {
        body: "<xml><Event>wxa_media_check</Event><trace_id>missing</trace_id></xml>",
        encryptType: "",
        msgSignature: "",
        nonce,
        now: nowMs,
        signature: "wrong",
        timestamp,
      }),
    ).toEqual({ body: "fail", status: 403 });

    expect(
      await t.action(internal.community.node.handleContentSecurityCallback, {
        body: "<xml><Event>wxa_media_check</Event><trace_id>missing</trace_id></xml>",
        encryptType: "",
        msgSignature: "",
        nonce,
        now: nowMs,
        signature: sig,
        timestamp,
      }),
    ).toEqual({ body: "fail", status: 500 });

    const storageId = await t.run(async (ctx) => {
      const id = await ctx.storage.store(
        new Blob(["img"], { type: "image/jpeg" }),
      );

      await ctx.db.insert("uploads", {
        mimeType: "image/jpeg",
        originalName: "cat.jpg",
        ownerId: userId,
        sizeBytes: 3,
        storageId: id,
      });

      return id;
    });

    const created = await t.mutation(internal.community.ops.createPost, {
      authorId: userId,
      content: "猫猫照片",
      images: [`storage:${storageId}`],
      now: nowMs,
    });

    await t.mutation(internal.community.ops.markMachineReviewing, {
      expiresAt: nowMs + 30 * 60 * 1000,
      now: nowMs,
      postId: created.post.id,
      submissions: [
        {
          imagePath: `storage:${storageId}`,
          storageId,
          traceId: "trace-live-1",
        },
      ],
    });

    const xmlCallback = `<xml>
      <MsgType><![CDATA[event]]></MsgType>
      <Event><![CDATA[wxa_media_check]]></Event>
      <appid><![CDATA[wx-test]]></appid>
      <trace_id><![CDATA[trace-live-1]]></trace_id>
      <errcode>0</errcode>
      <errmsg><![CDATA[ok]]></errmsg>
      <result><suggest><![CDATA[pass]]></suggest><label>100</label></result>
    </xml>`;

    expect(
      await t.action(internal.community.node.handleContentSecurityCallback, {
        body: xmlCallback,
        encryptType: "",
        msgSignature: "",
        nonce,
        now: nowMs,
        signature: sig,
        timestamp,
      }),
    ).toEqual({ body: "success", status: 200 });

    const updated = await t.query(internal.community.ops.getPostDetail, {
      id: created.post.id,
      viewerId: userId,
    });

    expect(updated.moderationStatus).toBe("APPROVED");
    expect(warnSpy).toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalled();
  });

  test("executes runMachineReview across missing post, missing creds, text failure, image submission, and fallbacks", async () => {
    const t = createTestConvex();
    const { openId, userId } = await createTestUserSession(t);
    const nowMs = 1_800_000_000_000;
    const warnSpy = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);

    const { deletedPostId, storageId } = await t.run(async (ctx) => {
      const id = await ctx.storage.store(
        new Blob(["img"], { type: "image/jpeg" }),
      );

      await ctx.db.insert("uploads", {
        mimeType: "image/jpeg",
        originalName: "dog.jpg",
        ownerId: userId,
        sizeBytes: 3,
        storageId: id,
      });

      const tempPost = await ctx.db.insert("communityPosts", {
        authorId: userId,
        content: "temp",
        hugCount: 0,
        imageStorageIds: [],
        imageUrls: [],
        milestoneText: "",
        moderationReason: "",
        moderationRisk: "LOW",
        moderationStatus: "PENDING",
        mood: "DAILY",
        petBreed: "",
        petName: "",
        reviewedAt: null,
        reviewedBy: "",
        reviewNote: "",
        riskPriority: 2,
        visibility: "PUBLIC",
      });

      await ctx.db.delete("communityPosts", tempPost);

      return { deletedPostId: tempPost, storageId: id };
    });

    expect(
      await t.action(internal.community.node.runMachineReview, {
        now: nowMs,
        openId,
        postId: deletedPostId,
      }),
    ).toBeNull();

    const createPending = async (
      content: string,
      images: string[] = [],
    ): Promise<Id<"communityPosts">> => {
      const created = await t.mutation(internal.community.ops.createPost, {
        authorId: userId,
        content,
        images,
        now: nowMs - 8 * 24 * 60 * 60 * 1000,
      });

      return created.post.id;
    };

    const olderUser = await createTestUserSession(t, {
      now: nowMs - 10 * 24 * 60 * 60 * 1000,
    });
    const olderStorageId = await t.run(async (ctx) => {
      const id = await ctx.storage.store(
        new Blob(["pic"], { type: "image/jpeg" }),
      );

      await ctx.db.insert("uploads", {
        mimeType: "image/jpeg",
        originalName: "p.jpg",
        ownerId: olderUser.userId,
        sizeBytes: 3,
        storageId: id,
      });

      return id;
    });

    const createOlderPost = async (
      content: string,
      images: string[] = [],
    ): Promise<Id<"communityPosts">> => {
      const created = await t.mutation(internal.community.ops.createPost, {
        authorId: olderUser.userId,
        content,
        images,
        now: nowMs,
      });

      return created.post.id;
    };

    vi.stubEnv("WECHAT_APP_ID", "");
    vi.stubEnv("WECHAT_APP_SECRET", "");
    const noCredsPostId = await createPending("无凭据测试");
    const noCredsResult = await t.action(
      internal.community.node.runMachineReview,
      {
        now: nowMs,
        openId,
        postId: noCredsPostId,
      },
    );

    expect(noCredsResult?.moderationStatus).toBe("PENDING");
    expect(noCredsResult?.moderationReason).toContain("配置不完整");

    vi.stubEnv("WECHAT_APP_ID", "wx-app");
    vi.stubEnv("WECHAT_APP_SECRET", "wx-secret");
    vi.stubEnv("WECHAT_CONTENT_SECURITY_API_BASE_URL", "https://wx.mock");
    vi.stubEnv("UGC_MACHINE_REVIEW_ENABLED", "true");
    vi.stubEnv("UGC_AUTO_APPROVE_TEXT", "true");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("error", { status: 500 })),
    );
    const failTextPostId = await createOlderPost("接口失败");
    const failTextResult = await t.action(
      internal.community.node.runMachineReview,
      {
        now: nowMs,
        openId: olderUser.openId,
        postId: failTextPostId,
      },
    );

    expect(failTextResult?.moderationStatus).toBe("PENDING");
    expect(failTextResult?.moderationReason).toContain("暂时不可用");

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL) => {
        const target = String(url);

        if (target.includes("/cgi-bin/token")) {
          return jsonResponse({ access_token: "tok-run", expires_in: 7200 });
        }

        if (target.includes("/wxa/msg_sec_check")) {
          return jsonResponse({
            errcode: 0,
            result: { label: 100, suggest: "pass" },
            trace_id: "txt-1",
          });
        }

        return jsonResponse({ errcode: 0, trace_id: "media-trace-1" });
      }),
    );

    vi.stubEnv("WECHAT_CONTENT_SECURITY_TOKEN", "");
    const noCallbackPostId = await createOlderPost("有图无回调配置", [
      `storage:${olderStorageId}`,
    ]);
    const noCallbackResult = await t.action(
      internal.community.node.runMachineReview,
      {
        now: nowMs,
        openId: olderUser.openId,
        postId: noCallbackPostId,
      },
    );

    expect(noCallbackResult?.moderationStatus).toBe("PENDING");
    expect(noCallbackResult?.moderationReason).toContain("回调验签");

    vi.stubEnv("WECHAT_CONTENT_SECURITY_TOKEN", "cb-token");
    vi.stubEnv("WECHAT_CONTENT_SECURITY_AES_KEY", "");
    const fullImgPostId = await createOlderPost("带图机审成功", [
      `storage:${olderStorageId}`,
    ]);
    const fullImgResult = await t.action(
      internal.community.node.runMachineReview,
      {
        now: nowMs,
        openId: olderUser.openId,
        postId: fullImgPostId,
      },
    );

    expect(fullImgResult?.moderationStatus).toBe("MACHINE_REVIEWING");

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL) => {
        const target = String(url);

        if (target.includes("/cgi-bin/token")) {
          return jsonResponse({ access_token: "tok-run", expires_in: 7200 });
        }

        if (target.includes("/wxa/msg_sec_check")) {
          return jsonResponse({
            errcode: 0,
            result: { label: 100, suggest: "pass" },
            trace_id: "txt-2",
          });
        }

        return new Response("fail", { status: 500 });
      }),
    );

    const imgSubmitFailPostId = await createOlderPost("图片提交失败", [
      `storage:${olderStorageId}`,
    ]);
    const imgSubmitFailRes = await t.action(
      internal.community.node.runMachineReview,
      {
        now: nowMs,
        openId: olderUser.openId,
        postId: imgSubmitFailPostId,
      },
    );

    expect(imgSubmitFailRes?.moderationStatus).toBe("PENDING");
    expect(imgSubmitFailRes?.moderationReason).toContain("提交失败");

    const textOnlyPostId = await t.run(async (ctx) => {
      return await ctx.db.insert("communityPosts", {
        authorId: olderUser.userId,
        content: "纯文本自动通过",
        hugCount: 0,
        imageStorageIds: [],
        imageUrls: [],
        milestoneText: "",
        moderationReason: "等待机器审核",
        moderationRisk: "MEDIUM",
        moderationStatus: "PENDING",
        mood: "HAPPY",
        petBreed: "",
        petName: "",
        reviewedAt: null,
        reviewedBy: "",
        reviewNote: "",
        riskPriority: 1,
        visibility: "PUBLIC",
      });
    });

    const textApproved = await t.action(
      internal.community.node.runMachineReview,
      {
        now: nowMs,
        openId: olderUser.openId,
        postId: textOnlyPostId,
      },
    );

    expect(textApproved?.moderationStatus).toBe("APPROVED");

    const badUrlPostId = await t.run(async (ctx) => {
      return await ctx.db.insert("communityPosts", {
        authorId: olderUser.userId,
        content: "",
        hugCount: 0,
        imageStorageIds: [],
        imageUrls: ["/relative/not-public.jpg"],
        milestoneText: "",
        moderationReason: "等待机器审核",
        moderationRisk: "MEDIUM",
        moderationStatus: "PENDING",
        mood: "DAILY",
        petBreed: "",
        petName: "",
        reviewedAt: null,
        reviewedBy: "",
        reviewNote: "",
        riskPriority: 1,
        visibility: "PUBLIC",
      });
    });

    const badUrlRes = await t.action(internal.community.node.runMachineReview, {
      now: nowMs,
      openId: olderUser.openId,
      postId: badUrlPostId,
    });

    expect(badUrlRes?.moderationReason).toContain("公网访问地址");
    expect(storageId).toBeTruthy();
    expect(warnSpy).toHaveBeenCalled();
  });

  test("executes moderateMomentWithAi and generateDailyPetTipForPet with ZhipuAI and fallback", async () => {
    const t = createTestConvex();
    const { userId } = await createTestUserSession(t);
    const nowMs = Date.UTC(2026, 11, 10, 4, 0, 0);
    const warnSpy = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);

    const { petId, postId } = await t.run(async (ctx) => {
      const pId = await ctx.db.insert("pets", {
        age: "2岁",
        breed: "英短",
        flags: ["怕生"],
        name: "年糕",
        note: "爱吃冻干",
        ownerId: userId,
        species: "猫",
        updatedAt: nowMs,
      });
      const mId = await ctx.db.insert("communityPosts", {
        authorId: userId,
        content: "年糕今天很乖，按时吃药精神好多了。",
        hugCount: 0,
        imageStorageIds: [],
        imageUrls: [],
        milestoneText: "",
        moderationReason: "新动态需人工审核",
        moderationRisk: "MEDIUM",
        moderationStatus: "PENDING",
        mood: "SICK",
        petBreed: "英短",
        petId: pId,
        petName: "年糕",
        reviewedAt: null,
        reviewedBy: "",
        reviewNote: "",
        riskPriority: 1,
        visibility: "PUBLIC",
      });

      return { petId: pId, postId: mId };
    });

    vi.stubEnv("ZHIPU_API_KEY", "");
    expect(
      await t.action(internal.community.node.moderateMomentWithAi, {
        now: nowMs,
        postId,
      }),
    ).toMatchObject({ applied: false, decision: null });

    const fallbackTip = await t.action(
      internal.community.node.generateDailyPetTipForPet,
      {
        age: "2岁",
        breed: "英短",
        flags: ["怕生"],
        humidityPct: 32,
        latitude: 40.02,
        longitude: 116.29,
        note: "爱吃冻干",
        now: nowMs,
        ownerId: userId,
        petId,
        petName: "年糕",
        species: "猫",
        temperatureC: 4,
        tipDate: "2026-12-10",
        weather: "晴朗微风",
      },
    );

    expect(fallbackTip.source).toBe("fallback");
    expect(fallbackTip.model).toBe("fallback");

    vi.stubEnv("ZHIPU_API_KEY", "test-zhipu-key");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as {
          messages: { content: string }[];
        };
        const sysPrompt = body.messages[0]?.content ?? "";

        if (sysPrompt.includes("内容安全审核助手")) {
          return jsonResponse({
            choices: [
              {
                message: {
                  content:
                    '{"decision":"APPROVE","riskLevel":"LOW","reason":"正常养病护理记录","userFacingNote":""}',
                },
              },
            ],
          });
        }

        return jsonResponse({
          choices: [
            {
              message: {
                content:
                  '{"title":"AI专属：给年糕换碗温水","tip":"今日气温偏低偏干，记得帮英短年糕准备温凉新鲜饮水，轻柔梳毛减少静电。","tags":["温水补水","冬日护毛"]}',
              },
            },
          ],
        });
      }),
    );

    const modRes = await t.action(
      internal.community.node.moderateMomentWithAi,
      {
        now: nowMs,
        postId,
      },
    );

    expect(modRes).toEqual({
      applied: true,
      decision: "APPROVE",
      reason: "正常养病护理记录",
    });

    const repeatModRes = await t.action(
      internal.community.node.moderateMomentWithAi,
      {
        now: nowMs,
        postId,
      },
    );

    expect(repeatModRes).toMatchObject({ applied: false, decision: null });

    const aiTip = await t.action(
      internal.community.node.generateDailyPetTipForPet,
      {
        age: "2岁",
        breed: "英短",
        flags: ["怕生"],
        humidityPct: 32,
        note: "爱吃冻干",
        now: nowMs,
        ownerId: userId,
        petId,
        petName: "年糕",
        species: "猫",
        temperatureC: 4,
        tipDate: "2026-12-10",
        weather: "晴朗微风",
      },
    );

    expect(aiTip).toEqual({
      model: "glm-4-flash",
      source: "ai",
      tipDate: "2026-12-10",
      title: "AI专属：给年糕换碗温水",
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("upstream down", { status: 503 })),
    );
    const errorFallback = await t.action(
      internal.community.node.generateDailyPetTipForPet,
      {
        age: "2岁",
        breed: "英短",
        flags: [],
        humidityPct: 32,
        note: "",
        now: nowMs,
        ownerId: userId,
        petId,
        petName: "年糕",
        species: "猫",
        temperatureC: 4,
        tipDate: "2026-12-11",
        weather: "晴朗微风",
      },
    );

    expect(errorFallback.source).toBe("fallback");
    expect(warnSpy).toHaveBeenCalled();

    const storedTips = await t.run(async (ctx) => {
      return await ctx.db
        .query("petDailyTips")
        .withIndex("by_owner_id_and_tip_date", (q) =>
          q.eq("ownerId", userId).eq("tipDate", "2026-12-10"),
        )
        .take(5);
    });

    expect(storedTips).toHaveLength(1);
    expect(storedTips[0]?.title).toBe("AI专属：给年糕换碗温水");
    expect(storedTips[0]?.model).toBe("glm-4-flash");
  });
});
